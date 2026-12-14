import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM, VirtualConsole} from 'jsdom';

const read=file=>readFileSync(new URL(file,import.meta.url),'utf8');
const html=read('../smt-verify/static/index.html');
const fixture=JSON.parse(read('./ui-fixtures/smt-verify.json'));
const settle=()=>new Promise(resolve=>setImmediate(resolve));
const assignment={x1:6,x2:6,x3:2,x4:0,x5:3};
const certified=values=>({verified_outcome:'CERTIFIED_SAT',certified_assignment:values});
const counter=values=>({verified_outcome:'FALSE_UNSAT_CLAIM',sat_witness:values});

async function open(t,post){
  const calls=[],errors=[];
  const vc=new VirtualConsole();
  vc.on('jsdomError',error=>errors.push(error));
  const dom=new JSDOM(html,{
    url:'http://localhost/demos/smt-verify/',runScripts:'dangerously',virtualConsole:vc,
    beforeParse(w){
      w.TextEncoder=TextEncoder;
      w.fetch=async(path,opts)=>{
        if(path==='api/examples')return {ok:true,json:async()=>fixture.examples};
        assert.equal(path,'api/verify');
        const input=JSON.parse(opts.body);
        calls.push(input);
        const result=await post(input,calls.length);
        return {ok:!result.detail,status:result.detail?503:200,json:async()=>result};
      };
    }
  });
  t.after(()=>{dom.window.close();assert.deepEqual(errors,[])});
  await settle();
  const w=dom.window,d=w.document,$=id=>d.getElementById(id);
  assert.equal($('go').disabled,false);
  assert.equal(calls.length,0);
  function enter(text){
    $('rules').value=text;
    $('rules').dispatchEvent(new w.Event('input',{bubbles:true}));
  }
  return {w,d,$,calls,enter};
}

test('SMT study compares the same task across requested seeds with no hidden submissions',async t=>{
  const {$,w,d,calls}=await open(t,({candidate})=>candidate.status==='sat'?certified(assignment):counter(assignment));
  $('open-verify').dispatchEvent(new w.KeyboardEvent('keydown',{key:'End',bubbles:true}));
  assert.equal($('study-pane').hidden,false);
  const stop=()=>d.querySelector('[data-replay="multi_no_feedback"]');
  assert.match(stop().textContent,/Challenge/);
  $('seed').children[2].click();
  assert.equal(stop(),null);
  assert.match($('traces').textContent,/16 answers failed/);
  $('seed').children[1].click();
  assert.match(stop().textContent,/Recheck/);
  assert.equal(calls.length,0);
  stop().click();
  await settle();
  assert.deepEqual(calls[0].candidate,{status:'sat',assignment});
  assert.equal(calls[0].constraints.length,10);
  assert.equal($('origin-bar').hidden,false);
  $('return-tool').click();
  $('seed').children[0].click();
  stop().click();
  await settle();
  assert.deepEqual(calls[1].constraints,calls[0].constraints);
  assert.deepEqual(calls[1].candidate,{status:'unsat'});
  $('repair').click();
  await settle();
  assert.deepEqual(calls[2],calls[0]);
  assert.equal(calls.length,3);
  assert.equal($('repair').hidden,true);
  assert.match($('out').textContent,/CERTIFIED_SAT/);
});

test('SMT pilot payload contains aggregate counts, typed moves and mathematical input only',async t=>{
  const {$,calls}=await open(t);
  const data=JSON.parse($('pilot-data').textContent);
  assert.deepEqual(data.pairs,[6,78,6]);
  assert.deepEqual(data.counts.evaluated,{CERTIFIED_SAT:249,CERTIFIED_UNSAT:299,
    FAILED_CERTIFICATION:8,FAILED_SCHEMA_VALIDATION:2324,FALSE_UNSAT_CLAIM:263});
  assert.equal(data.counts.unused.CERTIFIED_SAT+data.counts.unused.CERTIFIED_UNSAT,1087);
  assert.equal(data.conflicts.ranked_episodes,3);
  assert.doesNotMatch(JSON.stringify(data),/raw_candidate|prompt_tokens|feedback_source|provider|ground_truth|latency_ms|unsat_explanation/);
  assert.deepEqual(Array.from($('repair-trace').querySelectorAll('span'),s=>s.textContent),[
    'c3 · 59 ≠ 62','c6 · 116 = 116','c3 · 63 ≠ 62','c6 · 120 ≠ 116','c3 · 62 = 62','c6 · 116 = 116']);
  assert.equal(calls.length,0);
});

