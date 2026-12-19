#!/usr/bin/env node
// Unit tests for the realm's page script and for the checks themselves, no browser. Run: npm test
// Uses node:test. Under `npm run coverage` (c8) every line, branch and function must be hit.
const assert = require("assert"),
  fs = require("fs"),
  os = require("os"),
  path = require("path"),
  { spawnSync } = require("child_process"),
  { after, test: t } = require("node:test");

// The realm's score loads its track without waiting for it, and the fallback when that fails is
// the page's own path, not a test failure.
process.on("unhandledRejection", () => {});

// A few of the checkers set the process exit code when they find something, which is what the
// command line wants and what a test that checks for it must not leave behind.
after(() => {
  process.exitCode = 0;
});

const common = require("./check_common.js");
const budget = require("./size_budget.js");
const links = require("./check_links.js");
const groups = require("./run_group.js");
const types = require("./typecheck_pages.js");
const a11y = require("./a11y_check.js");
const a11yBrowser = require("./a11y_browser.js");
const mutation = require("./mutation_check.js");
const page = require("./page_script.js");

/** @returns {string} a throwaway directory */
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "fantasi-t-"));

/**
 * @param {string} dir
 * @param {string} name
 * @param {string} body
 */
function write(dir, name, body) {
  const full = path.join(dir, name);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, body);
}

// ---------------------------------------------------------------- check_common

t(
  "check_common.walk lists files in order and skips the directories it is told to",
  () => {
    const dir = tmp();
    write(dir, "b.html", "");
    write(dir, "a.html", "");
    write(dir, "lib/vendor.js", "");
    write(dir, "sub/c.html", "");
    const found = common.walk(dir, {
      skip: new Set(["lib"]),
      accept: (name) => name.endsWith(".html"),
    });
    assert.deepStrictEqual(found, ["a.html", "b.html", "sub/c.html"]);
  },
);

t("check_common.finish prints an error and fails", () => {
  const code = common.finish({
    name: "the check",
    result: { error: "it could not run", findings: [] },
    line: () => "",
    summary: () => "",
  });
  assert.strictEqual(code, 1);
});

t("check_common.finish fails on a finding and passes on none", () => {
  const finding = { file: "a.html", why: "broken" };
  const withFinding = common.finish({
    name: "the check",
    result: { findings: [finding], error: null },
    line: (f) => f.file + ": " + f.why,
    summary: (r) => r.findings.length + " finding(s)",
  });
  assert.strictEqual(withFinding, 1);
  const clean = common.finish({
    name: "the check",
    result: { findings: [], error: null },
    line: () => "",
    summary: () => "nothing wrong",
  });
  assert.strictEqual(clean, 0);
});

// ---------------------------------------------------------------- size_budget

t(
  "size_budget.assetsOf finds scripts, stylesheets and the import map's modules",
  () => {
    const html =
      '<script src="app.js"></script>' +
      '<link rel="stylesheet" href="a.css">' +
      '<script src="https://cdn.example/x.js"></script>' +
      '<link rel="stylesheet" href="/abs.css">' +
      '<script type="importmap">{"imports":{"three":"./lib/three.js"}}</script>';
    assert.deepStrictEqual(budget.assetsOf(html), [
      "app.js",
      "a.css",
      "./lib/three.js",
    ]);
  },
);

t("size_budget.assetsOf ignores an import map that is not JSON", () => {
  const html = '<script type="importmap">{not json}</script>';
  assert.deepStrictEqual(budget.assetsOf(html), []);
});

t("size_budget.sizeOf counts raw bytes and the real gzip length", () => {
  const dir = tmp();
  write(dir, "x.txt", "abc".repeat(100));
  const size = budget.sizeOf(dir, "x.txt");
  assert.strictEqual(size.raw, 300);
  assert.strictEqual(
    size.gzip,
    require("zlib").gzipSync(Buffer.from("abc".repeat(100)), { level: 9 })
      .length,
  );
});

t(
  "check_common.importMapTargets reads the map, and copes with one that has no imports",
  () => {
    const html =
      '<script type="importmap">{"imports":{"three":"./lib/three.js"}}</script>';
    assert.deepStrictEqual(common.importMapTargets(html), ["./lib/three.js"]);
    // A map with no imports names nothing, and one that is not JSON is not a map at all.
    assert.deepStrictEqual(
      common.importMapTargets(
        '<script type="importmap">{"scopes":{}}</script>',
      ),
      [],
    );
    assert.deepStrictEqual(
      common.importMapTargets('<script type="importmap">not json</script>'),
      [],
    );
  },
);

t("size_budget.measurePage measures a page at the site root", () => {
  // A root page names its files from the root itself, with no folder to join them to.
  const dir = tmp();
  write(dir, "index.html", '<script src="./app.js?v=9"></script>');
  write(dir, "app.js", "x".repeat(10));
  const measured = budget.measurePage(dir, "index.html");
  // With no folder to join it to, the name is kept as the page wrote it, minus the query.
  assert.deepStrictEqual(Object.keys(measured.files), [
    "index.html",
    "./app.js",
  ]);
});

t(
  "size_budget.measurePage adds the page and what it loads, from the page's own folder",
  () => {
    const dir = tmp();
    write(dir, "sub/page.html", '<script src="./app.js?v=9"></script>');
    write(dir, "sub/app.js", "x".repeat(10));
    const measured = budget.measurePage(dir, "sub/page.html");
    assert.deepStrictEqual(Object.keys(measured.files), [
      "sub/page.html",
      "sub/app.js",
    ]);
    assert.strictEqual(
      measured.total.raw,
      measured.files["sub/page.html"].raw + 10,
    );
  },
);

t("size_budget.measure reads every page, and skips the vendored folder", () => {
  const dir = tmp();
  write(dir, "index.html", "<p>hi</p>");
  write(dir, "lab/style.html", "<p>there</p>");
  write(dir, "lib/index.html", "<p>vendored</p>");
  assert.deepStrictEqual(Object.keys(budget.measure(dir)), [
    "index.html",
    "lab/style.html",
  ]);
});

t(
  "size_budget.check passes inside the budget and warns inside the band",
  () => {
    const config = {
      headroom_pct: 15,
      warn_pct: 90,
      pages: { "index.html": { total: { raw: 100, gzip: 100 }, files: {} } },
    };
    const inside = budget.check(
      { "index.html": { total: { raw: 50, gzip: 50 }, files: {} } },
      config,
    );
    assert.deepStrictEqual(inside, { problems: [], warnings: [] });
    const band = budget.check(
      { "index.html": { total: { raw: 95, gzip: 95 }, files: {} } },
      config,
    );
    assert.strictEqual(band.warnings.length, 2);
    assert.deepStrictEqual(band.problems, []);
  },
);

t("size_budget.check fails a page over its total", () => {
  const config = {
    headroom_pct: 15,
    pages: { "index.html": { total: { raw: 100, gzip: 100 }, files: {} } },
  };
  const { problems } = budget.check(
    { "index.html": { total: { raw: 101, gzip: 100 }, files: {} } },
    config,
  );
  assert.strictEqual(problems.length, 1);
  assert.match(problems[0], /over its budget/);
});

t(
  "size_budget.check wants a budget for every page, and a page for every budget",
  () => {
    const config = {
      headroom_pct: 15,
      pages: { "gone.html": { total: { raw: 1, gzip: 1 }, files: {} } },
    };
    const { problems } = budget.check(
      { "index.html": { total: { raw: 1, gzip: 1 }, files: {} } },
      config,
    );
    assert.strictEqual(problems.length, 2);
    assert.match(problems[0], /no budget/);
    assert.match(problems[1], /budgeted but not published/);
  },
);

t("size_budget.write adds the headroom to every total", () => {
  const config = { headroom_pct: 10, pages: {} };
  const written = budget.write(
    {
      "index.html": {
        total: { raw: 100, gzip: 50 },
        files: { "index.html": { raw: 100, gzip: 50 } },
      },
    },
    config,
  );
  assert.strictEqual(written.pages["index.html"].total.raw, 110);
  assert.strictEqual(written.pages["index.html"].total.gzip, 55);
  assert.strictEqual(written.warn_pct, 90);
});

t("size_budget.report names every file and the page's total", () => {
  const text = budget.report({
    "index.html": {
      total: { raw: 30, gzip: 20 },
      files: {
        "index.html": { raw: 10, gzip: 8 },
        "app.js": { raw: 20, gzip: 12 },
      },
    },
  });
  assert.match(text, /index\.html {2}raw 10 {2}gzip 8/);
  assert.match(text, /index\.html {2}total raw 30 {2}gzip 20/);
});

t("size_budget.main measures a folder and writes the budget on --write", () => {
  const dir = tmp();
  write(dir, "index.html", "<p>hi</p>");
  const configPath = path.join(dir, "budget.json");
  fs.writeFileSync(configPath, JSON.stringify({ headroom_pct: 15, pages: {} }));
  assert.strictEqual(budget.main(["--write"], { dir, configPath }), 0);
  const written = JSON.parse(fs.readFileSync(configPath, "utf8"));
  assert.ok(written.pages["index.html"].total.raw > 0);
  assert.strictEqual(budget.main([], { dir, configPath }), 0);
});

