import js from '@eslint/js';
import globals from 'globals';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import jsxA11y from 'eslint-plugin-jsx-a11y';

export default [
  // public/ort/ is ONNX Runtime's own minified wasm glue, copied in by
  // scripts/copy-ort.mjs (gitignored). The old --ext js,jsx never reached .mjs.
  { ignores: ['dist/', 'android/', 'ios/', 'src/device/generated/', 'public/ort/'] },
  js.configs.recommended,
  react.configs.flat.recommended,
  react.configs.flat['jsx-runtime'],
  jsxA11y.flatConfigs.recommended,
  {
    // Flat config lints .js/.mjs/.cjs on its own; .jsx only once a block names it.
    files: ['**/*.{js,jsx,mjs,cjs}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.browser, ...globals.node, ...globals.es2021 },
    },
    settings: { react: { version: '19.3' } },
    plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    rules: {
      // The two rules plugin:react-hooks/recommended carried before v6. Its preset
      // now adds the React Compiler rules too; adopting those is its own change.
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      // The codebase intentionally omits runtime prop-types.
      'react/prop-types': 'off',
      // Every autoFocus moves focus to the field the user just asked for: the
      // first input of a dialog they opened (where WAI-ARIA's dialog pattern
      // wants focus to land) or an inline rename they started. None fires on
      // page load, which is what this rule guards against.
      'jsx-a11y/no-autofocus': 'off',
      // Toggle rows nest their text one span deeper than the default depth (2)
      // looks: <label><span><span>{t(...)}</span></span><input/></label>.
      'jsx-a11y/label-has-associated-control': ['error', { depth: 3 }],
    },
  },
  // Node scripts written as CommonJS.
  { files: ['**/*.cjs'], languageOptions: { sourceType: 'commonjs' } },
  {
    // Requests go through utils/request.js, which drops an answer that arrives
    // after a newer one and turns a failed request into an error with the
    // server's message. The bare calls from before this rule are counted per file
    // in eslint-suppressions.json. Converting one means running
    // `npm run lint:prune` to lower its file's count, which can never go back up.
    files: ['src/**/*.{js,jsx}'],
    ignores: ['src/**/*.test.js', 'src/utils/request.js', 'src/sw/**', 'src/device/**', 'src/demo/**'],
    rules: {
      'no-restricted-syntax': ['error', {
        selector: "CallExpression[callee.name='fetch'], CallExpression[callee.object.name=/^(window|globalThis|self)$/][callee.property.name='fetch']",
        message: 'Load data with useApi, or call fetchJson/sendJson from utils/request.js. If the answer is not JSON (a file, an image), disable this rule for that line and say so.',
      }],
    },
  },
];
