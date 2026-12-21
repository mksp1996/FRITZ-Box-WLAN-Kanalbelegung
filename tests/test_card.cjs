/* Lightweight Lovelace card regression tests using the real card class. */
const assert = require("node:assert/strict");
const test = require("node:test");
let Card;
global.HTMLElement = class {
  attachShadow() {
    this.shadowRoot = {
      handlers: {},
      addEventListener(name, fn) { this.handlers[name] = fn; },
      querySelectorAll() { return []; }
    };
  }
};
global.customElements = { get: () => undefined, define: (_, value) => { Card = value; } };
global.window = {};
require("../custom_components/fritzbox_wlan_channels/www/fritzbox-wlan-card.js");

const attrs = { router_host: "http://fritz.box", frequency_band: "2,4 GHz", connection_ok: true };
const entity = (state, attributes) => ({ state, attributes: { ...attrs, ...attributes } });
const channel = entity("6", { channels: [{value: 6, envApCount: 2}], current_channel: 6 });
const airtime = entity("80", { airtime_samples: [{tx_percent: 80, rx_percent: 0, total_percent: 80}] });
const recommendation = entity("6", { analysis_metric: "recommended_channel", reason: "current_preferred", recommended_network_count: 2, recommended_dfs: false, recommended_interference: false });
const index = entity("71.4", { analysis_metric: "current_index" });
const warning = entity("Erhöht", { analysis_metric: "airtime_warning" });

test("sensor iteration order preserves airtime and recommendations", () => {
  for (const entities of [
    { airtime, recommendation, index, warning, channel },
    { channel, warning, index, recommendation, airtime },
  ]) {
    const card = new Card();
    card.hass = { states: entities };
    const band = card._discoverRouters()[0].bands["24ghz"];
    assert.ok(band.airtime);
    assert.ok(band.analysis.recommended_channel);
    assert.match(card.shadowRoot.innerHTML, /Aktuellen Kanal beibehalten/);
    assert.match(card.shadowRoot.innerHTML, /71\.4 \/ 100 Punkte/);
    assert.match(card.shadowRoot.innerHTML, /Hoher AVM-Einzelwert/);
    assert.match(card.shadowRoot.innerHTML, /1 Messpunkte/);
  }
});

test("analysis-only bands are safe to render", () => {
  const card = new Card();
  card.hass = { states: { recommendation, index } };
  assert.match(card.shadowRoot.innerHTML, /Keine AVM-Airtime-Messwerte/);
  assert.match(card.shadowRoot.innerHTML, /Kanalempfehlung/);
});

test("unavailable sensor data is not rendered as a fresh recommendation", () => {
  const card = new Card();
  card.hass = { states: {
    channel: { ...channel, state: "unavailable" },
    recommendation: { ...recommendation, state: "unavailable" },
    index: { ...index, state: "unavailable" },
    warning: entity("Erhöht", {analysis_metric: "airtime_warning", connection_ok: false})
  }};
  assert.match(card.shadowRoot.innerHTML, /Keine belastbare Empfehlung verfügbar/);
  assert.match(card.shadowRoot.innerHTML, /Verbindung gestört/);
  assert.doesNotMatch(card.shadowRoot.innerHTML, /71\.4 \/ 100 Punkte|Hoher AVM-Einzelwert/);
});

test("uses configurable threshold, warning progress and window statistics", () => {
  const card = new Card();
  card.hass = { states: {
    channel,
    recommendation: entity("unknown", {analysis_metric:"recommended_channel", reason:"warming_up"}),
    warning: entity("Beobachtung", {analysis_metric:"airtime_warning", threshold_percent:65, warning_polls:4, consecutive_high_polls:2}),
    txAverage: entity("42.5", {analysis_metric:"tx_average", airtime_observations:3, window_polls:10}),
    txPeak: entity("90", {analysis_metric:"tx_peak"}),
    rxAverage: entity("20", {analysis_metric:"rx_average"}),
    rxPeak: entity("35", {analysis_metric:"rx_peak"})
  } };
  assert.match(card.shadowRoot.innerHTML, /Sammle mindestens 3 Abrufe/);
  assert.match(card.shadowRoot.innerHTML, /Erhöhten Wert beobachten \(2\/4 Abrufe\)/);
  assert.match(card.shadowRoot.innerHTML, /42\.5 %/);
  assert.match(card.shadowRoot.innerHTML, /90 %/);
  assert.match(card.shadowRoot.innerHTML, /3\/10 Abrufe/);
  card.hass = { states: { channel, warning: entity("Erhöht", {analysis_metric:"airtime_warning", threshold_percent:65, warning_polls:4, consecutive_high_polls:4}) } };
  assert.match(card.shadowRoot.innerHTML, /≥ 65 %\) \(4\/4 Abrufe\)/);
  assert.doesNotMatch(card.shadowRoot.innerHTML, /≥ 80 %/);
});

