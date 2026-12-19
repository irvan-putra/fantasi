// The two pieces every checker of this shape needs, so they are written once: the walk that lists
// the files a check reads, and the ending that prints what it found and sets the exit code.
//
// A check that reads files hands the walk a folder, the directory names to skip and a test for
// what it reads. A check that reports a list of findings hands the ending the name it goes by, the
// result, and one line per finding. Everything else about a check is its own.
const fs = require("fs"),
  path = require("path");

/**
 * One finding, in the shape most checks make: where, and what is wrong there. A check with more to
 * say declares its own.
 * @typedef {{file?: string, line?: number, why?: string, text?: string}} Finding
 */

/**
 * Every file under a root that a check reads, as paths relative to it, in a stable order.
 * @param {string} root
 * @param {{skip: Set<string>, accept: (name: string, rel: string) => boolean}} o
 * @returns {string[]}
 */
function walk(root, o) {
  /** @type {string[]} */
  const out = [];
  /** @param {string} dir @param {string} rel */
  const visit = (dir, rel) => {
    for (const e of fs
      .readdirSync(dir, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name, "en"))) {
      const next = rel ? rel + "/" + e.name : e.name;
      if (e.isDirectory()) {
        if (!o.skip.has(e.name)) visit(path.join(dir, e.name), next);
      } else if (o.accept(e.name, next)) out.push(next);
    }
  };
  visit(root, "");
  return out;
}

/**
 * @template F the shape of one finding, which differs from check to check
 * @template {{error?: string|null, findings: F[]}} T
 * @param {{name: string, result: T, line: (f: F) => string, summary: (r: T) => string}} o
 * @returns {number}
 */
function finish(o) {
  const r = o.result;
  if (r.error) {
    console.log(o.name + ": " + r.error);
    return 1;
  }
  for (const f of r.findings) console.log(o.line(f));
  console.log(o.summary(r));
  return r.findings.length ? 1 : 0;
}

/**
 * The modules a page's import map names, as the page writes them. A map that is not JSON names
 * nothing, which is what a browser does with it too.
 * @param {string} html
 * @returns {string[]}
 */
function importMapTargets(html) {
  /** @type {string[]} */
  const out = [];
  for (const map of html.matchAll(
    /<script[^>]+type="importmap"[^>]*>([\s\S]*?)<\/script>/g,
  )) {
    /** @type {Record<string, string>} */
    let imports = {};
    try {
      imports = JSON.parse(map[1]).imports || {};
    } catch {
      imports = {};
    }
    for (const target of Object.values(imports)) out.push(target);
  }
  return out;
}

module.exports = { walk, finish, importMapTargets };
