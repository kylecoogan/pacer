const MIN_HEIGHT=40,MAX_HEIGHT=80,WIDTH=800;
function height(value){return Math.max(MIN_HEIGHT,Math.min(MAX_HEIGHT,Math.round(Number(value)||48)));}
function intersection(a,b){return Math.max(0,Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y));}
function clamp(bounds,display){const d=display.bounds,width=Math.min(bounds.width,d.width),h=Math.min(bounds.height,d.height);return {x:Math.round(Math.min(d.x+d.width-width,Math.max(d.x,bounds.x))),y:Math.round(Math.min(d.y+d.height-h,Math.max(d.y,bounds.y))),width:Math.round(width),height:Math.round(h)};}
function chooseDisplay(bounds,displays){return displays.reduce((best,d)=>intersection(bounds,d.bounds)>intersection(bounds,best.bounds)?d:best,displays[0]);}
function accessible(bounds,display,topmost=true){return clamp(bounds,topmost?display:{bounds:display.workArea||display.bounds});}
function same(a,b){return ['x','y','width','height'].every(k=>a[k]===b[k]);}
function restore(saved,displays,h,topmost=true,width=WIDTH){const raw=saved&&Number.isFinite(saved.x)&&Number.isFinite(saved.y)?{x:saved.x,y:saved.y,width,height:h}:null;if(raw&&displays.some(d=>intersection(raw,d.bounds)>Math.min(1000,raw.width*raw.height*.25)))return accessible(raw,chooseDisplay(raw,displays),topmost);const d=displays[0];return accessible({x:d.bounds.x+d.bounds.width-width-20,y:d.workArea.y+d.workArea.height-h-10,width,height:h},d,topmost);}
function taskbarTarget(bar,display,h,above=false,width=WIDTH){const r=bar?.dipRect,d=display.bounds;if(!r)return clamp({x:d.x+d.width-width-20,y:display.workArea.y+display.workArea.height-h,width,height:h},display);const horizontal=r.width>=r.height;let x=r.x+Math.max(8,r.width-width-200),y=r.y;
 if(horizontal){if(above)y=r.y>d.y?r.y-h:r.y+r.height;}else{x=r.x>d.x?r.x-width:r.x+r.width;y=d.y+d.height-h-20;}
 return clamp({x,y,width,height:h},display);
}
module.exports={height,intersection,clamp,accessible,same,chooseDisplay,restore,taskbarTarget,WIDTH};
