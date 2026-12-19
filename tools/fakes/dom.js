// A stand-in for the browser, for the unit tests: a document that hands back elements, a window that
// records the listeners the script registers, a fetch that answers with the realm's real files, and
// an audio graph that exists without a speaker. The tests drive it: they fire the listeners, click
// the sound button, step the clock and run frames.
//
// This is a test double, not a browser: it is listed in .c8rc.json as excluded from the coverage
// gate, because its job is to be called, not to be correct.

/**
 * @typedef {object} FakeElement
 * @property {string} id
 * @property {Record<string, any>} style
 * @property {Set<string>} classes
 * @property {{add: Function, remove: Function, toggle: Function, contains: Function}} classList
 * @property {Record<string, Function[]>} listeners
 * @property {Function} addEventListener
 * @property {Function} removeEventListener
 * @property {Function} getContext
 * @property {Function} canPlayType
 * @property {Function} play
 * @property {Function} pause
 * @property {Function} load
 * @property {string} src
 * @property {number} currentTime
 * @property {number} duration
 * @property {number} volume
 * @property {string} tagName
 * @property {Function} remove
 * @property {Function} appendChild
 * @property {Function} setAttribute
 * @property {Function} getAttribute
 * @property {boolean} removed
 * @property {string} textContent
 * @property {number} width
 * @property {number} height
 */

/**
 * The 2D drawing surface the script paints its textures on. Every method it may call is here and
 * does nothing: the script only needs the calls to exist, and the pixels are never read back.
 * @returns {Record<string, any>}
 */
function canvasContext() {
  /** @type {Record<string, any>} */
  const gradient = { addColorStop() {} };
  return {
    canvas: {},
    fillRect() {},
    strokeRect() {},
    clearRect() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    ellipse() {},
    rect() {},
    fill() {},
    stroke() {},
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    scale() {},
    setTransform() {},
    drawImage() {},
    putImageData() {},
    getImageData: () => ({
      data: new Uint8ClampedArray(4),
      width: 1,
      height: 1,
    }),
    createImageData: () => ({
      data: new Uint8ClampedArray(4),
      width: 1,
      height: 1,
    }),
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    createPattern: () => ({}),
    measureText: () => ({ width: 8 }),
    fillText() {},
    strokeText() {},
    globalAlpha: 1,
    globalCompositeOperation: "source-over",
    font: "",
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    textAlign: "start",
    textBaseline: "alphabetic",
    shadowBlur: 0,
    shadowColor: "",
  };
}

/**
 * One element, in the shape the script uses: a class list it toggles, a style it writes, listeners
 * it registers, and a canvas it paints on.
 * @param {string} id
 * @returns {FakeElement}
 */
/** What the audio element answers to canPlayType, set by install for a browser that plays nothing. */
let canPlayAnswer = "probably";

/** @param {string} id */
function makeElement(id) {
  /** @type {Record<string, Function[]>} */
  const listeners = {};
  const classes = new Set();
  /** @type {FakeElement} */
  const el = {
    id,
    style: {},
    classes,
    classList: {
      /** @param {string} c */
      add(c) {
        classes.add(c);
      },
      /** @param {string} c */
      remove(c) {
        classes.delete(c);
      },
      /** @param {string} c */
      toggle(c) {
        if (classes.has(c)) classes.delete(c);
        else classes.add(c);
      },
      /** @param {string} c */
      contains: (c) => classes.has(c),
    },
    listeners,
    /**
     * @param {string} type
     * @param {Function} fn
     */
    addEventListener(type, fn) {
      (listeners[type] ||= []).push(fn);
    },
    /**
     * @param {string} type
     * @param {Function} fn
     */
    removeEventListener(type, fn) {
      listeners[type] = (listeners[type] || []).filter((f) => f !== fn);
    },
    getContext: () => canvasContext(),
    canPlayType: () => canPlayAnswer,
    play: () => Promise.resolve(),
    pause() {},
    load() {},
    src: "",
    currentTime: 0,
    duration: 1,
    volume: 1,
    remove() {
      el.removed = true;
    },
    appendChild() {},
    setAttribute() {},
    getAttribute: () => null,
    removed: false,
    tagName: id,
    textContent: "",
    width: 512,
    height: 512,
  };
  return el;
}

