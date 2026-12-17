'use strict';
// The page can identify a browser engine or an iOS app hint, never the OS default.
function suggest(ua='',standalone=false,touchMac=false){
 const apple=/iPhone|iPad|iPod/.test(ua)||touchMac;
 let browser='Other';
 if(apple&&!/FBAN|FBAV|Instagram|TikTok|GSA\/|DuckDuckGo|Brave\//i.test(ua)){
  if(/EdgiOS\//i.test(ua))browser='Edge';
  else if(/CriOS\//i.test(ua))browser='Chrome';
  else if(/FxiOS\//i.test(ua))browser='Firefox';
  else if(/Version\/.+Safari\//.test(ua))browser='Safari';
 }
 return {apple,browser,installed:!!standalone};
}
module.exports={suggest};
