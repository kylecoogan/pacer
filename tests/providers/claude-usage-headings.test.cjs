const test=require('node:test'),assert=require('node:assert/strict');
const readers={
  windows:require('../../collectors/windows/claude-pacer/terminal.cjs'),
  mac:require('../../collectors/mac/mac-collector-terminal.cjs')
};
const now=Date.parse('2026-10-08T17:00:00.000Z');
const screen=({session='Current session',week='Current week (all models)',fable='Current week (Fable)',note=''}={})=>[
  session,'19% used','Resets 1:40pm (America/Los_Angeles)'+note,
  week,'69% used','Resets Oct 10, 4:59am (America/Los_Angeles)'+note,'',
  fable,'8% used','Resets Oct 10, 4:59am (America/Los_Angeles)'];
const plain=[['five_hour',19,'2026-10-08T20:40:00.000Z'],['seven_day',69,'2026-10-10T11:59:00.000Z'],['seven_day_fable',8,'2026-10-10T11:59:00.000Z']];
const read=(reader,lines)=>reader.parseUsage(lines,now)?.windows.map(w=>[w.slot,w.usedPercent,w.resetAt]);

for(const [name,reader] of Object.entries(readers)){
  test(name+': reads every limit from plain headings',()=>assert.deepEqual(read(reader,screen()),plain));
  test(name+': reads every limit when Claude Code adds a note to the headings',()=>assert.deepEqual(
    read(reader,screen({session:'Current session · 2x',week:'  Current week (all models) · Up to 2x',fable:'Current week (Fable) · 2x',note:' · day 5 of 7'})),plain));
  test(name+': does not take a similar word for a heading',()=>assert.deepEqual(
    read(reader,screen({session:'Current sessions'})),plain.slice(1)));
  test(name+': withholds the reading when a noted heading has no number',()=>{
    const lines=screen({week:'Current week (all models) · Up to 2x'});
    assert.equal(reader.parseUsage(lines.filter(line=>line!=='69% used'),now),null);
  });
}