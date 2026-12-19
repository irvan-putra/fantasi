// A stand-in for three.js, for the unit tests: every class, method, constant and property exists
// and answers with another one of itself, so the realm's script runs without a GPU. A handful of
// the library's shapes are real, because the script reads numbers back out of them (the clock, the
// vectors it measures distances with), and a few are recorded so a test can reach the callbacks
// the script hands to the library (a material's onBeforeCompile, a mesh's instance matrices).
//
// This is a test double, not the library: it is listed in .c8rc.json as excluded from the coverage
// gate, because its job is to be called, not to be correct.

/** @type {{name: string, cache: Record<string, any>}[]} */
const created = [];

/**
 * Every function the script handed to a material as onBeforeCompile, in the order it did.
 * @type {((shader: {uniforms: Record<string, any>, vertexShader: string, fragmentShader: string}) => void)[]}
 */
const onBeforeCompileHooks = [];

/**
 * Every universal object made so far, with the properties written on it. A test uses this to find
 * the object the script handed a callback to.
 * @param {string} prop
 * @returns {any[]} the values stored under that property
 */
function findWith(prop) {
  return created.filter((o) => prop in o.cache).map((o) => o.cache[prop]);
}

/** Every value ever written to any stand-in, flattened, for a test that looks for a callback. */
function allValues() {
  return created.flatMap((o) => Object.values(o.cache));
}

/**
 * @param {string} name
 * @returns {any}
 */
function makeUniversal(name) {
  /** @type {Record<string, any>} */
  const cache = {};
  created.push({ name, cache });
  const target = function () {};
  /** @type {ProxyHandler<any>} */
  const handler = {
    get(/** @type {any} */ t, /** @type {any} */ prop) {
      if (prop === Symbol.toPrimitive) return () => 0;
      if (prop === Symbol.iterator) return function* () {};
      if (prop === Symbol.asyncIterator) return async function* () {};
      if (prop === "then") return undefined;
      if (prop === "toString") return () => "";
      if (prop === "valueOf") return () => 0;
      if (prop === "length") return 0;
      if (prop === "x" || prop === "y" || prop === "z" || prop === "w")
        return 0;
      if (!(prop in cache))
        cache[prop] = makeUniversal(name + "." + String(prop));
      return cache[prop];
    },
    set(/** @type {any} */ t, /** @type {any} */ prop, /** @type {any} */ v) {
      cache[prop] = v;
      if (prop === "onBeforeCompile") onBeforeCompileHooks.push(v);
      return true;
    },
    has() {
      return true;
    },
    apply() {
      return makeUniversal(name + "()");
    },
    construct() {
      return makeUniversal("new " + name);
    },
  };
  return new Proxy(target, handler);
}

/**
 * A clock the test drives. The script reads it to place the camera in the loop, so it has to answer
 * with a real number that the test can move forward.
 */
class FakeClock {
  /** @type {FakeClock|undefined} the last clock the script made, for the test to drive */
  static last;

  constructor() {
    /** @type {number} seconds */
    this.elapsed = 0;
    this.running = false;
    FakeClock.last = this;
  }

  /** @returns {number} */
  getElapsedTime() {
    return this.elapsed;
  }

  /** @returns {number} */
  getDelta() {
    return 0.016;
  }

  start() {
    this.running = true;
  }

  stop() {
    this.running = false;
  }
}

/**
 * A vector that holds real numbers: the script measures distances and mixes positions with it, and
 * a stand-in that answers 0 for every coordinate makes those measurements meaningless.
 */
class FakeVector3 {
  /**
   * @param {number} [x]
   * @param {number} [y]
   * @param {number} [z]
   */
  constructor(x = 0, y = 0, z = 0) {
    this.x = x;
    this.y = y;
    this.z = z;
  }

  /** @param {number} x @param {number} y @param {number} z @returns {this} */
  set(x, y, z) {
    this.x = x;
    this.y = y;
    this.z = z;
    return this;
  }