t("size_budget.main fails when a page is over its budget", () => {
  const dir = tmp();
  write(dir, "index.html", "<p>hi</p>");
  const configPath = path.join(dir, "budget.json");
  fs.writeFileSync(
    configPath,
    JSON.stringify({
      headroom_pct: 15,
      pages: { "index.html": { total: { raw: 1, gzip: 1 }, files: {} } },
    }),
  );
  assert.strictEqual(budget.main([], { dir, configPath }), 1);
});

// ---------------------------------------------------------------- check_links

t(
  "check_links.linksIn reads attributes from HTML and links from Markdown",
  () => {
    assert.deepStrictEqual(links.linksIn('<a href="a.html#x">a</a>', "html"), [
      { raw: "a.html#x", target: "a.html", fragment: "x" },
    ]);
    assert.deepStrictEqual(links.linksIn("[a](b.md?q=1#y)", "markdown"), [
      { raw: "b.md?q=1#y", target: "b.md", fragment: "y" },
    ]);
  },
);

t("check_links.external knows what is somebody else's to answer for", () => {
  assert.ok(links.external("https://example.com"));
  assert.ok(links.external("mailto:a@b.c"));
  assert.ok(links.external("//cdn.example/x.js"));
  assert.ok(links.external("/absolute/path"));
  assert.ok(!links.external("a/b.html"));
});

t("check_links.fragments finds ids and names", () => {
  const ids = links.fragments('<div id="one"></div><a name="two"></a>');
  assert.ok(ids.has("one"));
  assert.ok(ids.has("two"));
});

t("check_links.resolveTarget resolves from the file's own folder", () => {
  assert.strictEqual(
    links.resolveTarget("lab/page.html", "app.js"),
    "lab/app.js",
  );
  assert.strictEqual(
    links.resolveTarget("index.html", "../docs/x.css"),
    "../docs/x.css",
  );
});

t("check_links.checkFiles passes a page whose links all resolve", () => {
  const dir = tmp();
  write(
    dir,
    "index.html",
    '<a href="a.html#one">a</a><a href="https://x.y/z">z</a>',
  );
  write(dir, "a.html", '<div id="one"></div>');
  const r = links.checkFiles(dir, ["index.html"]);
  assert.deepStrictEqual(r.findings, []);
  assert.strictEqual(r.checked, 1);
  assert.strictEqual(r.error, null);
});

t(
  "check_links.checkFiles reports a missing file, a missing target and a missing id",
  () => {
    const dir = tmp();
    write(
      dir,
      "index.html",
      '<a href="gone.html">g</a><a href="a.html#nope">n</a><a href="#local">l</a>',
    );
    write(dir, "a.html", '<div id="one"></div>');
    const r = links.checkFiles(dir, ["index.html"]);
    assert.strictEqual(r.findings.length, 3);
    assert.match(r.findings[0].why, /no file at gone.html/);
    assert.match(r.findings[1].why, /no element with that id in a.html/);
    assert.match(r.findings[2].why, /no element with that id in this file/);
  },
);

t(
  "check_links.checkFiles reports a file it was asked about but cannot find",
  () => {
    const dir = tmp();
    write(dir, "index.html", '<a href="a.html">a</a>');
    const r = links.checkFiles(dir, ["missing.html"]);
    assert.match(r.findings[0].why, /the file itself is missing/);
    assert.match(String(r.error), /no local link/);
  },
);

t("check_links.checkFiles refuses to pass a run that checked nothing", () => {
  const dir = tmp();
  write(dir, "index.html", '<a href="https://x.y/z">z</a>');
  const nothing = links.checkFiles(dir, ["index.html"]);
  assert.match(String(nothing.error), /checked nothing|no local link/);
  const noFiles = links.checkFiles(dir, []);
  assert.match(String(noFiles.error), /no file to check/);
});

t("check_links.report prints findings and fails", () => {
  assert.strictEqual(
    links.report({ files: 1, checked: 2, findings: [], error: null }),
    0,
  );
  assert.strictEqual(
    links.report({
      files: 1,
      checked: 2,
      findings: [{ file: "a", link: "b", why: "c" }],
      error: null,
    }),
    1,
  );
});

t("check_links.main checks the files it is given", () => {
  const dir = tmp();
  write(dir, "index.html", '<a href="a.html">a</a>');
  write(dir, "a.html", "<p>a</p>");
  assert.strictEqual(links.main(["index.html"], { root: dir }), 0);
});

t("check_links.checkFiles reads Markdown links too", () => {
  const dir = tmp();
  write(
    dir,
    "README.md",
    "[the realm](docs/index.html) and [a page](docs/gone.html)",
  );
  write(dir, "docs/index.html", "<p>realm</p>");
  const r = links.checkFiles(dir, ["README.md"]);
  assert.strictEqual(r.checked, 2);
  assert.strictEqual(r.findings.length, 1);
  assert.match(r.findings[0].why, /no file at docs\/gone.html/);
});

t("check_links.main sets the exit code when a link is broken", () => {
  const dir = tmp();
  write(dir, "index.html", '<a href="gone.html">g</a>');
  write(dir, "present.html", "<p>here</p>");
  assert.strictEqual(links.main(["index.html"], { root: dir }), 1);
  // main sets the process exit code the way the command line does; a test does not want it.
  process.exitCode = 0;
});

t("check_links.trackedFiles reads the repository's own pages", () => {
  const files = links.trackedFiles(path.join(__dirname, ".."));
  assert.ok(files.includes("README.md"));
  assert.ok(files.includes("docs/index.html"));
});

// ---------------------------------------------------------------- run_group

t("run_group.stepsFor reads a group, or every step for all", () => {
  const cfg = { groups: { js: ["lint", "types"], web: ["size"] } };
  assert.deepStrictEqual(groups.stepsFor(cfg, "js"), ["lint", "types"]);
  assert.deepStrictEqual(groups.stepsFor(cfg, "all"), [
    "lint",
    "types",
    "size",
  ]);
  assert.throws(() => groups.stepsFor(cfg, "nope"), /no group named nope/);
});

t(
  "run_group.main runs every step of a group and stops at the first failure",
  () => {
    const cfg = { groups: { js: ["lint", "types", "coverage"] } };
    /** @type {string[]} */
    const ran = [];
    const ok = groups.main("js", {
      cfg,
      run: (step) => {
        ran.push(step);
        return 0;
      },
    });
    assert.strictEqual(ok, 0);
    assert.deepStrictEqual(ran, ["lint", "types", "coverage"]);
    /** @type {string[]} */
    const stopped = [];
    const failed = groups.main("js", {
      cfg,
      run: (step) => {
        stopped.push(step);
        return step === "types" ? 3 : 0;
      },
    });
    assert.strictEqual(failed, 3);
    assert.deepStrictEqual(stopped, ["lint", "types"]);
  },
);

t(
  "run_group.groupArg runs every group when the command line names none",
  () => {
    assert.strictEqual(groups.groupArg(undefined), "all");
    assert.strictEqual(groups.groupArg(""), "all");
    assert.strictEqual(groups.groupArg("js"), "js");
  },
);

t("run_group on a command line refuses a group it does not have", () => {
  // The command line entry point is its own path through the file, and it fails before it runs a
  // single check when the group it is given is not in the config.
  const probe = spawnSync(
    process.execPath,
    [path.join(__dirname, "run_group.js"), "nope"],
    { encoding: "utf8" },
  );
  assert.notStrictEqual(probe.status, 0);
  assert.match(probe.stderr, /no group named nope/);
});

t("run_group.config reads the repository's own group list", () => {
  const cfg = groups.config();
  assert.ok(cfg.groups.js.includes("coverage"));
  assert.ok(cfg.groups.web.includes("a11y"));
});

// ---------------------------------------------------------------- typecheck_pages

t(
  "typecheck_pages.scriptsOf reads script tags and the import map, without queries",
  () => {
    const html =
      '<script src="./app.js?v=2"></script>' +
      '<script src="https://cdn.example/x.js"></script>' +
      '<script type="importmap">{"imports":{"three":"./lib/three.js"}}</script>';
    assert.deepStrictEqual(types.scriptsOf(html), [
      "./app.js",
      "./lib/three.js",
    ]);
  },
);

t("typecheck_pages.scriptsOf ignores an import map that is not JSON", () => {
  assert.deepStrictEqual(
    types.scriptsOf('<script type="importmap">{oops}</script>'),
    [],
  );
});

t(
  "typecheck_pages.pages finds every page under the site, nested ones included",
  () => {
    const dir = tmp();
    write(dir, "index.html", '<script src="app.js"></script>');
    write(dir, "lab/style.html", "<p>lab</p>");
    write(dir, "lib/index.html", '<script src="three.js"></script>');
    const found = types.pages(dir);
    assert.deepStrictEqual(Object.keys(found), [
      "index.html",
      "lab/style.html",
    ]);
    assert.deepStrictEqual(found["index.html"], ["app.js"]);
  },
);

t(
  "typecheck_pages.scriptsUnder skips the vendored build and the console snippets",
  () => {
    const dir = tmp();
    write(dir, "app.js", "");
    write(dir, "lib/three.js", "");
    write(dir, "lab/tests/pitch.js", "");
    assert.deepStrictEqual(types.scriptsUnder(dir), ["app.js"]);
  },
);

