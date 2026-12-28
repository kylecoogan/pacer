'use strict';
// Read and use one page of the running app the way a person does.
const fs = require('node:fs');
const path = require('node:path');
const { BrowserWindow } = require('electron');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function until(test, message, ms = 8000) {
  const end = Date.now() + ms;
  let last;
  do {
    try { if (last = await test()) return last; } catch (error) { last = error; }
    await pause(40);
  } while (Date.now() < end);
  throw Error(message + (last instanceof Error ? ' · ' + last.message : ''));
}

function openPage(name, out) {
  const find = () => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('/' + name));
  async function js(code) {
    const window = find();
    if (!window) throw Error(name + ' is not open');
    return window.webContents.executeJavaScript(code, true);
  }
  const q = selector => 'document.querySelector(' + JSON.stringify(selector) + ')';
  const text = selector => js(q(selector) + '?.innerText||""');
  const value = selector => js(`(e=>e&&(e.type==='checkbox'?e.checked:e.hasAttribute('aria-pressed')?e.getAttribute('aria-pressed')==='true':e.value))(${q(selector)})`);
  const shown = selector => js(`!!${q(selector)}?.getClientRects().length`);
  const wait = (selector, ms) => until(() => shown(selector), 'Missing ' + selector + ' in ' + name, ms);

  // Click at the control's position. Something that covers it fails the check.
  async function click(selector) {
    await wait(selector);
    let before = '';
    const at = await until(async () => {
      const spot = await js(`(e=>{
        e.scrollIntoView({block:'center',behavior:'instant'});
        const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
        const top=document.elementFromPoint(x,y),label=e.closest('label');
        return {x,y,ready:!e.disabled&&!!top&&(e.contains(top)||!!label?.contains(top)),box:[r.x,r.y,r.width,r.height].join()};
      })(${q(selector)})`);
      const still = spot.box === before;
      before = spot.box;
      return still && spot.ready && spot;
    }, 'Cannot reach ' + selector);
    const spot = { x: Math.round(at.x), y: Math.round(at.y), button: 'left', clickCount: 1 };
    for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) find().webContents.sendInputEvent({ type, ...spot });
    await pause(60);
  }
  // The system draws an open list, so choose the value as the list would.
  async function select(selector, next) {
    await wait(selector);
    await js(`(e=>{
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(String(next))});
      e.dispatchEvent(new Event('change',{bubbles:true}));
    })(${q(selector)})`);
    await until(async () => await value(selector) === String(next), selector + ' did not keep ' + next);
  }
  async function set(selector, checked) {
    await wait(selector);
    if (await value(selector) !== checked) await click(selector);
    await until(async () => await value(selector) === checked, selector + ' did not change');
  }
  async function key(keyCode) {
    for (const type of ['keyDown', 'keyUp']) find().webContents.sendInputEvent({ type, keyCode });
    await pause(120);
  }
  async function capture(label) {
    // The first frame after a change can still show the previous page.
    await pause(400);
    const image = await Promise.race([find().webContents.capturePage(), pause(4000)]);
    if (image && !image.isEmpty()) fs.writeFileSync(path.join(out, process.platform + '-' + label + '.png'), image.toPNG());
  }
  return { get window() { return find(); }, js, text, value, shown, wait, click, select, set, key, capture };
}
module.exports = { openPage, until, pause };
