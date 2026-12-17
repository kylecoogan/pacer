'use strict';
const P=require('./placement.cjs');
const VERTICAL={width:56,height:424};
const MINIMUM={vertical:{width:48,height:160},horizontal:{width:560,height:40}};
function normalize(mode){return mode==='vertical'?'vertical':'horizontal';}
function minimum(mode){return {...MINIMUM[normalize(mode)]};}
function dimension(value,fallback,min){return Math.max(min,Math.min(16000,typeof value==='number'&&Number.isFinite(value)&&value>0?Math.round(value):fallback));}
function size(mode,h=48,saved){mode=normalize(mode);const min=minimum(mode),base=mode==='vertical'?VERTICAL:{width:P.WIDTH,height:P.height(h)};return {width:dimension(saved?.width,base.width,min.width),height:dimension(saved?.height,base.height,min.height)};}
function overlay(mode,pin){return normalize(mode)==='horizontal'&&pin;}
function restore(saved,displays,h,pin,mode){const s=size(mode,h,saved);return P.restore(saved,displays,s.height,overlay(mode,pin),s.width);}
function target(bar,display,h,above,pin,mode,saved){const s=size(mode,h,saved),vertical=normalize(mode)==='vertical';return P.accessible(P.taskbarTarget(bar,display,s.height,above||vertical,s.width),display,overlay(mode,pin));}
function change(current,saved,displays,h,pin,mode){const s=size(mode,h,saved);const desired=saved||{x:current.x+current.width-s.width,y:current.y+current.height-s.height};return restore(desired,displays,h,pin,mode);}
module.exports={normalize,minimum,size,overlay,restore,target,change,VERTICAL};
