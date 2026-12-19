// The module hooks the page-script test needs, and nothing else: "three" resolves to the stand-in
// the tests drive, and the realm's script gets its namespace import rewritten to a default import,
// because a stand-in module cannot export every name three.js exports.
//
// The URL of the script does not change, so the coverage the run records is recorded against the
// file in docs/, which is the file the check is about.
import { readFile } from "node:fs/promises";

const THREE = new URL("./fakes/three.js", import.meta.url).href;

export async function resolve(specifier, context, next) {
  if (specifier === "three") return { url: THREE, shortCircuit: true };
  return next(specifier, context);
}

export async function load(url, context, next) {
  if (url.includes("/docs/app.js") || url.includes("/docs/v2/app.js")) {
    const source = await readFile(new URL(url), "utf8");
    const rewritten = source.replace(
      /import \* as THREE from "three";/,
      'import THREE from "three";',
    );
    return { format: "module", source: rewritten, shortCircuit: true };
  }
  return next(url, context);
}
