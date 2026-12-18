'use strict';
// Audit tracked files (even if subsequently ignored) and new nonignored files.
// Print paths and categories only. Never echo a suspected credential.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const folders = new Set(['assets', 'collectors', 'docs', 'platform', 'server', 'src', 'tests', 'tools']);
const allowedFiles = new Set(['.gitattributes', '.gitignore', '.nvmrc', '.github/workflows/windows.yml', 'README.md',
  'CONTRIBUTING.md', 'SECURITY.md', 'LICENSE', 'LICENSE.md', 'package.json', 'package-lock.json']);
// Files allowed by exact path although their type is not.
const otherTypes = new Set(['platform/windows/LICENSE-v24.19.0', 'server/deploy-wizard.sh']);
const privatePath = /(?:^|\/)(?:(?:preview-data|node_modules|release|build|artifacts|\.pacer)(?:\/|$)|\.env(?:\.|$)|setup\.json|placement\.json|source-launchers\.json|[^/]*\.local(?:\.|$)|[^/]*\.private\.|[^/]*\.log$)/i;
const sensitive = [
  ['private home path', /(?:[a-z]:[\\/]+Users[\\/]+(?!Public[\\/])[^\\/\s"'<>]+(?: [^\\/\s"'<>]+)*[\\/]+|\/(?:Users|home)\/[a-zA-Z0-9_.-]+\/)/i],
  ['private network name', /\btail[a-f0-9]{4,}\.ts\.net\b/i],
  ['credential', /(?:sk-(?:ant|proj)-[\w-]{20,}|gh[pousr]_\w{30,}|github_pat_\w{30,}|tskey-\w+-[\w-]{10,}|AIza[\w-]{35}|-----BEGIN (?:\w+ )?PRIVATE KEY-----)/],
  ['paired browser link', /https?:\/\/[^/\s]+\/#[\w-]{22}\b/],
];

function inspect(file, bytes) {
  const issues = [];
  if (!allowedFiles.has(file) && !folders.has(file.split('/')[0])) issues.push('unexpected top-level path');
  if (privatePath.test(file) || file.split('/').some(part => !part || part === '.' || part === '..')) {
    issues.push('private or unsafe path');
  }
  if (!allowedFiles.has(file) && !/\.(?:js|cjs|jsx|css|cs|html|manifest|webmanifest|json|py|md|png|ico|icns|svg)$/.test(file)
      && !otherTypes.has(file)) issues.push('unexpected file type');
  const signatures = { '.png': '89504e470d0a1a0a', '.ico': '00000100', '.icns': '69636e73' };
  const sig = signatures[path.extname(file)];
  if (sig) {
    if (!/^(assets|docs\/images)\//.test(file) || !bytes.subarray(0, sig.length / 2).equals(Buffer.from(sig, 'hex'))) {
      issues.push('unexpected image location or signature');
    }
  } else if (bytes.includes(0) || !require('node:buffer').isUtf8(bytes)) issues.push('unexpected binary data');
  const text = bytes.toString('utf8');
  for (const [issue, pattern] of sensitive) if (pattern.test(text)) issues.push(issue);
  return issues;
}

function links(file, text, files) {
  const issues = [];
  // Check relative Markdown links and inline HTML images, including fragments.
  for (const match of text.matchAll(/\]\(([^)\s]+)\)|<img\b[^>]*\bsrc="([^"]+)"/g)) {
    const url = match[1] || match[2];
    if (/^(?:https?:|mailto:)/i.test(url)) continue;
    const [raw, fragment] = decodeURIComponent(url).split('#');
    const target = raw ? path.posix.join(path.posix.dirname(file), raw) : file;
    if (/^(?:\/|[a-z]+:|\\)/i.test(raw) || !files.has(target)) {
      issues.push('missing or nonportable relative link');
    } else if (fragment) {
      const headings = [...String(files.get(target)).matchAll(/^#+\s+(.+)$/gm)]
        .map(m => m[1].trim().toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replaceAll(' ', '-'));
      if (!headings.includes(fragment)) issues.push('missing section in ' + target);
    }
  }
  return issues;
}

function list() {
  if (fs.existsSync(path.join(root, '.git'))) {
    return [...new Set(execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
      { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean))];
  }
  // Also work in a source archive without any Git metadata.
  const files = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      if (['node_modules', 'artifacts', 'build', 'release', '.git'].includes(entry.name)) continue;
      const name = path.posix.join(dir, entry.name);
      if (entry.isDirectory()) walk(name);
      else files.push(name);
    }
  }
  walk('');
  return files;
}

function check() {
  const errors = [], files = new Map();
  for (const name of list()) {
    const file = path.join(root, name);
    if (!fs.existsSync(file) || !fs.lstatSync(file).isFile() || fs.realpathSync.native(file) !== file) {
      errors.push(name + ' — missing file or redirected path');
      continue;
    }
    const bytes = fs.readFileSync(file);
    for (const issue of inspect(name, bytes)) errors.push(name + ' — ' + issue);
    files.set(name, name.endsWith('.md') ? bytes.toString('utf8') : null);
  }
  for (const required of ['README.md', '.gitignore', 'package.json', 'package-lock.json', 'src/main.cjs']) {
    if (!files.has(required)) errors.push('Missing ' + required);
  }
  for (const [file, text] of files) {
    if (text) for (const issue of links(file, text, files)) errors.push(file + ' — ' + issue);
  }
  if (errors.length) {
    console.error(errors.join('\n'));
    throw Error('Review the listed files before sharing. Remove private inputs and fix broken links in the source tree.');
  }
  console.log('Checked ' + files.size + ' project files, image types and documentation links.');
}
if (require.main === module) check();
module.exports = { inspect, links };
