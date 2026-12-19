#!/usr/bin/env node
// The link check: every local path a page or a README names has to exist, and every fragment has to
// be something the target actually carries. External URLs are not checked here: they need the
// network, they fail for reasons that have nothing to do with this repository, and a check that
// depends on somebody else's uptime is a check that goes red on a good day.
//
// One rule of its own: a run that checked nothing is a failure, not a pass. A pathspec that stops
// matching, or a page whose links are all external, would otherwise report success having looked at
// nothing.
//   node tools/check_links.js            every tracked HTML and Markdown file
//   node tools/check_links.js a.html b.md  just these
const fs = require("fs"),
  path = require("path"),
  { execFileSync } = require("child_process");

const ROOT = path.join(__dirname, "..");

/**
 * @typedef {object} Link
 * @property {string} raw the attribute or link text, as written
 * @property {string} target the path part, without the query or fragment
 * @property {string} fragment the part after "#", empty when there is none
 */

/**
 * @typedef {object} Finding
 * @property {string} file
 * @property {string} link
 * @property {string} why
 */

/**
 * The tracked HTML and Markdown files, as paths relative to the repository root.
 * @param {string} root
 * @returns {string[]}
 */
function trackedFiles(root) {
  return execFileSync("git", ["ls-files", "*.html", "*.md"], {
    cwd: root,
    encoding: "utf8",
  })
    .split("\n")
    .filter(Boolean);
}

/**
 * The links a file carries. HTML and Markdown are read differently, so the kind decides.
 * @param {string} text
 * @param {"html" | "markdown"} kind
 * @returns {Link[]}
 */
function linksIn(text, kind) {
  /** @type {Link[]} */
  const out = [];
  /** @param {string} raw */
  const add = (raw) => {
    const [beforeHash, ...rest] = raw.split("#");
    const target = beforeHash.split("?")[0];
    out.push({ raw, target, fragment: rest.join("#") });
  };
  if (kind === "html") {
    for (const m of text.matchAll(/(?:href|src)="([^"]+)"/g)) add(m[1]);
  } else {
    for (const m of text.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) add(m[1]);
  }
  return out;
}

/**
 * Whether a link is somebody else's to answer for: a scheme (https:, mailto:, data:), a protocol
 * relative URL, or a site-absolute path, which resolves against the server root rather than this
 * checkout.
 * @param {string} raw
 * @returns {boolean}
 */
function external(raw) {
  return (
    /^[a-z][a-z0-9+.-]*:/i.test(raw) ||
    raw.startsWith("//") ||
    raw.startsWith("/")
  );
}

/**
 * The ids and names a page can be linked to by fragment.
 * @param {string} html
 * @returns {Set<string>}
 */
function fragments(html) {
  /** @type {Set<string>} */
  const out = new Set();
  for (const m of html.matchAll(/\bid="([^"]+)"/g)) out.add(m[1]);
  for (const m of html.matchAll(/\bname="([^"]+)"/g)) out.add(m[1]);
  return out;
}

/**
 * Where a link points, from the repository root.
 * @param {string} file the file the link is written in, relative to the root
 * @param {string} target the path part of the link
 * @returns {string}
 */
function resolveTarget(file, target) {
  return path.posix.normalize(
    path.posix.join(path.posix.dirname(file), target),
  );
}

/**
 * Every local link in a set of files, checked against the checkout.
 * @param {string} root
 * @param {string[]} files
 * @returns {{files: number, checked: number, findings: Finding[], error: string|null}}
 */
function checkFiles(root, files) {
  if (!files.length)
    return {
      files: 0,
      checked: 0,
      findings: [],
      error: "the link check found no file to check",
    };
  /** @type {Finding[]} */
  const findings = [];
  let checked = 0;
  for (const file of files) {
    const full = path.join(root, file);
    if (!fs.existsSync(full)) {
      findings.push({ file, link: file, why: "the file itself is missing" });
      continue;
    }
    const text = fs.readFileSync(full, "utf8");
    const kind = file.endsWith(".md") ? "markdown" : "html";
    for (const link of linksIn(text, kind)) {
      if (external(link.raw)) continue;
      checked++;
      if (!link.target) {
        if (link.fragment && !fragments(text).has(link.fragment))
          findings.push({
            file,
            link: link.raw,
            why: "no element with that id in this file",
          });
        continue;
      }
      const target = resolveTarget(file, link.target);
      if (!fs.existsSync(path.join(root, target))) {
        findings.push({
          file,
          link: link.raw,
          why: "no file at " + target,
        });
        continue;
      }
      if (link.fragment && target.endsWith(".html")) {
        const html = fs.readFileSync(path.join(root, target), "utf8");
        if (!fragments(html).has(link.fragment))
          findings.push({
            file,
            link: link.raw,
            why: "no element with that id in " + target,
          });
      }
    }
  }
  if (!checked)
    return {
      files: files.length,
      checked: 0,
      findings,
      error:
        "the link check looked at " +
        files.length +
        " file(s) and found no local link to check. A check that checks nothing is an error here.",
    };
  return { files: files.length, checked, findings, error: null };
}

/**
 * @param {{files: number, checked: number, findings: Finding[], error: string|null}} r
 * @returns {number}
 */
function report(r) {
  const common = require("./check_common.js");
  return common.finish({
    name: "link check",
    result: r,
    line: (f) => `${f.file}: ${f.link}: ${f.why}`,
    summary: (x) =>
      x.checked +
      " local link(s) checked in " +
      x.files +
      " file(s), " +
      x.findings.length +
      " broken",
  });
}

/**
 * @param {string[]} argv
 * @param {{root?: string}} [opts]
 * @returns {number}
 */
function main(argv, opts) {
  const root = (opts && opts.root) || ROOT;
  const files = argv.length ? argv : trackedFiles(root);
  const code = report(checkFiles(root, files));
  if (code) process.exitCode = code;
  return code;
}

// Covered by running the check itself; a unit test loads this file as a module.
/* c8 ignore next */
if (require.main === module) main(process.argv.slice(2));

module.exports = {
  trackedFiles,
  linksIn,
  external,
  fragments,
  resolveTarget,
  checkFiles,
  report,
  main,
};
