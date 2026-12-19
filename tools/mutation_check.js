#!/usr/bin/env node
// Mutation testing: plant one fault at a time in a checker and require that the checker's own
// tests notice. A test suite that passes against a broken checker is a suite nobody can trust,
// and this is the check that asks the question directly instead of assuming it.
//
// How it works: each entry in tools/mutants.json names a file, the exact text to replace, the
// replacement, and the test that should catch it. The source is changed in place, the test runs,
// and the source is put back. A test that exits zero has not caught the fault, and that is a
// finding: the tests are weaker than they look, or the mutated line does not matter and should not
// be in the list.
//
// Why in place and not a copy: a checker's tests load it by relative path, so a copy elsewhere is
// not the file under test. The original is held in memory and restored in a finally, on an
// interrupt, and on a crash, so the working tree comes back even when a run is cut short.
//
// Run: node tools/mutation_check.js            plant every fault in the list
//      node tools/mutation_check.js --list    print the list and check each one still applies
// Exit code 1 on a fault nothing caught, or on an entry whose text no longer matches its file.
const common = require("./check_common.js"),
  fs = require("fs"),
  path = require("path"),
  { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");

/**
 * @typedef {{file: string, find: string, replace: string, test: string, why: string}} Mutant
 * @typedef {{ok: true, text: string} | {ok: false, why: string}} Applied
 * @typedef {{file: string, line: number, killed: boolean, stale: boolean, why: string}} Planted
 */

/**
 * The faults to plant, as tools/mutants.json lists them.
 * @param {string} [root]
 * @returns {Mutant[]}
 */
function mutants(root) {
  return JSON.parse(
    fs.readFileSync(path.join(root || ROOT, "tools", "mutants.json"), "utf8"),
  ).mutants;
}

/**
 * The source with one fault planted, or the reason it cannot be planted: the text it names has to
 * be there exactly once, or the entry is stale and the check would be planting nothing.
 * @param {string} source
 * @param {Mutant} m
 * @returns {Applied}
 */
function apply(source, m) {
  const first = source.indexOf(m.find);
  if (first === -1) return { ok: false, why: "its text is not in the file" };
  if (source.indexOf(m.find, first + 1) !== -1)
    return { ok: false, why: "its text is in the file more than once" };
  return {
    ok: true,
    text:
      source.slice(0, first) + m.replace + source.slice(first + m.find.length),
  };
}

/**
 * Which line of the source a fault lands on, so a survivor can be pointed at.
 * @param {string} source
 * @param {string} find
 * @returns {number}
 */
function lineOf(source, find) {
  const at = source.indexOf(find);
  return at === -1 ? 0 : source.slice(0, at).split("\n").length;
}

/**
 * The test that should catch one fault, in its own process: node's own test runner, narrowed to the
 * test the entry names by its name pattern. A pattern that matches no test is a survivor, not a
 * pass, because a run that tested nothing caught nothing.
 *
 * The coverage directory is taken out of the child's environment on purpose: the source it is
 * about to read is the mutated one, and letting those runs write coverage would put the faults into
 * the merged report, where a branch the fault made unreachable reads as an untested branch of the
 * real file.
 * @param {string} root
 * @param {string} test the test name pattern from tools/mutants.json
 * @returns {number|null}
 */
/* c8 ignore next 22 */
function runTest(root, test) {
  const env = Object.assign({}, process.env, { NODE_V8_COVERAGE: "" });
  delete env.NODE_TEST_CONTEXT;
  return spawnSync(
    process.execPath,
    [
      "--test",
      "--test-name-pattern",
      test,
      path.join(root, "tools", "unit_tests.js"),
    ],
    {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "ignore", "ignore"],
      env,
    },
  ).status;
}

/**
 * Plant one fault, run the test that should catch it, and put the source back. Answers with
 * whether it was caught and why not.
 * @param {Mutant} m
 * @param {{root: string, runCheck: (test: string) => number|null, read: (f: string) => string, write: (f: string, t: string) => void}} o
 * @returns {Planted}
 */
