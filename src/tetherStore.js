const path = require('path');

const FILE_NAME = 'tether.json';
const RENAME_DELAYS_MS = [100, 200, 400];

function emptyData() {
  return { version: 1, files: {}, ignorePaths: [] };
}

// Returns { ok: true, data } or { ok: false, reason }.
async function read(dir, deps = {}) {
  const fsp = deps.fsp || require('fs').promises;
  let text;
  try {
    text = await fsp.readFile(path.join(dir, FILE_NAME), 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return { ok: true, data: emptyData() };
    return { ok: false, reason: `cannot read ${FILE_NAME}: ${e.code || e.message}` };
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { ok: false, reason: `${FILE_NAME} is not valid JSON; it was left unchanged` };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, reason: `${FILE_NAME} has an unexpected shape; it was left unchanged` };
  }
  if (typeof data.version === 'number' && data.version > 1) {
    return { ok: false, reason: `${FILE_NAME} was written by a newer version of Tether (version ${data.version}); update the plugin` };
  }
  return {
    ok: true,
    data: {
      version: 1,
      files: data.files && typeof data.files === 'object' ? data.files : {},
      ignorePaths: Array.isArray(data.ignorePaths) ? data.ignorePaths : [],
    },
  };
}

// Re-reads the file, applies mutate(data), writes a temp file, renames it over tether.json.
async function update(dir, mutate, deps = {}) {
  const fsp = deps.fsp || require('fs').promises;
  const sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const delays = deps.delays || RENAME_DELAYS_MS;

  const current = await read(dir, deps);
  if (!current.ok) return current;
  const next = mutate(current.data);

  const target = path.join(dir, FILE_NAME);
  const tmp = path.join(dir, `${FILE_NAME}.${process.pid}.tmp`);
  try {
    await fsp.writeFile(tmp, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  } catch (e) {
    return { ok: false, reason: `cannot write ${FILE_NAME}: ${e.code || e.message}` };
  }

  let attempt = 0;
  for (;;) {
    try {
      await fsp.rename(tmp, target);
      return { ok: true, data: next };
    } catch (e) {
      if (attempt < delays.length) {
        await sleep(delays[attempt]);
        attempt += 1;
        continue;
      }
      try { await fsp.rm(tmp, { force: true }); } catch (e2) { /* ignore */ }
      return { ok: false, reason: `cannot replace ${FILE_NAME}: ${e.code || e.message}` };
    }
  }
}

// entries: { <hash>: { original, filename, copiedAt, size } }. Existing keys win.
function addEntries(dir, entries, deps) {
  return update(dir, (data) => {
    const files = { ...data.files };
    for (const [hash, entry] of Object.entries(entries)) {
      if (!(hash in files)) files[hash] = entry;
    }
    return { ...data, files };
  }, deps);
}

function setIgnorePaths(dir, ignorePaths, deps) {
  return update(dir, (data) => ({ ...data, ignorePaths: [...ignorePaths] }), deps);
}

module.exports = { read, update, addEntries, setIgnorePaths, FILE_NAME };