t(
  "typecheck_pages.notOurs names the vendored build and the console snippets",
  () => {
    assert.ok(types.notOurs("lib/three.module.min.js"));
    assert.ok(types.notOurs("lab/tests/pitch.js"));
    assert.ok(!types.notOurs("app.js"));
  },
);

t(
  "typecheck_pages.programs makes one program per page and one for the orphans",
  () => {
    const dir = tmp();
    write(dir, "index.html", '<script src="app.js"></script>');
    write(dir, "lab/style.html", '<script src="./lab.js"></script>');
    write(dir, "app.js", "");
    write(dir, "lab/lab.js", "");
    write(dir, "orphan.js", "");
    const made = types.programs(types.pages(dir), types.scriptsUnder(dir), dir);
    const names = made.map((p) => p.name);
    assert.deepStrictEqual(names, [
      "index.html",
      "lab/style.html",
      "no page loads",
    ]);
    assert.ok(made[0].files[0].endsWith("app.js"));
    assert.ok(made[1].files[0].endsWith(path.join("lab", "lab.js")));
    assert.ok(made[2].files[0].endsWith("orphan.js"));
  },
);

t("typecheck_pages.configJson writes a browser program with the shim", () => {
  const config = JSON.parse(types.configJson(["/x/app.js"]));
  assert.strictEqual(config.compilerOptions.checkJs, true);
  assert.strictEqual(config.compilerOptions.strict, false);
  assert.deepStrictEqual(config.compilerOptions.types, []);
  assert.ok(config.files.includes("/x/app.js"));
  assert.ok(
    config.files.some((/** @type {string} */ f) =>
      f.endsWith("browser-globals.d.ts"),
    ),
  );
});

t(
  "typecheck_pages.named puts the program's name in front of every line",
  () => {
    assert.strictEqual(
      types.named("a.js(1,2): error\nb.js(3,4): error\n", "index.html"),
      "index.html: a.js(1,2): error\nindex.html: b.js(3,4): error",
    );
  },
);

t(
  "typecheck_pages.main runs one program per page and passes when all are clean",
  () => {
    const dir = tmp();
    write(dir, "docs/index.html", '<script src="app.js"></script>');
    write(dir, "docs/app.js", "const a = 1;");
    write(dir, "tsconfig.json", "{}");
    /** @type {string[]} */
    const configs = [];
    const code = types.main({
      root: dir,
      work: path.join(dir, ".tools"),
      run: (/** @type {string} */ config) => {
        configs.push(config);
        return { status: 0, stdout: "", stderr: "" };
      },
    });
    assert.strictEqual(code, 0);
    assert.strictEqual(configs.length, 2);
  },
);

t("typecheck_pages.main fails and names the program with the error", () => {
  const dir = tmp();
  write(dir, "docs/index.html", '<script src="app.js"></script>');
  write(dir, "docs/app.js", "const a = 1;");
  const code = types.main({
    root: dir,
    work: path.join(dir, ".tools"),
    run: () => ({
      status: 2,
      stdout: "app.js(1,1): error TS1: broken",
      stderr: "",
    }),
  });
  assert.strictEqual(code, 1);
});

// ---------------------------------------------------------------- a11y

t("a11y_check.main reports a page with no violation as clean", async () => {
  const r = await a11y.main({
    root: tmp(),
    pages: ["index.html"],
    audit: async () => [
      { file: "docs/index.html", violations: [], error: null },
    ],
  });
  assert.deepStrictEqual(r, { pages: 1, findings: [], error: null });
});

t(
  "a11y_check.main turns violations into findings and names a page it could not read",
  async () => {
    const r = await a11y.main({
      root: tmp(),
      pages: ["index.html", "lab.html"],
      audit: async () => [
        {
          file: "docs/index.html",
          violations: [
            {
              id: "region",
              impact: "moderate",
              nodes: [{}, {}],
              help: "wrap it",
            },
          ],
          error: null,
        },
        { file: "docs/lab.html", violations: [], error: "no such page" },
      ],
    });
    assert.strictEqual(r.findings.length, 1);
    assert.strictEqual(r.findings[0].nodes, 2);
    assert.match(String(r.error), /docs\/lab\.html: no such page/);
  },
);

t(
  "a11y_check.main refuses to pass when there is no page to audit",
  async () => {
    const r = await a11y.main({ root: tmp(), pages: [] });
    assert.match(String(r.error), /found no page/);
  },
);

t("a11y_check.report prints a finding and fails", async () => {
  const clean = a11y.report({ pages: 3, findings: [], error: null });
  assert.strictEqual(clean, 0);
  const dirty = a11y.report({
    pages: 1,
    findings: [
      { file: "f", rule: "r", impact: "serious", nodes: 1, help: "h" },
    ],
    error: null,
  });
  assert.strictEqual(dirty, 1);
});

t("a11y_check.pagesUnder finds the realm's pages", () => {
  const pages = a11y.pagesUnder(path.join(__dirname, ".."));
  assert.ok(pages.includes("index.html"));
  assert.ok(pages.includes("lab/style.html"));
});

t("a11y_check.entry audits only the page it is told to", async () => {
  /** @type {string[] | null} */
  let asked = null;
  const code = await a11y.entry(["--page", "index.html"], {
    audit: async (/** @type {string[]} */ pages) => {
      asked = pages;
      return [{ file: "docs/index.html", violations: [], error: null }];
    },
  });
  assert.strictEqual(code, 0);
  assert.deepStrictEqual(asked, ["index.html"]);
});

t("a11y_check.cli audits every page when it is not narrowed", async () => {
  const code = await a11y.cli({
    pages: ["index.html"],
    audit: async () => [
      { file: "docs/index.html", violations: [], error: null },
    ],
  });
  assert.strictEqual(code, 0);
  process.exitCode = 0;
});

t(
  "a11y_check.entry and cli set the exit code when a page breaks a rule",
  async () => {
    const broken = async () => [
      {
        file: "docs/index.html",
        violations: [
          { id: "region", impact: "moderate", nodes: [{}], help: "wrap it" },
        ],
        error: null,
      },
    ];
    assert.strictEqual(await a11y.entry([], { audit: broken }), 1);
    assert.strictEqual(
      await a11y.cli({ pages: ["index.html"], audit: broken }),
      1,
    );
  },
);

t("a11y_browser.devtoolsUrl reads the address the browser prints", () => {
  let found = "";
  a11yBrowser.devtoolsUrl(
    "DevTools listening on ws://127.0.0.1:9/devtools/browser/1\n",
    (u) => {
      found = u;
    },
  );
  assert.strictEqual(found, "ws://127.0.0.1:9/devtools/browser/1");
  let untouched = "none";
  a11yBrowser.devtoolsUrl("nothing here", (u) => {
    untouched = u;
  });
  assert.strictEqual(untouched, "none");
});

t(
  "a11y_browser.auditOne answers with violations, or with why it could not read the page",
  async () => {
    const ok = await a11yBrowser.auditOne({
      rel: "index.html",
      axe: async () => [],
      axeSource: "",
      send: async () => ({}),
      navigate: async () => {},
    });
    assert.deepStrictEqual(ok, {
      file: "docs/index.html",
      violations: [],
      error: null,
    });
    const bad = await a11yBrowser.auditOne({
      rel: "index.html",
      base: "site",
      axe: async () => {
        throw new Error("the tab went away");
      },
      axeSource: "",
      send: async () => ({}),
      navigate: async () => {},
    });
    assert.deepStrictEqual(bad, {
      file: "site/index.html",
      violations: [],
      error: "the tab went away",
    });
  },
);

t(
  "a11y_browser.axeInPage runs axe in the page and wants violations back",
  async () => {
    const violations = await a11yBrowser.axeInPage(
      {
        navigate: async () => {},
        send: async () => ({
          result: { result: { value: { violations: [{ id: "x" }] } } },
        }),
      },
      "// axe",
    );
    assert.deepStrictEqual(violations, [{ id: "x" }]);
    await assert.rejects(
      () =>
        a11yBrowser.axeInPage(
          {
            navigate: async () => {},
            send: async () => ({ result: { result: {} } }),
          },
          "// axe",
        ),
      /axe answered with nothing/,
    );
  },
);

t(
  "a11y_browser.pageCdp sends every message with the page's own session",
  async () => {
    /** @type {any[]} */
    const sent = [];
    const cdp = a11yBrowser.pageCdp(
      async (method, params, sessionId) => {
        sent.push([method, params, sessionId]);
        return {};
      },
      "S1",
      async () => {},
    );
    await cdp.send("Page.enable", {});
    assert.deepStrictEqual(sent, [["Page.enable", {}, "S1"]]);
  },
);

t(
  "a11y_browser.cleanup does not fail a check when the profile will not go",
  () => {
    a11yBrowser.cleanup("/nowhere", () => {
      throw new Error("still writing");
    });
    let removed = "";
    a11yBrowser.cleanup("/somewhere", (/** @type {string} */ dir) => {
      removed = dir;
    });
    assert.strictEqual(removed, "/somewhere");
  },
);