test('SMT controlled English previews before a serial solver probe and independent certification',async t=>{
  const values={red:4,blue:6};
  let release;
  const {$,calls,enter}=await open(t,(_,n)=>n===1?new Promise(resolve=>release=resolve):certified(values));
  $('open-rules').click();
  enter('Red is between 0 and 9.\nBlue is between 0 and 9.\n2 times Red minus blue equals 2.');
  assert.match($('formal').textContent,/2·red − blue = 2/);
  assert.equal(calls.length,0);
  $('rules-solve').click();
  $('rules-solve').click();
  assert.equal($('rules').disabled,true);
  assert.equal(calls.length,1);
  assert.deepEqual(calls[0].constraints[0].terms,[{variable:'red',coefficient:2},{variable:'blue',coefficient:-1}]);
  assert.deepEqual(calls[0].candidate,{status:'unsat'});
  assert.doesNotMatch(JSON.stringify(calls[0]),/between|times|minus/);
  release(counter(values));
  await settle();
  assert.deepEqual(calls[1],{...calls[0],candidate:{status:'sat',assignment:values}});
  assert.equal($('history').options.length,2);
  assert.equal($('rules').disabled,false);
  assert.match($('status').textContent,/separate check/);
});

test('SMT malformed, ambiguous or unbounded English cannot submit a partial or stale translation',async t=>{
  const {$,calls,enter}=await open(t);
  const valid='x is between 0 and 3.\nx equals 1.\n';
  for(const extra of ['x equals 3.5','y equals 4','x equals 1. x equals 2','x is between 1 and 4',
      'x equals 1001','x times x equals 1','constructor is between 0 and 5','bad <img src=x>',
      Array(9).fill('x').join(' plus ')+' equals 4','x equals 1\n'.repeat(12),'a'.repeat(1501)]){
    enter(valid+extra);
    assert.equal($('formal').textContent,'');
    assert.equal($('rules').getAttribute('aria-invalid'),'true');
    assert.equal($('rules-solve').disabled,true);
    assert.equal($('rules-try').disabled,true);
    assert.equal($('rule-error').querySelector('img'),null);
    $('rules-solve').click();
  }
  $('rules-reset').click();
  $('rules-try').click();
  assert.equal(calls.length,0);
  assert.deepEqual(JSON.parse($('candidate').value).assignment,{red:0,blue:0});
});

test('SMT unsatisfiable problem stops at one proof',async t=>{
  const {$,calls,enter}=await open(t,()=>({verified_outcome:'CERTIFIED_UNSAT'}));
  enter('x is between 1 and 2.\nx equals 9.');
  $('rules-solve').click();
  await settle();
  assert.equal(calls.length,1);
  assert.equal($('repair').hidden,true);
  assert.match($('out').textContent,/CERTIFIED_UNSAT/);
});

test('SMT a failed second request preserves the draft without reporting success',async t=>{
  const {$,calls}=await open(t,(_,n)=>n===1?counter({red:4,blue:6}):{detail:'busy <img src=x>'});
  const initial=$('problem').value;
  $('rules-solve').click();
  await settle();
  assert.equal(calls.length,2);
  assert.equal($('problem').value,initial);
  assert.equal($('history').disabled,true);
  assert.equal($('rules-solve').disabled,false);
  assert.equal($('rule-status').querySelector('img'),null);
  assert.match($('rule-status').textContent,/No new result saved/);
});

test('SMT leaving during solution lookup stops subsequent verification',async t=>{
  let release;
  const {$,w,calls}=await open(t,()=>new Promise(resolve=>release=resolve));
  $('rules-solve').click();
  w.dispatchEvent(new w.Event('pagehide'));
  release(counter({red:4,blue:6}));
  await settle();
  assert.equal(calls.length,1);
  assert.equal($('history').disabled,true);
  assert.equal($('rules').disabled,false);
});