test("shows mean network count and excludes unavailable statistics", () => {
  const card = new Card();
  card.hass = {states: {
    channel,
    recommendation: entity("6", {analysis_metric:"recommended_channel", recommended_network_count:1, recommended_mean_network_count:2.5, recommended_observations:4, reason:"current_preferred"}),
    average: entity("99", {analysis_metric:"tx_average", connection_ok:false}),
  }};
  assert.match(card.shadowRoot.innerHTML, /Ø 2\.5 Netze aus 4 Abrufen/);
  assert.doesNotMatch(card.shadowRoot.innerHTML, /99 %/);
});

const scan = entity("3", {
  analysis_metric:"scan_count", scan_count:3, scan_complete:false, scan_channel_count:2,
  scan_dbm_count:2, strongest_signal_dbm:-55, scan_current_channel:6, overlap_known_count:2,
  scan_networks:[
    {ssid:"<script>alert(1)</script>",channel:6,width_mhz:20,signal_dbm:-55,signal_percent:null},
    {ssid:"Weak",channel:1,width_mhz:null,signal_dbm:-86,signal_percent:null},
    {ssid:null,channel:null,width_mhz:null,signal_dbm:null,signal_percent:75}
  ],
  overlap_channels:[{channel:6,same_channel:1,adjacent_networks:0,adjacent_weight:0}]
});

test("environment scan, overlap and mesh comparison render safely", () => {
  const card = new Card();
  card.hass = {states:{scan, channel}};
  const html = card.shadowRoot.innerHTML;
  assert.match(html,/WLAN-Umgebung · 3 Einträge \(Teildaten\)/);
  assert.match(html,/20-MHz-Referenzmodell/);
  assert.match(html,/Stärkstes Signal <b>-55 dBm/);
  assert.match(html,/&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html,/<script>alert/);
  assert.match(html,/75 %/);
});

test("filters and sorts scan rows without mixing signal scales", () => {
  const card = new Card();
  const networks = scan.attributes.scan_networks;
  const rows = card._scanRows(networks,{channel:"all",signal:"all",sort:"dbm"}).filtered;
  assert.equal(rows[0].signal_dbm,-55);
  assert.equal(rows[1].signal_dbm,-86);
  assert.equal(rows[2].signal_dbm,null);
  assert.equal(card._scanRows(networks,{channel:"6",signal:"strong",sort:"dbm"}).filtered.length,1);
  assert.equal(card._scanRows(networks,{channel:"all",signal:"weak",sort:"channel"}).filtered[0].ssid,"Weak");
  assert.equal(card._scanRows(networks,{channel:"unknown",signal:"percent",sort:"percent"}).filtered.length,1);
  assert.equal(card._scanRows(networks,{channel:"all",signal:"unknown",sort:"dbm"}).filtered.length,0);
  card._scanFilters.set(JSON.stringify(["fritz.box","24ghz"]),{channel:"1",signal:"weak",sort:"channel"});
  card.hass = {states:{scan,channel}};
  assert.match(card.shadowRoot.innerHTML,/1 von 3 Einträgen/);
  assert.match(card.shadowRoot.innerHTML,/>Weak<\/td>/);
  assert.doesNotMatch(card.shadowRoot.innerHTML,/alert\(1\)/);
});

test("missing and unavailable scans are not displayed as 0 or stale signals", () => {
  const card = new Card();
  card.hass = {states:{channel, scan:{...scan,state:"unavailable"}}};
  assert.match(card.shadowRoot.innerHTML,/Scan-Daten nicht verfügbar/);
  assert.doesNotMatch(card.shadowRoot.innerHTML,/-55 dBm|Weak<\/td>/);
  card.hass = {states:{channel,scan:entity("0",{analysis_metric:"scan_count",scan_count:0,scan_complete:true,scan_networks:[]})}};
  assert.match(card.shadowRoot.innerHTML,/WLAN-Umgebung · 0 Einträge/);
});

test("filter change updates rendered list and unrelated HA state changes do not redraw", () => {
  const card = new Card();
  card.hass = {states:{scan,channel}};
  const key = JSON.stringify(["fritz.box","24ghz"]);
  card.shadowRoot.handlers.change({target:{dataset:{scanKey:key,filter:"channel"},value:"1"}});
  assert.match(card.shadowRoot.innerHTML,/1 von 3 Einträgen/);
  assert.match(card.shadowRoot.innerHTML,/>Weak<\/td>/);
  // A sentinel verifies the setter avoids touching the DOM for unrelated changes.
  card.shadowRoot.innerHTML = "unchanged";
  card.hass = {states:{scan,channel,random:{state:"on",attributes:{}}}};
  assert.equal(card.shadowRoot.innerHTML,"unchanged");
  card.hass = {states:{scan:{...scan,state:"unavailable"},channel}};
  assert.match(card.shadowRoot.innerHTML,/Scan-Daten nicht verfügbar/);
});