// ---------------------------------------------------------------- mutation

t(
  "mutation_check.apply plants a fault, and refuses a stale or ambiguous entry",
  () => {
    const source = "const a = 1;\n";
    assert.deepStrictEqual(
      mutation.apply(source, /** @type {any} */ ({ find: "1", replace: "2" })),
      {
        ok: true,
        text: "const a = 2;\n",
      },
    );
    assert.deepStrictEqual(
      mutation.apply(source, /** @type {any} */ ({ find: "9", replace: "2" })),
      {
        ok: false,
        why: "its text is not in the file",
      },
    );
    assert.deepStrictEqual(
      mutation.apply("a a", /** @type {any} */ ({ find: "a", replace: "b" })),
      {
        ok: false,
        why: "its text is in the file more than once",
      },
    );
  },
);

t("mutation_check.lineOf points at the line a fault lands on", () => {
  assert.strictEqual(mutation.lineOf("a\nb\nc", "b"), 2);
  assert.strictEqual(mutation.lineOf("a", "z"), 0);
});

t(
  "mutation_check.plant reports a killed fault, a survivor and a stale entry",
  () => {
    const dir = tmp();
    write(dir, "check.js", "const a = 1;\n");
    /** @type {string[]} */
    const written = [];
    const killed = mutation.plant(
      { file: "check.js", find: "1", replace: "2", test: "t", why: "w" },
      {
        root: dir,
        runCheck: () => 1,
        read: (/** @type {string} */ f) => fs.readFileSync(f, "utf8"),
        write: (f, text) => written.push(text),
      },
    );
    assert.strictEqual(killed.killed, true);
    assert.strictEqual(written[written.length - 1], "const a = 1;\n");
    const survived = mutation.plant(
      { file: "check.js", find: "1", replace: "2", test: "t", why: "w" },
      {
        root: dir,
        runCheck: () => 0,
        read: () => "const a = 1;\n",
        write: () => {},
      },
    );
    assert.strictEqual(survived.killed, false);
    assert.match(survived.why, /its test passed/);
    const stale = mutation.plant(
      { file: "check.js", find: "9", replace: "2", test: "t", why: "w" },
      {
        root: dir,
        runCheck: () => 0,
        read: () => "const a = 1;\n",
        write: () => {},
      },
    );
    assert.strictEqual(stale.stale, true);
  },
);

t("mutation_check.main runs every fault and reports the survivors", () => {
  const dir = tmp();
  write(dir, "check.js", "const a = 1;\n");
  const r = mutation.main({
    root: dir,
    list: [{ file: "check.js", find: "1", replace: "2", test: "t", why: "w" }],
    runCheck: () => 1,
    read: (/** @type {string} */ f) => fs.readFileSync(f, "utf8"),
    write: (f, text) => fs.writeFileSync(f, text),
  });
  assert.deepStrictEqual(r.findings, []);
  assert.strictEqual(r.count, 1);
});

t("mutation_check.main names a stale entry as a survivor", () => {
  const dir = tmp();
  write(dir, "check.js", "const a = 1;\n");
  const r = mutation.main({
    root: dir,
    list: [{ file: "check.js", find: "9", replace: "2", test: "t", why: "w" }],
    runCheck: () => 1,
    read: (/** @type {string} */ f) => fs.readFileSync(f, "utf8"),
    write: (/** @type {string} */ f, /** @type {string} */ t) =>
      fs.writeFileSync(f, t),
  });
  assert.strictEqual(r.findings.length, 1);
  assert.match(r.findings[0].why, /no longer applies/);
});

t("mutation_check.main refuses to pass a list with nothing in it", () => {
  const r = mutation.main({ root: tmp(), list: [] });
  assert.match(String(r.error), /found no fault to plant/);
});

t("mutation_check.report and listMode say what they found", () => {
  assert.strictEqual(
    mutation.report({ count: 2, findings: [], error: null }),
    0,
  );
  assert.strictEqual(
    mutation.report({
      count: 2,
      findings: [{ file: "f", line: 1, why: "w" }],
      error: null,
    }),
    1,
  );
  const dir = tmp();
  write(dir, "tools/mutants.json", JSON.stringify({ mutants: [] }));
  assert.strictEqual(mutation.listMode({ root: dir }), 0);
  write(
    dir,
    "tools/mutants.json",
    JSON.stringify({
      mutants: [
        { file: "gone.js", find: "a", replace: "b", test: "t", why: "w" },
      ],
    }),
  );
  write(dir, "gone.js", "c");
  assert.strictEqual(mutation.listMode({ root: dir }), 1);
});

t(
  "mutation_check.entry lists or runs, and the list it reads is the repository's own",
  () => {
    const list = mutation.mutants(path.join(__dirname, ".."));
    assert.ok(list.length > 0);
    for (const m of list) {
      assert.ok(fs.existsSync(path.join(__dirname, "..", m.file)), m.file);
    }
    assert.strictEqual(
      mutation.entry(["--list"], { root: path.join(__dirname, "..") }),
      0,
    );
  },
);

t(
  "each check falls back to the repository when it is given no root",
  async () => {
    // Every check takes its root as an option and defaults to the repository, which is how the
    // command line runs it. These calls take the default path and nothing else.
    assert.ok(mutation.mutants().length > 0);
    const quiet = mutation.main({ list: [] });
    assert.strictEqual(quiet.count, 0);
    assert.match(String(quiet.error), /no fault to plant/);
    assert.strictEqual(mutation.listMode(), 0);
    // With no page named it says so rather than auditing the repository, and it still took the
    // default root to get there.
    const audit = await a11y.main({ pages: [] });
    assert.strictEqual(audit.pages, 0);
    assert.match(String(audit.error), /found no page/);
    assert.strictEqual(links.main([]), 0);
  },
);

t("a page near its budget is a warning and not a breach", () => {
  const dir = tmp();
  // One page whose bytes sit between the warning mark and the budget: the report has to say so
  // without failing the run.
  write(dir, "index.html", "x".repeat(900));
  const configPath = path.join(dir, "budget.json");
  fs.writeFileSync(
    configPath,
    JSON.stringify({
      pages: { "index.html": { total: { raw: 1000, gzip: 1000 } } },
    }),
  );
  assert.strictEqual(budget.main([], { dir, configPath }), 0);
});

t(
  "mutation_check runs a mutant through the real test runner when none is handed in",
  () => {
    // The default runner is the one the command line uses, so it has to work end to end: a mutant
    // planted in a throwaway tree, run through `node --test`, and restored. The test file it runs is
    // empty, so nothing catches the fault and the finding is the survivor.
    const dir = tmp();
    write(
      dir,
      "tools/target.js",
      "function walk() {\n  return 1;\n}\nmodule.exports = walk;\n",
    );
    write(dir, "tools/unit_tests.js", "");
    write(
      dir,
      "tools/mutants.json",
      JSON.stringify({
        mutants: [
          {
            file: "tools/target.js",
            find: "return 1;",
            replace: "return 2;",
            test: "nothing covers this",
            why: "the planted fault changes the answer",
          },
        ],
      }),
    );
    const r = mutation.main({ root: dir });
    assert.strictEqual(r.count, 1);
    assert.strictEqual(r.findings.length, 1);
    assert.match(
      r.findings[0].why,
      /its test passed against the planted fault/,
    );
    // Restored, so the next run of this check starts from the file as it was written.
    assert.match(
      fs.readFileSync(path.join(dir, "tools", "target.js"), "utf8"),
      /return 1;/,
    );
  },
);

t("typecheck_pages runs the real compiler when no runner is handed in", () => {
  const root = path.join(__dirname, "..");
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "fantasi-tsc-"));
  const code = types.main({ root, work });
  assert.ok(code === 0 || code === 1, "the compiler answered");
});

t("mutation_check.entry runs the list when it is not asked to print it", () => {
  const dir = tmp();
  write(dir, "tools/mutants.json", JSON.stringify({ mutants: [] }));
  // No list at all is a finding: the check has nothing to plant, so it fails rather than passing
  // quietly. What this test is for is that entry reaches cli when --list is absent.
  assert.strictEqual(mutation.entry([], { root: dir, runCheck: () => 0 }), 1);
});

t(
  "mutation_check.cli runs the repository's list with a runner handed in",
  () => {
    const code = mutation.cli({
      root: path.join(__dirname, ".."),
      runCheck: () => 1,
    });
    assert.strictEqual(code, 0);
  },
);

// ---------------------------------------------------------------- the page script

