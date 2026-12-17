import hashlib, zipfile, json, plistlib, stat, copy, os
from pathlib import Path
if not __debug__: raise RuntimeError('Run without -O to keep archive checks enabled')
os.chdir(Path(__file__).resolve().parents[2])
package=json.loads(Path('package.json').read_text(encoding='utf8'))
version=package['version']
electron=package['devDependencies']['electron']
base=Path('release')/('Pacer-Preview-v'+version)/'resources/app'
assert (base/'setup.html').exists()
manifest=json.loads((base.parent.parent/'SOURCE-MANIFEST.json').read_text(encoding='utf8'))
assert manifest['version']==version
assert manifest['electron']==electron, 'Build the Windows package with the pinned Electron version first.'
files={}
for entry in manifest['files']:
 name=entry['path'].removeprefix('resources/app/')
 if name.endswith(('.ico','.exe')):continue
 p=base/name
 assert hashlib.sha256(p.read_bytes()).hexdigest()==entry['sha256']
 assert p.read_bytes()==(Path('build/app')/name).read_bytes()
 files[name]=p
for name in json.loads(Path('tools/runtime.json').read_text(encoding='utf8'))['mac']:
 files['mac/'+name]=Path('collectors/mac')/name
icon=Path('assets/28-Quarter.icns').read_bytes()
assert hashlib.sha256(icon).hexdigest()=='14e4f475c9b9cc312860a05194fbd6502d7562253a3e327a1ecf50688a9351da'
# The lockfile pins the Electron npm package, including its per-archive checksums.
runtime=Path('node_modules/electron')
assert json.loads((runtime/'package.json').read_text(encoding='utf8'))['version']==electron, 'Run npm ci to install the pinned Electron package.'
checksums=json.loads((runtime/'checksums.json').read_text(encoding='utf8'))
for arch in ('arm64','x64'):
 src=Path('build/downloads')/f'electron-v{electron}-darwin-{arch}.zip'
 assert hashlib.sha256(src.read_bytes()).hexdigest()==checksums[src.name], f'Wrong checksum for {src.name}. Download it again from the matching Electron release.'
 out=Path('release/Pacer-v'+version+'-macOS-'+arch+'.zip')
 assert not out.exists(), 'Choose a new release version to preserve prior archives.'
 root='Pacer Preview.app/Contents/'
 with zipfile.ZipFile(src) as z,zipfile.ZipFile(out,'x',zipfile.ZIP_DEFLATED,compresslevel=3) as target:
  for item in z.infolist():
   if item.filename.endswith('Resources/default_app.asar'):continue
   info=copy.copy(item)
   info.filename=item.filename.replace('Electron.app/','Pacer Preview.app/',1)
   data=z.read(item)
   if info.filename==root+'Info.plist':
    p=plistlib.loads(data)
    p.update(CFBundleName='Pacer Preview',CFBundleDisplayName='Pacer Preview',CFBundleIdentifier='app.pacer.desktop.preview',CFBundleVersion=version.split('-')[0],CFBundleShortVersionString=version.split('-')[0])
    assert p['CFBundleIconFile']=='electron.icns'
    data=plistlib.dumps(p)
   if info.filename==root+'Resources/electron.icns':data=icon
   target.writestr(info,data,compresslevel=3)
  for name,p in files.items():target.writestr(root+'Resources/app/'+name,p.read_bytes())
  target.write('docs/getting-started.md','START-HERE.md')
 with zipfile.ZipFile(out) as z:
  assert z.testzip() is None
  assert z.getinfo(root+'MacOS/Electron').external_attr>>16 & 0o111
  assert any(stat.S_ISLNK(i.external_attr>>16) for i in z.infolist())
  assert all(z.read(root+'Resources/app/'+k)==v.read_bytes() for k,v in files.items())
  assert z.read(root+'Resources/electron.icns')==icon
  assert not any(n.endswith(('.exe','.local.json','setup.json')) for n in z.namelist())
  print(out,out.stat().st_size,len(files),'files verified')
