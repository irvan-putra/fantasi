# fantasi — Pramuka Astral · Pasar Lampion, a fantasy realm at 1:1

**Pramuka Astral — Pasar Lampion** is an invented fantasy realm draped over the real street layout of Green Pramuka City, Jakarta (~3 x 2.8 km, 12,706 real building footprints, 3,616 road segments), rendered as a directed dusk-to-night three.js flythrough. Everything is procedural and baked to static files: no build step at serve time, no tile server, no external CDN. Live payload: ~4.5 MB (3.85 MB baked geometry + vendored three.js).

The realm: 3,119 near buildings with lit windows and hip roofs plus ~9,500 instanced outer buildings, six invented landmarks (castle, prism tower, lantern market, temple, mist arena, lighthouse harbor), three named dragons, 130 floating sky lanterns, street lamps, glowing canal water, crystal clusters, festival crowds, a shader sky with stars and moon, and a synthesized ambient score. **Everything magical is fictional; the streets and footprints underneath are real.**

It opens by itself — an eight-beat cinematic (title cards, no buttons) tuned for a budget phone (Galaxy A24 class): ~39 draw calls, ~226k triangles, DPR capped.

Live: <https://vanipy.com/fantasi/>. Style picker lab: <https://vanipy.com/fantasi/lab/style.html>.

Earlier builds are preserved as tags: `archive-real-green-pramuka` (daylight city viewer), `archive-greater-jakarta` (816 MB Jabodetabek build, not served), and the MapLibre fantasy v1 in gh-pages history before the v2 promotion.

Inspired by [Gabriel Chua's 1:1 Singapore flythrough](https://www.threads.com/share/FNCjS5T_A).

All substantive code (the data pipeline, the tiler, the viewers, the realm's creative direction) was written by AI models served by [Fenrir](https://fenrir.lio.id) — **GLM-5.3-Flash** for the original pipeline and viewer, **qwen3.8-27b** for the daylight redesign, the fantasy direction, the v2 film arc and creature modules — steered through a small driver harness (`gen/driver.py`) with briefs in `gen/briefs/`. AI-written and not fully reviewed. Techniques and sources: `docs/procedural-demoscene-notes.md`.

## Shipped page

The live page is `docs/index.html`. It loads `docs/app.js` and the committed scene assets as static files; there is no build step at serve time.

## Data

- Building footprints: [Microsoft IdMyPh Building Footprints](https://github.com/microsoft/IdMyPhBuildingFootprints) (ODbL). Building heights are **estimates**, derived deterministically from footprint geometry.
- Roads, waterways, green areas: [OpenStreetMap](https://www.openstreetmap.org) contributors (ODbL), via Geofabrik.

## Checks

One command runs every check: `npm run check`. It needs Node 22 and Chrome (the accessibility
check drives the Chrome already installed here); nothing else. `npm install` also installs the git
pre-commit hook, which formats and lints the files being committed.

The list lives in `tools/check_groups.json`, and the CI workflow reads the same file, so the local
command and the two CI jobs cannot drift apart.

- **js** — `eslint` over the realm's scripts and the checks; `prettier --check`; `jscpd`
  (duplication, 70 tokens, zero clones allowed); mutation testing over the checkers
  (`tools/mutants.json` plants a fault in a checker and requires that checker's own test to catch
  it); one TypeScript program per page plus a strict program for the tools
  (`tools/typecheck_pages.js`); and the unit tests under `c8`.
- **web** — the shipped pages:
  a `<title>` on every page; local links and fragments (`tools/check_links.js`); and axe-core over
  every page in headless Chrome (`tools/a11y_check.js`).

### What the coverage gate covers, and what it does not

`docs/app.js` (the page script that builds the realm) and `tools/` are under the gate. The tests
load the real `docs/app.js` into a stand-in browser with a stand-in three.js
(`tools/fakes/`), which is what makes a gate possible at all for a script whose whole job is to
build a scene: the load itself runs most of it, and the tests then drive the tour, a tap, a key, the
sound button, a resize, the pause hook, the realm's QA helpers and the shader hook. The route
checks take the same `?cam=x,y,z,lookx,looky,lookz` override the render loop honours, which is how a
test shows them a camera path that goes through a roof and proves their failure branches fire.

The numbers today are 100% of statements, 100% of lines and 100% of functions, and 94.6% of
branches; `.c8rc.json` gates exactly that, and the gate is the floor. The branches it does not count
are short-circuit operands and defaults that a scene built from the committed data never takes the
other way, plus the browser driver's error paths, which need a browser to fail.

The hand-pasted console snippets under `docs/lab/tests/` are outside the gate because they are
fragments pasted into the lab page and some do not parse as scripts. The surrounding page is checked
normally.

## Roadmap

- **Port the test harness to jsdom and the real three.js (not started).** The unit tests load
  `docs/app.js` into a hand-written DOM (`tools/fakes/dom.js`) and a hand-written three.js
  (`tools/fakes/three.js`), both excluded from the coverage gate. jsdom already does the DOM job in
  bendang and sahut, and three.js runs in Node for everything except the drawing itself, so the
  fakes are a weaker double than what is available. The cost is porting a ~1,800-line harness and
  its listener-driven tests to real DOM events, plus a three.js stand-in only where a GPU is
  required, while keeping the 100% statement, line and function gate green.

- [#2 Coverage: the tests are measured too, so the exclude is gone](https://github.com/irvan-putra/fantasi/issues/2)
- [#3 Coverage: measure the flythrough's script in a real browser, and close the gap](https://github.com/irvan-putra/fantasi/issues/3)