  /** @param {FakeVector3} v @returns {this} */
  copy(v) {
    return this.set(v.x, v.y, v.z);
  }

  /** @param {FakeVector3} v @returns {this} */
  add(v) {
    return this.set(this.x + v.x, this.y + v.y, this.z + v.z);
  }

  /** @param {FakeVector3} v @returns {this} */
  sub(v) {
    return this.set(this.x - v.x, this.y - v.y, this.z - v.z);
  }

  /** @param {number} s @returns {this} */
  multiplyScalar(s) {
    return this.set(this.x * s, this.y * s, this.z * s);
  }

  /** @param {FakeVector3} v @param {number} f @returns {this} */
  lerp(v, f) {
    return this.set(
      this.x + (v.x - this.x) * f,
      this.y + (v.y - this.y) * f,
      this.z + (v.z - this.z) * f,
    );
  }

  /** @returns {number} */
  length() {
    return Math.hypot(this.x, this.y, this.z);
  }

  /** @returns {this} */
  normalize() {
    const l = this.length() || 1;
    return this.set(this.x / l, this.y / l, this.z / l);
  }

  /** @param {number} s @returns {this} */
  setScalar(s) {
    return this.set(s, s, s);
  }

  /** @returns {FakeVector3} */
  clone() {
    return new FakeVector3(this.x, this.y, this.z);
  }

  /** @param {FakeVector3} v @returns {number} */
  distanceTo(v) {
    return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z);
  }

  /** @param {FakeVector3} v @returns {this} */
  addVectors(/** @type {FakeVector3} */ a, /** @type {FakeVector3} */ v) {
    return this.set(a.x + v.x, a.y + v.y, a.z + v.z);
  }

  /** @param {FakeVector3} a @param {FakeVector3} v @returns {this} */
  subVectors(/** @type {FakeVector3} */ a, /** @type {FakeVector3} */ v) {
    return this.set(a.x - v.x, a.y - v.y, a.z - v.z);
  }

  /** @returns {this} */
  negate() {
    return this.set(-this.x, -this.y, -this.z);
  }

  /** @returns {this} */
  applyMatrix4() {
    return this;
  }

  /** @returns {this} */
  applyQuaternion() {
    return this;
  }

  /** @returns {this} */
  applyAxisAngle() {
    return this;
  }

  /** @param {FakeVector3} v @returns {number} */
  dot(v) {
    return this.x * v.x + this.y * v.y + this.z * v.z;
  }

  /** @param {FakeVector3} v @returns {this} */
  cross(v) {
    const { x, y, z } = this;
    return this.set(y * v.z - z * v.y, z * v.x - x * v.z, x * v.y - y * v.x);
  }

  /** @param {FakeVector3} a @param {FakeVector3} b @returns {this} */
  crossVectors(/** @type {FakeVector3} */ a, /** @type {FakeVector3} */ b) {
    const x = a.y * b.z - a.z * b.y,
      y = a.z * b.x - a.x * b.z,
      z = a.x * b.y - a.y * b.x;
    return this.set(x, y, z);
  }

  /** @param {number} s @returns {this} */
  divideScalar(s) {
    return this.set(this.x / s, this.y / s, this.z / s);
  }

  /** @param {FakeVector3} v @returns {this} */
  multiply(v) {
    return this.set(this.x * v.x, this.y * v.y, this.z * v.z);
  }

  /** @param {FakeVector3} v @param {number} s @returns {this} */
  addScaledVector(v, s) {
    return this.set(this.x + v.x * s, this.y + v.y * s, this.z + v.z * s);
  }

  /** @param {FakeVector3} a @param {FakeVector3} b @param {number} f @returns {this} */
  lerpVectors(
    /** @type {FakeVector3} */ a,
    /** @type {FakeVector3} */ b,
    /** @type {number} */ f,
  ) {
    return this.set(
      a.x + (b.x - a.x) * f,
      a.y + (b.y - a.y) * f,
      a.z + (b.z - a.z) * f,
    );
  }

  /** @param {number} l @returns {this} */
  setLength(l) {
    return this.normalize().multiplyScalar(l);
  }

  /** @returns {number} */
  lengthSq() {
    return this.x * this.x + this.y * this.y + this.z * this.z;
  }

  /** @param {FakeVector3} v @returns {number} */
  distanceToSquared(v) {
    const d = this.distanceTo(v);
    return d * d;
  }

  /** @returns {this} */
  setFromMatrixPosition() {
    return this;
  }

  /** @returns {this} */
  setFromMatrixColumn() {
    return this;
  }

  /** @returns {this} */
  applyEuler() {
    return this;
  }

  /** @returns {this} */
  project() {
    return this;
  }

  /** @returns {this} */
  unproject() {
    return this;
  }

  /** @returns {this} */
  clampLength() {
    return this;
  }
}

