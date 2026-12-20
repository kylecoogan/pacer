'use strict';
function choose(displays,primaryId,saved={}){
 if(!displays.length)throw Error('No connected display is available');
 const exact=displays.find(d=>String(d.id)===String(saved.displayId)),primary=displays.find(d=>d.id===primaryId)||displays[0],missing=saved.displayId!=null&&!exact;
 const target=exact||(missing?primary:displays.find(d=>d.id!==primaryId)||primary);
 return {display:target,missing,notice:missing?'The saved display is unavailable. Using '+(target.label||'a connected display')+'.':displays.length===1?'Only one display is currently available.':null};
}
function items(displays,primaryId){return [...displays].sort((a,b)=>Number(b.id===primaryId)-Number(a.id===primaryId)||a.bounds.y-b.bounds.y||a.bounds.x-b.bounds.x||a.id-b.id).map((d,i)=>({id:d.id,label:'Display '+(i+1)+' · '+(d.label||'Monitor')+(d.id===primaryId?' (primary)':''),bounds:{...d.bounds},scaleFactor:d.scaleFactor}));}
// Window mode. Sizes include the native frame, in DIP.
const MINIMUM={width:480,height:420},DEFAULT={width:1180,height:780},TITLE=32;
const area=display=>display.workArea||display.bounds;
function overlap(a,b){return {width:Math.max(0,Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x)),height:Math.max(0,Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y))};}
const shared=(b,display)=>{const {width,height}=overlap(b,area(display));return width*height;};
function nearest(displays,b){return displays.reduce((best,d)=>shared(b,d)>shared(b,best)?d:best,displays[0]);}
// Someone can still grab this window by its title area.
function reachable(displays,b){
 return displays.reduce((sum,d)=>{const {width,height}=overlap({...b,height:TITLE},area(d));return sum+(height>=TITLE/2?width:0);},0)>=Math.min(160,b.width);
}
// Keep the saved place while most of the window is visible. Otherwise fit the whole window on a connected display.
function windowBounds(displays,primaryId,saved,displayId){
 if(!displays.length)throw Error('No connected display is available');
 const valid=!!saved&&['x','y','width','height'].every(key=>Number.isFinite(saved[key]))&&saved.width>0&&saved.height>0;
 const requested=displays.find(d=>String(d.id)===String(displayId));
 const visible=valid&&displays.reduce((sum,d)=>sum+shared(saved,d),0)/(saved.width*saved.height);
 const {x,y,width,height}=valid?saved:{...DEFAULT};
 if(!requested&&visible>=.75&&reachable(displays,saved))return {x,y,width,height};
 const a=area(requested||visible&&nearest(displays,saved)||displays.find(d=>d.id===primaryId)||displays[0]);
 const fit=(size,min,room)=>Math.round(Math.min(room,Math.max(min,size)));
 const w=fit(width,MINIMUM.width,a.width),h=fit(height,MINIMUM.height,a.height);
 const along=(at,size,start,room)=>Math.round(visible&&!requested?Math.max(start,Math.min(start+room-size,at)):start+(room-size)/2);
 return {x:along(x,w,a.x,a.width),y:along(y,h,a.y,a.height),width:w,height:h};
}
module.exports={choose,items,windowBounds,reachable,nearest,MINIMUM};
