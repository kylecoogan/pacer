'use strict';
// Fixed version 5, error correction M, byte mode. No remote QR service.
// Two Reed-Solomon blocks of 43 data bytes and 24 parity bytes each.
function matrix(text) {
 const bytes=Buffer.from(text,'utf8');
 if(bytes.length>84)throw Error('Phone link exceeds QR capacity.');
 const bits=[],put=(v,n)=>{for(let i=n-1;i>=0;i--)bits.push((v>>>i)&1);};
 put(4,4);put(bytes.length,8);for(const b of bytes)put(b,8);
 put(0,Math.min(4,688-bits.length));while(bits.length%8)bits.push(0);
 const data=[];for(let i=0;i<bits.length;i+=8)data.push(bits.slice(i,i+8).reduce((n,b)=>n*2+b,0));
 for(let i=0;data.length<86;i++)data.push(i%2?0x11:0xec);
 const multiply=(a,b)=>{let r=0;while(b){if(b&1)r^=a;b>>>=1;a<<=1;if(a&256)a^=0x11d;}return r;};
 let generator=[1],root=1;
 for(let i=0;i<24;i++){const next=Array(generator.length+1).fill(0);generator.forEach((c,j)=>{next[j]^=c;next[j+1]^=multiply(c,root);});generator=next;root=multiply(root,2);}
 const blocks=[data.slice(0,43),data.slice(43)],parity=blocks.map(block=>{const rem=Array(24).fill(0);for(const b of block){const factor=b^rem.shift();rem.push(0);for(let j=0;j<24;j++)rem[j]^=multiply(generator[j+1],factor);}return rem;});
 const stream=[];for(let i=0;i<43;i++)for(const block of blocks)stream.push(block[i]);for(let i=0;i<24;i++)for(const block of parity)stream.push(block[i]);
 const size=37,cells=Array.from({length:size},()=>Array(size).fill(false)),reserved=Array.from({length:size},()=>Array(size).fill(false));
 const set=(x,y,v)=>{if(x>=0&&y>=0&&x<size&&y<size){cells[y][x]=!!v;reserved[y][x]=true;}};
 const finder=(cx,cy)=>{for(let y=-4;y<=4;y++)for(let x=-4;x<=4;x++){const d=Math.max(Math.abs(x),Math.abs(y));set(cx+x,cy+y,d!==2&&d!==4);}};
 finder(3,3);finder(size-4,3);finder(3,size-4);
 for(let i=8;i<size-8;i++){set(i,6,i%2===0);set(6,i,i%2===0);}
 for(let y=-2;y<=2;y++)for(let x=-2;x<=2;x++)set(30+x,30+y,Math.max(Math.abs(x),Math.abs(y))!==1);
 // M has format indicator 00; mask 0. BCH(15,5), then standard format XOR.
 let format=0;for(let i=0;i<10;i++)format=(format<<1)^((format>>>9)*0x537);format^=0x5412;
 const f=i=>((format>>>i)&1)!==0;
 for(let i=0;i<=5;i++)set(8,i,f(i));set(8,7,f(6));set(8,8,f(7));set(7,8,f(8));for(let i=9;i<15;i++)set(14-i,8,f(i));
 for(let i=0;i<8;i++)set(size-1-i,8,f(i));for(let i=8;i<15;i++)set(8,size-15+i,f(i));set(8,size-8,true);
 let index=0;for(let right=size-1;right>=1;right-=2){if(right===6)right=5;for(let vertical=0;vertical<size;vertical++){const y=((right+1)&2)===0?size-1-vertical:vertical;for(let j=0;j<2;j++){const x=right-j;if(reserved[y][x])continue;const value=index<stream.length*8?((stream[index>>>3]>>>(7-(index&7)))&1):0;cells[y][x]=!!(value^((x+y)%2===0?1:0));index++;}}}
 return cells;
}
function svg(text){const m=matrix(text),paths=[];m.forEach((row,y)=>row.forEach((v,x)=>{if(v)paths.push('M'+(x+4)+' '+(y+4)+'h1v1h-1z');}));return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 45 45" shape-rendering="crispEdges"><rect width="45" height="45" fill="white"/><path d="'+paths.join('')+'" fill="black"/></svg>';}
module.exports={matrix,svg};
