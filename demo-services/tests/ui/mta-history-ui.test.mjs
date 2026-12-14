// Local fixtures for API routes and map tiles. All history and issued rows use the actual artifacts.
import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {resolve,extname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
const engines=await import(process.env.PLAYWRIGHT_MODULE_PATH||'playwright');
const root=fileURLToPath(new URL('../../mta-scan/static/',import.meta.url));
let origin,url,server;
const tile=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jOe8AAAAASUVORK5CYII=','base64');
let browser;
before(async()=>{
  // Downloads go through the browser's network stack and can bypass page routes.
  server=createServer(async (req,res)=>{
    const name=req.url.split('/').at(-1);
    if(req.method!=='GET' || !/^history-\d{4}-\d{2}-\d{2}\.json$/.test(name)){
      res.writeHead(404).end(); return;
    }
    try {
      const body=await readFile(resolve(root,'data',name));
      res.writeHead(200,{'content-type':'application/json'}).end(body);
    }catch{res.writeHead(404).end();}
  });
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  origin='http://127.0.0.1:'+server.address().port;
  url=origin+'/demos/mta-scan/';
  browser=await engines[process.env.BROWSER_ENGINE||'chromium'].launch({executablePath:process.env.CHROME_EXECUTABLE||undefined});});
after(async()=>{
  await browser?.close();
  server?.closeAllConnections();
  if(server) await new Promise(done=>server.close(done));
});
async function open(t,width) {
  const context=await browser.newContext({viewport:{width,height:840},hasTouch:width<600,isMobile:width<600,
    serviceWorkers:'block',reducedMotion:'reduce',acceptDownloads:true});
  t.after(()=>context.close());
  const page=await context.newPage();
  page.setDefaultTimeout(7000);
  const errors=[],calls=[];
  page.on('pageerror',e=>errors.push(e.message));
  const point={route_id:'1',stop_name:'Synthetic QA station',stop_id:'101N',lat:40.889248,lon:-73.898583,
    anomaly_score:.63,headway_sec:570,predicted_headway_sec:268,observed_utc:'2026-12-12T13:00:00Z',
    score_version:'past-only-v3',score_details:{status:'ready',history_count:17,baseline:'bounded_pa_blend',
      components:[{label:'Mock high signal',key:'one',value:.9,weight:.7,contribution:.63},
                  {label:'Mock low signal',key:'two',value:0,weight:.3,contribution:0}]}};
  const snapshot={live:{state:'live',feeds_ok:8,feeds_total:8,last_observed_age_sec:4},
    map:{features:[{properties:point,geometry:{type:'Point',coordinates:[point.lon,point.lat]}}]},
    anomalies:[point],counters:{stations_reporting:1,scored_rows:1},model:{maturity:'warm'}};
  await page.route('**/*',async route=>{
    const u=new URL(route.request().url());
    if(u.hostname==='tile.openstreetmap.org')return route.fulfill({body:tile,contentType:'image/png'});
    if(u.origin!==origin)return route.abort();
    const file=u.pathname.replace('/demos/mta-scan/','')||'index.html';
    calls.push(file);
    if(file==='api/state')return route.fulfill({json:snapshot});
    if(file==='vendor/mapbox-gl-csp.js')return route.fulfill({body:'window.mapboxgl={supported:()=>false};',contentType:'text/javascript'});
    if(file==='data/station-forecast.json'){
      const now=Math.floor(Date.now()/1000);
      return route.fulfill({json:{schema:'mta-platform-v1',status:'ready',generated_ts:now-2,origin_ts:now-90,
        valid_until_ts:now+400,forecasts:[{route_id:'1',stop_id:'101N',target_ts:now+1710,horizon_min:30,
          forecast_sec:455,lower_sec:280,upper_sec:630}]}});
    }
    const path=resolve(root,file);
    if(!path.startsWith(resolve(root)+sep))return route.fulfill({status:404,body:''});
    try{
      return await route.fulfill({body:await readFile(path),contentType:({'.html':'text/html','.css':'text/css',
        '.js':'text/javascript','.json':'application/json','.csv':'text/csv','.svg':'image/svg+xml'})[extname(path)]||'application/octet-stream'});
    }catch{return route.fulfill({status:404,body:''});}
  });
  await page.goto(url);
  await page.locator('#exportSnapshot:enabled').waitFor();
  const el=id=>page.locator('#'+id);
  const click=id=>width<600?el(id).tap():el(id).click();
  const noOverflow=()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth);
  return {page,click,el,errors,calls,noOverflow};
}

