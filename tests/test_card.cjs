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
