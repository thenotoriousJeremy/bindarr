import js from '@eslint/js'
import globals from 'globals'
import react from 'eslint-plugin-react'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'

export default [
  // public/ort is copied from onnxruntime-web by scripts/copy-ort.mjs (git-ignored).
  { ignores: ['dist', 'node_modules', 'android', 'ios', 'public/ort'] },
  js.configs.recommended,
  react.configs.flat.recommended,
  react.configs.flat['jsx-runtime'],
  {
    files: ['**/*.{js,jsx,mjs,cjs}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.browser, ...globals.node },
    },
    settings: { react: { version: '18.2' } },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      // The two classic hooks rules only. react-hooks v7's `recommended` preset
      // also enables the React Compiler rules, which this codebase does not target.
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      // ESLint 9 changed the caughtErrors default to 'all'; keep the v8 behaviour.
      'no-unused-vars': ['error', { caughtErrors: 'none' }],
      // The codebase intentionally omits runtime prop-types.
      'react/prop-types': 'off',
    },
  },
]
