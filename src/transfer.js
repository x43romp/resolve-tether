const path = require('path');
const { LOCKED_CODES } = require('./copy');

function copyFailureReason(code) {
  if (code === 'SIZE_MISMATCH') return 'copy-size-mismatch';
  if (LOCKED_CODES.includes(code)) return 'copy-failed-locked';
  return 'copy-failed';
}

// Processes stray clips one at a time. One clip failing never stops the run.
async function transfer({
  pending, projectDir, getCurrentPath, hashFile, copyToAssets, tetherStore,
  replaceClip, freeSpace, statSize, onProgress = () => {},
}) {
  const assetsDir = path.join(projectDir, 'Assets');

  let total = 0;
  for (const clip of pending) {
    try { total += await statSize(clip.filePath); } catch (e) { /* reported per clip later */ }
  }
  const free = await freeSpace(projectDir);
  if (free !== null && total > free) {
    return { ok: false, reason: `Not enough free space: ${total} bytes are pending and ${free} bytes are free. Nothing was copied.` };
  }

  const tether = await tetherStore.read(projectDir);
  if (!tether.ok) return { ok: false, reason: tether.reason };
  const known = { ...tether.data.files };

  const results = [];
  let index = 0;
  for (const clip of pending) {
    let result;
    try {
      result = await transferOne(clip);
    } catch (e) {
      result = { status: 'failed', reason: `unexpected: ${e.message}` };
    }
    const full = { id: clip.id, name: clip.name, filePath: clip.filePath, ...result };
    results.push(full);
    index += 1;
    onProgress({ index, total: pending.length, result: full });
  }
  return { ok: true, results };

  async function relink(clipId, targetPath, okStatus) {
    let linked = false;
    try { linked = await replaceClip(clipId, targetPath); } catch (e) { linked = false; }
    return linked ? { status: okStatus } : { status: 'failed', reason: 'relink-failed' };
  }

  async function transferOne(clip) {
    const current = await getCurrentPath(clip.id);
    if (current !== clip.filePath) return { status: 'changed-since-scan' };

    let hash;
    let size;
    try {
      size = await statSize(current);
      hash = await hashFile(current);
    } catch (e) {
      return { status: 'failed', reason: 'hash-failed', detail: e.code };
    }

    const recorded = known[hash];
    let filename;
    let alreadyRecorded = false;
    if (recorded) {
      filename = recorded.filename;
      alreadyRecorded = true;
      const targetPath = path.join(assetsDir, filename);
      let existing = null;
      try { existing = await statSize(targetPath); } catch (e) { existing = null; }
      if (existing !== null) {
        if (existing !== recorded.size) return { status: 'failed', reason: 'size-mismatch' };
        return relink(clip.id, targetPath, 'duplicate');
      }
      // Recorded copy is gone: copy again under the recorded name.
    } else {
      filename = `${hash.slice(0, 8)}_${path.basename(current)}`;
      const targetPath = path.join(assetsDir, filename);
      let existing = null;
      try { existing = await statSize(targetPath); } catch (e) { existing = null; }
      if (existing !== null) {
        if (existing !== size) return { status: 'name-collision' };
        // Same name and size: treat as already copied; record it below.
      }
    }

    const targetPath = path.join(assetsDir, filename);
    let needCopy = true;
    if (!recorded) {
      try { needCopy = (await statSize(targetPath)) !== size; } catch (e) { needCopy = true; }
    }
    if (needCopy) {
      const copied = await copyToAssets(current, assetsDir, filename);
      if (!copied.ok) return { status: 'failed', reason: copyFailureReason(copied.code), detail: copied.code };
    }

    if (!alreadyRecorded) {
      const entry = {
        original: path.basename(current),
        filename,
        copiedAt: new Date().toISOString(),
        size,
      };
      const saved = await tetherStore.addEntries(projectDir, { [hash]: entry });
      if (!saved.ok) return { status: 'failed', reason: 'record-failed', detail: saved.reason };
      known[hash] = entry;
    }
    return relink(clip.id, targetPath, 'copied');
  }
}

module.exports = { transfer };
