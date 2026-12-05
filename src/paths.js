const path = require('path');

// Comparison is case-insensitive on every platform (see the design document).
function norm(p, lib) {
  return lib.resolve(String(p)).toLowerCase();
}

function isInside(child, parent, lib = path) {
  if (!child || !parent) return false;
  const rel = lib.relative(norm(parent, lib), norm(child, lib));
  if (rel === '') return true;
  return !rel.startsWith('..') && !lib.isAbsolute(rel);
}

function matchesIgnore(filePath, ignorePaths, lib = path) {
  return (ignorePaths || []).some((ig) => isInside(filePath, ig, lib));
}

module.exports = { isInside, matchesIgnore };
