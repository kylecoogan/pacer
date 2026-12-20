'use strict';
// Only the Pacer window is controlled. Monitor names, coordinates and native
// identifiers stay on the computer. The UI addresses displays by ordinal.
function create({fullscreen,preferences,displays,current,ready,setOrientation,setHeight,place,pin}){
 let moving=false;
 function status(){
  const pane=fullscreen(),s=pane.state(),prefs=preferences(),available=pane.displays();
  const selected=s.active?s.display:current();
  const index=available.findIndex(item=>String(item.id)===String(selected?.id));
  return {mode:s.active?(s.mode==='window'?'window':'fullscreen'):prefs.orientation==='vertical'?'vertical':'horizontal',
   display:index>=0?index+1:null,count:available.length,theme:s.theme==='dark'?'dark':'light',
   pin:!!prefs.alwaysOnTop,height:prefs.heightOverride??null};
 }
 return async function view(change){
  if(!change||typeof change!=='object'||Array.isArray(change)||!ready()||moving)return null;
  const actions=Object.keys(change);
  if(!actions.length)return status();
  if(actions.length!==1)return null;
  const field=actions[0],value=change[field],state=status();
  const pane=fullscreen(),dashboard=['fullscreen','window'].includes(state.mode);
  if(pane.state().peeking)return null;
  moving=true;
  try{
   if(field==='theme'&&['light','dark'].includes(value))pane.setTheme(value);
   else if(field==='display'&&Number.isInteger(value)&&value>=1&&value<=state.count){
    const panel=pane.displays()[value-1];
    const target=displays().find(d=>String(d.id)===String(panel?.id));if(!target)return null;
    if(dashboard){if(!await pane.enter(target.id,state.mode))return null}
    else place(preferences().anchor==='over'&&state.pin?'over':'above',target);
   }else if(field==='mode'&&['fullscreen','window','horizontal','vertical'].includes(value)){
    if(value!==state.mode){
     if(value==='fullscreen'){if(!await pane.enter(current().id,value))return null}
     else if(value==='window'){if(!await pane.enter(null,value))return null}
     else setOrientation(value);
    }
   }else if(field==='pin'&&!dashboard&&typeof value==='boolean')pin(value);
   else if(field==='height'&&state.mode==='horizontal'&&[null,40,44,48,56,64,72,80].includes(value))setHeight(value);
   else if(field==='position'&&state.mode==='horizontal'&&(value==='above'||value==='over'&&state.pin))place(value,current());
   else return null;
   return status();
  }finally{moving=false}
 };
}
module.exports={create};