const tx = entity("80", {measurement:"tx"});
const rx = entity("20", {measurement:"rx"});
const historyKey=JSON.stringify(["fritz.box","24ghz"]);
const hour=3600;
const row=(lu,s)=>({lu,s:String(s)});

test("history discovers exact entity IDs per router and band, even when unavailable", () => {
  const card=new Card();
  card.hass={states:{
    "sensor.router_channel":channel,"sensor.router_tx":{...tx,state:"unavailable"},
    "sensor.router_rx":rx,"sensor.router_index":index,
    "sensor.other_tx":{...tx,attributes:{...tx.attributes,router_host:"http://other.box"}},
    "sensor.other_band":{...tx,attributes:{...tx.attributes,frequency_band:"5 GHz"}}
  }};
  const routers=card._discoverRouters();
  assert.deepEqual(card._historyIds(routers[0].bands["24ghz"]),{tx:"sensor.router_tx",rx:"sensor.router_rx",index:"sensor.router_index",channel:"sensor.router_channel"});
  assert.deepEqual(card._historyIds(routers[0].bands["5ghz"]),{tx:"sensor.other_band"});
  assert.deepEqual(card._historyIds(routers[1].bands["24ghz"]),{tx:"sensor.other_tx"});
  assert.match(card.shadowRoot.innerHTML,/WLAN-Langzeitanalyse/);
});

test("history computes time-weighted means, peaks, and coverage with gaps", () => {
  const card=new Card();
  const result=card._historySeries([
    row(hour,80),row(0,20),row(hour+hour/4,"unavailable"),row(2*hour,0),
    row(3*hour,"unknown"),row(4*hour,100)
  ],"tx",0,4*hour);
  assert.equal(result.seconds,2.25*hour);
  assert.equal(result.mean,40/2.25);
  assert.equal(result.peak,80);
  assert.deepEqual(result.buckets.map(b=>b.mean),[20,null,0,null]);
});

test("history clips starting state, respects missing initial state and preserves zero", () => {
  const card=new Card();
  assert.equal(card._historySeries([row(-hour,30)],"rx",0,hour).mean,30);
  const missing=card._historySeries([row(hour*0.75,0)],"rx",0,hour);
  assert.equal(missing.seconds,hour/4);
  assert.equal(missing.mean,0);
  assert.equal(missing.buckets[0].mean,null);
  assert.equal(card._historySeries([row(0,101)],"index",0,hour).seconds,0);
  assert.equal(card._historySeries([row(0,""),row(100,"NaN"),row(200,"unknown")],"tx",0,hour).mean,null);
  assert.equal(card._historySeries([{s:"15"}],"tx",0,hour).seconds,0);
  assert.equal(card._historySeries([row(0,50),row(0,40)],"tx",0,hour).mean,40);
});

test("channel changes count valid transitions only, never initial or unknown gaps", () => {
  const card=new Card();
  const result=card._historySeries([row(-100,1),row(0,6),row(100,11),row(150,11),row(200,"unavailable"),row(300,1),row(500,6),row(600,0),row(700,1)],"channel",0,1000);
  assert.deepEqual(result.changes,[{time:100,from:6,to:11},{time:500,from:1,to:6}]);
  assert.equal(result.seconds,800);
});

test("24h history queries compact state-only data on demand and renders a summary", async () => {
  const card=new Card();
  const calls=[];
  card.hass={states:{"sensor.channel":channel,"sensor.tx":tx,"sensor.rx":rx,"sensor.index":index},config:{time_zone:"Europe/Berlin"},callWS:async msg=>{
    calls.push(msg);
    const start=Date.parse(msg.start_time)/1000;
    return {"sensor.tx":[row(start,90)],"sensor.rx":[row(start,10)],"sensor.index":[row(start,75)],
      "sensor.channel":[row(start,1),row(start+hour,6)]};
  }};
  assert.equal(calls.length,0);
  await card._loadHistory(historyKey,24);
  assert.equal(calls.length,1);
  const msg=calls[0];
  assert.equal(msg.type,"history/history_during_period");
  assert.deepEqual(msg.entity_ids,["sensor.tx","sensor.rx","sensor.index","sensor.channel"]);
  assert.equal(Date.parse(msg.end_time)-Date.parse(msg.start_time),86400000);
  assert.equal(msg.include_start_time_state,true);
  assert.equal(msg.minimal_response,true);
  assert.equal(msg.no_attributes,true);
  assert.match(card.shadowRoot.innerHTML,/Höchstes verfügbares Stundenmittel: <b>Senden 90\.0 %/);
  assert.match(card.shadowRoot.innerHTML,/<b>1<\/b> dokumentierte Kanalwechsel/);
  assert.match(card.shadowRoot.innerHTML,/Kanal 1 → 6/);
  assert.match(card.shadowRoot.innerHTML,/history-line index/);
});

