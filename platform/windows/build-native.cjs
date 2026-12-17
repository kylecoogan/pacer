'use strict';
// Compiles Pacer's Windows helpers from the C# in this folder. See README.md.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');

const wpf=['WPF/UIAutomationClient.dll','WPF/UIAutomationTypes.dll','WPF/WindowsBase.dll'];
const manifest='/win32manifest:'+path.join(__dirname,'geometry.manifest');
// Shipped with the app, apart from IconTools.exe, which only packaging runs.
const helpers={
 'HoverWatch.exe':{source:'src/HoverWatch.cs',references:['System.dll']},
 // x64 only: it calls GetWindowLongPtrW, which 32-bit user32.dll does not export.
 'IdentityProbe.exe':{source:'src/IdentityProbe.cs',references:['System.Web.Extensions.dll',...wpf],options:['/platform:x64',manifest]},
 'TaskbarProbe.exe':{source:'src/TaskbarProbe.cs',references:['System.Web.Extensions.dll'],options:[manifest]},
 'IconTools.exe':{source:'src/IconTools.cs',references:[]},
 'ClaudeDuetRead.exe':{source:'src/ClaudeDuetRead.cs',references:['System.dll',...wpf],selfTest:['--test']},
 'ShortcutRelease.exe':{source:'src/ShortcutRelease.cs',references:['System.dll'],options:['/target:winexe']}
};
// These inject real key presses. They are never shipped and never run from here.
const testHelpers={
 'ShortcutKeysTest.exe':{source:'test-helpers/ShortcutKeysTest.cs',references:[]},
 'PunctuationKeysTest.exe':{source:'test-helpers/PunctuationKeysTest.cs',references:[]}
};

function build(output,{testOnly=false}={}){
 if(typeof output!=='string'||!output.trim())throw Error('An output directory is required.');
 if(process.platform!=='win32')throw Error('The native helpers can only be built on Windows.');
 output=path.resolve(output);
 const inside=path.relative(__dirname,output);
 if(!inside||(inside.split(path.sep)[0]!=='..'&&!path.isAbsolute(inside)))throw Error('Choose an output directory outside the native source folder.');
 const framework=path.join(process.env.SystemRoot||'C:\\Windows','Microsoft.NET','Framework64','v4.0.30319');
 const compiler=path.join(framework,'csc.exe');
 if(!fs.existsSync(compiler))throw Error('The .NET Framework 4 compiler was not found at '+compiler);
 // Ignore the machine's default references and library search path.
 const env={...process.env};
 for(const key of Object.keys(env))if(key.toUpperCase()==='LIB')delete env[key];
 const set=testOnly?testHelpers:helpers;
 const staging=fs.mkdtempSync(path.join(os.tmpdir(),'pacer-native-'));
 try{
  for(const [name,{source,references,options=[],selfTest}] of Object.entries(set)){
   const file=path.join(staging,name);
   execFileSync(compiler,['/noconfig','/nologo','/optimize+','/codepage:65001',...options,
    ...references.map(reference=>'/reference:'+path.join(framework,reference)),'/out:'+file,path.join(__dirname,source)],
    {cwd:staging,env,windowsHide:true,stdio:['ignore','inherit','inherit']});
   if(selfTest)execFileSync(file,selfTest,{timeout:5000,windowsHide:true,stdio:'ignore'});
  }
  // Nothing reaches the output folder until every helper has compiled.
  fs.mkdirSync(output,{recursive:true});
  return Object.keys(set).map(name=>{
   const file=path.join(output,name);
   fs.copyFileSync(path.join(staging,name),file);
   return file;
  });
 }finally{fs.rmSync(staging,{recursive:true,force:true,maxRetries:5,retryDelay:200})}
}
module.exports={build,helpers:Object.keys(helpers),testHelpers:Object.keys(testHelpers)};

if(require.main===module){
 const args=process.argv.slice(2),testOnly=args[0]==='--test-only';
 if(testOnly)args.shift();
 if(args.length!==1||!args[0].trim()||args[0].startsWith('-')){
  console.error('Usage: node build-native.cjs [--test-only] <output directory>');
  process.exitCode=2;
 }else try{for(const file of build(args[0],{testOnly}))console.log(file)}
 catch(error){console.error(error.message);process.exitCode=1}
}