for(const width of [375,1440]){
  test('history, real line forecasts and constructed scenario remain separate at '+width+'px',async t=>{
    const {page,el,click,errors,calls,noOverflow}=await open(t,width);
    assert.equal(calls.includes('data/history.json'),false);
    assert.equal(calls.includes('data/station-forecast.json'),false);
    await click('stationGuide');
    await el('platformOutlook').waitFor();
    await click('platformOutlook');
    assert.match(await el('platformForecast').innerText(),/7m 35s/);
    await page.locator('#scoreExplanation summary').click();
    assert.match(await el('scoreSignals').innerText(),/0.630/);
    assert.ok(await noOverflow());
    await click('viewHistory');
    await el('historyControls').waitFor();
    assert.equal(await el('mapMode').innerText(),'Historical map');
    assert.ok(await el('exportSnapshot').isDisabled());
    assert.ok(await el('stationDetail').isHidden());
    assert.equal(await el('historyDay').locator('option').count(),6);
    assert.equal(await el('historyTime').locator('option').count(),48);
    assert.equal(await el('historyBars').locator('i').count(),48);
    assert.equal(await el('historyTime').inputValue(),'16');
    const day=JSON.parse(await readFile(resolve(root,'data/history-2026-12-12.json'),'utf8'));
    const frame=day.frames[16],point=frame.points.find(x=>x.stop_id===frame.focus_stop_id);
    assert.equal(await el('historyStop').inputValue(),point.route_id+':'+point.stop_id);
    assert.match(await el('historyTargetTitle').innerText(),/8:30 AM/);
    await el('historySlider').press('ArrowRight');
    assert.equal(await el('historyTime').inputValue(),'17');
    await click('historyPrevious');
    assert.equal(await el('historySlider').inputValue(),'16');
    await click('historyPlay');
    await page.waitForFunction(()=>document.querySelector('#historySlider').value==='17');
    await click('historyPlay');
    assert.equal(await el('historyPlay').innerText(),'Play');
    await click('historyFindNotice');
    assert.match(await el('historyNotice').innerText(),/First received/);
    await el('historyDay').selectOption('2026-12-07');
    await page.waitForFunction(()=>document.querySelector('#historyStamp').textContent.includes('Dec 7'));
    await el('historyLine').selectOption('7');
    assert.match(await el('historyStop').inputValue(),/^7:/);
    assert.ok(await noOverflow());
    const pending=page.waitForEvent('download');
    await click('historyDownload');
    const file=await pending;
    assert.equal(JSON.parse(await readFile(await file.path(),'utf8')).frames.length,48);
    await el('timeline').press('ArrowRight');
    assert.equal(await el('mapMode').innerText(),'Frozen replay');
    assert.ok(await el('historyTimeline').isHidden());
    await click('historyFromScenario');
    await el('historyTimeline').waitFor();
    assert.equal(await el('mapMode').innerText(),'Historical map');
    await click('backlive');
    assert.equal(await el('mapMode').innerText(),'Live map');
    assert.ok(await el('exportSnapshot').isEnabled());
    await click('graphExperiment');
    await el('graphValues').waitFor();
    await click('graph15');
    assert.match(await el('graphCompare').innerText(),/Graph WaveNet/);
    assert.equal(calls.includes('data/network-results.json'),false);
    assert.equal(calls.includes('data/stop-reports.json'),false);
    await click('networkExperiment');
    await el('networkValues').waitFor();
    assert.match(await el('networkDelta').innerText(),/0.82 s less/);
    await click('network30');
    assert.match(await el('networkDelta').innerText(),/0.27 s more/);
    await el('networkLine').selectOption('A');
    assert.match(await el('networkChoice').innerText(),/Line A/);
    assert.ok(await noOverflow());
    await click('stopsExperiment');
    await el('stopsValues').waitFor();
    assert.match(await el('stopsCount').innerText(),/131,542/);
    await el('stopsLine').selectOption('7');
    assert.match(await el('stopsCount').innerText(),/31,337/);
    assert.ok(await noOverflow());
    await click('issuedExperiment');
    await el('issuedValues').waitFor();
    await el('issuedLine').selectOption('7:S');
    await el('issuedHorizon').selectOption('30');
    assert.match(await el('issuedDescription').innerText(),/Line 7.*direction S/);
    assert.ok(await noOverflow());
    assert.deepEqual(errors,[]);
  });
}

