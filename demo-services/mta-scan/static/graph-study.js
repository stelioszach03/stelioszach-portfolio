/* Compare frozen, held-out station estimates and separately issued forecasts. */
(function () {
  "use strict";
  const get = id => document.getElementById(id);
  const put = (id,value) => { get(id).textContent=value; };
  const num = n => n.toLocaleString("en-US");
  const finite = n => Number.isFinite(n) && n>=0;
  const seconds = n => n.toFixed(2)+" s";
  const utcDay = new Intl.DateTimeFormat("en-US",{timeZone:"UTC",month:"short",day:"numeric",year:"numeric"});
  const ny = {timeZone:"America/New_York"};
  const day = new Intl.DateTimeFormat("en-US",{...ny,month:"short",day:"numeric",year:"numeric"});
  const time = new Intl.DateTimeFormat("en-US",{...ny,hour:"numeric",minute:"2-digit",second:"2-digit"});
  const clock = n => time.format(n*1000);
  const gap = n => Math.floor(Math.round(n)/60)+"m "+String(Math.round(n)%60).padStart(2,"0")+"s";
  const loaded = new Set();
  const pending = new Set();
  let graph, issued, forecastHorizon = 30;

  function bar(name,value,maximum,label,style) {
    const item = document.createElement("li");
    const title = document.createElement("span");
    const track = document.createElement("span");
    const fill = document.createElement("i");
    const output = document.createElement("strong");
    title.textContent=name;
    track.setAttribute("aria-hidden","true");
    track.className="e-track";
    fill.style.setProperty("--bar",(maximum>0?100*value/maximum:0)+"%");
    track.appendChild(fill);
    output.textContent=label;
    item.dataset.key=style;
    item.append(title,track,output);
    return item;
  }
  function safeAsset(id,value) {
    const target = get(id);
    target.hidden = true;
    if (!value || typeof value !== "string")return;
    try {
      const url=new URL(value,document.baseURI);
      if (url.origin!==location.origin && !(url.protocol==="https:" && ["github.com","raw.githubusercontent.com","stelioszach.com"].includes(url.hostname)))return;
      target.href=url.href;
      target.hidden=false;
    } catch { /* Keep the optional link hidden. */ }
  }
  function drawGraph() {
    for (const n of [15,30]) get("graph"+n).setAttribute("aria-pressed",String(n===forecastHorizon));
    if(!graph)return;
    const key=get("graphMetric").value;
    const metric=key==="mae_sec"?"mean absolute error":"root mean square error";
    const rows=graph.rows.filter(row=>row.horizon_min===forecastHorizon).sort((a,b)=>a[key]-b[key]);
    const selected=rows.find(row=>row.selected);
    const baseline=rows.find(row=>row.reference);
    const peak=Math.max(...rows.map(r=>r[key]));
    get("graphPlot").replaceChildren(...rows.map(row=>bar(row.name,row[key],peak,seconds(row[key]),
      row.selected?"blend":row.reference?"selected":"other")));
    const delta=selected[key]-baseline[key];
    get("graphDelta").dataset.loss=String(delta>0);
    put("graphDelta",Math.abs(delta)<.005?"Same error":seconds(Math.abs(delta))+(delta>0?" more error":" less error"));
    put("graphCompare", selected===baseline ? "Validation selected the simple reference, "+selected.name+"." :
      "Validation selected "+selected.name+". On the test period its "+metric+" was "+seconds(selected[key])+
      ", compared with "+seconds(baseline[key])+" for "+baseline.name+".");
    put("graphStability",forecastHorizon===30 ?
      "The 30-minute result varied by day. The historical median had lower mean absolute error on 7 of the 14 UTC test days." :
      "At 15 minutes, Graph WaveNet had lower mean absolute error than the historical median on all 14 UTC test days.");
    get("graphStability").dataset.mixed=String(forecastHorizon===30);
    put("graphCoverage", finite(selected.coverage_90) && selected.coverage_90<=1 ?
      (selected.coverage_90*100).toFixed(1)+"% of the later feed estimates fell inside the nominal 90% range." : "");
    const sizes=rows.map(row=>row.n);
    const total=Math.min(...sizes)===Math.max(...sizes)?num(selected.n):num(Math.min(...sizes))+" to "+num(Math.max(...sizes));
    put("graphN",total+" test forecasts per method · "+forecastHorizon+" min horizon.");
    put("graphStatus",num(graph.nodes)+" platforms · "+num(graph.edges)+" links · "+utcDay.format(graph.start_ts*1000)+" to "+utcDay.format((graph.end_ts-1)*1000)+" UTC");
    put("graphScope",typeof graph.scope==="string"?graph.scope:"");
  }
  function mountGraph(source) {
    if(source?.schema!=="mta-graph-results-v1" || !Number.isSafeInteger(source.nodes) || !Number.isSafeInteger(source.edges) ||
      !Number.isFinite(source.start_ts) || !(source.end_ts>source.start_ts) || !Array.isArray(source.rows) ||
      !source.rows.every(r=>r && typeof r.name==="string" && finite(r.mae_sec) && finite(r.rmse_sec) && Number.isInteger(r.n) && r.n>0)) {
      throw Error("Incomplete graph comparison");
    }
    for(const n of [15,30]){
      const rows=source.rows.filter(r=>r.horizon_min===n);
      if(rows.filter(r=>r.selected===true).length!==1 || rows.filter(r=>r.reference===true).length!==1)throw Error("Unclear comparison");
    }
    graph=source;
    safeAsset("graphDownload",source.data_url);
    safeAsset("graphPaper",source.details_url);
    drawGraph();
  }

  const lines=get("issuedLine"), horizons=get("issuedHorizon"), times=get("issuedTime");
  const code=row=>row.route_id+":"+row.direction;
  function drawIssued() {
    const row=issued[Number(times.value)];
    const maximum=Math.max(row.forecast_sec,row.actual_sec,row.blend_sec??0);
    const values=[bar("Forecast",row.forecast_sec,maximum,gap(row.forecast_sec),"blend"),
      bar("Later feed",row.actual_sec,maximum,gap(row.actual_sec),"selected")];
    if(finite(row.blend_sec))values.push(bar("Equal blend",row.blend_sec,maximum,gap(row.blend_sec),"other"));
    get("issuedPlot").replaceChildren(...values);
    put("issuedTarget","Target "+clock(row.target_ts)+" ET");
    put("issuedTimes","Observed "+clock(row.origin_ts)+" · Saved "+clock(row.issued_ts)+" · Target "+clock(row.target_ts)+" ET. Gaps rounded to seconds.");
    put("issuedDelta",seconds(Math.abs(row.forecast_sec-row.actual_sec)));
    put("issuedDescription","Line "+row.route_id+" · Platform direction "+row.direction+" · "+row.platform_count+" platforms. Error uses unrounded values.");
    put("issuedBlend",finite(row.blend_sec)?"Equal blend error · "+seconds(Math.abs(row.blend_sec-row.actual_sec)):"");
  }
  function issuedOptions() {
    const group=issued.filter(row=>code(row)===lines.value);
    const previousHorizon=horizons.value;
    const previousTime=issued[Number(times.value)]?.origin_ts;
    const choices=Array.from(new Set(group.map(row=>row.horizon_min))).sort((a,b)=>a-b);
    horizons.replaceChildren(...choices.map(n=>new Option(n+" min",String(n))));
    if(choices.includes(Number(previousHorizon)))horizons.value=previousHorizon;
    const filtered=group.filter(row=>row.horizon_min===Number(horizons.value));
    times.replaceChildren(...filtered.map(row=>new Option(clock(row.issued_ts),String(issued.indexOf(row)))));
    const matched=filtered.find(row=>row.origin_ts===previousTime);
    if(matched)times.value=String(issued.indexOf(matched));
    drawIssued();
  }
  function mountIssued(source) {
    if(source?.schema!=="mta-issued-v1" || !Array.isArray(source.rows) || !source.rows.length ||
      !source.rows.every(r=>r && /^[a-z0-9_-]{1,16}$/i.test(r.route_id) && ["N","S"].includes(r.direction) &&
        [r.issued_ts,r.target_ts,r.origin_ts,r.platform_count].every(Number.isSafeInteger) && r.platform_count>0 &&
        [r.forecast_sec,r.actual_sec].every(finite) && [15,30].includes(r.horizon_min) &&
        r.origin_ts<=r.issued_ts && r.issued_ts<r.target_ts && r.target_ts===r.origin_ts+r.horizon_min*60)) {
      throw Error("Invalid recorded forecast");
    }
    issued=source.rows.slice().sort((a,b)=>a.issued_ts-b.issued_ts);
    const names=Array.from(new Set(issued.map(code))).sort();
    lines.replaceChildren(...names.map(key=>new Option(key.replace(":"," · "),key)));
    put("issuedStatus",num(issued.length)+" forecasts saved on "+day.format(issued[0].issued_ts*1000)+" · Eastern time · Line and platform direction");
    issuedOptions();
  }

  async function show(mode) {
    if (loaded.has(mode)||pending.has(mode))return;
    const graphView=mode==="graph";
    const control=new AbortController(), timer=setTimeout(()=>control.abort(),9000);
    pending.add(mode);
    const retry=get(mode+"Retry");
    retry.hidden=true;
    put(mode+"Status","Loading recorded measurements…");
    try{
      const response=await fetch(graphView?"data/history-results.json":"data/issued.json",{signal:control.signal});
      if(!response.ok)throw Error("Unavailable");
      const data=await response.json();
      if(graphView)mountGraph(data);else mountIssued(data);
      get(mode+"Values").hidden=false;
      loaded.add(mode);
    }catch{
      put(mode+"Status","The recorded measurements could not load. Retry or download the data below.");
      retry.hidden=false;
    }finally{
      clearTimeout(timer);
      pending.delete(mode);
    }
  }
  for(const n of [15,30])get("graph"+n).onclick=()=>{forecastHorizon=n;drawGraph();};
  for(const mode of ["graph","issued"])get(mode+"Retry").onclick=()=>show(mode);
  get("graphMetric").onchange=drawGraph;
  lines.onchange=horizons.onchange=issuedOptions;
  times.onchange=drawIssued;

  window.MtaStudyViews=Object.freeze({show});
})();
