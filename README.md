# fantasi — Pramuka Astral · Pasar Lampion, a fantasy realm at 1:1

**Pramuka Astral — Pasar Lampion** is an invented fantasy realm draped over the real street layout of Green Pramuka City, Jakarta (~3 x 2.8 km, 12,706 real building footprints, 3,616 road segments), rendered as a directed dusk-to-night three.js flythrough. Everything is procedural and baked to static files: no build step at serve time, no tile server, no external CDN. Live payload: ~4.5 MB (3.85 MB baked geometry + vendored three.js).

The realm: 3,119 near buildings with lit windows and hip roofs plus ~9,500 instanced outer buildings, six invented landmarks (castle, prism tower, lantern market, temple, mist arena, lighthouse harbor), three named dragons, 130 floating sky lanterns, street lamps, glowing canal water, crystal clusters, festival crowds, a shader sky with stars and moon, and a synthesized ambient score. **Everything magical is fictional; the streets and footprints underneath are real.**

It opens by itself — an eight-beat cinematic (title cards, no buttons) tuned for a budget phone (Galaxy A24 class): ~39 draw calls, ~226k triangles, DPR capped.

Live: <https://vanipy.com/fantasi/>. Style picker lab: <https://vanipy.com/fantasi/lab/style.html>.

Earlier builds are preserved as tags: `archive-real-green-pramuka` (daylight city viewer), `archive-greater-jakarta` (816 MB Jabodetabek build, not served), and the MapLibre fantasy v1 in gh-pages history before the v2 promotion.

Inspired by [Gabriel Chua's 1:1 Singapore flythrough](https://www.threads.com/share/FNCjS5T_A).

All substantive code (the data pipeline, the tiler, the viewers, the realm's creative direction) was written by AI models served by [Fenrir](https://fenrir.lio.id) — **GLM-5.3-Flash** for the original pipeline and viewer, **qwen3.8-27b** for the daylight redesign, the fantasy direction, the v2 film arc and creature modules — steered through a small driver harness (`gen/driver.py`) with briefs in `gen/briefs/`. Token spend is logged in `gen/ledger.jsonl`. AI-written and not fully reviewed. Techniques and sources: `docs/procedural-demoscene-notes.md`.

## v2 scene pipeline

- `site/v2/` the baked realm: `manifest.json` (sections, camera beats, prop placements) + `scene.bin` (packed Float32/Uint8 geometry) + `app.js` + vendored three.js
- The bake script triangulates real footprints (Douglas-Peucker simplified), extrudes stylized heights, assigns a jewel palette, splits near/detail vs far/instanced LOD by distance to the camera path, and places props with a seeded RNG

## v1 data pipeline (historical)

- `site/tiles/` z15 building tiles, z14 road tiles, z12 coarse preview tiles, plus `index.json` and the poster
- `pipeline/build_tiles.py` (model-written, flag-driven) builds any bbox: `slice`, `roads`, `finalize`, `index`, `coarse` modes, each resumable and memory-bounded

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
- **web** — the size budget per shipped page (`tools/size_budget.json`, 15% headroom, warn at 90%);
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

The numbers today are 100% of statements, 100% of lines, 99% of functions and 94% of branches, and
`.c8rc.json` gates exactly that: the gate is the floor, and it may only go up. The two functions it
does not count are the real `runTest` and the real `tsc` spawn inside the checkers, which only run
when the checkers themselves run; the branches are short-circuit operands that a scene built from
the committed data never splits the other way.

Three things are deliberately outside the gate, and they are older copies rather than the shipped
page: `docs/v2/` (an earlier build of the same script, not linked from anywhere), `site/` (the
source the site had before it moved into `docs/`), and `docs/lab/tests/` (console snippets pasted
into the lab page by hand, some of which do not parse as scripts). They are still linted, formatted
and type-checked.