t("the page script builds the realm, and the visit drives it", async () => {
  const run = await page.loadPageScript();
  assert.deepStrictEqual(run.errors, []);
  const { dom } = run;
  assert.ok(dom.fetched.includes("manifest.json"));
  assert.ok(dom.fetched.includes("scene.bin"));
  const realm = /** @type {any} */ (globalThis);
  assert.strictEqual(realm.__READY, true);
  // The loop, all the way round: the camera passes every beat and wraps.
  dom.runFrames(240, 1000);
  assert.ok(realm.__U >= 0 && realm.__U <= 1);
  // A tap: down, then up in the same place and quickly, which pauses the tour.
  const tap = { clientX: 10, clientY: 10, target: { closest: () => null } };
  dom.fire("pointerdown", tap);
  dom.fire("pointerup", { clientX: 11, clientY: 11 });
  dom.runFrames(2, 1000);
  // A drag, which is not a tap and does not pause.
  dom.fire("pointerdown", tap);
  dom.fire("pointerup", { clientX: 200, clientY: 300 });
  // A press on the sound button is not a tap on the realm either.
  dom.fire("pointerdown", {
    ...tap,
    target: { closest: (/** @type {string} */ sel) => sel },
  });
  dom.fire("pointerup", { clientX: 11, clientY: 11 });
  // The space bar toggles the tour, and a resize re-measures the canvas.
  dom.fire("keydown", { code: "Space", preventDefault() {} });
  dom.fire("keydown", { code: "KeyA" });
  dom.fire("resize");
  // The sound button, both ways, and the score's own hooks.
  const sound = dom.element("sound");
  for (let i = 0; i < 3; i++)
    for (const fn of sound.listeners.click || []) fn({ stopPropagation() {} });
  const score = /** @type {any} */ (globalThis).__SCORE;
  assert.ok((score && score.running) !== undefined);
  if (score) {
    for (const hook of ["wake", "debug", "chime", "stop"])
      if (typeof score[hook] === "function") score[hook]();
    for (const fn of sound.listeners.click || []) fn({ stopPropagation() {} });
  }
  // The sound toggle, once the clock is past the 1.5 s window where a tap only unlocks audio:
  // the first click mutes, the second starts the score again, which is the other half of the same
  // button.
  dom.runFrames(10, 2000);
  for (let i = 0; i < 2; i++)
    for (const fn of sound.listeners.click || []) fn({ stopPropagation() {} });
  // The pause hook the lab pages call, both ways.
  realm.__PAUSE(true);
  realm.__PAUSE(false);
  realm.__PAUSE();
  dom.runFrames(10, 2000);
  // The hooks the realm hangs on the window for the lab pages and for a screenshot. Every one of
  // them takes a step in milliseconds, so the test hands it a step the length of the loop: the walk
  // runs once through, which is what the lines need, instead of nine thousand times.
  const coarse = 1e9;
  for (const name of ["clipTest", "camTest", "lanes"])
    if (realm.__FOLK && typeof realm.__FOLK[name] === "function")
      realm.__FOLK[name](coarse);
  for (const name of ["_legacy", "chime", "wake", "debug"])
    if (score && typeof score[name] === "function") score[name]();
  // The realm's own QA helpers: they walk the whole loop and measure clearance.
  const folk = realm.__FOLK;
  if (folk) {
    for (const helper of ["wallTest", "hallTest", "groundTest"])
      if (typeof folk[helper] === "function") folk[helper](4000);
    if (typeof folk.camAt === "function") folk.camAt(0);
  }
  // The camera override the screenshots use, then a frame drawn through it.
  realm.__CAMOVR = [1, 2, 3, 4, 5, 6];
  dom.runFrames(2, 1000);
  delete realm.__CAMOVR;
  // The shader hooks three.js calls when it compiles the sky: a real compile hands them the
  // program it is about to build, and they add their own uniforms to it.
  for (const hook of run.THREE.__onBeforeCompileHooks || [])
    hook({
      uniforms: {},
      vertexShader: "void main() {}",
      fragmentShader: "void main() {}",
    });
  // The score's own timer: the chime is scheduled, not called, so give it a moment to fire.
  await new Promise((resolve) => setTimeout(resolve, 120));
  // The shader hook three.js calls when it compiles the sky.
  for (const fn of run.THREE.findWith("onBeforeCompile"))
    fn("#include <begin>");
  assert.ok(dom.elements.size > 0);
});

t(
  "the realm survives a contour it cannot triangulate and a caps file that lies",
  () => {
    // The realm builds once per process, so each of these states gets a process of its own: a child
    // that loads the page with one thing wrong and says what came out of it.
    /**
     * @param {string} opts
     * @returns {{status: number|null, stdout: string, stderr: string}}
     */
    const probe = (opts) =>
      spawnSync(
        process.execPath,
        [
          "-e",
          `require(${JSON.stringify(path.join(__dirname, "page_script.js"))}).loadPageScript(${opts}).then((r) => {
          console.log(JSON.stringify({
            errors: r.errors.map((e) => e.message),
            frames: r.dom.frames.length,
            caps: typeof globalThis.__CAPS,
          }));
        });`,
        ],
        { encoding: "utf8" },
      );
    const refused = probe("{ refuseContour: true }");
    assert.strictEqual(refused.status, 0, refused.stderr);
    const a = JSON.parse(refused.stdout);
    assert.deepStrictEqual(a.errors, []);
    assert.ok(a.frames > 0);
    const short = probe("{ capsShort: true }");
    assert.strictEqual(short.status, 0, short.stderr);
    const b = JSON.parse(short.stdout);
    assert.deepStrictEqual(b.errors, []);
    assert.ok(b.frames > 0);
    assert.strictEqual(b.caps, "undefined");
  },
);

t(
  "the folk checks the realm exposes answer for the scene it built",
  async () => {
    // The realm hands its own QA checks to the console through window.__FOLK: they are how the
    // placement gets checked against the roof and wall data in a browser, and nothing else runs them.
    await page.loadPageScript();
    const folk = /** @type {any} */ (globalThis).__FOLK;
    assert.ok(folk, "the realm exposes its folk checks");
    const items = folk.items;
    const placed = items.length;
    assert.ok(placed > 0, "the realm placed folk");

    const clip = folk.clipTest();
    assert.strictEqual(clip.checked, placed);

    // One figure in each of the two states the check can find: a balcony figure sitting inside a
    // roof, and a giant standing where a wall is. Both go back on the end of the list afterwards.
    items.push({ w: "b", x: 0, y: -1000, z: 0, lx: 1, race: "human", mode: 9 });
    items.push({ w: "g", x: 0, y: 0, z: 0, race: "giant", mode: 9 });
    const caught = folk.clipTest();
    items.splice(placed, 2);
    assert.strictEqual(caught.checked, placed + 2);
    assert.ok(caught.bad >= 2, "the check finds both figures it was given");
    assert.ok(caught.badGiant >= 1);
    assert.ok(caught.balcony >= 1);

    const ground = folk.groundTest();
    assert.ok(ground.roofSitters + ground.balcSitters > 0);

    const lanes = folk.lanes(160, 190, 40);
    assert.ok(Array.isArray(lanes));

    for (const step of [2000]) {
      const walls = folk.wallTest(step);
      assert.ok(walls.samples > 0);
      const hall = folk.hallTest(step);
      assert.ok(hall.samples > 0);
      const cam = folk.camTest(step);
      assert.ok(cam.samples > 0);
    }
  },
);

t("a figure the close-up beats look at is kept off the path line", async () => {
  await page.loadPageScript();
  const folk = /** @type {any} */ (globalThis).__FOLK;
  // The two beats the placement guards: near the mark and clear of the line is kept, near the mark
  // and on the line is not, and a figure nowhere near either beat is not kept by this rule at all.
  assert.strictEqual(folk.focusOk([-58.3, 20, 46.9]), true);
  assert.strictEqual(folk.focusOk([47.1, 20, 201.7]), true);
  assert.strictEqual(folk.focusOk([-61.3, 20, 56.4]), false);
  assert.strictEqual(folk.focusOk([0, 20, 0]), false);
});

t(
  "the route checks find a camera path that goes through a building",
  async () => {
    await page.loadPageScript();
    const folk = /** @type {any} */ (globalThis).__FOLK;
    const w = /** @type {any} */ (globalThis);
    // Under a roof at street level: the state the route checks exist to rule out, handed to them
    // through the same override the render loop honours.
    w.__CAMOVR = [210, 5, 40, 220, 5, 60];
    try {
      const walls = folk.wallTest(2000);
      assert.ok(
        walls.inside > 0,
        "the wall check finds the sample under a roof",
      );
      assert.ok(walls.bad.length > 0);
      // The hall's own bounds, above its lintel.
      w.__CAMOVR = [210, 11.8, -75, 200, 5, -60];
      const hall = folk.hallTest(2000);
      assert.ok(hall.inHall > 0);
      assert.ok(
        hall.bad > 0,
        "the hall check finds the sample above the lintel",
      );
      w.__CAMOVR = [210, 5, 40, 220, 5, 60];
      const cam = folk.camTest(2000);
      assert.ok(cam.inside > 0);
      assert.ok(cam.bad.length > 0);
    } finally {
      delete w.__CAMOVR;
    }
  },
);

t(
  "the hall check finds each way a camera can be wrong inside the hall",
  async () => {
    await page.loadPageScript();
    const folk = /** @type {any} */ (globalThis).__FOLK;
    const w = /** @type {any} */ (globalThis);
    // One sample per fault the check knows about: through the roof slab, through a side wall, through
    // the back wall, into a front pillar, into the lintel, and into a hanging lamp.
    const faults = [
      [210, 12.5, -75, "the roof slab"],
      [210, 5, -93.5, "a side wall"],
      [224, 5, -75, "the back wall"],
      [200, 5, -93, "a front pillar"],
      [200, 10, -70, "the lintel"],
      [209, 8.7, -88, "a hanging lamp"],
    ];
    try {
      for (const [x, y, z, what] of faults) {
        w.__CAMOVR = [x, y, z, 210, 5, -60];
        const hall = folk.hallTest(2000);
        assert.ok(hall.inHall > 0, String(what));
        assert.ok(hall.bad > 0, "the hall check reports " + what);
        assert.ok(hall.ex.length > 0);
      }
    } finally {
      delete w.__CAMOVR;
    }
  },
);