function plant(m, o) {
  const file = path.join(o.root, m.file);
  const source = o.read(file);
  const applied = apply(source, m);
  if (!applied.ok)
    return {
      file: m.file,
      line: lineOf(source, m.find),
      killed: false,
      stale: true,
      why: applied.why,
    };
  try {
    o.write(file, applied.text);
    const r = o.runCheck(m.test);
    return {
      file: m.file,
      line: lineOf(source, m.find),
      killed: r !== 0,
      stale: false,
      why: r === 0 ? "its test passed against the planted fault" : "",
    };
  } finally {
    o.write(file, source);
  }
}

/**
 * Run every fault in the list. Everything outside is passed in, so a test can hand it a file and
 * a runner instead of this repository.
 * @param {{root?: string, runCheck?: (test: string) => number|null, read?: (f: string) => string, write?: (f: string, t: string) => void, list?: Mutant[]}} o
 * @returns {{count: number, findings: {file: string, line: number, why: string}[], error: string|null}}
 */
function main(o) {
  const root = o.root || ROOT;
  const list = o.list || mutants(root);
  if (!list.length)
    return {
      count: 0,
      findings: [],
      error: "the mutation check found no fault to plant",
    };
  const read = o.read || ((f) => fs.readFileSync(f, "utf8"));
  const write = o.write || ((f, t) => fs.writeFileSync(f, t, "utf8"));
  const runCheck = o.runCheck || ((test) => runTest(root, test));
  const findings = [];
  for (const m of list) {
    const r = plant(m, { root, runCheck, read, write });
    if (!r.killed)
      findings.push({
        file: r.file,
        line: r.line,
        why: r.stale ? "the entry no longer applies: " + r.why : r.why,
      });
  }
  return { count: list.length, findings, error: null };
}

/**
 * Print what the check found, in the shape the other checks print, and set the exit code.
 * @param {{count: number, findings: {file: string, line: number, why: string}[], error: string|null}} r
 * @returns {number}
 */
function report(r) {
  return common.finish({
    name: "mutation check",
    result: r,
    line: (f) => `${f.file}:${f.line}: ${f.why}`,
    summary: (x) =>
      x.count -
      x.findings.length +
      " of " +
      x.count +
      " planted faults were caught",
  });
}

/**
 * The command line entry: the same check, over this repository.
 * @param {Object} [o]
 * @returns {number}
 */
function cli(o) {
  const code = report(main(Object.assign({}, o)));
  if (code) process.exitCode = code;
  return code;
}

/**
 * Print the list and say whether each entry still applies, which is how a person finds the entry
 * a refactor left behind before it plants nothing at all.
 * @param {{root?: string}} [o]
 * @returns {number}
 */
function listMode(o) {
  const root = (o && o.root) || ROOT;
  const lines = mutants(root).map((m) => {
    const source = fs.readFileSync(path.join(root, m.file), "utf8");
    const a = apply(source, m);
    return (
      (a.ok ? "ok    " : "stale ") +
      m.file +
      ":" +
      lineOf(source, m.find) +
      " " +
      m.why +
      (a.ok ? "" : " (" + a.why + ")")
    );
  });
  for (const line of lines) console.log(line);
  return lines.some((l) => l.startsWith("stale")) ? 1 : 0;
}

/**
 * The command line as written: `--list` prints the list, nothing runs every fault.
 * @param {string[]} argv
 * @param {Object} [o]
 * @returns {number}
 */
function entry(argv, o) {
  if (argv.includes("--list")) return listMode(Object.assign({}, o));
  return cli(Object.assign({}, o));
}

// Covered by running the check itself; a unit test loads this file as a module.
/* c8 ignore next */
if (require.main === module) process.exitCode = entry(process.argv);

module.exports = {
  entry,
  main,
  runTest,
  cli,
  report,
  listMode,
  mutants,
  apply,
  lineOf,
  plant,
};
