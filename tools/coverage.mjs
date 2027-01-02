#!/usr/bin/env node
// Measures what the flythrough's script executes in a real browser.
//
//     node tools/coverage.mjs
//
// Serves docs/ over http at /fantasi/, the path the page's own relative imports
// and fetches expect, and loads it in headless Chrome with software WebGL.
// Waits for the first rendered frame, pauses and resumes the tour, toggles the
// toggles pause with a tap and the space bar, then reloads pinned to a late point in the tour so the later
// acts are reached too. Prints the ranges V8 executed in docs/app.js. Exits
// non-zero when a check fails, so a run that breaks the page is red.
//
// Needs Node 22 or newer (the CDP client is the global WebSocket) and a
// Chrome/Chromium binary (CHROME_PATH overrides the search).

import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { collect } = require("./v8-coverage.cjs");

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SITE = join(ROOT, "docs");
const PREFIX = "/fantasi/";
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".bin": "application/octet-stream",
};

const server = createServer(async (request, response) => {
  let path = normalize(
    decodeURIComponent(new URL(request.url, "http://x").pathname),
  );
  if (!path.startsWith(PREFIX)) {
    response.writeHead(404);
    response.end("not found");
    return;
  }
  path = path.slice(PREFIX.length - 1);
  const file = join(SITE, path === "/" ? "index.html" : path);
  try {
    const body = await readFile(file);
    response.writeHead(200, {
      "content-type": TYPES[extname(file)] || "application/octet-stream",
    });
    response.end(body);
  } catch {
    response.writeHead(404);
    response.end("not found");
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}${PREFIX}`;

const checks = [];
function check(name, ok, detail) {
  checks.push({ name, ok, detail });
}

async function evaluate(cdp, sessionId, expression) {
  const result = await cdp.send(
    "Runtime.evaluate",
    { expression, returnByValue: true, awaitPromise: true },
    sessionId,
  );
  if (result.exceptionDetails) {
    throw new Error(
      result.exceptionDetails.exception?.description ||
        result.exceptionDetails.text,
    );
  }
  return result.result.value;
}

async function waitForReady(cdp, sessionId, sleep, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ready = await evaluate(cdp, sessionId, "window.__READY === true");
    if (ready) return true;
    await sleep(500);
  }
  return false;
}

let result;
try {
  result = await collect({
    url: base,
    settleMs: 500,
    chromeArgs: [
      "--enable-unsafe-swiftshader",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--autoplay-policy=no-user-gesture-required",
    ],
    setup: async ({ cdp, sessionId, sleep }) => {
      const ready = await waitForReady(cdp, sessionId, sleep, 90000);
      check(
        "the tour reaches its first rendered frame",
        ready,
        "window.__READY never became true",
      );
      if (!ready) return;

      const caps = await evaluate(
        cdp,
        sessionId,
        'JSON.stringify([window.__CAPS.n, Math.round(window.__CAPS.tris), document.getElementById("loader") === null])',
      );
      const [capsCount, triangles, loaderGone] = JSON.parse(caps);
      check(
        "the scene loaded geometry and the loader is gone",
        capsCount > 0 && triangles > 0 && loaderGone,
        caps,
      );

      const hooks = await evaluate(
        cdp,
        sessionId,
        'JSON.stringify(Object.entries(window.__QA).filter(([, v]) => typeof v !== "function").map(([k]) => k))',
      );
      check("every QA hook is callable", hooks === "[]", hooks);

      const paused = await evaluate(
        cdp,
        sessionId,
        '(function () { var p = window.__PAUSE(true); return JSON.stringify([p, document.getElementById("pause").classList.contains("on")]); })()',
      );
      check(
        "pausing the tour reports paused and shows the chip",
        paused === "[true,true]",
        paused,
      );

      const resumed = await evaluate(
        cdp,
        sessionId,
        '(function () { var p = window.__PAUSE(false); return JSON.stringify([p, document.getElementById("pause").classList.contains("on")]); })()',
      );
      check(
        "resuming reports running and hides the chip",
        resumed === "[false,false]",
        resumed,
      );

      // A tap on the scene and the space bar are the two gestures the page wires
      // to the pause toggle; both are driven here because the tap path is the one
      // a visitor actually uses on a phone.
      const tap = await evaluate(
        cdp,
        sessionId,
        '(function () { document.dispatchEvent(new PointerEvent("pointerdown", {clientX: 40, clientY: 40, bubbles: true})); document.dispatchEvent(new PointerEvent("pointerup", {clientX: 41, clientY: 41, bubbles: true})); return document.getElementById("pause").classList.contains("on"); })()',
      );
      check("a tap on the scene pauses the tour", tap === true, String(tap));

      const space = await evaluate(
        cdp,
        sessionId,
        '(function () { document.dispatchEvent(new KeyboardEvent("keydown", {code: "Space", bubbles: true})); return document.getElementById("pause").classList.contains("on"); })()',
      );
      check("the space bar resumes it", space === false, String(space));

      // A second load pinned late in the tour, so the acts after the opening are
      // reached by the same run instead of only the first seconds of it. Pinning
      // takes the clock out of the frame loop, so this load adds the late acts and
      // gives up the time-dependent branches the first load covered; the totals
      // below are the union of both.
      await evaluate(
        cdp,
        sessionId,
        '(function () { location.href = "' + base + '?u=0.82"; })()',
      );
      await sleep(1200);
      const late = await waitForReady(cdp, sessionId, sleep, 90000);
      check(
        "the tour renders again when pinned late in the loop",
        late,
        "no first frame after reload",
      );
    },
  });
} finally {
  server.close();
}

for (const { name, ok, detail } of checks) {
  console.log(
    `${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : " :: got " + detail}`,
  );
}

const totals = new Map();
for (const entry of result.scripts) {
  if (!entry.url) continue;
  let covered = 0;
  let total = 0;
  for (const fn of entry.functions) {
    for (const range of fn.ranges) {
      total += 1;
      if (range.count > 0) covered += 1;
    }
  }
  const previous = totals.get(entry.url) || { covered: 0, total: 0 };
  totals.set(entry.url, {
    covered: previous.covered + covered,
    total: previous.total + total,
  });
}
const files = [...totals.entries()]
  .map(([url, counts]) => ({ url, ...counts }))
  .sort((a, b) => a.url.localeCompare(b.url));
const covered = files.reduce((n, f) => n + f.covered, 0);
const total = files.reduce((n, f) => n + f.total, 0);
console.log(
  `browser coverage (fantasi): ${files.length} scripts, ranges ${covered}/${total}`,
);
for (const f of files)
  console.log(`  ${new URL(f.url).pathname} ${f.covered}/${f.total}`);
for (const error of result.consoleErrors) console.error(`page error: ${error}`);

process.exit(checks.every((c) => c.ok) ? 0 : 1);
