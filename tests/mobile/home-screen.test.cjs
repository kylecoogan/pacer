'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
test('iPhone guide suggests the browser in use and avoids guessing the default or an embedded browser',()=>{
 const guide=require('../../src/ui/home-screen.cjs');
 const phone='Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 ';
 const safari='Version/26.0 Mobile/15E148 Safari/604.1';
 for(const [ua,expected] of [[safari,'Safari'],['EdgiOS/142.0 '+safari,'Edge'],['CriOS/140.0 '+safari,'Chrome'],['FxiOS/132.0 '+safari,'Firefox'],['Mobile/15E148','Other'],['Version/26.0 FBAN/FBIOS Safari/604.1','Other']]){
  const g=guide.suggest(phone+ua);
  assert.equal(g.browser,expected,'Select the iPhone browser without confusing other AppleWebKit variants for Safari');
  assert.equal(g.apple,true);
 }
 assert.equal(guide.suggest(phone+safari,true).installed,true);
 assert.equal(guide.suggest('Mozilla/5.0 (Linux; Android 15) Chrome/129.0 Safari/537.36').apple,false);
 assert.equal(guide.suggest('Mozilla/5.0 Macintosh Version/18 Safari/605',false,true).apple,true);
});
