import React,{useState} from 'react';
import {Share,SquarePlus,Check,Ellipsis,ChevronDown,Smartphone} from 'lucide-react';
import {suggest} from '../home-screen.cjs';
import './home-screen.css';

export function browserHint(){
 return suggest(navigator.userAgent,navigator.standalone===true||matchMedia('(display-mode: standalone)').matches,
  navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
}
const browsers=['Safari','Chrome','Edge','Firefox','Other'];
function ShareStep({browser}){
 const share=<strong><Share aria-hidden="true"/> Share</strong>;
 if(browser==='Safari')return <>Tap {share} in Safari. In the compact toolbar, tap <strong><Ellipsis aria-hidden="true"/> More</strong> first.</>;
 if(browser==='Chrome')return <>Tap {share} to the right of the Chrome address bar.</>;
 if(browser==='Edge')return <>In Edge, open the menu at the bottom of the screen and choose {share}. If the toolbar already shows Share, tap it directly.</>;
 if(browser==='Firefox')return <>Open the Firefox menu and tap {share}. If you see a Share icon by the address, you can use it directly.</>;
 return <>Open the dashboard in your usual iPhone browser and tap {share}. In an in-app browser, open the page in Safari first.</>;
}
export function HomeScreenGuide({desktop=false,expanded=false,standalone=false,icon='/pacer-quarter.png'}){
 const [hint]=useState(()=>desktop?{browser:'Safari'}:browserHint());
 const [browser,pick]=useState(hint.browser);
 if(!desktop&&(hint.installed||standalone))return <p className="home-installed"><Check aria-hidden="true"/>Opened from your Home Screen.</p>;
 return <details className="home-guide" open={expanded||undefined}>
  <summary><Smartphone aria-hidden="true"/><span>Add Pacer to your iPhone Home Screen</span><ChevronDown aria-hidden="true"/></summary>
  <div className="home-steps">
   <label>iPhone browser<select aria-label="iPhone browser" value={browser} onChange={e=>pick(e.target.value)}>
    {browsers.map(b=><option key={b}>{b}</option>)}
   </select></label>
   <p>{desktop?'Choose the browser you use on your iPhone.':'Choose the browser showing this page. You can switch these instructions anytime.'}</p>
   <ol>
    <li>Open the paired dashboard in {browser==='Other'?'your browser':browser}. Wait for your usage to appear.</li>
    <li><ShareStep browser={browser}/></li>
    <li>Scroll down and tap <strong><SquarePlus aria-hidden="true"/> Add to Home Screen</strong>.</li>
    <li>Name it <b>Pacer</b>. If you see <b>Open as Web App</b>, turn it on for a separate app window. Tap <b>Add</b>.</li>
   </ol>
   <div className="home-example"><img alt="" src={icon} width="46" height="46"/><p><b>Pacer</b><br/>Tap the new icon to open your dashboard.</p></div>
   <details><summary>Missing “Add to Home Screen”?</summary><p>{browser==='Safari'?'At the bottom of the Share list, tap Edit Actions and add it.':'Open the dashboard address in Safari. In Share, scroll to the bottom and tap Edit Actions if the option is missing.'}</p></details>
   <details><summary>Asked to pair again?</summary><p>iOS can keep a Home Screen app separate from your browser. On the computer, choose Mobile view → Pair another device → Can’t scan? Enter the new code inside the Home Screen app. Approve controls separately if needed.</p></details>
  </div>
 </details>;
}
