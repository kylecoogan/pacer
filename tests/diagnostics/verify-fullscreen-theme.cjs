'use strict';
module.exports=async function({fullScreen,win,prefs,persist,send,data,fs,path,keepDark=false}){
 const original=JSON.parse(JSON.stringify(prefs)),bounds=win.getBounds(),active=fullScreen.active,checks=[],wait=ms=>new Promise(r=>setTimeout(r,ms)),same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 const check=(name,passed,evidence)=>checks.push({name,passed:!!passed,evidence});
 const until=async(fn,ms=4000)=>{const end=Date.now()+ms;while(Date.now()<end){if(await fn())return true;await wait(40);}return false;};
 try{
  if(!fullScreen.active)await fullScreen.enter();const w=fullScreen.window,ui=script=>w.webContents.executeJavaScript(script);
  await until(()=>ui("!!document.getElementById('fullscreen-theme')"));
  const apply=async theme=>{if(fullScreen.state().theme!==theme){await ui("document.getElementById('fullscreen-theme').click()");}return until(async()=>fullScreen.state().theme===theme&&await ui("document.documentElement.dataset.theme==="+JSON.stringify(theme)));};
  for(const theme of ['light','dark']){
   check('Visible fullscreen toggle applies '+theme,await apply(theme));await wait(150);const result=await ui('('+require('./fullscreen-theme-probe.cjs').toString()+')()');
   check(theme+' uses readable text, chart labels and visible controls',result.theme===theme&&result.themePressed===String(theme==='dark')&&result.contrast>=4.5&&result.themeControlVisible&&result.themeColors.every(c=>c.svgTextContrast>=4.5),{contrast:result.contrast,themeColors:result.themeColors,controls:result.controls});
   if(theme==='dark')check('Dark graph lines, grid and provider identities remain legible',result.themeColors.every(c=>c.graphicContrast>=3&&c.accent===(c.provider==='Codex'?'rgb(89, 136, 249)':'rgb(217, 119, 87)')),result.themeColors);
   const stored=JSON.parse(fs.readFileSync(path.join(data,'placement.json'),'utf8'));check(theme+' is saved in ordinary fullscreen settings',stored.fullscreen.theme===theme&&stored.fullscreen.displayId===prefs.fullscreen.displayId);
   check(theme+' preserves fixed metrics, layouts and chart geometry',!result.overflow&&result.cards.every(c=>!c.overflow&&!c.overlap)&&result.graphs.every(g=>!g.textClipped&&!g.overflow),{size:result.size,cards:result.cards.map(c=>({provider:c.name,overflow:c.overflow,overlap:c.overlap})),graphs:result.graphs.map(g=>({provider:g.provider,plot:g.plot,textClipped:g.textClipped,overflow:g.overflow}))});
   fs.writeFileSync(path.join(data,'fullscreen-'+theme+'.png'),(await w.webContents.capturePage()).toPNG());
  }
  const darkBefore=fullScreen.state().theme;await win.webContents.executeJavaScript("window.pacerStrip.action('fullscreen-theme')");await wait(120);check('Theme action is scoped to the fullscreen window',fullScreen.state().theme===darkBefore);
  const theme=fullScreen.state().theme;fullScreen.exit(false);await fullScreen.enter(prefs.fullscreen.displayId);await until(()=>ui("document.documentElement.dataset.theme==="+JSON.stringify(theme)));check('Leaving and reopening fullscreen keeps the selected theme',fullScreen.state().theme===theme&&await ui("document.documentElement.dataset.theme==="+JSON.stringify(theme)));
  const withoutTheme=p=>{const c=JSON.parse(JSON.stringify(p));delete c.fullscreen.theme;return c;};check('Theme selection preserves all other stored preferences and the compact bounds',same(withoutTheme(prefs),withoutTheme(original))&&same(win.getBounds(),bounds));
 }finally{
  fullScreen.setTheme(keepDark?'dark':original.fullscreen.theme);if(!active)fullScreen.exit();persist();send();
  fs.writeFileSync(path.join(data,'FULLSCREEN-THEME-VERIFICATION.json'),JSON.stringify({at:new Date().toISOString(),version:require('../package.json').version,passed:checks.length>=12&&checks.every(c=>c.passed),checks,finalTheme:fullScreen.state().theme,originalModeRestored:fullScreen.active===active,compactBoundsPreserved:same(win.getBounds(),bounds)},null,2));
 }
};
