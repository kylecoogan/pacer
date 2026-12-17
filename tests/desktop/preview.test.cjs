const test=require('node:test'),assert=require('node:assert/strict');
test('preview starts fullscreen with independent identity',()=>{
 const preview=require('../../build/app/desktop/preview.cjs');
 assert.notEqual(preview.identity.APP_ID,require('../../build/app/desktop/identity.cjs').APP_ID);
 assert.equal(preview.identity.details('app','icon').appId,preview.identity.APP_ID);
 assert.equal(preview.defaults.fullscreen.active,true);
});
