const nodeGlobals = {
  require: 'readonly', module: 'writable', process: 'readonly', __dirname: 'readonly',
  console: 'readonly', setTimeout: 'readonly', clearTimeout: 'readonly',
  setInterval: 'readonly', clearInterval: 'readonly', Buffer: 'readonly',
};
const browserGlobals = { window: 'readonly', document: 'readonly', console: 'readonly' };
const rules = { eqeqeq: 'error', 'no-unused-vars': 'error', 'no-eval': 'error' };

module.exports = [
  { ignores: ['node_modules/**'] },
  {
    files: ['**/*.js'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'commonjs', globals: nodeGlobals },
    rules,
  },
  {
    files: ['renderer.js'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'script', globals: browserGlobals },
    rules,
  },
];
