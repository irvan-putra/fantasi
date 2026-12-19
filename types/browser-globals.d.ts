// What the page scripts hang on the browser that the standard DOM does not declare: the debug
// hooks the realm exposes for the lab pages and for a screenshot, the one prefixed audio
// constructor an older phone needs, and the bare "three" specifier that the page's import map
// points at the vendored build.
//
// Declared here rather than cast at each use, so the type check still sees a real type where the
// scripts read one of these back.

interface Window {
  /** Set once the first frame has been drawn. */
  __READY?: boolean;
  /** The renderer, scene and camera, exposed for the lab pages. */
  __R?: any;
  __S?: any;
  __C?: any;
  /** The crowd, the props and the landmark builders, exposed for the lab pages. */
  __FOLK?: any;
  __PROPS?: any;
  __FY?: any;
  __DRAG?: any;
  __SCORE?: any;
  __SC?: any;
  /** The shape helpers that take no scene, exposed for the unit tests. */
  __QA?: any;
  __SKY?: any;
  __SKY2?: any;
  __SKYTICK?: any;
  __CAMOVR?: any;
  __PAUSE?: any;
  __U?: number;
  __CAPS?: any;
  __BALC?: any;
  __ROOF?: any;
  __HALLD?: any;
  __GIANTRING?: any;
  __PROPCLEAR?: any;
  /** The prefixed constructor an older Safari and an older phone still answer to. */
  webkitAudioContext?: typeof AudioContext;
}

declare module "three" {
  const THREE: any;
  export = THREE;
}
