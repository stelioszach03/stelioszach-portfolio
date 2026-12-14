/* Read-only experiments. No model requests or raw feed rows in the browser. */
(() => {
  'use strict';
  const el = id => document.getElementById(id);
  if (!el('results')) return;
  const put = (id, s) => { el(id).textContent = s; };
  const num = n => n.toLocaleString('en-US');
  const pct = n => Number.isFinite(n) ? (100 * n).toFixed(1) + '%' : 'Unavailable';
  const shortDate = ts => new Date(ts).toLocaleDateString('en-US', { month:'short', day:'numeric', timeZone:'UTC' });
  const stamp = ts => new Date(ts * 1000).toLocaleString('en-US', {month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZone:'America/New_York',timeZoneName:'short'});
  const node = (kind, text) => {
    const x = document.createElement(kind);
    if (text != null) x.textContent = text;
    return x;
  };
  const labels = {blend:'Equal blend',selected:'Production',persistence:'Current gap',seasonal_else_persistence:'Previous day',online_linear:'Linear model',validation_selector:'New selector'};
  let horizon = '30', mode = 'gap', data, lines, live, recorded;
  const line = el('resultLine'), period = el('resultFold');
  function toggle(id, active) { el(id).setAttribute('aria-pressed', String(active)); }
  function drawGaps() {
    toggle('quarterHour', horizon === '15');
    toggle('halfHour', horizon === '30');
    if (!data) return;
    const folded = period.value === '' ? data : data.runs[Number(period.value)];
    const sample = line.value ? lines.get(line.value)[horizon] : folded.horizons_minutes[horizon];
    const values = sample.mae_seconds;
    const high = Math.max(...Object.keys(labels).map(k => values[k]));
    const plot = document.createDocumentFragment();
    for (const [key, name] of Object.entries(labels)) {
      const li = node('li'), track = node('span');
      li.dataset.key = key;
      track.className = 'e-track';
      track.setAttribute('aria-hidden', 'true');
      track.style.setProperty('--bar', (100 * values[key] / high).toFixed(3) + '%');
      track.append(node('i'));
      li.append(node('span', name), track, node('strong', values[key].toFixed(2) + ' s'));
      plot.append(li);
    }
    el('errorPlot').replaceChildren(plot);
    const delta = values.selected - values.blend;
    el('gapDeltaText').dataset.loss = String(delta < 0);
    put('gapDeltaText', Math.abs(delta) < 0.005 ? 'Same error' : Math.abs(delta).toFixed(2) + (delta > 0 ? ' s less error' : ' s more error'));
    const target = line.value ? 'Line ' + line.value : 'All eligible lines';
    put('gapSamples', target + ' · ' + num(sample.n) + ' paired forecasts · ' + pct(sample.coverage_fraction) + ' coverage.');
    const scope = period.value ? [folded] : data.runs;
    const first = scope[0], last = scope[scope.length-1];
    const bounds = shortDate(first.test_start_utc) + ' to ' + shortDate(last.test_end_utc) + ', 2026 UTC.';
    const wins = scope.filter(r => r.horizons_minutes[horizon].mae_seconds.blend < r.horizons_minutes[horizon].mae_seconds.selected).length;
    const prefix = line.value || period.value ? 'Historical comparison. ' : 'Lower error in ' + wins + ' of 4 tests. ';
    put('gapScope',prefix + bounds + ' Production forecasts are unchanged.');
  }
  function parseRoutes(csv) {
    const [header, ...records] = csv.trim().split(/\r?\n/);
    const cols = header.split(',');
    const byLine = new Map();
    for (const row of records.filter(r => r.startsWith('route,'))) {
      const cells = row.split(',');
      const at = name => cells[cols.indexOf(name)];
      const id = at('slice_value'), h = at('horizon_minutes');
      if (!/^[a-z0-9_-]{1,16}$/i.test(id) || !['15','30'].includes(h)) continue;
      const mae_seconds = Object.fromEntries(Object.keys(labels).map(k => [k,Number(at(k + '_mae_seconds')?.trim() || NaN)]));
      const n = Number(at('n')), coverage = Number(at('coverage_fraction')?.trim() || NaN);
      if (!Number.isSafeInteger(n) || n < 1 || !(coverage > 0 && coverage <= 1)) continue;
      if (!Object.values(mae_seconds).every(x => Number.isFinite(x) && x >= 0)) continue;
      if (!byLine.has(id)) byLine.set(id,{});
      byLine.get(id)[h] = {n,coverage_fraction:coverage,mae_seconds};
    }
    return byLine;
  }
  function drawNotices() {
    const h = live?.history || recorded?.history;
    if (!h) return;
    put('noticeDates',shortDate(h.split_ts * 1000) + ' to ' + shortDate(h.end_ts * 1000) + ' UTC');
    const table = node('table');
    table.setAttribute('aria-label','Service notice ranking on held-out intervals');
    const head = table.createTHead().insertRow();
    for (const label of ['Measure','Model','Prior rate']) {
      const th = node('th',label); th.scope = 'col'; head.append(th);
    }
    const body = table.createTBody();
    for (const [key, fn] of [['Matches',d=>num(d.matched)+' / '+num(d.picks)],['Precision',d=>pct(d.precision)],['Recall',d=>pct(d.recall)],['Median lead',d=>d.median_lead_min == null ? 'N/A' : d.median_lead_min.toFixed(1)+' min']]) {
      const row = body.insertRow(), th = node('th',key); th.scope = 'row';
      row.append(th,node('td',fn(h.model)),node('td',fn(h.frequency)));
    }
    el('noticeMetrics').replaceChildren(table);
    put('noticeCoverage',h.slots + ' of ' + h.test_slots + ' half hours qualified for testing. ' + (h.test_slots-h.slots) + ' excluded. This pilot compares the gap model with a ranking by historical notice rate.');
    const errors = x => x.false_picks_per_observed_line_day == null ? 'unavailable' : x.false_picks_per_observed_line_day.toFixed(2);
    put('noticeDetail','Unmatched picks per observed line-day were ' + errors(h.model) + ' for the model and ' + errors(h.frequency) + ' for the reference. The test includes ' + h.positive_line_windows + ' positive line intervals. ' + h.unmatched_line_windows + ' positive line intervals were outside the eligible lines. Lead time runs from the start of the interval to the first receipt.');
  }
  function drawTrial() {
    if (mode!=='gap' && mode!=='notice') return;
    const age = live ? Date.now()/1000 - live.generated_ts : Infinity;
    if (!Number.isFinite(age) || age < -60 || age > 1200) {
      put('studyStamp',live ? 'Last update ' + stamp(live.generated_ts) : 'Update unavailable');
      put('studyProgress','New results are pending. The recorded tests above remain available.');
      put('studyAvailability','');return;
    }
    put('studyStamp','Updated ' + stamp(live.generated_ts));
    if (mode === 'gap') {
      const s = live.shadow?.horizons_minutes?.[horizon];
      if (!s) {put('studyProgress','Waiting for a fresh pair of forecasts.');put('studyAvailability','');return;}
      put('studyProgress',s.scored ? horizon+' min · '+num(s.scored)+' pairs scored. Mean error was '+s.blend_mae.toFixed(2)+' s for the blend and '+s.selected_mae.toFixed(2)+' s for production.' : horizon+' min · '+num(s.pending)+' pairs awaiting a future arrival estimate.');
      put('studyAvailability','Both forecasts are saved before the target time. '+num(s.expired)+' expired pairs excluded.' + (live.shadow.input_status==='unavailable' ? ' New inputs are temporarily unavailable.' : ''));
    } else {
      const p = live.prospective;
      put('studyProgress',p.slots ? num(p.slots)+' new intervals scored. Precision was '+pct(p.model.precision)+' for the model and '+pct(p.frequency.precision)+' for the prior rate.' : 'Waiting for the first eligible half hour since the ranking was fixed on ' + stamp(live.frozen_ts) + '.');
      put('studyAvailability',p.pending+' pending · '+p.excluded+' excluded · '+p.missed+' missed. Fresh alert coverage in the past 24 hours was '+pct(live.fresh_bins_24h/live.expected_bins_24h)+'.');
    }
  }
  function choose(which) {
    mode = which;
    for (const key of ['gap','graph','network','stops','issued','notice']) {
      toggle(key+'Experiment',mode===key);
      el(key+'Results').hidden=mode!==key;
    }
    document.querySelector('#results .e-trial').hidden=mode!=='gap' && mode!=='notice';
    if (mode!=='gap' && mode!=='notice') window.MtaStudyViews?.show(mode);
    else drawTrial();
  }
  async function fetchFile(path, type='json', cache='default') {
    const control = new AbortController();
    const timer = setTimeout(()=>control.abort(),9000);
    try {
      const response = await fetch('data/'+path,{cache,signal:control.signal});
      if (!response.ok) throw Error('Study file unavailable');
      return await response[type]();
    } finally {clearTimeout(timer);}
  }
  async function updateStudy() {
    const retry = el('retryStudy');
    if (retry.disabled || document.hidden) return;
    retry.disabled=true;
    try {
      const value=await fetchFile('study-live.json','json','no-store');
      if (value.protocol !== 'mta-notice-rank-v1' || !Number.isFinite(value.generated_ts)) throw Error('Invalid summary');
      live=value;drawNotices();
    } catch { live=null; }
    finally {retry.disabled=false;drawTrial();}
  }
  async function loadRecorded() {
    try {
      const [summary, csv] = await Promise.all([fetchFile('gaps.json'),fetchFile('gaps-breakdown.csv','text')]);
      if (summary.schema!=='mta-arrival-gaps-v1') throw Error('Invalid study');
      lines=parseRoutes(csv);
      for(const [id, results] of lines) if (results['15'] && results['30']) line.add(new Option('Line '+id,id));
      summary.runs.forEach((r,i)=>period.add(new Option(shortDate(r.test_start_utc)+' to '+shortDate(r.test_end_utc),String(i))));
      data=summary;
      drawGaps();
    } catch {
      put('gapSamples','The comparison could not load. Download the recorded data below.');
      line.disabled=true;period.disabled=true;
    }
  }
  el('quarterHour').onclick=()=>{horizon='15';drawGaps();drawTrial();};
  el('halfHour').onclick=()=>{horizon='30';drawGaps();drawTrial();};
  line.onchange=()=>{period.value='';drawGaps();};
  period.onchange=()=>{line.value='';drawGaps();};
  el('gapExperiment').onclick=()=>choose('gap');
  el('issuedExperiment').onclick=()=>choose('issued');
  el('networkExperiment').onclick=()=>choose('network');
  el('stopsExperiment').onclick=()=>choose('stops');
  el('graphExperiment').onclick=()=>choose('graph');
  el('noticeExperiment').onclick=()=>choose('notice');
  el('retryStudy').onclick=updateStudy;
  const view = new URLSearchParams(window.location.search).get('view');
  if (view === 'network' || view === 'stops') {
    choose(view);
  } else if (view === 'stations') {
    choose('graph');
    el('graph15').click();
  } else if (view === 'recorded') {
    choose('issued');
  }
  fetchFile('notice-study.json').then(v=>{recorded=v;drawNotices();}).catch(()=>{if(!live) put('noticeCoverage','The recorded test is temporarily unavailable.');});
  loadRecorded();
  updateStudy();
  setInterval(updateStudy,300000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)updateStudy();});
})();