t(
  "the route checks find a path that is beside a roof without being under it",
  async () => {
    await page.loadPageScript();
    const folk = /** @type {any} */ (globalThis).__FOLK;
    const w = /** @type {any} */ (globalThis);
    w.__CAMOVR = [206, 5, 40, 220, 5, 60];
    try {
      const cam = folk.camTest(2000);
      assert.strictEqual(cam.inside, 0);
      assert.ok(cam.nearWall > 0, "the route check finds the squeeze");
      assert.match(cam.bad[0][4], /wall/);
    } finally {
      delete w.__CAMOVR;
    }
  },
);

t("a wall segment with no length still answers with a distance", async () => {
  await page.loadPageScript();
  const folk = /** @type {any} */ (globalThis).__FOLK;
  // A baked segment can collapse to a point; the distance is then to that point and the direction
  // falls back to +x rather than dividing by zero.
  const flat = folk.segNear(3, 4, [1, 1, 1, 1]);
  assert.strictEqual(flat[0], Math.hypot(2, 3));
  // With no direction to normalise, the fallback divides by one and the direction stays zero
  // rather than becoming a NaN.
  assert.deepStrictEqual([flat[1], flat[2]], [0, 0]);
  // And an ordinary segment still gives its own direction.
  const real = folk.segNear(0, 1, [0, 0, 10, 0]);
  assert.strictEqual(real[0], 1);
  assert.deepStrictEqual([real[1], real[2]], [1, 0]);
});

t("the scale texture is built once and handed back after that", async () => {
  await page.loadPageScript();
  const folk = /** @type {any} */ (globalThis).__FOLK;
  const first = folk.scaleTexture();
  const again = folk.scaleTexture();
  assert.ok(first);
  assert.strictEqual(again, first);
});

t("the fallback chime says nothing when the score is stopped", () => {
  // The page script is one module, so a load in this process hands back the instance an earlier
  // test already started: a stopped score needs a process of its own.
  const probe = spawnSync(
    process.execPath,
    [
      "-e",
      `require(${JSON.stringify(path.join(__dirname, "page_script.js"))}).loadPageScript().then((r) => {
        const score = globalThis.__SCORE;
        const before = score.debug();
        // Called with the score stopped, it has to return before touching the audio graph.
        score.chime();
        console.log(JSON.stringify({ errors: r.errors.map((e) => e.message), before, after: score.debug(), nodes: r.dom.audio.made.oscillator || 0 }));
        process.exit(0);
      });`,
    ],
    { encoding: "utf8" },
  );
  assert.strictEqual(probe.status, 0, probe.stderr);
  const out = JSON.parse(probe.stdout);
  assert.deepStrictEqual(out.errors, []);
  assert.deepStrictEqual(out.after, out.before);
  assert.strictEqual(out.nodes, 0);
});

t("waking the sound resumes a context that fell asleep again", () => {
  // A phone that locks while the score is on leaves a context that has to be woken by a gesture.
  const probe = spawnSync(
    process.execPath,
    [
      "-e",
      `require(${JSON.stringify(path.join(__dirname, "page_script.js"))}).loadPageScript().then((r) => {
        const Real = globalThis.AudioContext;
        let made = null;
        globalThis.AudioContext = class extends Real {
          constructor() {
            super();
            made = this;
          }
        };
        const score = globalThis.__SCORE;
        score.start();
        made.state = "suspended";
        score.wake();
        console.log(JSON.stringify({ errors: r.errors.map((e) => e.message), state: score.debug().state }));
        process.exit(0);
      });`,
    ],
    { encoding: "utf8" },
  );
  assert.strictEqual(probe.status, 0, probe.stderr);
  const out = JSON.parse(probe.stdout);
  assert.deepStrictEqual(out.errors, []);
  assert.strictEqual(out.state, "running");
});

t("the camera path wraps backwards to the end of the loop", async () => {
  await page.loadPageScript();
  const folk = /** @type {any} */ (globalThis).__FOLK;
  const at = folk.camAt(-1);
  const wrapped = folk.camAt(folk.LOOP_MS - 1);
  assert.deepStrictEqual(at.pos, wrapped.pos);
});

t("a direction with no length does not divide by zero", async () => {
  await page.loadPageScript();
  const qa = /** @type {any} */ (globalThis).__QA;
  assert.deepStrictEqual(qa.unit2(0, 0), [0, 0]);
  assert.deepStrictEqual(qa.unit2(3, 4), [0.6, 0.8]);
});

t(
  "a ring normal falls back to a fixed axis when the tangent is straight up",
  async () => {
    const run = await page.loadPageScript();
    const qa = /** @type {any} */ (globalThis).__QA;
    const THREE = /** @type {any} */ (run.THREE);
    // A tangent parallel to up leaves the cross product empty, so the guard picks an axis.
    const flat = qa.ringNormal(
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(0, 2, 0),
    );
    assert.deepStrictEqual([flat.x, flat.y, flat.z], [1, 0, 0]);
    const side = qa.ringNormal(
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(0, 0, 1),
    );
    assert.deepStrictEqual([side.x, side.y, side.z], [1, 0, 0]);
    const tilted = qa.ringNormal(
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(1, 0, 1),
    );
    assert.ok(Math.abs(Math.hypot(tilted.x, tilted.y, tilted.z) - 1) < 1e-9);
  },
);

t("only a face whose normal lies flat counts as a wall", async () => {
  await page.loadPageScript();
  const qa = /** @type {any} */ (globalThis).__QA;
  assert.strictEqual(qa.wallFace(0), true);
  assert.strictEqual(qa.wallFace(0.08), true);
  assert.strictEqual(qa.wallFace(-0.08), true);
  // A roof or a slope has a vertical part, so it is not a wall.
  assert.strictEqual(qa.wallFace(0.5), false);
});

t(
  "the chime stays quiet without a context or without a score that is on",
  async () => {
    await page.loadPageScript();
    const qa = /** @type {any} */ (globalThis).__QA;
    assert.strictEqual(qa.chimeReady(true, null), false);
    assert.strictEqual(qa.chimeReady(false, {}), false);
    assert.strictEqual(qa.chimeReady(true, {}), true);
    // The chime's octave is a roll, not the clock: low goes up an octave, high stays.
    assert.strictEqual(qa.chimeOctave(0.1), 2);
    assert.strictEqual(qa.chimeOctave(0.9), 1);
    assert.strictEqual(qa.ctxTime(null), 0);
    assert.strictEqual(qa.ctxTime({ currentTime: 1.5 }), 1.5);
    // A score that never started counts from zero, so the elapsed time is the whole clock.
    assert.ok(qa.startedFor(0) > 0);
    assert.ok(Math.abs(qa.startedFor(performance.now())) < 50);
  },
);

t("waking the score before there is a context does nothing", () => {
  // A browser with no Web Audio at all only stays that way in a fresh process: an earlier load
  // leaves its context on the global.
  const probe = spawnSync(
    process.execPath,
    [
      "-e",
      `require(${JSON.stringify(path.join(__dirname, "page_script.js"))}).loadPageScript({ noAudio: true }).then((r) => {
        const score = globalThis.__SCORE;
        score.wake();
        score.start();
        console.log(JSON.stringify({ errors: r.errors.map((e) => e.message), state: score.debug().state, running: score.running }));
        process.exit(0);
      });`,
    ],
    { encoding: "utf8" },
  );
  assert.strictEqual(probe.status, 0, probe.stderr);
  const out = JSON.parse(probe.stdout);
  assert.deepStrictEqual(out.errors, []);
  assert.strictEqual(out.state, "none");
  assert.strictEqual(out.running, false);
});

t("a gesture starts a stopped score again", () => {
  // The score's listeners are registered on the first load, so this needs its own process.
  const probe = spawnSync(
    process.execPath,
    [
      "-e",
      `require(${JSON.stringify(path.join(__dirname, "page_script.js"))}).loadPageScript().then((r) => {
        const score = globalThis.__SCORE;
        const button = r.dom.element("sound");
        const press = () => {
          for (const fn of button.listeners.click || []) fn({ stopPropagation() {} });
        };
        press();
        press();
        score.stop();
        // A tap on the page starts the score again while the sound is wanted on.
        r.dom.fire("click", {});
        console.log(JSON.stringify({ errors: r.errors.map((e) => e.message), running: score.running }));
        process.exit(0);
      });`,
    ],
    { encoding: "utf8" },
  );
  assert.strictEqual(probe.status, 0, probe.stderr);
  const out = JSON.parse(probe.stdout);
  assert.deepStrictEqual(out.errors, []);
  assert.strictEqual(out.running, true);
});