/**
 * The triangulator the realm calls for each cap. Real enough to answer with a triangle, and able
 * to refuse once on request: a contour the real one cannot triangulate is a state the page is
 * written to survive, and a test has to be able to hand it one.
 */
const ShapeUtils = {
  /** @type {boolean} */
  refuseOnce: false,
  /**
   * The contour and the holes are not read: the answer is one triangle whatever they are, which is
   * enough for the geometry the page builds and keeps the stand-in honest about being a stand-in.
   * @returns {number[][]}
   */
  triangulateShape() {
    if (ShapeUtils.refuseOnce) {
      ShapeUtils.refuseOnce = false;
      throw new Error("the contour cannot be triangulated");
    }
    return [[0, 1, 2]];
  },
};

/**
 * A geometry that carries real vertices. Everything else in this file answers with another
 * stand-in, but the script merges geometries and writes per-vertex colours, and both read the
 * position array back out: a stand-in whose array is empty leaves those loops unexercised and
 * makes a merge test assert on nothing. One triangle is enough for both.
 */
class FakeBufferAttribute {
  /**
   * @param {Float32Array|Uint32Array|number[]} array
   * @param {number} itemSize
   */
  constructor(array, itemSize) {
    this.array = array;
    this.itemSize = itemSize;
    this.count = array.length / itemSize;
    this.needsUpdate = false;
  }

  /** @param {number} i @param {number} x @param {number} y @returns {this} */
  setXY(i, x, y) {
    this.array[i * 2] = x;
    this.array[i * 2 + 1] = y;
    return this;
  }

  /** @param {number} i @param {number} x @param {number} y @param {number} z @returns {this} */
  setXYZ(i, x, y, z) {
    this.array[i * 3] = x;
    this.array[i * 3 + 1] = y;
    this.array[i * 3 + 2] = z;
    return this;
  }

  /** @param {number} i @param {number} v @returns {this} */
  setX(i, v) {
    this.array[i * this.itemSize] = v;
    return this;
  }

  /** @param {number} i @param {number} v @returns {this} */
  setY(i, v) {
    this.array[i * this.itemSize + 1] = v;
    return this;
  }

  /** @param {number} i @param {number} v @returns {this} */
  setZ(i, v) {
    this.array[i * this.itemSize + 2] = v;
    return this;
  }

  /** @param {number} i @returns {number} */
  getX(i) {
    return this.array[i * this.itemSize];
  }

  /** @param {number} i @returns {number} */
  getY(i) {
    return this.array[i * this.itemSize + 1];
  }

  /** @param {number} i @returns {number} */
  getZ(i) {
    return this.array[i * this.itemSize + 2];
  }
}

/** Every stand-in geometry made so far, for a test that checks what a merge produced. */
const geometries = [];

