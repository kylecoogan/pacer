import React,{useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Brand,Fallback,ScreenGuard} from '../shared/shared.jsx';
import {Settings} from './settings.jsx';
const call=(method,value)=>window.setup.request(method,value);
function App(){
 const [initial,load]=useState(null);
 function init(){call('init').then(value=>{
  document.documentElement.dataset.theme=value.theme==='light'?'light':'dark';
  load(value);
 }).catch(()=>load(false))}
 useEffect(init,[]);
 if(initial===false)return <Fallback message="Pacer couldn’t open your settings." action={init}/>;
 if(!initial)return <div className="fallback"><Brand/><p role="status">Loading settings…</p></div>;
 return <Settings initial={initial} call={call}/>;
}
createRoot(document.getElementById('root')).render(<ScreenGuard><App/></ScreenGuard>);
