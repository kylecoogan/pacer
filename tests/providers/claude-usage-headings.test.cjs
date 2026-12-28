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
  test(name+': reads a reset date that shows its year',()=>{
    const december=Date.parse('2026-12-28T06:00:00.000Z');
    const lines=['Current session · 2x','19% used','Resets 2:20am (America/Los_Angeles) · 40m of 5h',
      'Current week (all models) · 2x','69% used','Resets Jan 3, 2027, 5am (America/Los_Angeles) · day 1 of 7',
      'Current week (Fable)','8% used','Resets Jan 3, 2027, 5am (America/Los_Angeles)'];
    assert.deepEqual(reader.parseUsage(lines,december)?.windows.map(w=>[w.slot,w.usedPercent,w.resetAt]),[
      ['five_hour',19,'2026-12-28T10:20:00.000Z'],['seven_day',69,'2027-01-03T13:00:00.000Z'],['seven_day_fable',8,'2027-01-03T13:00:00.000Z']]);
  });
  test(name+': does not move a shown year',()=>{
    const reset=(text,at)=>reader.parseReset(text,Date.parse(at))?.resetAt??null;
    assert.equal(reset('Resets Jan 3, 5am (America/Los_Angeles)','2026-12-28T06:00:00.000Z'),'2027-01-03T13:00:00.000Z');
    assert.equal(reset('Resets Jan 3, 2027, 5am (America/Los_Angeles)','2027-01-01T06:00:00.000Z'),'2027-01-03T13:00:00.000Z');
    assert.equal(reset('Resets Jan 3, 2026, 5am (America/Los_Angeles)','2026-12-28T06:00:00.000Z'),null);
  });
}