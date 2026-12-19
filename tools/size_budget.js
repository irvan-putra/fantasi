#!/usr/bin/env node
// Size budget at page level: what a phone actually downloads for each published page, raw and
// gzip, per file and as a total for the page. A page over its total fails the run; a page in the
// warn band prints a warning and passes, so growth is noticed before it is a breach.
//
// The pages measured are the ones in docs/, which is what Pages serves: there is no build step in
// this repository, so nothing is rendered first. What counts is every script and stylesheet the
// page names, including the import map's three.js, which is most of what a phone downloads before
// the scene data. The scene data itself (manifest.json, scene.bin) is not counted: it is one fixed
// 16 MB file that no edit to a page changes, and a budget on it would only be a budget on the
// realm's size.
// `--write` measures and writes today's numbers plus the headroom. Run: npm run size
const common = require("./check_common.js"),
  fs = require("fs"),
  path = require("path"),
  zlib = require("zlib");

const ROOT = path.join(__dirname, ".."),
  SITE = path.join(ROOT, "docs"),
  CONFIG = path.join(__dirname, "size_budget.json");

/** Directories no page lives in. */
const SKIP_DIRS = new Set(["lib", "node_modules"]);

/** @typedef {{ raw: number, gzip: number }} Sizes */
/** @typedef {{ total: Sizes, files: Record<string, Sizes> }} PageSizes */
/** @typedef {{ headroom_pct: number, warn_pct?: number, pages: Record<string, PageSizes> }} Config */

/**
 * The files a page loads: its scripts, its stylesheets and the import map's modules. A reference
 * that is not a plain relative path (an absolute URL, a CDN) is somebody else's bytes and is not
 * counted. A query string (`app.js?v=166u`) names the same file.
 * @param {string} html the page source
 * @returns {string[]} the file names, as the page writes them
 */
function assetsOf(html) {
  /** @type {string[]} */
  const names = [];
  const patterns = [
    /<script[^>]+src="([^"]+)"/g,
    /<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/g,
  ];
  for (const pattern of patterns)
    for (const match of html.matchAll(pattern))
      if (!/^[a-z]+:|^\//i.test(match[1])) names.push(match[1]);
  for (const target of common.importMapTargets(html))
    if (!/^[a-z]+:|^\//i.test(target)) names.push(target);
  return names;
}

/**
 * @param {string} dir
 * @param {string} name
 * @returns {Sizes}
 */
function sizeOf(dir, name) {
  const body = fs.readFileSync(path.join(dir, name.split("?")[0]));
  return { raw: body.length, gzip: zlib.gzipSync(body, { level: 9 }).length };
}

/**
 * @param {string} dir the site root
 * @param {string} page the page, relative to the site root
 * @returns {PageSizes}
 */
function measurePage(dir, page) {
  /** @type {Record<string, Sizes>} */
  const files = {};
  const html = fs.readFileSync(path.join(dir, page), "utf8");
  const base = path.posix.dirname(page);
  /** @param {string} name @returns {string} the same reference, from the site root, without the
   * cache-busting query the page may carry */
  const fromRoot = (name) => {
    const bare = name.split("?")[0];
    return base === "."
      ? bare
      : path.posix.normalize(path.posix.join(base, bare));
  };
  for (const name of new Set([page, ...assetsOf(html).map(fromRoot)]))
    files[name] = sizeOf(dir, name);
  const total = Object.values(files).reduce(
    (sum, size) => ({ raw: sum.raw + size.raw, gzip: sum.gzip + size.gzip }),
    { raw: 0, gzip: 0 },
  );
  return { total, files };
}

/**
 * Every page in the site, measured.
 * @param {string} dir
 * @returns {Record<string, PageSizes>}
 */
function measure(dir) {
  /** @type {Record<string, PageSizes>} */
  const pages = {};
  const found = common.walk(dir, {
    skip: SKIP_DIRS,
    accept: (name) => name.endsWith(".html"),
  });
  for (const name of found) pages[name] = measurePage(dir, name);
  return pages;
}

/**
 * @param {Record<string, PageSizes>} pages
 * @param {Config} config
 * @returns {{ problems: string[], warnings: string[] }}
 */
function check(pages, config) {
  /** @type {string[]} */
  const problems = [],
    /** @type {string[]} */
    warnings = [];
  const warn = config.warn_pct ?? 90;
  for (const [page, measured] of Object.entries(pages)) {
    const budget = config.pages[page];
    if (!budget) {
      problems.push(page + ": no budget (" + measured.total.raw + " bytes)");
      continue;
    }
    for (const kind of /** @type {const} */ (["raw", "gzip"])) {
      const used = measured.total[kind],
        allowed = budget.total[kind];
      const share = Math.round((used / allowed) * 100);
      if (used > allowed)
        problems.push(
          page + ": " + kind + " " + used + " is over its budget of " + allowed,
        );
      else if (share >= warn)
        warnings.push(page + ": " + kind + " at " + share + "% of its budget");
    }
  }
  for (const page of Object.keys(config.pages))
    if (!(page in pages)) problems.push(page + ": budgeted but not published");
  return { problems, warnings };
}

/**
 * @param {Record<string, PageSizes>} pages
 * @param {Config} config
 * @returns {Config}
 */
function write(pages, config) {
  /** @type {Record<string, PageSizes>} */
  const out = {};
  for (const [page, measured] of Object.entries(pages))
    out[page] = {
      total: {
        raw: Math.ceil(
          (measured.total.raw * (100 + config.headroom_pct)) / 100,
        ),
        gzip: Math.ceil(
          (measured.total.gzip * (100 + config.headroom_pct)) / 100,
        ),
      },
      files: measured.files,
    };
  return {
    headroom_pct: config.headroom_pct,
    warn_pct: config.warn_pct ?? 90,
    pages: out,
  };
}

/**
 * @param {Record<string, PageSizes>} pages
 * @returns {string}
 */
function report(pages) {
  const lines = [];
  for (const [page, measured] of Object.entries(pages)) {
    for (const [name, size] of Object.entries(measured.files))
      lines.push("  " + name + "  raw " + size.raw + "  gzip " + size.gzip);
    lines.push(
      page +
        "  total raw " +
        measured.total.raw +
        "  gzip " +
        measured.total.gzip,
    );
  }
  return lines.join("\n");
}

/**
 * @param {string[]} argv
 * @param {{dir?: string, configPath?: string}} [opts]
 * @returns {number}
 */
function main(argv, opts) {
  const o = Object.assign({ dir: SITE, configPath: CONFIG }, opts);
  const pages = measure(o.dir);
  const config = JSON.parse(fs.readFileSync(o.configPath, "utf8"));
  console.log(report(pages));
  if (argv.includes("--write")) {
    fs.writeFileSync(
      o.configPath,
      JSON.stringify(write(pages, config), null, 2) + "\n",
    );
    console.log("size budget: wrote " + Object.keys(pages).length + " page(s)");
    return 0;
  }
  const { problems, warnings } = check(pages, config);
  for (const w of warnings) console.log("warning: " + w);
  for (const p of problems) console.log(p);
  console.log(
    problems.length +
      " size budget breaches, " +
      warnings.length +
      " warning(s)",
  );
  return problems.length ? 1 : 0;
}

// Covered by running the check itself; a unit test loads this file as a module.
/* c8 ignore next */
if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = {
  assetsOf,
  sizeOf,
  measurePage,
  measure,
  check,
  write,
  report,
  main,
};
