const path = require('path');
const { isInside, matchesIgnore } = require('./paths');

// Read-only. Classifies every clip as missing, ignored, clean, or stray.
async function scan({ listClips, getProjectMediaLocation, readTether, fileExists, isDirectory, lib = path }) {
  const projectDir = await getProjectMediaLocation();
  if (!projectDir) {
    return { ok: false, reason: 'This project has no media location set (projectMediaLocation is empty).' };
  }
  if (!(await isDirectory(projectDir))) {
    return { ok: false, reason: `The project media location does not exist or is not a folder: ${projectDir}` };
  }
  const tether = await readTether(projectDir);
  if (!tether.ok) return { ok: false, reason: tether.reason };
  const ignorePaths = tether.data.ignorePaths;

  const clips = await listClips();
  const results = [];
  for (const clip of clips) {
    let status;
    if (!clip.filePath || !(await fileExists(clip.filePath))) status = 'missing';
    else if (matchesIgnore(clip.filePath, ignorePaths, lib)) status = 'ignored';
    else if (isInside(clip.filePath, projectDir, lib)) status = 'clean';
    else status = 'stray';
    results.push({ id: clip.id, name: clip.name, filePath: clip.filePath, status });
  }
  return { ok: true, projectDir, results };
}

module.exports = { scan };
