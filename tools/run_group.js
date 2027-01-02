#!/usr/bin/env node
// Runs one group of checks, or every group, in the order tools/check_groups.json lists them.
// Each step is an npm script, so the command and the tool versions come from the same pinned
// package.json the CI job installs.
// The list lives in one place so the local command and the CI jobs cannot drift apart: CI runs
// one group per job, and `npm run check` runs them all, in the same order, from the same file.
//   node tools/run_group.js all     every group, in order (what npm run check runs)
//   node tools/run_group.js js      one group
const fs = require("fs"),
  path = require("path"),
  { spawnSync } = require("child_process");

const CONFIG = path.join(__dirname, "check_groups.json");

/** @typedef {{ groups: Record<string, string[]> }} Config */

/** @returns {Config} the group list */
function config() {
  return JSON.parse(fs.readFileSync(CONFIG, "utf8"));
}

/**
 * The steps to run for a group name, or every step for "all".
 * @param {Config} cfg
 * @param {string} name
 * @returns {string[]}
 */
function stepsFor(cfg, name) {
  if (name === "all") return Object.values(cfg.groups).flat();
  const steps = cfg.groups[name];
  if (!steps)
    throw new Error(
      "run_group: no group named " +
        name +
        ". Groups: all, " +
        Object.keys(cfg.groups).join(", "),
    );
  return steps;
}

/**
 * @param {string} name
 * @param {{ cfg?: Config, run?: (step: string) => number }} [opts]
 * @returns {number} 0 when every step passed, the failing step's exit code otherwise
 */
function main(name, opts) {
  const o = Object.assign(
    {
      cfg: config(),
      /* c8 ignore next 5 */
      run: (/** @type {string} */ step) =>
        spawnSync("npm", ["run", "--silent", step], {
          stdio: "inherit",
        }).status ?? 1,
    },
    opts,
  );
  for (const step of stepsFor(o.cfg, name)) {
    console.log("== " + step);
    const code = o.run(step);
    if (code !== 0) {
      // The step that failed names itself here and in an annotation, which is what the run list
      // shows: a group step that only returns a code leaves the reader to open the log to learn
      // which check it was (patuh #55).
      console.error(
        "::error title=" + step + " failed::" + step + " exited " + code,
      );
      console.error("check: " + step + " FAILED");
      return code;
    }
  }
  console.log("all checks passed");
  return 0;
}

/**
 * The group a command line names, or every group when it names none.
 * @param {string} [arg]
 * @returns {string}
 */
const groupArg = (arg) => arg || "all";

if (require.main === module) process.exitCode = main(groupArg(process.argv[2]));

module.exports = { CONFIG, config, stepsFor, main, groupArg };
