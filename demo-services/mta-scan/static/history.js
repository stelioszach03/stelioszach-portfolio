/* Historical MTA observations are a third, separate map layer. No inference runs in the browser. */
(function () {
  "use strict";
  const byId = id => document.getElementById(id);
  const text = (id, value) => { byId(id).textContent = value; };
  const finite = Number.isFinite;
  const ny = { timeZone: "America/New_York" };
  const dayLabel = new Intl.DateTimeFormat("en-US", { ...ny, month: "short", day: "numeric" });
  const clock = new Intl.DateTimeFormat("en-US", { ...ny, hour: "numeric", minute: "2-digit" });
  const dayKey = new Intl.DateTimeFormat("en-CA", { ...ny, year: "numeric", month: "2-digit", day: "2-digit" });
  const at = ts => clock.format(ts * 1000);
  const sameDay = (a,b) => dayKey.format(a*1000) === dayKey.format(b*1000);
  const namedTime = (t,source) => (sameDay(t,source) ? "" : dayLabel.format(t*1000) + " · ") + at(t);
  const pointId = point => point.route_id + ":" + point.stop_id;
  const string = value => typeof value === "string" && value.trim();
  const portion = n => (100*n).toFixed(1).replace(/\.0$/, "") + "%";
  const riskNote = "Share exceeding this platform’s usual upper range during calibration. This does not estimate the odds of a service incident.";

  // Count only uniquely identified platforms on the same route and target window.
  function lineExtent(forecasts, selected) {
    const platforms = new Map();
    for (const f of forecasts) {
      if (!f || String(f.route_id)!==String(selected.route_id) || f.target_ts!==selected.target_ts ||
          f.horizon_min!==30 || typeof f.stop_id!=="string" || !/^[a-z0-9_-]+[NS]$/i.test(f.stop_id) ||
          !finite(f.forecast_sec) || f.forecast_sec<0 || !finite(f.gap_threshold_sec) || f.gap_threshold_sec<=0) continue;
      // A repeated platform is ambiguous, even if only one row is above threshold.
      platforms.set(f.stop_id,platforms.has(f.stop_id) ? null : f.forecast_sec>f.gap_threshold_sec);
    }
    const valid=Array.from(platforms.values()).filter(value=>value!==null);
    if(valid.length<2) return "";
    return valid.filter(Boolean).length+" of "+valid.length+" platforms on line "+selected.route_id+
      " forecast above their usual range at "+at(selected.target_ts)+" ET.";
  }

  const evaluationStamp = new Intl.DateTimeFormat("en-US", {
    ...ny, month:"short", day:"numeric", hour:"numeric", minute:"2-digit"
  });
  function evaluation(data,extra) {
    const panel=byId("platformEvaluation");
    const list=byId("platformEvalRows");
    panel.open=false;
    panel.hidden=true;
    list.replaceChildren();
    const validCount=n=>Number.isSafeInteger(n) && n>=0;
    const validMAE=n=>finite(n) && n>=0;
    const fragments=document.createDocumentFragment();
    for (const horizon of [15,30]) {
      const r=data.evaluation?.[horizon];
      if(!r || ![r.made,r.scored,r.missing,r.pending].every(validCount) ||
        r.made!==r.scored+r.pending+r.missing ||
        (r.made>0 && (!Number.isSafeInteger(r.first_issued) || r.first_issued<=0 || r.first_issued>data.generated_ts)) ||
        (r.scored>0 && ![r.mae_sec,r.persistence_mae_sec].every(validMAE))) return;
      const row=document.createElement("div");
      const heading=document.createElement("strong");
      heading.textContent=horizon+" min · "+r.scored.toLocaleString("en-US")+" of "+
        r.made.toLocaleString("en-US")+" pairs scored";
      const comparison=document.createElement("p");
      comparison.textContent=r.scored ?
        "Mean absolute error · "+r.mae_sec.toFixed(2)+" s for the model vs. "+r.persistence_mae_sec.toFixed(2)+" s for the last estimate." :
        "Awaiting paired results.";
      const status=document.createElement("p");
      status.textContent=r.pending.toLocaleString("en-US")+" pending · "+r.missing.toLocaleString("en-US")+" missing"+
        (r.made ? " · First issued "+evaluationStamp.format(r.first_issued*1000)+" ET" : "");
      row.append(heading,comparison,status);
      fragments.appendChild(row);
    }
    text("platformEvalTime",(extra?"19 additional lines":"All monitored platforms on lines 1, 4, 7 and L")+" · As of "+evaluationStamp.format(data.generated_ts*1000)+" ET.");
    list.appendChild(fragments);
    panel.hidden=false;
  }

  /* Forecast freshness and station selection are independent of the live score window. */
  let lookup=null, expiry=null;
  function resetForecast(){
    lookup?.abort();
    lookup=null;
    clearTimeout(expiry);
    byId("platformOutlook").hidden=true;
    byId("platformOutlook").open=false;
    byId("platformEvaluation").hidden=true;
    byId("platformEvaluation").open=false;
    byId("platformEvalRows").replaceChildren();
    text("platformExtent","");
  }
  const calendarLines=new Set(["2","3","5","6","A","C","D","E","F","FS","G","GS","H","J","M","N","Q","R","SI"]);
  const calendarMethods=new Set(["Last estimate","Historical median","75% median + 25% current"]);
  async function platformForecast(point,format){
    resetForecast();
    const route=String(point.route_id),extra=calendarLines.has(route);
    if((!extra&&!["1","4","7","L"].includes(route))||!string(point.stop_id))return;
    const own = lookup = new AbortController();
    const deadline=setTimeout(()=>own.abort(),7000);
    try{
      const res=await fetch("data/station-forecast.json",{signal:own.signal,cache:"no-store"});
      if (!res.ok || own!==lookup) return;
      const body=await res.json();
      const data=extra?body?.network:body;
      if(extra&&(data?.model!=="calendar-20261214-v1"||data.status!=="ready"))return;
      const now=Date.now()/1000;
      if (own!==lookup || own.signal.aborted || data?.schema!=="mta-platform-v1" || (data.status!=null && data.status!=="ready") || !Array.isArray(data.forecasts) ||
        ![data.generated_ts,data.origin_ts,data.valid_until_ts].every(finite) ||
        !(data.origin_ts<=data.generated_ts && data.generated_ts<=now && now-data.origin_ts<=600 && now<data.valid_until_ts)) return;
      const matches=data.forecasts.filter(row=>row && String(row.route_id)===String(point.route_id) && row.stop_id===point.stop_id &&
        row.horizon_min===30 && row.target_ts===data.origin_ts+1800 && row.target_ts>now);
      if(matches.length!==1) return;
      const row=matches[0];
      if(!finite(row.forecast_sec)||row.forecast_sec<0||(extra&&!calendarMethods.has(row.method)))return;
      text("platformMethod",extra?"Time-of-day method · "+row.method:"Graph WaveNet · Four-line study");
      byId("platformNetwork").hidden=!extra;
      byId("platformHistory").hidden=extra;
      byId("platformNetwork").onclick=()=>window.MtaStudyViews?.openLine(route);
      text("platformForecast","Estimated gap at "+namedTime(row.target_ts,data.origin_ts)+" ET · "+format(row.forecast_sec));
      text("platformBand",finite(row.lower_sec)&&finite(row.upper_sec)&&row.lower_sec<=row.upper_sec?
        "90% empirical range · "+format(row.lower_sec)+" to "+format(row.upper_sec):"");
      const hasRisk=!extra&&finite(row.risk) && row.risk>=0 && row.risk<=1 && finite(row.gap_threshold_sec);
      text("platformRisk",hasRisk ? "Large-gap rate in similar forecasts · "+portion(row.risk)+" (gaps above "+format(row.gap_threshold_sec)+")":"");
      text("platformRiskNote",hasRisk ? riskNote : "");
      text("platformRecovery",!extra&&finite(row.recovery_min)&&row.recovery_min>0&&row.recovery_min<=60?
        "Typical time back below "+(finite(row.origin_threshold_sec)?format(row.origin_threshold_sec):"the current threshold")+" · "+row.recovery_min+" min (60 min cap)":"");
      text("platformTime","From the "+at(data.origin_ts)+" ET feed for this platform. Arrival estimates can change. This forecast cannot confirm a delay.");
      text("platformExtent",extra?"":lineExtent(data.forecasts,row));
      evaluation(data,extra);
      byId("platformOutlook").hidden=false;
      expiry=setTimeout(resetForecast,Math.max(0,(Math.min(data.valid_until_ts,data.origin_ts+600,row.target_ts)-now)*1000));
    } catch { /* An optional station forecast must never block live observations. */ }
    finally {clearTimeout(deadline);}
  }

  function explain(point) {
    const detail = point.score_details;
    const cold = detail?.status === "cold" || detail?.baseline==="initial_prior";
    const explanation = byId("scoreExplanation");
    explanation.open = false;
    explanation.hidden = true;
    byId("scoreSignals").replaceChildren();
    byId("gapDelta").hidden = cold;
    const bars = byId("stationDetail").querySelectorAll(".gap-row");
    bars[1].hidden = cold;
    bars[0].querySelector(".gap-track").hidden = cold;
    if (cold) {
      text("stationSignal", detail.baseline==="initial_prior" ? "No local baseline yet. Insufficient local history for a score." : "Insufficient local history for an anomaly score.");
      return;
    }
    if (point.score_version !== "past-only-v3" || !detail || !Array.isArray(detail.components)) {
      byId("stationSignal").append(" · Earlier scoring model");
      return;
    }
    const parts = detail.components;
    if (!parts.length || !parts.every(p => p && string(p.label) &&
      [p.value,p.weight,p.contribution].every(x => finite(x) && x >= 0 && x <= 1))) return;
    const table = document.createDocumentFragment();
    for (const item of parts) {
      const row = document.createElement("tr");
      const heading = document.createElement("th");
      heading.scope = "row";
      heading.textContent = item.label;
      row.appendChild(heading);
      for (const value of [item.value.toFixed(3), portion(item.weight), item.contribution.toFixed(3)]) {
        row.insertCell().textContent = value;
      }
      table.appendChild(row);
    }
    byId("scoreSignals").appendChild(table);
    const baseline = {
      initial_prior: "Initial estimate",
      rolling_mean: "Recent average",
      bounded_pa_blend: "Recent average with a bounded model adjustment",
    }[detail.baseline] || "Earlier estimates";
    text("scoreContext", baseline + " · " + detail.history_count + " prior observations at this platform.");
    text("scoreMethod", (detail.status === "warming" ? "Weights adjust as more observations arrive. " : "") +
      "Each signal adds its value times its weight. Rounding can affect the total. This score is not a probability of a delay.");
    explanation.hidden = false;
  }

  function parseDays(index) {
    if (index?.schema !== "mta-history-v1" || !Array.isArray(index.days) || !index.days.length ||
      !index.days.every(d => d && /^\d{4}-\d{2}-\d{2}$/.test(d.day) &&
        d.file === "history-" + d.day + ".json" && Number.isInteger(d.frames) && d.frames > 0 && d.frames <= 50) ||
      new Set(index.days.map(d => d.day)).size !== index.days.length) throw Error("Invalid history index");
    return index.days.slice().sort((a,b) => a.day.localeCompare(b.day));
  }
  function parseFrames(data, day) {
    const frames = data?.frames;
    if (!Array.isArray(frames) || frames.length !== day.frames) throw Error("Incomplete day");
    let prior;
    for (const frame of frames) {
      if (!Number.isSafeInteger(frame?.ts) || frame.ts <= 0 || !Array.isArray(frame.points) ||
        (prior && frame.ts - prior !== 1800)) throw Error("Invalid frame time");
      const local = Object.fromEntries(dayKey.formatToParts(frame.ts*1000).map(p => [p.type,p.value]));
      if ([local.year,local.month,local.day].join("-") !== day.day) throw Error("Time outside selected day");
      prior = frame.ts;
      const seen = new Set();
      for (const p of frame.points) {
        if (!p || !string(p.stop_id) || !string(p.stop_name) || !/^[a-z0-9_-]{1,16}$/i.test(p.route_id) ||
          !finite(p.lat) || p.lat < 40 || p.lat > 42 || !finite(p.lon) || p.lon < -75 || p.lon > -73 ||
          seen.has(pointId(p)) || (p.horizon_min != null && p.horizon_min !== 30)) throw Error("Invalid platform");
        seen.add(pointId(p));
      }
    }
    if (!frames.some(frame => frame.points.length)) throw Error("No recorded measurements");
    return frames;
  }

  async function readFile(filename, signal) {
    const response = await fetch("data/" + filename, {signal});
    if (!response.ok) throw Error("History unavailable");
    return response.json();
  }

  function mount(bridge) {
    const {L,map,esc,gapText,scoreColor} = bridge;
    const layer = L.layerGroup();
    const day = byId("historyDay"), hour = byId("historyTime"), line = byId("historyLine");
    const stop = byId("historyStop"), slider = byId("historySlider");
    const play = byId("historyPlay"), feedback = byId("historyFeedback");
    const previous = byId("historyPrevious"), next = byId("historyNext");
    const nextNotice = byId("historyFindNotice");
    const hasNotice = f => f.points.some(p=>(!line.value || p.route_id===line.value) && p.notice===true);
    const jumpIndex = () => {
      for(let n=1;n<frames.length;n++){
        const i=(current+n)%frames.length;
        if(hasNotice(frames[i])) return i;
      }
      return -1;
    };
    const historyControls = ["historyControls","historyTimeline","historyInspector","historyDownload"];
    const launches = ["viewHistory","historyFromScenario","platformHistory","graphHistory"].map(byId);
    let index, days, currentDay, pending, oldView, active=false, timer=null;
    let frames=[], stops=new Map(), routes=new Set(), current=0, chosen="", barsFor="";
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    const formatGap = s => finite(s) && s >= 0 ? gapText(s) : "Unavailable";
    function pause() {
      clearInterval(timer);
      timer = null;
      play.textContent = current === frames.length-1 ? "Restart" : "Play";
    }
    function togglePlayback() {
      if (timer) {pause();return;}
      if (current === frames.length-1) show(0);
      play.textContent = "Pause";
      timer = setInterval(() => {
        if (!active || document.hidden || current >= frames.length-1) {pause();return;}
        show(current+1);
        if (current === frames.length-1) pause();
      },reduce.matches ? 2400 : 1600);
    }

    function optionsForStops(preferred) {
      const available = Array.from(stops.values()).filter(p => !line.value || p.route_id === line.value);
      available.sort((a,b) => a.route_id.localeCompare(b.route_id) || a.stop_name.localeCompare(b.stop_name));
      const matching = available.find(p => pointId(p) === preferred);
      const suggested = frames[current].points.find(p => p.stop_id === frames[current].focus_stop_id &&
        (!line.value || p.route_id===line.value));
      const first = frames[current].points.find(p => !line.value || p.route_id === line.value);
      chosen = pointId(matching || suggested || first || available[0]);
      stop.replaceChildren(...available.map(p => new Option(p.route_id + " · " + p.stop_name, pointId(p))));
      stop.value = chosen;
      bridge.routes(line.value ? new Set([line.value]) : routes);
    }

    function fit() {
      const coords=Array.from(stops.values()).filter(p => !line.value || p.route_id===line.value).map(p=>[p.lat,p.lon]);
      if(coords.length) map.fitBounds(L.latLngBounds(coords),{padding:[26,26], maxZoom:14,animate:false});
    }

    function trend(point) {
      text("historySeriesValue",formatGap(point?.headway_sec));
      const key = line.value+"|"+chosen;
      if (barsFor !== key) {
        barsFor = key;
        const values = frames.map(frame => frame.points.find(p => pointId(p)===chosen)?.headway_sec);
        const peak = Math.max(1,...values.filter(finite));
        const bars = values.map((v,i) => {
          const bar = document.createElement("i");
          if(finite(v) && v>=0) bar.style.height = Math.max(3, v*100/peak)+"%";
          else bar.className="missing";
          if(hasNotice(frames[i]))bar.classList.add("notice-window");
          return bar;
        });
        byId("historyBars").replaceChildren(...bars);
        text("historySeriesTitle",stops.get(chosen).stop_name + " · Feed gap");
      }
      Array.from(byId("historyBars").children).forEach((bar,i)=>bar.classList.toggle("current",i===current));
    }

    function drawMap(frame) {
      layer.clearLayers();
      const points=frame.points.filter(p => (!line.value || p.route_id===line.value) && finite(p.headway_sec));
      text("historyStopCount",points.length+" recorded stops");
      for (const p of points) {
        const selected = pointId(p)===chosen;
        const score = finite(p.anomaly_score) ? Math.max(0,Math.min(1,p.anomaly_score)) : null;
        const color = score===null ? "#9aabc0" : scoreColor(score);
        const marker = L.circleMarker([p.lat,p.lon], {
          pane:"scores",radius:selected?8:4+3*(score||0),weight:selected?3:1.4,
          color:selected?"#64ffda":color,fillColor:color,opacity:1,fillOpacity:selected ? .95 : .63
        });
        marker.bindTooltip(esc(p.stop_name)+" · "+esc(formatGap(p.headway_sec)),
          {direction:"top", permanent:selected, className:"selected-tip"});
        marker.on("click", () => {
          if(!active || frame!==frames[current])return;
          pause();
          chosen=pointId(p);
          stop.value=chosen;
          show(current);
          if (window.matchMedia("(max-width:800px)").matches) byId("historyInspector").scrollIntoView({block:"nearest"});
        });
        marker.addTo(layer);
      }
    }

    function renderEvidence(frame,p) {
      const selected = stops.get(chosen);
      const platform = /[NS]$/.test(selected.stop_id) ? " · Platform " + selected.stop_id.slice(-1) : "";
      text("historyStopMeta","Line "+selected.route_id+platform+" · "+at(frame.ts)+" ET");
      const missing = !p || !finite(p.headway_sec);
      byId("historyMissing").hidden=!missing;
      byId("historyEvidence").hidden=missing;
      if(missing) {
        text("historyMissing","No recorded estimate at this stop for the chosen time. Choose another time or stop.");
        return;
      }
      text("historyGap",formatGap(p.headway_sec));
      text("historyMedian",formatGap(p.predicted_headway_sec));
      const delta = Math.round(p.headway_sec) - Math.round(p.predicted_headway_sec);
      text("historyDeviation", !finite(p.predicted_headway_sec) ? "Prior hour unavailable." :
        delta===0 ? "Matches the prior hour median." : gapText(Math.abs(delta)) + (delta>0?" longer":" shorter") + " than the prior median.");
      text("historyTargetTitle","30 min later · "+namedTime(frame.ts+1800,frame.ts)+" ET");
      text("historyPrediction",formatGap(p.forecast_sec));
      text("historyObserved",formatGap(p.actual_sec));
      const compared=[p.forecast_sec,p.actual_sec].every(x=>finite(x)&&x>=0);
      text("historyError",compared ? "Absolute error · "+gapText(Math.abs(p.forecast_sec-p.actual_sec)) :
        "Both readings are needed to measure error.");
      const band = [p.lower_sec,p.upper_sec,p.forecast_sec].every(finite) && p.lower_sec<=p.upper_sec;
      byId("historyBand").hidden=!band;
      if(band){
        const low = Math.min(0,p.lower_sec),high=Math.max(1,p.upper_sec,p.forecast_sec,compared?p.actual_sec:0);
        const pos=x => (x-low)*100/(high-low)+"%";
        byId("historySpan").style.left=pos(p.lower_sec);
        byId("historySpan").style.width=((p.upper_sec-p.lower_sec)*100/(high-low))+"%";
        byId("historyPredTick").style.left=pos(p.forecast_sec);
        byId("historyActualTick").hidden=!compared;
        if(compared) byId("historyActualTick").style.left=pos(p.actual_sec);
        const interpretation = compared ? p.actual_sec < p.lower_sec || p.actual_sec > p.upper_sec ? " · Outside" : " · Inside" : "";
        text("historyInterval","90% empirical range · "+gapText(p.lower_sec)+" to "+gapText(p.upper_sec)+interpretation);
      }
      const risk = finite(p.risk) && p.risk >= 0 && p.risk <= 1;
      const threshold = finite(p.gap_threshold_sec);
      const recovery = finite(p.recovery_min) && p.recovery_min >= 0 && p.recovery_min <= 60;
      byId("historyRisk").hidden=!(risk || threshold || recovery);
      text("historyRiskValue",risk ? "Large-gap rate in similar forecasts · " + portion(p.risk) : "");
      text("historyRiskNote",risk ? riskNote : "");
      text("historyThreshold",threshold ? "Threshold for the forecast hour · "+gapText(p.gap_threshold_sec)+" (local 90th percentile in training)" : "");
      text("historyRecovery",recovery ? "Typical time back below "+(finite(p.origin_threshold_sec)?gapText(p.origin_threshold_sec):"the current threshold")+" · "+p.recovery_min+" min (60 min cap)" : "");
      text("historyNoticeTitle","Line "+p.route_id+" notices · next 30 min");
      const when=finite(p.notice_ts)? " at "+namedTime(p.notice_ts,frame.ts)+" ET":"";
      text("historyNotice",p.notice===true?"First received"+when:p.notice===false?"No new notice recorded":"Insufficient alert coverage");
      text("historyNoticeLabel",p.notice===true && string(p.notice_label)?p.notice_label:"A line notice cannot confirm a delay at this stop.");
      if(p.notice!==true)text("historyNoticeLabel",p.notice==null ?
        "Some alert receipts are missing for this interval." : "No new message does not guarantee normal service.");
    }

    function show(n) {
      if(!active || !Number.isInteger(n) || n<0 || n>=frames.length) return;
      current=n;
      const frame=frames[current];
      const point=frame.points.find(p=>pointId(p)===chosen);
      previous.disabled=current===0;
      next.disabled=current===frames.length-1;
      slider.value=hour.value=String(current);
      slider.setAttribute("aria-valuetext",at(frame.ts)+" Eastern time, "+formatGap(point?.headway_sec));
      text("historyStamp",dayLabel.format(frame.ts*1000)+" · "+at(frame.ts)+" ET");
      if(!timer)play.textContent=current===frames.length-1?"Restart":"Play";
      const jump=jumpIndex();
      nextNotice.hidden=jump===-1;
      if(jump>=0)nextNotice.textContent=jump<current?"First notice ↺":"Next notice →";
      trend(point);
      drawMap(frame);
      renderEvidence(frame,point);
    }

    function present(info,records) {
      const entering=!active;
      const lastTime=active ? hour.selectedOptions[0]?.textContent : "8:00 AM";
      const lastLine=line.value;
      currentDay=info;
      frames=records;
      current=Math.max(0,frames.findIndex(f=>at(f.ts)===lastTime));
      stops=new Map();
      frames.forEach(f=>f.points.forEach(p=>stops.set(pointId(p),p)));
      routes=new Set(Array.from(stops.values(),p=>p.route_id));
      if(entering){
        bridge.enter();
        active=true;
        const center=map.getCenter();
        oldView={center:[center.lat,center.lng],zoom:map.getZoom()};
        layer.addTo(map);
        historyControls.forEach(id=>{byId(id).hidden=false;});
      }
      day.replaceChildren(...days.map(d=>new Option(dayLabel.format(Date.parse(d.day+"T12:00:00Z")),d.day)));
      day.value=info.day;
      hour.replaceChildren(...frames.map((f,i)=>new Option(at(f.ts),String(i))));
      line.replaceChildren(new Option("All",""), ...Array.from(routes).sort().map(r=>new Option(r,r)));
      if(routes.has(lastLine))line.value=lastLine;
      optionsForStops(entering ? "" : chosen);
      barsFor="";
      slider.max=String(frames.length-1);
      play.disabled=slider.disabled=frames.length<2;
      text("historyFirstTime",at(frames[0].ts));
      text("historyMiddleTime",at(frames[Math.floor(frames.length/2)].ts));
      text("historyLastTime",at(frames.at(-1).ts));
      text("historyScope",string(index.scope)||"Recorded MTA estimates at half-hour intervals. All times use New York time.");
      text("historyModel",string(index.model)?"Offline model · "+index.model:"Forecasts use a method selected on earlier validation data.");
      byId("historyDownload").href="data/"+info.file;
      map.invalidateSize();
      if(entering || line.value!==lastLine)fit();
      show(current);
      if(entering)day.focus({preventScroll:true});
    }

    async function open(selectedDay,fromScenario=false){
      pause();
      pending?.abort();
      const controller = new AbortController();
      pending=controller;
      const deadline=setTimeout(()=>controller.abort(),14000);
      launches.forEach(btn=>{btn.disabled=true;});
      feedback.hidden=false;
      feedback.textContent="Loading recorded MTA observations…";
      if(fromScenario) byId("workspace").scrollIntoView({behavior:"instant"});
      try{
        if(!index){
          const source=await readFile("history.json",controller.signal);
          if(pending!==controller)return;
          days=parseDays(source);
          index=source;
        }
        const choice=days.find(d=>d.day===selectedDay)||days.at(-1);
        const data=await readFile(choice.file,controller.signal);
        if(pending!==controller)return;
        const parsed=parseFrames(data,choice);
        feedback.hidden=true;
        present(choice,parsed);
      }catch(error){
        if(pending!==controller)return;
        feedback.textContent=active ? "That day could not load. The previous day is still shown." :
          "Map history is unavailable. Try History again in a moment.";
        if(active)day.value=currentDay.day;
      }finally{
        clearTimeout(deadline);
        if(pending===controller){
          pending=null;
          launches.forEach(btn=>{btn.disabled=false;});
        }
      }
    }

    function dismiss(restoreFocus=false) {
      pending?.abort();
      pending=null;
      pause();
      feedback.hidden=true;
      launches.forEach(btn=>{btn.disabled=false;});
      if(!active)return;
      active=false;
      layer.clearLayers();
      map.removeLayer(layer);
      historyControls.forEach(id=>{byId(id).hidden=true;});
      bridge.leave();
      map.invalidateSize();
      if(oldView)map.setView(oldView.center,oldView.zoom);
      if(restoreFocus)byId("viewHistory").focus({preventScroll:true});
    }

    launches.forEach(btn=>{
      btn.disabled=false;
      btn.addEventListener("click",()=>{
        if(active){byId("workspace").scrollIntoView({behavior:"instant"});day.focus({preventScroll:true});return;}
        open(null,btn.id!=="viewHistory");
      });
    });
    byId("historyReturn").onclick=()=>{
      dismiss(true);
      byId("workspace").scrollIntoView({block:"start",behavior:reduce.matches?"instant":"smooth"});
    };
    day.onchange=()=>open(day.value);
    hour.onchange=()=>{pause();show(Number(hour.value));};
    slider.oninput=()=>{pause();show(Number(slider.value));};
    previous.onclick=()=>{pause();show(current-1);};
    next.onclick=()=>{pause();show(current+1);};
    play.onclick=togglePlayback;
    stop.onchange=()=>{
      pause();
      chosen=stop.value;
      const p=stops.get(chosen);
      if(map.getZoom()>=13)map.setView([p.lat,p.lon],map.getZoom());
      else fit();
      show(current);
    };
    line.onchange=()=>{pause();optionsForStops(chosen);fit();show(current);};
    byId("historyCenter").onclick=()=>{
      pause();
      const p=stops.get(chosen);
      map.setView([p.lat,p.lon],15);
      document.querySelector(".mapwrap").scrollIntoView({block:"nearest",behavior:reduce.matches?"instant":"smooth"});
    };
    nextNotice.onclick=()=>{
      pause();
      const i=jumpIndex();
      if(i<0)return;
      const candidates=frames[i].points.filter(p=>(!line.value||p.route_id===line.value)&&p.notice===true);
      const match=candidates.find(p=>pointId(p)===chosen)||candidates.find(p=>p.stop_id===frames[i].focus_stop_id)||candidates[0];
      chosen=pointId(match);
      stop.value=chosen;
      show(i);
      fit();
      byId("historyNoticeLabel").scrollIntoView({block:"nearest",behavior:reduce.matches?"instant":"smooth"});
    };
    document.addEventListener("visibilitychange",()=>{if(document.hidden){pause();resetForecast();}});
    window.addEventListener("pagehide",()=>{pause();resetForecast();});
    return {dismiss,repaint(){if(active)bridge.routes(line.value?new Set([line.value]):routes);}};
  }

  window.MtaHistory=Object.freeze({mount,explain,platformForecast,resetForecast});
})();
