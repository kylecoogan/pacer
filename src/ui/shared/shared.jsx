import React,{useEffect,useRef} from 'react';
import {X,Check,LoaderCircle,ArrowLeft} from 'lucide-react';
import './shared.css';
export const names=['Codex','Claude','Gemini'];
// Quarter, drawn from the approved seven-day icon as arcs so the same mark
// works in setup, the desktop, and the phone without additional image loads.
export function Brand(){
 const id=React.useId();
 return <div className="logo"><svg aria-hidden="true" className="quarter" viewBox="0 0 1024 1024">
  <defs>
   <linearGradient id={id+'blue'} x2="0" y2="1"><stop stopColor="#55a8ff"/><stop offset="1" stopColor="#2f80f5"/></linearGradient>
   <linearGradient id={id+'orange'} x2="0" y2="1"><stop stopColor="#ff9a63"/><stop offset="1" stopColor="#f9733a"/></linearGradient>
   <linearGradient id={id+'purple'} x2="0" y2="1"><stop stopColor="#a98cff"/><stop offset="1" stopColor="#7d58ea"/></linearGradient>
  </defs>
  <rect width="1024" height="1024" fill="#1b2744"/>
  <path fill="#24325a" d="M0 1024 1024 531V790Z"/>
  <path fill="#f4f7fd" d="M0 1024V0H1024V207Z"/>
  <path fill="#dfe8f8" d="M0 1024 234 0H493ZM0 1024 817 0H1024V207Z"/>
  <path fill={'url(#'+id+'blue)'} d="M0 98A926 926 0 0 1 902.78 817.95L672.7 870.46A690 690 0 0 0 0 334Z"/>
  <path fill={'url(#'+id+'orange)'} d="M0 378A646 646 0 0 1 505.06 621.23L320.55 768.37A410 410 0 0 0 0 614Z"/>
  <path fill={'url(#'+id+'purple)'} d="M0 658A366 366 0 0 1 158.8 694.25L56.4 906.87A130 130 0 0 0 0 894Z"/>
 </svg>Pacer</div>;
}
export function ProviderMark({name,size}){
 return <svg className="mark" width={size} height={size} data-brand={name} viewBox="0 0 28 28" fill="none" aria-hidden="true">
 {name==='Claude'?Array.from({length:14},(_,i)=><path key={i} d="M14 14L13 2" stroke="currentColor" strokeWidth={i%3===1?3:2.1} strokeLinecap="round" transform={'rotate('+i*360/14+' 14 14)'}/>):name==='Gemini'?<path d="M14 0Q15 13 28 14Q15 15 14 28Q13 15 0 14Q13 13 14 0" fill="currentColor"/>:<><rect x="2" y="4" width="24" height="20" rx="6" stroke="currentColor" strokeWidth="2.4"/><path d="m8 10 4 4-4 4m7 0h5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"/></>}
 </svg>;
}
export function Name({name}){return <span className="provider-name"><ProviderMark name={name}/>{name}</span>}
export function IconButton({label,icon:Icon,spinning,...props}){
 return <button type="button" className="icon-button" aria-label={label} title={label} {...props}>
  {spinning?<LoaderCircle className="spin"/>:<Icon/>}
 </button>;
}
// The phone's settings pages all return to the same list with this control.
export function BackToSettings(props){
 return <button type="button" id="back-to-settings" className="back-settings" aria-label="Back to settings" {...props}><ArrowLeft/>Settings</button>;
}
export function Modal({onClose,onBack,title,children}){
 const ref=useRef();
 useEffect(()=>{
  const el=ref.current,trigger=document.activeElement;el.showModal();
  // Content can name its own starting point. Without one, the browser picks Close.
  const start=el.querySelector('[data-autofocus]');
  if(start){
   start.focus({preventScroll:true});
   start.scrollIntoView({block:start.offsetHeight>el.clientHeight/2?'start':'nearest'});
  }
  return ()=>{
   el.close();
   if(trigger?.isConnected)trigger.focus({preventScroll:true});
   else document.querySelector('[aria-label="Settings"]')?.focus({preventScroll:true});
  };
 },[]);
 return <dialog ref={ref} aria-labelledby="modal-title" onCancel={onClose}
  onClick={e=>{if(e.target===ref.current){const b=ref.current.getBoundingClientRect();if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)onClose()}}}>
  <header className="modal-heading" data-back={onBack?true:undefined}>{onBack&&<BackToSettings onClick={onBack}/>}<h2 id="modal-title">{title}</h2><IconButton label="Close" onClick={onClose} icon={X}/></header>
  <div className="modal-copy">{children}</div>
 </dialog>;
}
export function Segments({items,value,onChange,label}){
 return <div className="segments" role="group" aria-label={label}>{items.map(item=><button type="button" key={item} aria-pressed={value===item} onClick={()=>onChange(item)}>{item}</button>)}</div>
}
export function Fallback({message,action}){
 return <section className="fallback" role="alert"><Brand/><h2>{message}</h2><button className="primary" type="button" onClick={action}>Try again</button></section>
}
export class ScreenGuard extends React.Component{
 state={failed:false};
 static getDerivedStateFromError(){return {failed:true}}
 render(){return this.state.failed?<Fallback message="Pacer couldn’t display this view." action={()=>location.reload()}/>:this.props.children}
}