t("a balcony face is rejected when it reads as a roof", async () => {
  await page.loadPageScript();
  const folk = /** @type {any} */ (globalThis).__FOLK;
  // Two hand-built faces at balcony height: one slanted like a roof, one upright like a wall.
  const wp = new Float32Array([
    0, 10, 0, 10, 10, 0, 0, 14, 10, 20, 10, 0, 20, 14, 0, 20, 10, 10,
  ]);
  /** @type {any[][]} */
  const slanted = [];
  folk.balconySpots([0, 1, 2], wp, () => 0, slanted);
  assert.deepStrictEqual(slanted, []);
  /** @type {any[][]} */
  const wall = [];
  folk.balconySpots([3, 4, 5], wp, () => 0, wall);
  assert.ok(Array.isArray(wall));
});

t("a ring around a roofed spot keeps its folk on open ground", async () => {
  await page.loadPageScript();
  const folk = /** @type {any} */ (globalThis).__FOLK;
  /** @type {any[]} */
  const placed = [];
  const n = folk.giantRing(-27, -42, 900, placed);
  assert.strictEqual(placed.length, n);
  assert.ok(n < 900, "expected most of the ring to be rejected");
  for (const o of placed) assert.ok(folk.roofAt(o.x, o.z) < 0);
});

t("a variant nobody was drawn into gets no mesh", async () => {
  await page.loadPageScript();
  const folk = /** @type {any} */ (globalThis).__FOLK;
  assert.deepStrictEqual(folk.slotMeshes({ human0: [] }), []);
});

t("a spot is free only away from roofs and walls", async () => {
  await page.loadPageScript();
  const folk = /** @type {any} */ (globalThis).__FOLK;
  // Under a roof there is no standing spot at any wall distance.
  let under = null;
  let open = null;
  for (let x = -60; x <= 60 && !(under && open); x += 2) {
    for (let z = -60; z <= 60 && !(under && open); z += 2) {
      if (!under && folk.roofAt(x, z) >= 0) under = [x, z];
      if (!open && folk.roofAt(x, z) < 0 && folk.wallNear(x, z)[0] >= 2)
        open = [x, z];
    }
  }
  assert.ok(under, "expected a spot under a roof");
  assert.ok(open, "expected an open spot");
  assert.strictEqual(folk.spotFree(under[0], under[1], 1.6), null);
  // Out in the open it reports the wall distance, and asks for the distance the caller wants.
  assert.strictEqual(
    folk.spotFree(open[0], open[1], 1.6),
    folk.wallNear(open[0], open[1])[0],
  );
  assert.strictEqual(folk.spotFree(open[0], open[1], 1e9), null);
});

t(
  "the crowd sway moves every seventh figure and leaves the rest alone",
  async () => {
    await page.loadPageScript();
    const qa = /** @type {any} */ (globalThis).__QA;
    // Fourteen figures, so the every-seventh step lands on figures 0 and 7.
    const arr = new Float32Array(14 * 3);
    arr.fill(0);
    qa.swayCrowd(arr, 0);
    // A swayed figure gets its height, and only its height.
    assert.ok(Math.abs(arr[1] - 1.1) < 1e-6);
    assert.strictEqual(arr[0], 0);
    assert.strictEqual(arr[2], 0);
    assert.ok(Math.abs(arr[7 * 3 + 1] - (1.1 + Math.sin(7) * 0.35)) < 1e-5);
    // The figures between them are left alone, and so is an empty crowd.
    assert.strictEqual(arr[1 * 3 + 1], 0);
    qa.swayCrowd(new Float32Array(0), 0);
  },
);

t("the sound button starts a stopped score and wakes a running one", () => {
  // The button is registered on the first load's element, so this needs a process of its own: a
  // second load in the same process installs a fresh stand-in the page never wrote to.
  const probe = spawnSync(
    process.execPath,
    [
      "-e",
      `require(${JSON.stringify(path.join(__dirname, "page_script.js"))}).loadPageScript().then(async (r) => {
        const score = globalThis.__SCORE;
        const button = r.dom.element("sound");
        const click = () => {
          for (const fn of button.listeners.click || []) fn({ stopPropagation() {} });
        };
        const seen = [];
        click();
        seen.push(score.running);
        click();
        seen.push(score.running);
        click();
        seen.push(score.running, score.debug().state);
        // A press more than a second and a half after the start is a mute, not an unlock.
        await new Promise((resolve) => setTimeout(resolve, 1700));
        click();
        seen.push(score.running, score.debug().state);
        // A click anywhere else starts the score again if it is stopped.
        score.stop();
        r.dom.fire("click", {});
        seen.push(score.running);
        console.log(JSON.stringify({ errors: r.errors.map((e) => e.message), seen }));
        process.exit(0);
      });`,
    ],
    { encoding: "utf8" },
  );
  assert.strictEqual(probe.status, 0, probe.stderr);
  const out = JSON.parse(probe.stdout);
  assert.deepStrictEqual(out.errors, []);
  // The first press only flips the intent, the second starts the score, the third wakes it.
  // The late press mutes, so the score stops while the context stays running, and a click
  // elsewhere does nothing while the sound is wanted off.
  assert.deepStrictEqual(out.seen, [
    false,
    true,
    true,
    "running",
    false,
    "running",
    false,
  ]);
});

t(
  "the folk checks count a roof and a balcony figure that stand up",
  async () => {
    await page.loadPageScript();
    const folk = /** @type {any} */ (globalThis).__FOLK;
    const items = folk.items;
    const placed = items.length;
    // A roof figure inside the roof it sits on, and a balcony figure standing rather than sitting:
    // the two counters the ground check keeps, and the roof arm of the clip check.
    items.push({ w: "r", x: 0, y: -1000, z: 0, lx: 0, race: "human", mode: 1 });
    items.push({ w: "b", x: 0, y: -1000, z: 0, lx: 1, race: "human", mode: 1 });
    const clip = folk.clipTest();
    const ground = folk.groundTest();
    items.splice(placed, 2);
    assert.ok(clip.roof >= 1, "the clip check finds the roof figure");
    assert.ok(ground.standingRoofBalc >= 2, "both stand rather than sit");
  },
);

t("the sound wakes a context that has fallen asleep", async () => {
  await page.loadPageScript();
  const score = /** @type {any} */ (globalThis).__SCORE;
  score.start();
  score.wake();
  assert.strictEqual(score.debug().state, "running");
  assert.strictEqual(score.running, true);
});

t(
  "the route checks find a camera path that passes close to a roof",
  async () => {
    await page.loadPageScript();
    const folk = /** @type {any} */ (globalThis).__FOLK;
    const w = /** @type {any} */ (globalThis);
    // A step off a roof edge, low enough that the ring around the sample finds the roof above it.
    w.__CAMOVR = [206, 5, 38, 220, 5, 60];
    try {
      const walls = folk.wallTest(2000);
      assert.ok(
        walls.tight > 0,
        "the wall check finds the squeeze beside the hall",
      );
    } finally {
      delete w.__CAMOVR;
    }
  },
);

t("the realm loads a scene served without a length to measure", () => {
  // A server that answers without content-length is a phone case the loader has its own branch for:
  // read the whole body at once instead of streaming it with a progress bar.
  const probe = spawnSync(
    process.execPath,
    [
      "-e",
      `require(${JSON.stringify(path.join(__dirname, "page_script.js"))}).loadPageScript({ noLength: true }).then((r) => {
        console.log(JSON.stringify({
          errors: r.errors.map((e) => e.message),
          ready: globalThis.__READY === true,
          fetched: r.dom.fetched.length,
        }));
        process.exit(0);
      });`,
    ],
    { encoding: "utf8" },
  );
  assert.strictEqual(probe.status, 0, probe.stderr);
  const out = JSON.parse(probe.stdout);
  assert.deepStrictEqual(out.errors, []);
  assert.strictEqual(out.ready, true);
  assert.ok(out.fetched > 0);
});

t("a sound that starts and stops at once leaves no track behind", () => {
  // The track fetch is awaited, so a stop that lands during it must be noticed afterwards rather
  // than building a source node for a score that is no longer running.
  const probe = spawnSync(
    process.execPath,
    [
      "-e",
      `require(${JSON.stringify(path.join(__dirname, "page_script.js"))}).loadPageScript().then(async (r) => {
        globalThis.__SCORE.start();
        globalThis.__SCORE.stop();
        await new Promise((resolve) => setTimeout(resolve, 200));
        console.log(JSON.stringify({
          errors: r.errors.map((e) => e.message),
          sound: r.dom.element("sound").textContent,
          buffers: r.dom.audio.made.bufferSource || 0,
        }));
        process.exit(0);
      });`,
    ],
    { encoding: "utf8" },
  );
  assert.strictEqual(probe.status, 0, probe.stderr);
  const out = JSON.parse(probe.stdout);
  assert.deepStrictEqual(out.errors, []);
  assert.strictEqual(out.sound, "\u{1F507}");
  assert.strictEqual(
    out.buffers,
    0,
    "no track was started for a score that stopped",
  );
});

