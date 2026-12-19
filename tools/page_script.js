// Loads the realm's page script the way the page loads it, but into a stand-in browser with a
// stand-in three.js, and hands the test the controls: the elements it wrote to, the listeners it
// registered, the audio graph it built and the animation loop it asked for.
//
// The script is one module that builds the whole realm at the top level, so loading it *is* the
// test of most of it: everything that runs on a visit runs here. What a visitor does afterwards
// (taps, keys, a resize, the sound button) the test does by hand through the controls.
const path = require("path"),
  { pathToFileURL } = require("url"),
  { register } = require("node:module");

const ROOT = path.join(__dirname, "..");

/**
 * @typedef {object} PageRun
 * @property {any} dom the fake browser
 * @property {any} THREE the stand-in library, for the objects it recorded
 * @property {() => Promise<any>} reload loads the script again, which a test does not need
 */

/**
 * Load the page script against the fakes.
 * @param {{script?: string, root?: string, capsShort?: boolean, refuseContour?: boolean, far?: number, noScore?: boolean, noLength?: boolean, stopThrows?: boolean, noAudio?: boolean, audioState?: string, canPlay?: string, search?: string, dpr?: number, failFetch?: string}} [opts]
 * @returns {Promise<{dom: any, THREE: any, clock: any, errors: Error[]}>}
 */
async function loadPageScript(opts) {
  const o = opts || {};
  const root = o.root || path.join(ROOT, "docs");
  const script = o.script || "app.js";
  register(pathToFileURL(path.join(__dirname, "loader.mjs")).href);
  const dom = (await import("./fakes/dom.js")).install({
    root,
    capsShort: o.capsShort,
    far: o.far,
    noScore: o.noScore,
    noLength: o.noLength,
    stopThrows: o.stopThrows,
    noAudio: o.noAudio,
    audioState: o.audioState,
    canPlay: o.canPlay,
    search: o.search,
    dpr: o.dpr,
    failFetch: o.failFetch,
  });
  const three = await import("./fakes/three.js");
  three.ShapeUtils.refuseOnce = !!o.refuseContour;
  /** @type {Error[]} */
  const errors = [];
  try {
    await import(pathToFileURL(path.join(root, script)).href);
  } catch (e) {
    errors.push(/** @type {Error} */ (e));
  }
  const clock = /** @type {any} */ (three.FakeClock).last;
  dom.clockObj = clock;
  return { dom, THREE: three.default, clock, errors };
}

module.exports = { loadPageScript, ROOT };
