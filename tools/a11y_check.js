#!/usr/bin/env node
// Accessibility of every page, measured in a real browser: axe-core, run in the headless Chrome
// that is already installed here, over the pages as they ship.
//
// Why a browser and not a DOM harness: half of what axe checks is layout. A label that is present
// but clipped, a button with no accessible name because its text is a background image, a colour
// that fails contrast: none of that exists in a DOM without a renderer, and a check that cannot
// see it would pass a page a screen reader cannot read.
//
// The pages audited are the ones in docs/, which is what Pages serves. There is no build step.
//
// Run: node tools/a11y_check.js            every page
//      node tools/a11y_check.js --page index.html
// Exit code 1 on a violation, or when no page could be read at all.
const common = require("./check_common.js"),
  browser = require("./a11y_browser.js"),
  path = require("path");

const ROOT = path.join(__dirname, "..");
const BASE = "docs";
const SKIP = new Set(["node_modules", ".git", ".tools", "coverage", "lib"]);

/**
 * One thing to fix: the page, the rule, and what axe says about it.
 * @typedef {object} Finding
 * @property {string} file
 * @property {string} rule
 * @property {string} impact
 * @property {number} nodes
 * @property {string} help
 */

/** @typedef {{pages: number, findings: Finding[], error: string|null}} Result */

/**
 * One page's answer, as the audit hands it back.
 * @typedef {{file: string, violations: {id: string, impact: string, nodes: Object[], help: string}[], error: string|null}} Audit
 */

/**
 * Every page the site serves, as paths relative to docs/, in a stable order.
 * @param {string} root
 * @returns {string[]}
 */
function pagesUnder(root) {
  const out = common.walk(path.join(root, BASE), {
    skip: SKIP,
    accept: (name) => name.endsWith(".html"),
  });
  return out.sort();
}

/**
 * Run the check. The audit is passed in, so a test can hand it a fixture instead of a browser.
 * @param {{root?: string, pages?: string[], audit?: (pages: string[]) => Promise<Audit[]>, chrome?: string}} o
 * @returns {Promise<Result>}
 */
async function main(o) {
  const root = o.root || ROOT;
  const pages = o.pages || pagesUnder(root);
  if (!pages.length)
    return {
      pages: 0,
      findings: [],
      error: "the accessibility check found no page",
    };
  // The default audit is the browser itself, which a unit test cannot supply; the tests hand in a
  // fake one instead, and `npm run a11y` runs this path for real.
  /* c8 ignore next 3 */
  const audit =
    o.audit ||
    ((x) => browser.auditAll({ root, pages: x, base: BASE, chrome: o.chrome }));
  const results = await audit(pages);
  /** @type {Finding[]} */
  const findings = [];
  /** @type {string[]} */
  const errors = [];
  for (const r of results) {
    if (r.error) {
      errors.push(r.file + ": " + r.error);
      continue;
    }
    for (const v of r.violations)
      findings.push({
        file: r.file,
        rule: v.id,
        impact: v.impact,
        nodes: v.nodes.length,
        help: v.help,
      });
  }
  if (errors.length)
    return { pages: results.length, findings, error: errors.join("; ") };
  return { pages: results.length, findings, error: null };
}

/**
 * Print what the check found, in the shape the other checks print, and set the exit code.
 * @param {Result} r
 * @returns {number}
 */
function report(r) {
  return common.finish({
    name: "accessibility check",
    result: r,
    line: (f) => `${f.file}: ${f.rule} (${f.impact}) x${f.nodes}: ${f.help}`,
    summary: (x) =>
      x.findings.length +
      " accessibility " +
      (x.findings.length === 1 ? "violation" : "violations") +
      " across " +
      x.pages +
      " pages",
  });
}

/**
 * The command line entry: the same check, over this repository. Awaits the browser.
 * @param {Object} [o]
 * @returns {Promise<number>}
 */
async function cli(o) {
  const code = report(await main(Object.assign({ root: ROOT }, o)));
  if (code) process.exitCode = code;
  return code;
}

/**
 * The command line as written: `--page <one>` audits one page, nothing audits them all.
 * @param {string[]} argv
 * @param {Object} [o]
 * @returns {Promise<number>}
 */
function entry(argv, o) {
  const at = argv.indexOf("--page");
  const only = at > -1 ? [argv[at + 1]] : null;
  return cli(Object.assign(only ? { pages: only } : {}, o));
}

// Covered by running the check itself (`npm run a11y`); a test would need a browser.
/* c8 ignore next */
// Covered by running the check itself; a unit test loads this file as a module.
/* c8 ignore next */
if (require.main === module) entry(process.argv);

module.exports = { main, report, cli, entry, pagesUnder, BASE };
