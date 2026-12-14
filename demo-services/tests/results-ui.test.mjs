import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';

const read = path => readFileSync(new URL('../mta-scan/static/' + path, import.meta.url), 'utf8');
const html = read('index.html');
const script = read('results.js');
const summary = JSON.parse(read('data/gaps.json'));
const notices = JSON.parse(read('data/notice-study.json'));
const csv = read('data/gaps-breakdown.csv');
const [header, ...rows] = csv.trim().split(/\r?\n/);
const headers = header.split(',');
const route = horizon => rows.find(row => row.startsWith('route,A,' + horizon + ','));
const nextTick = () => new Promise(resolve => setImmediate(resolve));

async function open(t, {breakdown=csv, live=null}={}) {
  const dom = new JSDOM(html, {url:'https://example.test/demos/mta-scan/', runScripts:'outside-only', pretendToBeVisual:true});
  const {window} = dom;
  const get = id => window.document.getElementById(id);
  t.after(() => window.close());
  const files = {'data/gaps.json':summary, 'data/gaps-breakdown.csv':breakdown,
                 'data/notice-study.json':notices, 'data/study-live.json':live};
  window.fetch = async path => ({
    ok: files[path] != null,
    json: async () => structuredClone(files[path]),
    text: async () => files[path]
  });
  window.eval(script);
  await nextTick();
  function choose(id, value) {
    get(id).value = value;
    assert.equal(get(id).value, value);
    get(id).dispatchEvent(new window.Event('change', {bubbles:true}));
  }
  return {get, choose};
}

function checkChart(get, expected) {
  const rows = get('errorPlot').querySelectorAll('li');
  assert.equal(rows.length, 6);
  for (const row of rows) {
    const key = row.dataset.key;
    assert.equal(row.querySelector('strong').textContent, expected[key].toFixed(2) + ' s', key);
  }
  assert.equal(get('gapDeltaText').dataset.loss, String(expected.selected < expected.blend));
}

test('MTA results switch horizons and compare a single line or pooled test period, never both', async t => {
  const {get, choose} = await open(t);
  checkChart(get, summary.horizons_minutes[30].mae_seconds);
  get('quarterHour').click();
  assert.equal(get('quarterHour').getAttribute('aria-pressed'), 'true');
  assert.equal(get('halfHour').getAttribute('aria-pressed'), 'false');
  checkChart(get, summary.horizons_minutes[15].mae_seconds);
  choose('resultLine', 'A');
  for (const horizon of [15, 30]) {
    get(horizon === 15 ? 'quarterHour' : 'halfHour').click();
    const cells = route(horizon).split(',');
    const expected = Object.fromEntries(headers.flatMap((key,i) =>
      key.endsWith('_mae_seconds') ? [[key.slice(0, -'_mae_seconds'.length), Number(cells[i])]] : []));
    checkChart(get, expected);
    assert.match(get('gapSamples').textContent, /^Line A /);
    assert.ok(get('gapSamples').textContent.includes(Number(cells[headers.indexOf('n')]).toLocaleString('en-US')));
  }
  choose('resultFold', '0');
  assert.equal(get('resultLine').value, '');
  checkChart(get, summary.runs[0].horizons_minutes[30].mae_seconds);
  choose('resultLine', 'A');
  assert.equal(get('resultFold').value, '');
  get('noticeExperiment').click();
  assert.ok(get('gapResults').hidden && !get('noticeResults').hidden);
  assert.match(get('noticeCoverage').textContent, new RegExp(notices.history.excluded.receipt_gaps + ' excluded'));
  get('gapExperiment').click();
  assert.equal(get('resultLine').value, 'A');
});

test('MTA CSV gaps do not become zero errors or selectable lines without two valid horizons', async t => {
  const partial = [header, route(15), route(30), route(15).replace('route,A,', 'route,one,')];
  for (const [index,[column,value]] of [
    ['blend_mae_seconds',''], ['selected_mae_seconds','  '], ['persistence_mae_seconds','-1'],
    ['online_linear_mae_seconds','NaN'], ['n','0'], ['n','1.5'], ['coverage_fraction','1.2'],
    ['coverage_fraction','']
  ].entries()) {
    for (const h of [15,30]) {
      const cells = route(h).split(',');
      cells[headers.indexOf('slice_value')] = 'invalid' + index;
      if (h === 30) cells[headers.indexOf(column)] = value;
      partial.push(cells.join(','));
    }
  }
  const {get} = await open(t, {breakdown:partial.join('\n')});
  assert.deepEqual(Array.from(get('resultLine').options, x => x.value), ['', 'A']);
  checkChart(get, summary.horizons_minutes[30].mae_seconds);
});

test('MTA missing downloads and stale updates preserve historical notices without invented measurements', async t => {
  const live = {protocol:notices.protocol, generated_ts:Math.floor(Date.now()/1000)-3600};
  const {get} = await open(t, {breakdown:null, live});
  assert.ok(get('resultLine').disabled && get('resultFold').disabled);
  get('quarterHour').click();
  assert.equal(get('errorPlot').children.length, 0);
  assert.match(get('gapSamples').textContent, /could not load/);
  get('noticeExperiment').click();
  assert.match(get('studyProgress').textContent, /pending/);
  assert.equal(get('studyAvailability').textContent, '');
  const actual = [...get('noticeMetrics').querySelectorAll('tbody tr:first-child td')].map(td => td.textContent);
  const expected = [notices.history.model, notices.history.frequency].map(d => d.matched+' / '+d.picks);
  assert.deepEqual(actual, expected);
});
