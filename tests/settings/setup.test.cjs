const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),os=require('os'),path=require('path');
const Setup=require('../../build/app/settings/setup.cjs');
test('first launch does not select an account until detection or user choice',()=>{
 const file=path.join(os.tmpdir(),'pacer-'+require('crypto').randomUUID()+'.json');
 const s=Setup.load(file);assert.deepEqual(s.providers,[]);assert.equal(s.completed,false);
 s.providers=['Claude'];s.schedule.weekdayWeights[2]=0.5;
 Setup.save(file,s);
 const reopened=Setup.load(file);assert.deepEqual(reopened.providers,['Claude']);assert.equal(reopened.schedule.weekdayWeights[2],.5);assert.equal(reopened.completed,true);
 for(const patch of [{startHour:24},{startHour:8,endHour:7},{endHour:0},{timezone:'a/b/c'},{weekdayWeights:Array(7).fill(0)},{weekdayWeights:[1]},{weekdayWeights:[-1,1,1,1,1,1,1]}])assert.throws(()=>Setup.save(file,{...s,schedule:{...s.schedule,...patch}}));
 for(const providers of [[],['any'],['Claude','Claude']])assert.throws(()=>Setup.save(file,{...s,providers}));
 assert.deepEqual(Setup.load(file),reopened);fs.unlinkSync(file);
});
test('a listening port alone cannot count as connected',()=>{
 assert.notEqual(Setup.classify('Codex',{}),'connected');
 assert.equal(Setup.classify('Claude',{reader:{actionRequired:'sign-in'}}),'signin');
 assert.equal(Setup.classify('Codex',{paused:true}),'paused');
 assert.equal(Setup.classify('Codex',null),'missing');
});
