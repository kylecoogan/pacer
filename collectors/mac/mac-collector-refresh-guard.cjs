// A timer or cursor repaint cannot turn an old screen into a new observation.
class RefreshGuard {
 begin(initial=false){this.initial=initial;this.data=false;this.quotaRender=false;this.refreshingSeen=false;}
 feed(decoded,screen){this.data=true;if(/Current (?:session|week)|Resets |%\s*used/.test(decoded))this.quotaRender=true;if(/Refreshing\b/i.test(screen))this.refreshingSeen=true;}
 ready(screen){return this.data&&(this.quotaRender||this.refreshingSeen)&&!/Refreshing\b/i.test(screen);}
 evidence(){return this.refreshingSeen?'official-refresh-transition':'official-quota-screen-render';}
}
module.exports=RefreshGuard;
