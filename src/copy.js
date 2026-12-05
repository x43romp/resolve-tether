const path = require('path');

const LOCKED_CODES = ['EBUSY', 'EPERM', 'EACCES'];
const RETRY_DELAYS_MS = [1000, 2000, 4000];

async function removeQuietly(fsp, p) {
  try { await fsp.rm(p, { force: true }); } catch (e) { /* nothing to clean */ }
}

// Copies source to <assetsDir>/<targetName> through a .part file.
// Returns { ok: true, size } or { ok: false, code }.
async function copyToAssets(source, assetsDir, targetName, deps = {}) {
  const fsp = deps.fsp || require('fs').promises;
  const sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const delays = deps.delays || RETRY_DELAYS_MS;
  const part = path.join(assetsDir, `.${targetName}.part`);
  const target = path.join(assetsDir, targetName);

  try {
    await fsp.mkdir(assetsDir, { recursive: true });
  } catch (e) {
    return { ok: false, code: e.code || 'ERR' };
  }

  let attempt = 0;
  for (;;) {
    try {
      await fsp.copyFile(source, part);
      const [a, b] = await Promise.all([fsp.stat(source), fsp.stat(part)]);
      if (a.size !== b.size) {
        await removeQuietly(fsp, part);
        return { ok: false, code: 'SIZE_MISMATCH' };
      }
      await fsp.rename(part, target);
      return { ok: true, size: b.size };
    } catch (e) {
      await removeQuietly(fsp, part);
      if (LOCKED_CODES.includes(e.code) && attempt < delays.length) {
        await sleep(delays[attempt]);
        attempt += 1;
        continue;
      }
      return { ok: false, code: e.code || 'ERR' };
    }
  }
}

module.exports = { copyToAssets, LOCKED_CODES, RETRY_DELAYS_MS };
