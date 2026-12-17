// macOS JavaScript for Automation. Called only for the registered chord.
ObjC.import('CoreGraphics');
function run(argv) {
 const keys = JSON.parse(argv[0]);
 function pressed(group) {
  return group.some(function (key) { return $.CGEventSourceKeyState(0, key); });
 }
 while (keys.every(pressed)) delay(.016);
}
