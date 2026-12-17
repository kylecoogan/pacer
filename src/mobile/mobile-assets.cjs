'use strict';
const fs=require('node:fs'),path=require('node:path');
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8',
 '.webmanifest':'application/manifest+json','.png':'image/png'};
// Explicit list, shared by both supported session protocols.
function assets(root,temporary=false){
 const files=['mobile.html','companion.bundle.js','companion.bundle.css','mobile.webmanifest','pacer-strip.png'];
 const result=new Map(files.map(file=>[file==='mobile.html'?'/':'/'+file,{type:types[path.extname(file)],body:fs.readFileSync(path.join(root,file))}]));
 // Phones cache icons by address. New art gets a new one; the old address still works.
 result.set('/pacer-quarter.png',result.get('/pacer-strip.png'));
 const session={type:types['.js'],body:fs.readFileSync(path.join(root,'mobile',temporary?'phone-session.js':'mobile-session.js'))};
 result.set('/mobile-session.js',session);
 if(temporary)result.set('/phone-session.js',session);
 return result;
}
const policy="default-src 'none'; script-src 'self'; style-src 'self'; font-src data:; manifest-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
function fingerprint(map){
 const signature=require('node:crypto').createHash('sha256');
 for(const [file,asset] of map){
  const bytes=file==='/'?asset.body.toString('utf8').replace(/ data-pacer-build="[a-f0-9]{16}"/,''):asset.body;
  signature.update(file).update(bytes);
 }
 return signature.digest('hex').slice(0,16);
}
module.exports={assets,policy,fingerprint};