class FakeBufferGeometry {
  constructor() {
    geometries.push(this);
    /** @type {Record<string, FakeBufferAttribute>} */
    this.attributes = {
      position: new FakeBufferAttribute(
        new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
        3,
      ),
      normal: new FakeBufferAttribute(
        new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
        3,
      ),
    };
    /** @type {FakeBufferAttribute|null} */
    this.index = null;
    this.instanceCount = 0;
    /** @type {Record<string, FakeBufferAttribute[]>} */
    this.morphAttributes = {};
    /** @type {object|null} */
    this.boundingSphere = null;
    /** @type {object|null} */
    this.boundingBox = null;
    /** @type {Record<string, any>} */
    this.userData = {};
    /** @type {object[]} */
    this.groups = [];
    this.drawRange = { start: 0, count: Infinity };
  }

  /** @param {string} name @param {FakeBufferAttribute} attr @returns {this} */
  setAttribute(name, attr) {
    this.attributes[name] = attr;
    return this;
  }

  /** @param {string} name @returns {FakeBufferAttribute|undefined} */
  getAttribute(name) {
    return this.attributes[name];
  }

  /** @param {FakeBufferAttribute} idx @returns {this} */
  setIndex(idx) {
    this.index = idx;
    return this;
  }

  /** @param {string} name @returns {this} */
  deleteAttribute(name) {
    delete this.attributes[name];
    return this;
  }

  /** @returns {FakeBufferGeometry} a copy with the index dropped, as the real one does */
  toNonIndexed() {
    const g = new FakeBufferGeometry();
    g.attributes = { ...this.attributes };
    g.index = null;
    return g;
  }

  /** @returns {FakeBufferGeometry} */
  clone() {
    return this.toNonIndexed();
  }

  computeVertexNormals() {
    return this;
  }

  computeBoundingSphere() {
    return this;
  }

  center() {
    return this;
  }

  scale() {
    return this;
  }

  translate() {
    return this;
  }

  rotateX() {
    return this;
  }

  rotateY() {
    return this;
  }

  rotateZ() {
    return this;
  }

  applyMatrix4() {
    return this;
  }

  dispose() {}
}

/** @type {Record<string, new () => FakeBufferGeometry>} */
const geometryShapes = {};
for (const name of [
  "BoxGeometry",
  "CircleGeometry",
  "ConeGeometry",
  "CylinderGeometry",
  "DodecahedronGeometry",
  "ExtrudeGeometry",
  "IcosahedronGeometry",
  "LatheGeometry",
  "OctahedronGeometry",
  "PlaneGeometry",
  "RingGeometry",
  "ShapeGeometry",
  "SphereGeometry",
  "TorusGeometry",
  "TorusKnotGeometry",
  "TubeGeometry",
]) {
  // A library shape is indexed, so a merge has to take the toNonIndexed branch.
  geometryShapes[name] = class extends FakeBufferGeometry {
    constructor() {
      super();
      this.index = new FakeBufferAttribute(new Uint32Array([0, 1, 2]), 1);
    }
  };
}

const THREE = makeUniversal("THREE");
for (const [name, cls] of Object.entries(geometryShapes)) THREE[name] = cls;
THREE.BufferGeometry = FakeBufferGeometry;
THREE.InstancedBufferGeometry = FakeBufferGeometry;
THREE.BufferAttribute = FakeBufferAttribute;
THREE.InstancedBufferAttribute = FakeBufferAttribute;
THREE.Float32BufferAttribute = FakeBufferAttribute;
THREE.ShapeUtils = ShapeUtils;
THREE.Clock = FakeClock;
THREE.Vector3 = FakeVector3;

THREE.__onBeforeCompileHooks = onBeforeCompileHooks;

export default THREE;
export {
  FakeBufferAttribute,
  FakeBufferGeometry,
  FakeClock,
  geometries,
  ShapeUtils,
  FakeVector3,
  allValues,
  created,
  findWith,
  onBeforeCompileHooks,
};
