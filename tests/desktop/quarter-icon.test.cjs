'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib'),http=require('node:http');
const app=path.resolve(__dirname,'../../build/app');
const read=name=>fs.readFileSync(path.resolve(__dirname,'../..',name)),approved=size=>read('assets/28-Quarter-'+size+'.png');
const {assets}=require('../../build/app/mobile/mobile-assets.cjs');
// Minimal decoder for the 8-bit RGB and RGBA files used here. Returns RGBA.
function decode(png){
 assert.equal(png.toString('latin1',1,4),'PNG');
 const width=png.readUInt32BE(16),height=png.readUInt32BE(20),n=png[25]===6?4:3,parts=[];
 assert.ok(png[24]===8&&[2,6].includes(png[25])&&png[28]===0);
 for(let at=8;at<png.length;){const size=png.readUInt32BE(at);if(png.toString('latin1',at+4,at+8)==='IDAT')parts.push(png.subarray(at+8,at+8+size));at+=size+12;}
 const raw=zlib.inflateSync(Buffer.concat(parts)),row=width*n,out=Buffer.alloc(row*height),rgba=Buffer.alloc(width*height*4,255);
 for(let y=0;y<height;y++)for(let x=0,kind=raw[y*(row+1)];x<row;x++){
  const i=y*row+x,a=x>=n?out[i-n]:0,b=y?out[i-row]:0,c=x>=n&&y?out[i-row-n]:0,p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);
  out[i]=raw[y*(row+1)+1+x]+[0,a,b,(a+b)>>1,pa<=pb&&pa<=pc?a:pb<=pc?b:c][kind];
 }
 for(let i=0;i<width*height;i++)out.copy(rgba,i*4,i*n,i*n+n);
 return {width,height,rgba};
}
function icon(raw){
 assert.deepEqual([raw.readUInt16LE(0),raw.readUInt16LE(2)],[0,1]);
 return new Map(Array.from({length:raw.readUInt16LE(4)},(_,i)=>{
  const at=6+i*16,size=raw[at]||256,start=raw.readUInt32LE(at+12),data=raw.subarray(start,start+raw.readUInt32LE(at+8));
  if(size===256)return [size,decode(data).rgba];
  assert.deepEqual([data.readUInt32LE(0),data.readInt32LE(4),data.readInt32LE(8),data.readUInt16LE(14)],[40,size,size*2,32]);
  const rgba=Buffer.alloc(size*size*4);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){const from=40+((size-1-y)*size+x)*4,to=(y*size+x)*4;rgba.set([data[from+2],data[from+1],data[from],data[from+3]],to);}
  return [size,rgba];
 }));
}
test('the shipped PNG is the approved Quarter file',()=>{
 assert.deepEqual(read('build/app/pacer-strip.png'),approved(1024));
 const {width,height}=decode(approved(1024));assert.deepEqual([width,height],[1024,1024]);
});
test('the Windows icon holds every native size, opaque, with the approved small drawings',()=>{
 const images=icon(read('build/app/pacer-strip.ico'));
 assert.deepEqual([...images.keys()],[16,20,24,32,40,48,64,128,256]);
 for(const [size,rgba] of images)for(let i=3;i<rgba.length;i+=4)if(rgba[i]!==255)assert.fail('Transparent pixel at '+size+' px');
 for(const size of [16,32])assert.deepEqual(images.get(size),decode(approved(size)).rgba);
});
test('phones load Quarter from its own address and every linked icon resolves',()=>{
 for(const temporary of [false,true]){
  const map=assets(app,temporary),html=map.get('/').body.toString(),manifest=JSON.parse(map.get('/mobile.webmanifest').body);
  const guide=read('src/ui/mobile/home-screen.jsx').toString().match(/icon='([^']+)'/)[1];
  const links=[...html.matchAll(/<link rel="(?:icon|apple-touch-icon)"[^>]*href="([^"]+)"/g)].map(m=>m[1]);
  assert.deepEqual([...links,manifest.icons[0].src,guide],Array(4).fill('/pacer-quarter.png'));
  for(const url of ['/pacer-quarter.png','/pacer-strip.png']){assert.equal(map.get(url).type,'image/png');assert.deepEqual(map.get(url).body,approved(1024));}
  assert.equal(manifest.icons[0].sizes,'1024x1024');
  assert.deepEqual([manifest.id,manifest.start_url,manifest.scope],['/','/','/']);
  assert.match(html,/rel="manifest" href="\/mobile\.webmanifest"/);
 }
});
test('both phone servers answer the new and old addresses and refuse a query string',async()=>{
 const network={name:'Test',address:'127.0.0.1',netmask:'255.255.255.0'};
 const get=(port,url)=>new Promise((done,fail)=>http.get({host:'127.0.0.1',port,path:url},res=>{const parts=[];res.on('data',b=>parts.push(b));res.on('end',()=>done({code:res.statusCode,type:res.headers['content-type'],body:Buffer.concat(parts)}));}).on('error',fail));
 for(const module of ['../../build/app/mobile/phone-share.cjs','../../build/app/mobile/mobile-share.cjs']){
  const share=require(module).create({dashboard:()=>[],getNetworks:()=>[network]}),{port}=await share.start('127.0.0.1');
  try{
   for(const url of ['/pacer-quarter.png','/pacer-strip.png']){const r=await get(port,url);assert.deepEqual([r.code,r.type],[200,'image/png']);assert.deepEqual(r.body,approved(1024));}
   assert.equal((await get(port,'/pacer-quarter.png?v=2')).code,404);
  }finally{await share.stop();}
 }
});
test('the Mac icon holds the approved 1024 px art and the Mac build pins that file',()=>{
 const raw=read('assets/28-Quarter.icns'),kinds=new Map();
 assert.equal(raw.toString('latin1',0,4),'icns');assert.equal(raw.readUInt32BE(4),raw.length);
 for(let at=8;at<raw.length;at+=raw.readUInt32BE(at+4))kinds.set(raw.toString('latin1',at,at+4),raw.subarray(at+8,at+raw.readUInt32BE(at+4)));
 assert.deepEqual([...kinds].map(([k,v])=>[k,decode(v).width]),[['ic11',32],['ic12',64],['ic07',128],['ic13',256],['ic08',256],['ic14',512],['ic09',512],['ic10',1024]]);
 assert.deepEqual(decode(kinds.get('ic10')).rgba,decode(approved(1024)).rgba);
 assert.ok(read('tools/packaging/mac-build.py').includes(require('node:crypto').createHash('sha256').update(raw).digest('hex')));
});