test("weekly query wins over a late daily response; switching does not request unrelated entities", async () => {
  const card=new Card();
  const pending=[];
  card.hass={states:{"sensor.tx":tx,"sensor.channel":channel,"sensor.other":{...tx,attributes:{...tx.attributes,router_host:"other.box"}}},
    callWS:msg=>new Promise(resolve=>pending.push({msg,resolve}))};
  const daily=card._loadHistory(historyKey,24);
  const duplicate=card._loadHistory(historyKey,24);
  const weekly=card._loadHistory(historyKey,168);
  await duplicate;
  assert.equal(pending.length,2);
  assert.equal(Date.parse(pending[1].msg.end_time)-Date.parse(pending[1].msg.start_time),7*86400000);
  assert.deepEqual(pending[1].msg.entity_ids,["sensor.tx","sensor.channel"]);
  pending[1].resolve({"sensor.tx":[row(Date.parse(pending[1].msg.start_time)/1000,25)]});
  await weekly;
  pending[0].resolve({"sensor.tx":[row(Date.parse(pending[0].msg.start_time)/1000,99)]});
  await daily;
  assert.match(card.shadowRoot.innerHTML,/Ø 25\.0 %/);
  assert.doesNotMatch(card.shadowRoot.innerHTML,/Ø 99\.0 %/);
  assert.equal(card._history.get(historyKey).hours,168);
});

test("missing and failed recorder responses remain distinct, retry works", async () => {
  const card=new Card();
  card.hass={states:{"sensor.tx":tx},callWS:async()=>{throw Error("forbidden");}};
  await card._loadHistory(historyKey,24);
  assert.match(card.shadowRoot.innerHTML,/Verlauf konnte nicht geladen werden/);
  card.hass={states:{"sensor.tx":tx},callWS:async()=>({})};
  await card._loadHistory(historyKey,24);
  assert.match(card.shadowRoot.innerHTML,/Keine aufgezeichneten gültigen Zustände/);
  assert.doesNotMatch(card.shadowRoot.innerHTML,/Ø 0\.0 %|<b>0<\/b> dokumentierte Kanalwechsel/);
});

test("saved history is not reused when the entity changes or connection is replaced", async () => {
  const card=new Card();
  const first={states:{"sensor.tx":tx},connection:{},callWS:async msg=>({"sensor.tx":[row(Date.parse(msg.start_time)/1000,42)]})};
  card.hass=first;
  await card._loadHistory(historyKey,24);
  assert.match(card.shadowRoot.innerHTML,/Ø 42\.0 %/);
  card.hass={...first,states:{"sensor.renamed_tx":tx}};
  assert.doesNotMatch(card.shadowRoot.innerHTML,/Ø 42\.0 %/);
  card.hass=first;
  assert.match(card.shadowRoot.innerHTML,/Ø 42\.0 %/);
  card.hass={...first,connection:{}};
  assert.doesNotMatch(card.shadowRoot.innerHTML,/Ø 42\.0 %/);
});

test("busiest hours compare separate values and list different full hours only", () => {
  const card=new Card();
  card.hass={states:{},config:{time_zone:"Europe/Berlin"}};
  const start=0,end=4*hour;
  const series={
    tx:card._historySeries([row(0,20),row(hour,85),row(2*hour,75),row(3*hour,"unknown")],"tx",start,end),
    rx:card._historySeries([row(0,60),row(hour,95),row(2*hour,10),row(3*hour,"unknown")],"rx",start,end)
  };
  const html=card._historySummary({series,start,end});
  assert.match(html,/Höchstes verfügbares Stundenmittel: <b>Empfangen 95\.0 %/);
  assert.match(html,/Weiteres Stundenmaximum im Vergleich: <b>Senden 75\.0 %/);
  assert.match(html,/Weiteres Stundenmaximum im Vergleich: <b>Empfangen 60\.0 %/);
  assert.doesNotMatch(html,/Weiteres Stundenmaximum im Vergleich: <b>Senden 85\.0 %/);
});

test("period range uses real elapsed hours across DST and time labels distinguish repeated clocks", () => {
  const card=new Card();
  card.hass={states:{},config:{time_zone:"Europe/Berlin"}};
  const first=Date.parse("2026-10-25T00:00:00Z")/1000;
  const second=first+hour;
  assert.equal(card._historyTime(first),card._historyTime(second));
  assert.notEqual(card._historyTime(first,true,true),card._historyTime(second,true,true));
  const result=card._historySeries([row(first,10),row(second,90)],"tx",first,second+hour);
  assert.deepEqual(result.buckets.map(b=>b.mean),[10,90]);
});