test('history only replaces the live map on success and stale fetches cannot reopen it',async t=>{
  const {page,el,click,errors}=await open(t,375);
  const record=url+'data/history-2026-12-12.json';
  await page.route(record,r=>r.fulfill({json:{frames:[]}}));
  await click('viewHistory');
  await el('historyFeedback').filter({hasText:'unavailable'}).waitFor();
  assert.equal(await el('mapMode').innerText(),'Live map');
  await page.unroute(record);
  await click('viewHistory');
  await el('historyControls').waitFor();
  let end;
  const delayed=new Promise(resolveDelay=>{end=resolveDelay;});
  await page.route(url+'data/history-2026-12-07.json',async r=>{
    await delayed;
    try{await r.fulfill({json:{frames:[]}});}catch{ /* The canceled request may already be closed. */ }
  });
  await el('historyDay').selectOption('2026-12-07');
  await click('backlive');
  end();
  await page.waitForTimeout(100);
  assert.equal(await el('mapMode').innerText(),'Live map');
  assert.ok(await el('historyFeedback').isHidden());
  assert.deepEqual(errors,[]);
});

test('portfolio links choose the correct experiment and temporal scope',async t=>{
  const {page,el,errors,noOverflow}=await open(t,375);
  await page.goto(url+'?view=stations#results');
  await el('graphValues').waitFor();
  assert.equal(await el('graph15').getAttribute('aria-pressed'),'true');
  assert.match(await el('graphStatus').innerText(),/Nov 30, 2026 to Dec 13, 2026 UTC/);
  assert.match(await el('graphCompare').innerText(),/97.53 s/);
  assert.ok(await noOverflow());
  await page.goto(url+'?view=recorded#results');
  await el('issuedValues').waitFor();
  assert.match(await el('issuedStatus').innerText(),/189 forecasts/);
  await page.goto(url+'?view=history');
  await el('historyControls').waitFor();
  assert.equal(await el('mapMode').innerText(),'Historical map');
  assert.ok(await noOverflow());
  assert.deepEqual(errors,[]);
});

for (const width of [375, 1440]) {
  test('dense forecasts scroll inside the table and leave the footer at the page end at '+width+'px', async t => {
    const {page, el, click, errors, noOverflow} = await open(t, width);
    const now = Math.floor(Date.now() / 1000);
    const forecasts = Array.from({length: 96}, (_, i) => ({
      route_id: String(1 + Math.floor(i / 4)), direction: i % 2 ? 'platform:N' : 'platform:S',
      predicted_proxy_seconds: 135 + i, algorithm: 'persistence',
      origin_ts: now - 10, horizon_seconds: i % 4 < 2 ? 900 : 1800, target_ts: now + (i % 4 < 2 ? 890 : 1790)
    }));
    await page.route('**/api/temporal', route => route.fulfill({json: {
      schema: 'mta-temporal-evaluation-v1', generated_ts: now, evaluation_cutoff_ts: now - 60,
      valid_until_ts: now + 300, readiness: {status: 'ready', public_forecasts_ready: true}, forecasts
    }}));
    await click('temporalRefresh');
    const table = el('temporalForecastTable');
    const rows = el('temporalForecastRows').locator('tr');
    await rows.last().waitFor({state: 'attached'});
    assert.equal(await rows.count(), 96);
    assert.match(await rows.last().locator('.sr-only').textContent(), /230 s/);
    assert.ok(await table.evaluate(e => e.scrollHeight > e.clientHeight));
    await table.press('PageDown');
    await page.waitForFunction(() => document.querySelector('#temporalForecastTable').scrollTop > 0);
    await el('forecastLine').selectOption('1');
    assert.equal(await rows.count(), 4);
    await el('forecastLine').selectOption('');
    assert.equal(await rows.count(), 96);
    assert.ok(await noOverflow());
    // Mobile WebKit has no wheel input. Measure the document's true final
    // scroll position independently of whichever nested scroller has focus.
    await page.evaluate(() => window.scrollTo({top: document.documentElement.scrollHeight, behavior: 'instant'}));
    await page.waitForFunction(() => scrollY + innerHeight >= document.documentElement.scrollHeight - 1);
    const tail = await page.locator('.monitor-footer').evaluate(footer => {
      const bounds = footer.getBoundingClientRect();
      return {gap: innerHeight - bounds.bottom, top: bounds.top, height: bounds.height};
    });
    assert.ok(tail.height > 0 && tail.top >= 0 && tail.gap >= -1 && tail.gap <= 64, JSON.stringify(tail));
    assert.deepEqual(errors, []);
  });
}
