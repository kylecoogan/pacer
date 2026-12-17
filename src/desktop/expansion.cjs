'use strict';
function area(display,pinned){return pinned?display.bounds:display.workArea;}
function fullBounds(compact,display,pinned,chosen){
 const a=area(display,pinned),width=Math.min(a.width,Math.max(Math.min(compact.width,a.width),chosen?.width||1240)),height=Math.min(a.height,Math.max(Math.min(compact.height,a.height),chosen?.height||900));
 return {x:Math.round(Math.max(a.x,Math.min(a.x+a.width-width,compact.x+(compact.width-width)/2))),y:Math.round(Math.max(a.y,Math.min(a.y+a.height-height,compact.y+(compact.height-height)/2))),width:Math.round(width),height:Math.round(height)};
}
function clamp(bounds,display,pinned){const a=area(display,pinned),width=Math.min(a.width,bounds.width),height=Math.min(a.height,bounds.height);return {...bounds,width,height,x:Math.round(Math.max(a.x,Math.min(a.x+a.width-width,bounds.x))),y:Math.round(Math.max(a.y,Math.min(a.y+a.height-height,bounds.y)))};}
function inside(point,b){return point.x>=b.x&&point.y>=b.y&&point.x<b.x+b.width&&point.y<b.y+b.height;}
class Hover {
 constructor({enterDelay=350,leaveDelay=850,reopenDelay=1200,now=Date.now()}={}){this.enterDelay=enterDelay;this.leaveDelay=leaveDelay;this.reopenDelay=reopenDelay;this.view='compact';this.manual=false;this.inside=false;this.holds=new Set();this.enterAt=null;this.leaveAt=null;this.blockUntil=now+reopenDelay;}
 pointer(value,now){if(value===this.inside)return;this.inside=value;if(value){this.leaveAt=null;if(this.view==='compact'&&now>=this.blockUntil&&!this.holds.size)this.enterAt=now+this.enterDelay;}else{this.enterAt=null;if(this.view==='dashboard')this.leaveAt=now+this.leaveDelay;}}
 hold(key,value,now){if(value){this.holds.add(key);this.enterAt=null;}else{this.holds.delete(key);if(this.view==='dashboard'&&!this.inside&&!this.holds.size)this.leaveAt=now+this.leaveDelay;else if(this.view==='compact'&&this.inside&&!this.holds.size)this.enterAt=Math.max(now,this.blockUntil)+this.enterDelay;}}
 open(manual=false){this.view='dashboard';this.manual=manual;this.enterAt=null;this.leaveAt=null;}
 close(now){this.view='compact';this.manual=false;this.enterAt=null;this.leaveAt=null;this.blockUntil=now+this.reopenDelay;}
 due(now){if(this.holds.size)return null;if(this.view==='compact'&&this.enterAt!==null&&now>=this.enterAt)return 'expand';if(this.view==='dashboard'&&!this.manual&&!this.inside&&this.leaveAt!==null&&now>=this.leaveAt)return 'collapse';return null;}
}
function detailBounds(compact,display,pinned,orientation='vertical',chosen){
 const a=area(display,pinned),gap=0,w=Math.min(a.width,chosen?.width||1240),h=Math.min(a.height,chosen?.height||900);
 const sides=[{space:a.x+a.width-compact.x-compact.width-gap,x:compact.x+compact.width+gap,right:true},{space:compact.x-a.x-gap,x:a.x,right:false}],rows=[{space:a.y+a.height-compact.y-compact.height-gap,y:compact.y+compact.height+gap,bottom:true},{space:compact.y-a.y-gap,y:a.y,bottom:false}];
 sides.sort((x,y)=>y.space-x.space);rows.sort((x,y)=>y.space-x.space);
 if((orientation==='vertical'&&sides[0].space>=320)||rows[0].space<260){const s=sides[0],width=Math.min(w,Math.max(280,s.space));return clamp({x:s.right?s.x:compact.x-gap-width,y:compact.y,width,height:h},display,pinned);}
 const r=rows[0],height=Math.min(h,Math.max(240,r.space));return clamp({x:compact.x+(compact.width-w)/2,y:r.bottom?r.y:compact.y-gap-height,width:w,height},display,pinned);
}
module.exports={fullBounds,detailBounds,clamp,inside,Hover};
