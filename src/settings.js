const path = require('path');

const DEFAULTS = {
  scanIntervalSeconds: 120,
  scanTimerEnabled: false,
  autoTransferEnabled: false,
  autoTransferIntervalSeconds: 120,
};
const MIN_INTERVAL_SECONDS = 30;

function validate(partial) {
  if (!partial || typeof partial !== 'object') return 'settings must be an object';
  for (const [key, value] of Object.entries(partial)) {
    if (!(key in DEFAULTS)) return `unknown setting: ${key}`;
    if (typeof DEFAULTS[key] === 'boolean') {
      if (typeof value !== 'boolean') return `${key} must be true or false`;
    } else if (!Number.isInteger(value) || value < MIN_INTERVAL_SECONDS) {
      return `${key} must be a whole number of at least ${MIN_INTERVAL_SECONDS}`;
    }
  }
  return null;
}

// Per-machine settings file, kept in Electron's userData folder.
function createSettings(filePath, deps = {}) {
  const fsp = deps.fsp || require('fs').promises;
  let cache = null;

  async function load() {
    if (cache) return cache;
    let stored = {};
    try {
      stored = JSON.parse(await fsp.readFile(filePath, 'utf8'));
    } catch (e) { /* missing or unreadable: use defaults */ }
    const clean = {};
    for (const key of Object.keys(DEFAULTS)) {
      if (key in stored && validate({ [key]: stored[key] }) === null) clean[key] = stored[key];
    }
    cache = { ...DEFAULTS, ...clean };
    return cache;
  }

  return {
    async get() {
      return { ...(await load()) };
    },
    async set(partial) {
      const problem = validate(partial);
      if (problem) return { ok: false, reason: problem };
      const next = { ...(await load()), ...partial };
      try {
        await fsp.mkdir(path.dirname(filePath), { recursive: true });
        await fsp.writeFile(filePath, JSON.stringify(next, null, 2), 'utf8');
      } catch (e) {
        return { ok: false, reason: `cannot save settings: ${e.code || e.message}` };
      }
      cache = next;
      return { ok: true, settings: { ...next } };
    },
  };
}

module.exports = { createSettings, DEFAULTS, MIN_INTERVAL_SECONDS };
