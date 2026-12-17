'use strict';
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const { root, app, native, entries, source, mac, diagnostics, windows, shared } = require('./runtime.cjs');
const { name, productName, version, description, license } = require('../package.json');
const helpers = require('../platform/windows/build-native.cjs');

function copy(input, target) {
  const output = path.join(app, target);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.copyFileSync(path.resolve(root, input), output);
}

function bundleUI() {
  for (const [name, entry] of Object.entries(entries)) {
    esbuild.buildSync({
      absWorkingDir: root,
      entryPoints: ['src/ui/' + entry],
      outfile: path.join(app, name + '.bundle.js'),
      bundle: true,
      platform: 'browser',
      target: name === 'companion' ? ['safari16', 'chrome110'] : 'chrome130',
      minify: true,
      jsx: 'automatic',
      loader: { '.woff2': 'dataurl', '.png': 'dataurl' },
      define: { 'process.env.NODE_ENV': '"production"' },
      legalComments: 'inline',
    });
  }
  const packages = ['react', 'react-dom', 'scheduler', 'lucide-react', '@fontsource-variable/dm-sans'];
  const notices = packages.map(pkg => {
    const text = fs.readFileSync(path.join(root, 'node_modules', pkg, 'LICENSE'), 'utf8');
    return '## ' + pkg + '\n\n' + text;
  });
  fs.writeFileSync(path.join(app, 'UI-LICENSES.md'), notices.join('\n\n'));
}

function tagPhonePage() {
  const { assets, fingerprint } = require('../src/mobile/mobile-assets.cjs');
  const file = path.join(app, 'mobile.html');
  const html = fs.readFileSync(file, 'utf8');
  const id = fingerprint(assets(app));
  if (html.split('<html lang="en">').length !== 2 || html.includes('data-pacer-build')) {
    throw Error('Keep one untagged <html lang="en"> in src/mobile.html so phone updates can detect a new build.');
  }
  fs.writeFileSync(file, html.replace('<html lang="en">', '<html lang="en" data-pacer-build="' + id + '">'));
}

function build() {
  fs.mkdirSync(app, { recursive: true });
  for (const file of source) copy('src/' + file, file);
  for (const file of mac) copy('collectors/mac/' + file, 'mac/' + file);
  for (const file of diagnostics) copy('tests/diagnostics/' + file, 'diagnostics/' + file);
  copy('assets/28-Quarter-1024.png', 'pacer-strip.png');
  copy('assets/pacer-strip.ico', 'pacer-strip.ico');
  copy('LICENSE', 'LICENSE.md');
  const meta = { name, productName, version, description, license, main: 'main.cjs', private: true };
  fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify(meta, null, 2) + '\n');
  bundleUI();
  tagPhonePage();
  if (process.platform === 'win32') {
    helpers.build(native);
    for (const file of helpers.helpers) {
      if (windows.includes(file)) copy(path.join(native, file), file);
    }
  }
  for (const file of process.platform === 'win32' ? windows : shared) {
    if (!fs.lstatSync(path.join(app, file)).isFile()) throw Error('Missing runtime file ' + file);
  }
  console.log('Built Pacer ' + version + ' in build/app');
}
if (require.main === module) build();
module.exports = { build };