/**
 * The audio graph: nodes that connect to each other and oscillators that start and stop. It records
 * what was made, so a test can see the score build its voices.
 */
/**
 * @param {{stopThrows?: boolean, audioState?: string}} [opts]
 */
function makeAudio(opts) {
  const o = opts || {};
  /** @type {Record<string, number>} */
  const made = {};
  /** @param {string} name */
  const count = (name) => {
    made[name] = (made[name] || 0) + 1;
  };
  /**
   * An AudioParam: a value, and every scheduling method the script may call on it. The methods are
   * answered by a proxy rather than listed, so a method the script uses tomorrow still exists.
   * @param {number} [value]
   * @returns {any}
   */
  const param = (/** @type {number} */ value = 0) =>
    new Proxy(/** @type {any} */ ({ value }), {
      get(t, prop) {
        if (prop in t) return t[prop];
        return () => t;
      },
      set(t, prop, v) {
        t[prop] = v;
        return true;
      },
    });
  /** @returns {any} */
  const node = () => {
    /** @type {any} */
    const n = {
      connect: () => n,
      disconnect: () => n,
      gain: param(1),
      frequency: param(0),
      detune: param(0),
      Q: param(0),
      pan: param(0),
      threshold: param(0),
      knee: param(0),
      ratio: param(0),
      attack: param(0),
      release: param(0),
      type: "",
      loop: false,
      buffer: null,
      onended: null,
      start() {},
      stop() {
        // A node can be stopped twice on a phone, and the page guards its own stop for that.
        if (o.stopThrows) throw new Error("the node is already stopped");
      },
    };
    return n;
  };
  return {
    made,
    context: class {
      constructor() {
        this.currentTime = 0;
        this.state = o.audioState || "running";
        this.sampleRate = 44100;
        this.destination = node();
      }
      /** @returns {any} */
      createGain() {
        count("gain");
        return node();
      }
      /** @returns {any} */
      createOscillator() {
        count("oscillator");
        return node();
      }
      /** @returns {any} */
      createBiquadFilter() {
        count("biquad");
        return node();
      }
      /** @returns {any} */
      createDynamicsCompressor() {
        count("compressor");
        return node();
      }
      /** @returns {any} */
      createStereoPanner() {
        count("panner");
        return node();
      }
      /** @returns {any} */
      createConvolver() {
        count("convolver");
        return node();
      }
      /** @returns {any} */
      createBufferSource() {
        count("bufferSource");
        return node();
      }
      /**
       * @param {number} channels
       * @param {number} length
       * @param {number} rate
       * @returns {any}
       */
      createBuffer(channels, length, rate) {
        count("buffer");
        return {
          numberOfChannels: channels,
          length,
          sampleRate: rate,
          getChannelData: () => new Float32Array(length),
        };
      }
      /**
       * @param {ArrayBuffer} data
       * @returns {Promise<any>}
       */
      decodeAudioData(data) {
        count("decode");
        return Promise.resolve({
          duration: 1,
          numberOfChannels: 1,
          sampleRate: 44100,
          length: data.byteLength,
          getChannelData: () => new Float32Array(8),
        });
      }
      /** @returns {Promise<void>} */
      resume() {
        this.state = "running";
        return Promise.resolve();
      }
      /** @returns {Promise<void>} */
      close() {
        return Promise.resolve();
      }
    },
  };
}

/**
 * Install the fake browser on the global object, with the realm's own files behind fetch.
 * @param {{root?: string, now?: () => number, capsShort?: boolean, far?: number, noScore?: boolean, noLength?: boolean, stopThrows?: boolean, noAudio?: boolean, audioState?: string, canPlay?: string, search?: string, dpr?: number, failFetch?: string}} [opts]
 * @returns {{
 *   elements: Map<string, FakeElement>,
 *   listeners: Record<string, Function[]>,
 *   audio: ReturnType<typeof makeAudio>,
 *   frames: Function[],
 *   intervals: {fn: Function, ms: number}[],
 *   clockObj?: {elapsed: number},
 *   clock: {t: number},
 *   fetched: string[],
 *   fire: (type: string, event?: any) => void,
 *   element: (id: string) => FakeElement,
 *   runFrames: (n: number, stepMs?: number) => void,
 * }}
 */
