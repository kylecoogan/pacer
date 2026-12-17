'use strict';
const fs = require('node:fs');
const path = require('node:path');

function directories(root) {
  try {
    return fs.readdirSync(root, { withFileTypes: true })
      .filter(entry => entry.isDirectory() || entry.isSymbolicLink())
      .map(entry => entry.name);
  } catch { return []; }
}

function executable(dir) {
  const file = path.join(dir, 'claude.exe');
  try { return fs.statSync(file).isFile() ? file : null; }
  catch { return null; }
}

// Preserve Desktop, standalone and PATH precedence. where.exe also searches
// the working directory and returns paths in the current console code page.
function find() {
  const { LOCALAPPDATA, USERPROFILE, PATH } = process.env;
  if (LOCALAPPDATA && path.isAbsolute(LOCALAPPDATA)) {
    const root = path.join(LOCALAPPDATA, 'Packages', 'Claude_pzs8sxrjxfjjc',
      'LocalCache', 'Roaming', 'Claude', 'claude-code');
    const versions = directories(root).filter(name => /^\d+\.\d+\.\d+$/.test(name))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    for (const version of versions) {
      const base = path.join(root, version);
      for (const build of directories(base)) {
        const found = executable(path.join(base, build));
        if (found) return found;
      }
    }
  }
  if (USERPROFILE && path.isAbsolute(USERPROFILE)) {
    const found = executable(path.join(USERPROFILE, '.local', 'bin'));
    if (found) return found;
  }
  for (const entry of (PATH || '').split(path.delimiter)) {
    const dir = entry.trim().replace(/^"(.*)"$/, '$1');
    if (!/^[a-z]:[\\/]/i.test(dir)) continue;
    const found = executable(dir);
    if (found) return found;
  }
  return null;
}
module.exports = { find };
