'use strict';
const path=require('node:path');
const APP_ID='Pacer.Strip.Desktop',APP_NAME='Pacer Strip';
function details(executable,icon){return {appId:APP_ID,appIconPath:icon,appIconIndex:0,relaunchCommand:'"'+executable+'"',relaunchDisplayName:APP_NAME};}
function shortcut(executable,icon){return {target:executable,cwd:path.dirname(executable),args:'',description:'Codex and Claude daily and weekly budget strip',icon,iconIndex:0,appUserModelId:APP_ID};}
module.exports={APP_ID,APP_NAME,details,shortcut};
