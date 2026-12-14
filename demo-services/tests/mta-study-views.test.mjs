/* Offline checks. The historical dates, outcomes and model metrics are the published files. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';

const read = name => readFileSync(new URL('../mta-scan/static/'+name,import.meta.url),'utf8');
const json = name => JSON.parse(read('data/'+name+'.json'));
const html=read('index.html');
const tick=()=>new Promise(resolve=>setImmediate(resolve));

function setup(t) {
  const dom=new JSDOM(html,{url:'https://example.test/demos/mta-scan/',runScripts:'outside-only',pretendToBeVisual:true});
  const w=dom.window;
  t.after(()=>w.close());
  const get=id=>w.document.getElementById(id);
  const choose=(id,value)=>{
    get(id).value=String(value);
    assert.equal(get(id).value,String(value));
    get(id).dispatchEvent(new w.Event('change',{bubbles:true}));
  };
  w.fetch=async name=>({ok:true,json:async()=>JSON.parse(read(name))});
  w.eval(read('history.js'));
  w.eval(read('graph-study.js'));
  return {w,get,choose};
}

test('real historical days are ordered, sparse and distinguish unknown alert coverage',()=>{
  const {days}=json('history');
  assert.equal(days.length,6);
  const labels=new Set();
  let windowsWithNotice=0,missingLater=0;
  for(const day of days){
    const {frames}=json(day.file.replace('.json',''));
    assert.equal(frames.length,48);
    for (const [i,frame] of frames.entries()){
      assert.equal(frame.ts-frames[0].ts,1800*i);
      assert.ok(frame.points.some(p=>p.stop_id===frame.focus_stop_id));
      if(frame.points.some(p=>p.notice===true))windowsWithNotice++;
      for (const p of frame.points){
        labels.add(p.notice);
        if(p.actual_sec===null && Number.isFinite(p.forecast_sec))missingLater++;
        if(p.notice===true)assert.ok(p.notice_ts>=frame.ts && p.notice_ts<=frame.ts+1800);
      }
    }
  }
  assert.equal(windowsWithNotice,51);
  assert.ok(missingLater>0);
  assert.deepEqual(labels,new Set([true,false,null]));
});

test('graph display compares selected and reference at both horizons and on both error measures',async t=>{
  const {w,get,choose}=setup(t);
  await w.MtaStudyViews.show('graph');
  for(const h of [15,30]){
    const rows=json('history-results').rows.filter(r=>r.horizon_min===h);
    get('graph'+h).click();
    for (const key of ['mae_sec','rmse_sec']){
      choose('graphMetric',key);
      const a=rows.find(r=>r.selected), b=rows.find(r=>r.reference);
      const texts=Array.from(get('graphPlot').querySelectorAll('strong'),n=>n.textContent);
      assert.deepEqual(texts,rows.map(r=>r[key]).sort((a,b)=>a-b).map(v=>v.toFixed(2)+' s'));
      assert.ok(get('graphDelta').textContent.includes(Math.abs(a[key]-b[key]).toFixed(2)));
      assert.equal(get('graphDelta').dataset.loss,String(a[key]>b[key]));
      assert.ok(get('graphCompare').textContent.includes(a.name));
      assert.ok(get('graphCompare').textContent.includes(b.name));
      assert.match(get('graphCoverage').textContent,/90%/);
    }
  }
});

test('each issued row can be selected and its error matches; invented directions stay absent',async t=>{
  const {w,get,choose}=setup(t);
  await w.MtaStudyViews.show('issued');
  const source=json('issued').rows;
  assert.equal(get('issuedValues').hidden,false);
  assert.equal([...get('issuedLine').options].some(o=>o.value==='L:S'),false);
  const seen=new Set();
  for(const line of Array.from(get('issuedLine').options)){
    choose('issuedLine',line.value);
    for (const h of Array.from(get('issuedHorizon').options)){
      choose('issuedHorizon',h.value);
      for (const time of Array.from(get('issuedTime').options)){
        choose('issuedTime',time.value);
        const row=source[Number(time.value)];
        assert.equal(line.value,row.route_id+':'+row.direction);
        assert.equal(h.value,String(row.horizon_min));
        assert.ok(row.issued_ts<row.target_ts);
        assert.equal(get('issuedDelta').textContent,Math.abs(row.forecast_sec-row.actual_sec).toFixed(2)+' s');
        seen.add(time.value);
      }
    }
  }
  assert.equal(seen.size,source.length);
});

test('late-issued records and graph rows with missing measurements fail closed and can retry',async t=>{
  const {w,get}=setup(t);
  const issued=json('issued'), graphs=json('history-results');
  issued.rows[0].issued_ts=issued.rows[0].target_ts;
  graphs.rows[0].mae_sec=null;
  const normal=w.fetch;
  w.fetch=async url=>({ok:true,json:async()=>url.includes('issued')?issued:graphs});
  for(const mode of ['issued','graph']){
    await w.MtaStudyViews.show(mode);
    assert.ok(get(mode+'Values').hidden);
    assert.ok(!get(mode+'Retry').hidden);
  }
  w.fetch=normal;
  get('issuedRetry').click();
  get('graphRetry').click();
  await tick();
  assert.ok(!get('issuedValues').hidden && !get('graphValues').hidden);
});

test('live score details render inert labels, distinguish initial prior and clear on legacy rows',t=>{
  const {get,w}=setup(t);
  const point={score_version:'past-only-v3', score_details:{history_count:6,status:'warming',baseline:'rolling_mean',
    components:[{key:'relative_gap',label:'<img src=x>',value:.5,weight:1,contribution:.5}]}};
  w.MtaHistory.explain(point);
  assert.ok(!get('scoreExplanation').hidden);
  assert.match(get('scoreSignals').textContent,/100%/);
  assert.match(get('scoreContext').textContent,/6 prior/);
  assert.equal(get('scoreSignals').querySelector('img'),null);
  w.MtaHistory.explain({score_details:{status:'cold',baseline:'initial_prior'}});
  assert.ok(get('scoreExplanation').hidden);
  assert.match(get('stationSignal').textContent,/No local baseline/);
  assert.ok(get('gapDelta').hidden);
  w.MtaHistory.explain({});
  assert.equal(get('scoreSignals').textContent,'');
  assert.ok(!get('gapDelta').hidden);
});

test('station forecasts require fresh exact matches, never display after expiry or supersession',async t=>{
  const {get,w}=setup(t);
  const clock=1800000000;
  w.Date.now=()=>clock*1000;
  const row={stop_id:'101N',route_id:'1',horizon_min:30,target_ts:clock+1650,forecast_sec:250,
    lower_sec:130,upper_sec:370,risk:.12,gap_threshold_sec:640};
  const fresh={schema:'mta-platform-v1',origin_ts:clock-150,generated_ts:clock-10,valid_until_ts:clock+280,forecasts:[row]};
  let count=0;
  const fetchRecord=async (payload,id=row)=>{
    w.fetch=async ()=>{count++;return {ok:true,json:async()=>payload};};
    await w.MtaHistory.platformForecast(id,String);
  };
  await fetchRecord(fresh,{...row,route_id:'Z'});
  assert.equal(count,0);
  for(const bad of [{valid_until_ts:clock},{origin_ts:clock-601},{generated_ts:clock+1},
    {forecasts:[{...row,route_id:'4'}]},{forecasts:[{...row,stop_id:'101S'}]},
    {forecasts:[{...row,horizon_min:15}]},{forecasts:[row,row]}]){
    await fetchRecord({...fresh,...bad});
    assert.ok(get('platformOutlook').hidden);
  }
  await fetchRecord({...fresh,valid_until_ts:clock+.06});
  assert.ok(!get('platformOutlook').hidden);
  await new Promise(resolve=>setTimeout(resolve,85));
  assert.ok(get('platformOutlook').hidden);
  let finish;
  w.fetch=()=>new Promise(resolve=>{finish=resolve;});
  const old=w.MtaHistory.platformForecast(row,String);
  w.MtaHistory.resetForecast();
  finish({ok:true,json:async()=>fresh});
  await old;
  assert.ok(get('platformOutlook').hidden);
  w.fetch=async()=>{throw Error('Network unavailable');};
  await w.MtaHistory.platformForecast(row,String);
  assert.ok(get('platformOutlook').hidden);
});

test('live evaluation compares only settled pairs and counts unique matching platforms in both directions',async t=>{
  const {w,get}=setup(t);
  const now=1800000000;
  w.Date.now=()=>now*1000;
  const source={route_id:'1',stop_id:'101N',forecast_sec:501,gap_threshold_sec:500,
    target_ts:now+1740,horizon_min:30};
  const forecasts=[source,{...source,stop_id:'101S',forecast_sec:380},{...source,stop_id:'102N',gap_threshold_sec:488},
    {...source,stop_id:'103N'},{...source,stop_id:'103N'},{...source,stop_id:'104N',route_id:'4'},
    {...source,stop_id:'105N',target_ts:now+1234},{...source,stop_id:'106N',horizon_min:15},
    {...source,stop_id:'107N',forecast_sec:null},{...source,stop_id:'108N',gap_threshold_sec:null}];
  const evaluation={
    15:{made:7,scored:4,pending:2,missing:1,first_issued:now-5600,mae_sec:13.22,persistence_mae_sec:21.02},
    30:{made:7,scored:0,pending:7,missing:0,first_issued:now-5200,mae_sec:null,persistence_mae_sec:null}};
  const payload={schema:'mta-platform-v1',status:'ready',origin_ts:now-60,generated_ts:now-12,
    valid_until_ts:now+110,forecasts,evaluation};
  w.fetch=async()=>({ok:true,json:async()=>payload});
  await w.MtaHistory.platformForecast(source,String);
  assert.match(get('platformExtent').textContent,/2 of 3 platforms on line 1/);
  assert.ok(!get('platformEvaluation').hidden);
  assert.match(get('platformEvalTime').textContent,/All monitored platforms.*ET/);
  const rows=get('platformEvalRows').children;
  assert.match(rows[0].textContent,/4 of 7 pairs scored.*13.22 s.*21.02 s.*2 pending.*1 missing/);
  assert.match(rows[1].textContent,/Awaiting paired results.*7 pending/);
  assert.doesNotMatch(rows[1].textContent,/0\.00 s/);
  evaluation[15].scored=5;
  await w.MtaHistory.platformForecast(source,String);
  assert.ok(get('platformEvaluation').hidden);
  assert.ok(!get('platformOutlook').hidden);
  evaluation[15].scored=4;
  payload.valid_until_ts=now;
  await w.MtaHistory.platformForecast(source,String);
  assert.ok(get('platformOutlook').hidden && get('platformEvaluation').hidden);
  assert.equal(get('platformExtent').textContent,'');
});

test('daily station results agree with independently grouped UTC day rows',async t=>{
  const {w,get}=setup(t);
  await w.MtaStudyViews.show('graph');
  const rows=read('data/graph-slices.csv').trim().split(/\r?\n/).slice(1).map(s=>s.split(','));
  for (const minutes of [15,30]) {
    const dates=new Map();
    for(const [slice,date,horizon,model,,,,,mae] of rows){
      if(slice!=='date_utc'||Number(horizon)!==minutes)continue;
      if(!dates.has(date))dates.set(date,{});
      dates.get(date)[model]=Number(mae);
    }
    const wins=Array.from(dates.values()).filter(x=>x.historical<x.graph_wavenet).length;
    assert.equal(dates.size,14);
    assert.equal(wins,minutes===15?0:7);
    get('graph'+minutes).click();
    assert.ok(get('graphStability').textContent.includes(minutes===15?'all 14 UTC':'7 of the 14 UTC'));
  }
  assert.match(get('singleNoticePilot').textContent,/one-line pilot.*1 of 31.*6 of 31/);
});

test('nineteen additional lines use matched denominators on both horizons',async t=>{
  const {get,w,choose}=setup(t);
  const data=json('network-results');
  await w.MtaStudyViews.show('network');
  assert.equal(get('networkLine').options.length,20);
  assert.equal(get('networkValues').hidden,false);
  for(const minutes of [15,30]){
    get('network'+minutes).click();
    for(const route of [{line:'',horizons:data.summary},...data.lines]){
      choose('networkLine',route.line);
      const r=route.horizons[minutes];
      const labels=Array.from(get('networkPlot').querySelectorAll('strong'),n=>n.textContent);
      assert.deepEqual(labels,[r.absolute_error,r.median_error,r.persistence_error].map(v=>(v/r.n).toFixed(2)+' s'));
      assert.equal(get('networkDelta').dataset.loss,String((r.absolute_error-r.median_error)/r.n>=.005));
      assert.ok(get('networkCount').textContent.includes(r.n.toLocaleString('en-US')));
    }
  }
});

test('vehicle stop comparison uses its own four-line matched sample',async t=>{
  const {get,w,choose}=setup(t);
  const data=json('stop-reports');
  await w.MtaStudyViews.show('stops');
  for(const [route,r] of Object.entries(data.groups)){
    choose('stopsLine',route);
    assert.ok(get('stopsPlot').textContent.includes(r.mae.toFixed(2)+' s'));
    assert.ok(get('stopsCount').textContent.includes(r.matched.toLocaleString('en-US')));
    assert.ok(get('stopsMatch').textContent.includes((100*r.matched/r.candidate_pairs).toFixed(1)+'%'));
  }
});

test('the calendar outlook validates its own clock, route and method without inheriting risk',async t=>{
  const {get,w}=setup(t);
  const now=1800000000;
  w.Date.now=()=>now*1000;
  const row={route_id:'A',stop_id:'A02S',forecast_sec:322,target_ts:now+1740,horizon_min:30,
    method:'Historical median',risk:.23,gap_threshold_sec:240};
  const fresh={schema:'mta-platform-v1',model:'calendar-20261214-v1',origin_ts:now-60,generated_ts:now-15,
    valid_until_ts:now+240,status:'ready',forecasts:[row]};
  const check=async override=>{
    w.fetch=async()=>({ok:true,json:async()=>({...fresh,valid_until_ts:now-1,network:{...fresh,...override}})});
    await w.MtaHistory.platformForecast(row,String);
  };
  await check({});
  assert.equal(get('platformOutlook').hidden,false);
  assert.match(get('platformMethod').textContent,/Historical median/);
  assert.equal(get('platformRisk').textContent,'');
  assert.equal(get('platformHistory').hidden,true);
  assert.equal(get('platformNetwork').hidden,false);
  for(const bad of [{generated_ts:now+10},{model:'wrong'},{valid_until_ts:now},{forecasts:[row,row]},
    {forecasts:[{...row,method:'unknown'}]},{forecasts:[{...row,route_id:'C'}]}]){
    await check(bad);
    assert.ok(get('platformOutlook').hidden);
  }
});