function install(opts) {
  const o = opts || {};
  // The stand-in is not a Document and not a Window: it has the handful of members the realm's
  // script uses, and the type it is assigned to would ask for two hundred and sixty more.
  const g = /** @type {any} */ (globalThis);
  const root = o.root || "/workspace/fantasi/docs";
  /** @type {Map<string, FakeElement>} */
  const elements = new Map();
  /** @type {Record<string, Function[]>} */
  const listeners = {};
  /** @type {Function[]} */
  const frames = [];
  /** @type {{fn: Function, ms: number}[]} */
  const intervals = [];
  /** @type {string[]} */
  const fetched = [];
  const audio = makeAudio({
    stopThrows: o.stopThrows,
    audioState: o.audioState,
  });

  /**
   * @param {string} id
   * @returns {FakeElement}
   */
  const element = (id) => {
    if (!elements.has(id)) elements.set(id, makeElement(id));
    return /** @type {FakeElement} */ (elements.get(id));
  };

  const document = {
    getElementById: element,
    querySelector: (/** @type {string} */ sel) => element(sel),
    querySelectorAll: () => [],
    createElement: (/** @type {string} */ tag) => {
      const el = makeElement(tag);
      el.tagName = tag;
      return el;
    },
    addEventListener(/** @type {string} */ type, /** @type {Function} */ fn) {
      (listeners["document:" + type] ||= []).push(fn);
    },
    removeEventListener() {},
    body: makeElement("body"),
    documentElement: makeElement("html"),
  };

  const addEventListener = (
    /** @type {string} */ type,
    /** @type {Function} */ fn,
  ) => {
    (listeners[type] ||= []).push(fn);
  };

  const performance = {
    now: o.now || (() => Date.now()),
  };

  const clock = { t: 0 };

  g.document = document;
  g.window = globalThis;
  g.innerWidth = 412;
  g.innerHeight = 892;
  // A screen that reports no pixel ratio at all, which is what the page's fallback is for.
  g.devicePixelRatio = o.dpr === undefined ? 2 : o.dpr;
  g.addEventListener = addEventListener;
  g.removeEventListener = () => {};
  g.location = { search: o.search || "", href: "http://localhost/", hash: "" };
  if (o.canPlay !== undefined) canPlayAnswer = o.canPlay;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    get: () => ({
      userAgent: "node",
      maxTouchPoints: 0,
      hardwareConcurrency: 4,
    }),
  });
  g.matchMedia = () => ({ matches: false, addEventListener() {} });
  g.performance = performance;
  // A browser with no Web Audio at all, and one whose context is suspended until a gesture: the
  // page has a branch for each.
  if (!o.noAudio) {
    g.AudioContext = audio.context;
    g.webkitAudioContext = audio.context;
  }
  g.requestAnimationFrame = (/** @type {Function} */ cb) => {
    frames.push(cb);
    return frames.length;
  };
  g.cancelAnimationFrame = () => {};
  g.setInterval = (/** @type {Function} */ fn, /** @type {number} */ ms) => {
    intervals.push({ fn, ms });
    return intervals.length;
  };
  g.clearInterval = () => {};
  g.fetch = async (/** @type {string} */ url) => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const clean = String(url).split("?")[0].replace(/^\.\//, "");
    fetched.push(clean);
    const file = path.join(root, clean);
    // The far section of the baked scene is empty: the full-city bake empties it, and the block
    // that draws distant houses off it is written to run when it is not. A count here puts that
    // many houses into a copy of the scene, so the block runs against the shape the bake is
    // supposed to produce rather than against nothing.
    const far = o.far || 0;
    // The caps file is the realm's own binary blob, and the page is written to survive a bad one:
    // this answer is a body-less response of the wrong bytes, which is both of the ways a phone
    // meets it (no content-length to measure the download by, and bytes the parser refuses).
    const caps = clean === "caps.bin";
    // A deploy whose scene or manifest is missing: the loader's own failure path.
    if (o.failFetch && clean === o.failFetch) {
      return {
        ok: false,
        status: 404,
        headers: { get: () => null },
        body: null,
        arrayBuffer: async () => new ArrayBuffer(0),
        json: async () => ({}),
        text: async () => "",
      };
    }
    // The score is fetched when the sound starts, and the page has a fallback for the case where it
    // cannot be: a 404 is how a phone meets a score file that did not ship.
    if (o.noScore && clean.startsWith("score.")) {
      return {
        ok: false,
        status: 404,
        headers: { get: () => null },
        body: null,
        arrayBuffer: async () => new ArrayBuffer(0),
        json: async () => ({}),
        text: async () => "",
      };
    }
    /** @type {Buffer} */
    let body = fs.readFileSync(file);
    if (far && clean === "scene.bin") {
      // Eight floats a house: x, z, three scales, then a colour. The far section sits at the end
      // of the buffer, which is where the manifest already says it starts.
      const houses = new Float32Array(far * 8);
      for (let i = 0; i < far; i++) {
        houses[i * 8] = 40 + i * 30;
        houses[i * 8 + 1] = -20 - i * 25;
        houses[i * 8 + 2] = 6;
        houses[i * 8 + 3] = 8;
        houses[i * 8 + 4] = 6;
        houses[i * 8 + 5] = 120;
        houses[i * 8 + 6] = 130;
        houses[i * 8 + 7] = 140;
      }
      body = Buffer.concat([body, Buffer.from(houses.buffer)]);
    }
    if (far && clean === "manifest.json") {
      const m = JSON.parse(body.toString("utf8"));
      // The far section starts where the baked scene ends, which is the offset the manifest
      // already gives it; the houses above are appended exactly there.
      m.sections.far = {
        offset: m.sections.far.offset,
        length: far * 8 * 4,
        dtype: "f32",
        count: far * 8,
      };
      body = Buffer.from(JSON.stringify(m));
    }
    const audio_ = clean.endsWith(".ogg") || clean.endsWith(".m4a");
    return {
      ok: true,
      status: 200,
      headers: {
        get: (/** @type {string} */ h) =>
          h === "content-length" && !caps && !o.noLength
            ? String(body.length)
            : null,
      },
      // The scene and the caps arrive as a stream, which is the branch the loader takes on a real
      // connection; an audio file arrives whole, which is the other branch.
      body:
        audio_ || caps
          ? null
          : {
              /** @returns {any} */
              getReader() {
                let done = false;
                return {
                  /** @returns {Promise<{done: boolean, value?: Uint8Array}>} */
                  read: async () => {
                    if (done) return { done: true };
                    done = true;
                    return { done: false, value: new Uint8Array(body) };
                  },
                };
              },
            },
      arrayBuffer: async () =>
        // A caps file whose header promises more than the bytes carry: the parser reads past the
        // end and throws, which is the state the page's own catch is for.
        caps && o.capsShort
          ? new Uint8Array([1, 0, 0, 0]).buffer
          : body.buffer.slice(
              body.byteOffset,
              body.byteOffset + body.byteLength,
            ),
      json: async () => JSON.parse(body.toString("utf8")),
      text: async () => body.toString("utf8"),
    };
  };

  return {
    elements,
    listeners,
    audio,
    frames,
    intervals,
    fetched,
    clock,
    /**
     * Fire the listeners registered for a type on the window.
     * @param {string} type
     * @param {any} [event]
     */
    fire(type, event) {
      for (const fn of listeners[type] || []) fn(event);
    },
    element,
    /**
     * Run the animation loop n times, moving the realm's clock forward between frames.
     * @param {number} n
     * @param {number} [stepMs]
     */
    runFrames(n, stepMs) {
      const step = stepMs || 1000;
      for (let i = 0; i < n; i++) {
        const cb = frames.shift();
        if (!cb) return;
        if (this.clockObj) this.clockObj.elapsed += step / 1000;
        clock.t += step / 1000;
        cb();
      }
    },
  };
}

export { canvasContext, install, makeElement };
