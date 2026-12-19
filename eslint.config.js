// Lint for the realm's scripts and the checks. CI only; nothing here changes the page.
const js = require("@eslint/js"),
  globals = require("globals");

// The rules that stop a failure going quiet, shared by every block below.
const failuresSurface = {
  "no-empty": ["error", { allowEmptyCatch: false }],
  "no-useless-catch": "error",
  "no-throw-literal": "error",
  "no-empty-function": "error",
};

module.exports = [
  {
    ignores: [
      "node_modules/**",
      "coverage/**",
      ".tools/**",
      // three.js, as it ships: a vendored build, not our source.
      "docs/lib/**",
      "docs/v2/lib/**",
      "site/v2/lib/**",
      // Console snippets pasted into the lab pages by hand: not modules, not scripts.
      "docs/lab/tests/**",
    ],
  },
  {
    files: ["docs/**/*.js", "site/**/*.js"],
    languageOptions: {
      sourceType: "module",
      ecmaVersion: 2022,
      globals: { ...globals.browser },
    },
    rules: { ...js.configs.recommended.rules, ...failuresSurface },
  },
  {
    files: ["tools/**/*.js", "eslint.config.js"],
    languageOptions: {
      sourceType: "commonjs",
      ecmaVersion: 2022,
      globals: { ...globals.node },
    },
    rules: { ...js.configs.recommended.rules, ...failuresSurface },
  },
  {
    // The test doubles and the module hooks are ES modules: they are loaded by the page script's
    // own import graph, not by node's CommonJS loader. This block sits after the CommonJS one
    // because a later block wins, and tools/**/*.js would otherwise claim them.
    files: ["tools/fakes/**/*.js", "tools/loader.mjs", "tools/unit_tests.js"],
    languageOptions: {
      sourceType: "module",
      ecmaVersion: 2022,
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      ...js.configs.recommended.rules,
      ...failuresSurface,
      // A stand-in's whole job is to accept a call and do nothing with it: the drawing methods,
      // the audio nodes' start and stop, the element's remove. Empty bodies are the point here,
      // and only here.
      "no-empty-function": "off",
    },
  },
];
