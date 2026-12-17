'use strict';
// Both the installer and the test fixture use the same closed set of app files.
const path = require('node:path');
const { source, mac, diagnostics } = require('./runtime.json');
const { helpers } = require('../platform/windows/build-native.cjs');
const root = path.resolve(__dirname, '..');
const app = path.join(root, 'build/app');
const native = path.join(root, 'build/native');
const entries = {
  orbit: 'dashboard/orbit.jsx',
  welcome: 'settings/welcome.jsx',
  companion: 'mobile/companion.jsx',
  pairing: 'mobile/pairing.jsx',
};
const bundles = Object.keys(entries).flatMap(name => [name + '.bundle.js', name + '.bundle.css']);
const shared = [...source, ...bundles, 'package.json', 'LICENSE.md', 'UI-LICENSES.md', 'pacer-strip.png'];
const windows = [...shared, 'pacer-strip.ico', ...helpers.filter(name => name !== 'IconTools.exe')];
for (const list of [windows, mac, diagnostics]) {
  if (new Set(list).size !== list.length) throw Error('Duplicate entry in the runtime manifest');
  for (const file of list) {
    if (!/^[\w-]+(?:\/[\w-]+)*(?:\.[\w-]+)+$/.test(file) || /\.(?:local|test)\./i.test(file)) {
      throw Error('Unsafe runtime file ' + file + '. Only ship explicit project paths.');
    }
  }
}
module.exports = { root, app, native, entries, source, mac, diagnostics, windows, shared };