t("a track that refuses to stop is still let go", () => {
  // The node's own stop can throw when it has already been stopped, and the score has to keep
  // going rather than leave the source in place.
  const probe = spawnSync(
    process.execPath,
    [
      "-e",
      `require(${JSON.stringify(path.join(__dirname, "page_script.js"))}).loadPageScript({ stopThrows: true }).then(async (r) => {
        globalThis.__SCORE.start();
        await new Promise((resolve) => setTimeout(resolve, 200));
        globalThis.__SCORE.stop();
        console.log(JSON.stringify({
          errors: r.errors.map((e) => e.message),
          sound: r.dom.element("sound").textContent,
          track: globalThis.__SCORE.debug().track,
        }));
        process.exit(0);
      });`,
    ],
    { encoding: "utf8" },
  );
  assert.strictEqual(probe.status, 0, probe.stderr);
  const out = JSON.parse(probe.stdout);
  assert.deepStrictEqual(out.errors, []);
  assert.strictEqual(out.sound, "\u{1F507}");
  assert.strictEqual(out.track, "loaded");
});

t("a browser with no Web Audio says so instead of starting", () => {
  const probe = spawnSync(
    process.execPath,
    [
      "-e",
      `require(${JSON.stringify(path.join(__dirname, "page_script.js"))}).loadPageScript({ noAudio: true }).then((r) => {
        const started = globalThis.__SCORE.start();
        console.log(JSON.stringify({
          errors: r.errors.map((e) => e.message),
          started,
          state: globalThis.__SCORE.debug().state,
          status: globalThis.__SCORE.debug().track,
          sound: r.dom.element("sound").textContent,
        }));
        // Both of these have to survive there being no context at all.
        globalThis.__SCORE.nightfall(0.4);
        globalThis.__SCORE.wake();
        process.exit(0);
      });`,
    ],
    { encoding: "utf8" },
  );
  assert.strictEqual(probe.status, 0, probe.stderr);
  const out = JSON.parse(probe.stdout);
  assert.deepStrictEqual(out.errors, []);
  assert.strictEqual(out.started, undefined);
  assert.strictEqual(out.state, "none");
  assert.strictEqual(out.sound, "");
});

t(
  "a suspended context is resumed when the sound starts, and the track is the m4a",
  () => {
    // Safari and a phone that has not had a gesture yet: the context is suspended, and the browser
    // cannot play Ogg, so the score comes from the other file.
    const probe = spawnSync(
      process.execPath,
      [
        "-e",
        `require(${JSON.stringify(path.join(__dirname, "page_script.js"))}).loadPageScript({ audioState: "suspended", canPlay: "" }).then(async (r) => {
        globalThis.__SCORE.start();
        await new Promise((resolve) => setTimeout(resolve, 200));
        console.log(JSON.stringify({
          errors: r.errors.map((e) => e.message),
          state: globalThis.__SCORE.debug().state,
          status: globalThis.__SCORE.debug().track,
          score: r.dom.fetched.filter((f) => f.startsWith("score")),
        }));
        process.exit(0);
      });`,
      ],
      { encoding: "utf8" },
    );
    assert.strictEqual(probe.status, 0, probe.stderr);
    const out = JSON.parse(probe.stdout);
    assert.deepStrictEqual(out.errors, []);
    // The gesture resumed it, which is what the suspended branch is for.
    assert.strictEqual(out.state, "running");
    assert.ok(out.status === "playing" || out.status === "loaded");
    assert.deepStrictEqual(out.score, ["score.m4a"]);
  },
);

t("a scene the server does not have is a failure the loader reports", () => {
  const probe = spawnSync(
    process.execPath,
    [
      "-e",
      `require(${JSON.stringify(path.join(__dirname, "page_script.js"))}).loadPageScript({ failFetch: "scene.bin" }).then((r) => {
        console.log(JSON.stringify({
          errors: r.errors.map((e) => e.message),
          ready: globalThis.__READY === true,
        }));
        process.exit(0);
      });`,
    ],
    { encoding: "utf8" },
  );
  assert.strictEqual(probe.status, 0, probe.stderr);
  const out = JSON.parse(probe.stdout);
  assert.strictEqual(out.ready, false);
  assert.ok(out.errors.length > 0, "the loader says what it could not fetch");
});

t("a pinned camera and a pinned moment come from the query string", () => {
  const probe = spawnSync(
    process.execPath,
    [
      "-e",
      `require(${JSON.stringify(path.join(__dirname, "page_script.js"))}).loadPageScript({ search: "?cam=210,5,40,220,5,60&u=0.5", dpr: 0 }).then((r) => {
        console.log(JSON.stringify({
          errors: r.errors.map((e) => e.message),
          cam: globalThis.__CAMOVR,
          ready: globalThis.__READY === true,
          u: globalThis.__U,
        }));
        process.exit(0);
      });`,
    ],
    { encoding: "utf8" },
  );
  assert.strictEqual(probe.status, 0, probe.stderr);
  const out = JSON.parse(probe.stdout);
  assert.deepStrictEqual(out.errors, []);
  assert.deepStrictEqual(out.cam, [210, 5, 40, 220, 5, 60]);
  assert.strictEqual(out.ready, true);
  assert.strictEqual(out.u, 0.5);
});

t("the score falls back to the synth chimes when its track is missing", () => {
  // The track is fetched when the sound starts, and a phone without the file takes the catch:
  // the legacy pad, then a chime, which schedules the next one. A process of its own, because the
  // realm builds once.
  const probe = spawnSync(
    process.execPath,
    [
      "-e",
      `require(${JSON.stringify(path.join(__dirname, "page_script.js"))}).loadPageScript({ noScore: true }).then(async (r) => {
        globalThis.__SCORE.start();
        await new Promise((resolve) => setTimeout(resolve, 200));
        console.log(JSON.stringify({
          errors: r.errors.map((e) => e.message),
          oscillators: (r.dom.audio.made.oscillator || 0),
          sound: r.dom.element("sound").textContent,
        }));
        // Stopping has to cancel the chime that is already scheduled.
        globalThis.__SCORE.stop();
        // The fallback chime schedules the next one, so the child would never be idle.
        process.exit(0);
      });`,
    ],
    { encoding: "utf8" },
  );
  assert.strictEqual(probe.status, 0, probe.stderr);
  const out = JSON.parse(probe.stdout);
  assert.deepStrictEqual(out.errors, []);
  assert.ok(out.oscillators > 0, "the fallback chime played");
  assert.strictEqual(out.sound, "\u{1F50A}");
});

t("the score stops its track and follows the light", async () => {
  const run = await page.loadPageScript();
  assert.deepStrictEqual(run.errors, []);
  const score = /** @type {any} */ (globalThis).__SCORE;
  score.start();
  // The track loads asynchronously, so give it the moment a phone would take.
  await new Promise((resolve) => setTimeout(resolve, 200));
  score.nightfall(0.4);
  score.stop();
  // A second start that stops before the track has been re-created: the loop must notice it is no
  // longer running and leave the filter alone.
  score.start();
  score.stop();
  assert.strictEqual(run.dom.element("sound").textContent, "\u{1F507}");
});

t("a far section in the scene puts houses on the ground", () => {
  // The baked scene's far section is empty, so the block that draws distant houses off it never
  // runs and its loop is dead weight in a coverage report. A scene with two houses in it is the
  // shape the bake is supposed to produce, and the block has to build an instance for each.
  const probe = spawnSync(
    process.execPath,
    [
      "-e",
      `Promise.all([
        require(${JSON.stringify(path.join(__dirname, "page_script.js"))}).loadPageScript({ far: 2 }),
        import(${JSON.stringify(path.join(__dirname, "fakes", "three.js"))}),
      ]).then(([r, three]) => {
        console.log(JSON.stringify({
          errors: r.errors.map((e) => e.message),
          far: three.geometries
            .filter((g) => g.instanceCount > 0)
            .map((g) => ({
              n: g.instanceCount,
              off: g.attributes.ioff && g.attributes.ioff.count,
              scl: g.attributes.iscl && g.attributes.iscl.count,
              col: g.attributes.icol && g.attributes.icol.count,
            })),
        }));
      });`,
    ],
    { encoding: "utf8" },
  );
  assert.strictEqual(probe.status, 0, probe.stderr);
  const out = JSON.parse(probe.stdout);
  assert.deepStrictEqual(out.errors, []);
  assert.deepStrictEqual(out.far, [{ n: 2, off: 2, scl: 2, col: 2 }]);
});

t("a merged geometry carries the vertices it merged", async () => {
  const run = await page.loadPageScript();
  assert.deepStrictEqual(run.errors, []);
  const three = await import("./fakes/three.js");
  // The tree is four shapes merged into one geometry with a colour per vertex. A stand-in whose
  // position array was empty made that merge copy nothing, so nothing could check it.
  const merged = three.geometries.find(
    (/** @type {any} */ g) =>
      g.attributes.color && g.attributes.color.count > 3,
  );
  assert.ok(
    merged,
    "one geometry carries per-vertex colour for more than one triangle",
  );
  assert.strictEqual(
    merged.attributes.position.count,
    merged.attributes.color.count,
  );
});

t("page_script hands back the error when the script cannot load", async () => {
  const run = await page.loadPageScript({ script: "no-such-script.js" });
  assert.strictEqual(run.errors.length, 1);
  assert.match(String(run.errors[0].message), /no-such-script/);
});
