/* FRITZ!Box WLAN custom Lovelace card - no third-party frontend dependencies. */
const CARD_VERSION = "0.14.0";
const DIAGNOSIS_STATES = ["Auffällig", "Beobachten", "Unauffällig", "Nicht bewertbar"];
const MESH_DIFFERENCE = 30;
const CHANNEL_CHANGE_REVIEW = 3;
const HISTORY_HOUR = 3600;
const HISTORY_METRICS = [["tx", "Senden", "%"], ["rx", "Empfangen", "%"], ["index", "Umgebungsindex", "Punkte"]];

const WLAN_BANDS = [["24ghz","2,4 GHz"],["5ghz","5 GHz"],["6ghz","6 GHz"]];
const CARD_SECTIONS = [
  ["show_diagnosis","WLAN-Diagnose"],
  ["show_report","Diagnosebericht"],
  ["show_mesh","Mesh-Vergleich"],
  ["show_analysis","Analysewerte (Index, Warnung, Mittelwerte)"],
  ["show_recommendations","Kanalempfehlungen"],
  ["show_channel_chart","Kanaldiagramm"],
  ["show_airtime_chart","Live-Airtime-Diagramm"],
  ["show_environment","WLAN-Umgebungsliste"],
  ["show_history","WLAN-Langzeitanalyse"]
];
const CARD_DEFAULTS = {
  title:"FRITZ!Box WLAN-Kanalbelegung",
  layout:"compact", routers:null, bands:WLAN_BANDS.map(([key])=>key),
  history_hours:24, ...Object.fromEntries(CARD_SECTIONS.map(([key])=>[key,true]))
};

function normalizeRouterHost(value) {
  return typeof value==="string"?value.trim().replace(/^https?:\/\//i,"").replace(/\/+$/,""):"";
}

function escapeWlan(value) {
  return String(value ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}

function normalizeWlanConfig(config={}) {
  if (!config || typeof config!=="object" || Array.isArray(config)) throw new Error("Ungültige WLAN-Kartenkonfiguration.");
  const result={...CARD_DEFAULTS,...config};
  if (typeof result.title!=="string") throw new Error("title muss Text sein.");
  if (!["compact","detailed"].includes(result.layout)) throw new Error("layout muss compact oder detailed sein.");
  if (![24,168].includes(result.history_hours)) throw new Error("history_hours muss 24 oder 168 sein.");
  if (result.routers!==null) {
    if (!Array.isArray(result.routers)||result.routers.some(host=>!normalizeRouterHost(host))) throw new Error("routers muss eine Liste von Routeradressen oder null sein.");
    result.routers=[...new Set(result.routers.map(normalizeRouterHost))];
  }
  if (!Array.isArray(result.bands)||result.bands.some(key=>!WLAN_BANDS.some(([known])=>key===known))) throw new Error("bands muss eine Liste aus 24ghz, 5ghz und 6ghz sein.");
  result.bands=[...new Set(result.bands)];
  for (const [key] of CARD_SECTIONS) {
    if (typeof result[key]!=="boolean") throw new Error(key+" muss true oder false sein.");
  }
  return result;
}

function isSelectedWlanState(state, config) {
  const a=state?.attributes;
  const host=normalizeRouterHost(a?.router_host);
  const band=WLAN_BANDS.find(([,label])=>label===a?.frequency_band)?.[0];
  return Boolean(host&&band&&(!config.routers||config.routers.includes(host))&&config.bands.includes(band));
}

function wlanRouterHosts(hass, config) {
  const selected=new Set();
  for (const state of Object.values(hass?.states||{})) {
    const a=state?.attributes;
    const host=normalizeRouterHost(a?.router_host);
    if (host&&WLAN_BANDS.some(([,label])=>label===a?.frequency_band)&&(!config?.routers||config.routers.includes(host))) selected.add(host);
  }
  return [...selected].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
}

function discoverWlanRouters(hass, config) {
    if (!hass?.states) return [];
    const bands = Object.fromEntries(WLAN_BANDS.map(([key,label])=>[label,key]));
    const routers = new Map();
    for (const [entityId, state] of Object.entries(hass.states)) {
      const a = state.attributes || {};
      if (!a.router_host || !a.frequency_band) continue;
      if (!Object.hasOwn(bands,a.frequency_band)) continue;
      const bandKey = bands[a.frequency_band];
      const host = normalizeRouterHost(a.router_host);
      if (!host || (config?.routers && !config.routers.includes(host))) continue;
      if (!routers.has(host)) routers.set(host, { host, name: host, bands: {} });
      const router = routers.get(host);
      router.name = a.friendly_name || router.name;
      if (config && !config.bands.includes(bandKey)) continue;
      const band = router.bands[bandKey] ||= {};
      if (a.connection_ok === false) router.connectionError = true;
      if (Array.isArray(a.channels)) {
        Object.assign(band, { entityId, state, attributes: a });
        (band.historyIds ||= {}).channel = entityId;
      }
      if (["tx", "rx"].includes(a.measurement)) (band.historyIds ||= {})[a.measurement] = entityId;
      if (a.analysis_metric === "current_index") (band.historyIds ||= {}).index = entityId;
      if (Array.isArray(a.airtime_samples)) band.airtime = { entityId, state, attributes: a };
      if (["recommended_channel", "current_index", "airtime_warning", "tx_average", "rx_average", "tx_peak", "rx_peak", "scan_count", "strongest_signal_dbm", "diagnosis_status"].includes(a.analysis_metric)) {
        (band.analysis ||= {})[a.analysis_metric] = state;
      }
    }
    return [...routers.values()].sort((a, b) => a.host.localeCompare(b.host, undefined, { numeric: true }));
  }

class FritzboxWlanCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._scanFilters = new Map();
    this._scanOpen = new Set();
    this._detailOpen = new Set();
    this._detailClosed = new Set();
    this._resetLiveDetails = false;
    this._history = new Map();
    this.shadowRoot.addEventListener?.("click", event => {
      const {historyKey, historyHours} = event.target?.dataset || {};
      if (!historyKey || !["24", "168"].includes(historyHours)) return;
      this._loadHistory(historyKey, Number(historyHours));
    });
    this.shadowRoot.addEventListener?.("change", event => {
      const {scanKey, filter} = event.target?.dataset || {};
      if (!scanKey || !["channel","signal","sort"].includes(filter)) return;
      const previous = this._scanFilters.get(scanKey) || {channel:"all",signal:"all",sort:"dbm"};
      this._scanFilters.set(scanKey, {...previous, [filter]: event.target.value});
      for (const wrap of this.shadowRoot.querySelectorAll("div.scan-table-wrap[data-scan-key]")) {
        if (wrap.dataset.scanKey === scanKey) wrap.scrollTop = 0;
      }
      this._render();
    });
    this._hass = null;
    this._config = normalizeWlanConfig();
  }

  setConfig(config) {
    const next=normalizeWlanConfig(config);
    const previous=this._config;
    if (previous.layout!==next.layout) {
      this._resetLiveDetails=true;
      for (const set of [this._detailOpen,this._detailClosed]) {
        for (const key of set) if (key!=="report") set.delete(key);
      }
    }
    const scope=c=>JSON.stringify([c.routers,c.bands,c.show_history,c.history_hours]);
    if (scope(previous)!==scope(next)) this._history.clear();
    this._config=next;
    this._render();
  }

  set hass(hass) {
    const previousHass = this._hass;
    const previous = previousHass?.states;
    const next = hass?.states;
    this._hass = hass;
    // Ignore unrelated HA state updates so browsing the scan list stays smooth.
    const relevant = state => isSelectedWlanState(state,this._config);
    if (previous && next && previousHass.connection === hass.connection && previousHass.config?.time_zone === hass.config?.time_zone) {
      const changed = Object.entries(next).some(([id,state]) => (relevant(state) || relevant(previous[id])) && previous[id] !== state)
        || Object.entries(previous).some(([id,state])=>relevant(state) && !(id in next));
      if (!changed) {
        const hosts=h=>JSON.stringify(wlanRouterHosts(h,this._config));
        if (hosts(previousHass)===hosts(hass)) return;
      }
    }
    this._render();
  }

  getCardSize() { return 7; }

  static getStubConfig() { return { title: CARD_DEFAULTS.title }; }
  static getConfigElement() { return document.createElement("fritzbox-wlan-card-editor"); }

  _liveDetailsOpen(key) {
    return this._detailOpen.has(key)||(!this._detailClosed.has(key)&&this._config.layout==="detailed");
  }

  _discoverRouters() { return discoverWlanRouters(this._hass,this._config); }

  _esc(value) { return escapeWlan(value); }

  _usable(state) {
    return state && !["unknown", "unavailable"].includes(state.state) && state.attributes?.connection_ok !== false;
  }

  _chart(band, bandLabel) {
    if (!this._usable(band?.state)) return `<div class="empty">Für dieses Frequenzband liegen keine Daten vor.</div>`;
    const a = band.attributes || {};
    const channelRows = (a.channels || []).filter(c => c && typeof c === "object" && c.envApCount != null && c.envApCount !== "" && typeof c.envApCount !== "boolean").map(c => ({
      channel: Number(c.value), count: Number(c.envApCount),
      current: c.usedChannel === true || Number(c.value) === Number(a.current_channel ?? band.state.state),
      blocked: c.blocked === true, interference: c.interference === true,
      width: c.channelwidth
    })).filter(c => Number.isInteger(c.channel) && c.channel > 0 && Number.isInteger(c.count) && c.count >= 0).sort((x, y) => x.channel - y.channel);
    if (!channelRows.length) return `<div class="empty">Keine Kanalinformationen verfügbar.</div>`;

    const maxCount = Math.max(1, ...channelRows.map(c => c.count));
    const width = 620, height = 190, left = 38, right = 12, top = 12, bottom = 34;
    const plotW = width - left - right, plotH = height - top - bottom;
    const slot = plotW / channelRows.length;
    const barW = Math.max(5, slot * 0.68);
    const grid = [0, 0.25, 0.5, 0.75, 1].map(f => {
      const y = top + plotH * (1 - f);
      const val = Math.round(maxCount * f);
      return `<line x1="${left}" y1="${y}" x2="${width-right}" y2="${y}" class="grid"/><text x="${left-8}" y="${y+4}" class="tick" text-anchor="end">${val}</text>`;
    }).join("");
    const bars = channelRows.map((c, i) => {
      const x = left + i * slot + (slot - barW) / 2;
      const h = c.count / maxCount * plotH;
      const y = top + plotH - h;
      const cls = c.current ? "bar current" : c.blocked ? "bar blocked" : c.interference ? "bar interference" : "bar";
      const label = c.count > 0 ? `<text x="${x+barW/2}" y="${Math.max(top+10,y-4)}" class="value" text-anchor="middle">${c.count}</text>` : "";
      return `<rect x="${x}" y="${y}" width="${barW}" height="${Math.max(1,h)}" rx="2" class="${cls}"><title>Kanal ${c.channel}: ${c.count} erkannte Netze${c.current ? " (aktuell verwendet)" : ""}</title></rect>${label}<text x="${x+barW/2}" y="${height-12}" class="tick channel" text-anchor="middle">${c.channel}</text>`;
    }).join("");
    const current = a.current_channel ?? band.state.state;
    const widthMHz = a.channel_width_mhz;
    const foreign = a.foreign_network_count;
    return `<div class="chart-wrap" data-chart-kind="channel"><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${bandLabel} Kanalbelegung">${grid}${bars}</svg></div>
      <div class="stats"><span>Aktueller Kanal <b>${this._esc(current ?? "–")}</b></span><span>Kanalbreite <b>${this._esc(widthMHz ? `${widthMHz} MHz` : "–")}</b></span><span>Fremdnetze <b>${this._esc(foreign ?? "–")}</b></span></div>`;
  }

  _airtimeChart(band) {
    const samples = this._usable(band?.airtime?.state) ? band.airtime.attributes.airtime_samples : [];
    if (!samples.length) return `<div class="empty">Keine AVM-Airtime-Messwerte verfügbar.</div>`;
    const w=620,h=150,l=38,r=12,t=10,b=25,pw=w-l-r,ph=h-t-b;
    const x=i=>l+(samples.length<2?0:i/(samples.length-1))*pw;
    const y=v=>t+ph-(Math.max(0,Math.min(100,Number(v)||0))/100)*ph;
    const path=key=>samples.map((v,i)=>`${i?'L':'M'} ${x(i).toFixed(1)} ${y(v[key]).toFixed(1)}`).join(' ');
    const grid=[0,25,50,75,100].map(v=>`<line x1="${l}" y1="${y(v)}" x2="${w-r}" y2="${y(v)}" class="grid"/><text x="${l-7}" y="${y(v)+4}" class="tick" text-anchor="end">${v}%</text>`).join('');
    const last=samples[samples.length-1];
    return `<div class="airtime-title">Funkauslastung (AVM-Messwerte)</div><div class="chart-wrap" data-chart-kind="airtime"><svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Zeitverlauf der Funkauslastung">${grid}<path d="${path('tx_percent')}" class="line tx"/><path d="${path('rx_percent')}" class="line rx"/></svg></div><div class="legend"><span><i class="key txkey"></i>FRITZ!Box gesendet: ${Number(last.tx_percent).toFixed(1)}%</span><span><i class="key rxkey"></i>Empfangen / Fremdsignale: ${Number(last.rx_percent).toFixed(1)}%</span></div><div class="stats"><span>Gesamt <b>${Number(last.total_percent).toFixed(1)}%</b></span><span>${samples.length} Messpunkte</span></div>`;
  }

  _analysis(band) {
    const analysis = band?.analysis;
    if (!analysis || (!this._config.show_analysis&&!this._config.show_recommendations)) return "";
    const recommendation = analysis.recommended_channel;
    const index = analysis.current_index;
    const warning = analysis.airtime_warning;
    const info = recommendation?.attributes || {};
    const validRecommendation = this._usable(recommendation) && Number.isInteger(Number(recommendation.state)) && Number(recommendation.state) > 0;
    const validIndex = this._usable(index) && index.state !== "" && Number.isFinite(Number(index.state)) && Number(index.state) >= 0 && Number(index.state) <= 100;
    const validWarning = this._usable(warning) && ["Erhöht", "Beobachtung", "Unter Schwelle"].includes(warning.state);
    const reason = info.reason === "current_preferred" ? "Aktuellen Kanal beibehalten" : "Kanal als Alternative prüfen";
    const details = [];
    if (validRecommendation) {
      if (info.recommended_mean_network_count != null) {
        details.push(`Ø ${this._esc(info.recommended_mean_network_count)} Netze aus ${this._esc(info.recommended_observations)} Abrufen`);
      }
      if (info.overlap_considered === true && info.recommended_adjacent_weight != null) {
        details.push(`20-MHz-Modell bei Gleichstand: Ø ${this._esc(info.recommended_adjacent_weight)} Nachbarkanalfaktor`);
      }
      if (info.recommended_network_count != null) details.push(`zuletzt ${this._esc(info.recommended_network_count)} gemeldete Netze`);
      if (info.recommended_dfs === true) details.push("DFS gemeldet");
      else if (info.recommended_dfs == null) details.push("DFS-Status unbekannt");
      if (info.recommended_interference == null) details.push("Störungsstatus unbekannt");
    }
    const recommendationText = validRecommendation ? `<b>Kanal ${this._esc(recommendation.state)}</b><span>${reason}${details.length ? " · " + details.join(" · ") : ""}</span>` : recommendation?.state === "unknown" && info.reason === "warming_up" && info.connection_ok !== false
      ? "<span>Sammle mindestens 3 Abrufe für die Empfehlung</span>" : "<span>Keine belastbare Empfehlung verfügbar</span>";
    const indexText = validIndex ? `<b>${this._esc(index.state)} / 100 Punkte</b>` : "<b>–</b>";
    const w = warning?.attributes || {};
    const threshold = this._esc(w.threshold_percent ?? 80);
    const progress = w.warning_polls != null ? ` (${this._esc(w.consecutive_high_polls ?? 0)}/${this._esc(w.warning_polls)} Abrufe)` : "";
    const warningText = !validWarning ? "Keine Messwerte verfügbar"
      : warning.state === "Erhöht" ? `Hoher AVM-Einzelwert (≥ ${threshold} %)${progress}`
      : warning.state === "Beobachtung" ? `Erhöhten Wert beobachten${progress}`
      : `AVM-Einzelwerte unter ${threshold} %`;
    const statKeys = ["tx_average", "rx_average", "tx_peak", "rx_peak"];
    const pct = key => {
      const state = analysis[key];
      return this._usable(state) && state.state !== "" && Number.isFinite(Number(state.state)) && Number(state.state) >= 0 && Number(state.state) <= 100
        ? `${this._esc(state.state)} %` : "–";
    };
    const stats = statKeys.some(key => analysis[key]) ? `<div class="analysis-item">
      <span class="analysis-label">AVM-Einzelwerte · letzte Abrufe</span>
      <span>Senden Ø <b>${pct("tx_average")}</b> · Spitze <b>${pct("tx_peak")}</b></span>
      <span>Empfangen Ø <b>${pct("rx_average")}</b> · Spitze <b>${pct("rx_peak")}</b></span>
      ${this._usable(analysis.tx_average) ? `<span>${this._esc(analysis.tx_average.attributes?.airtime_observations ?? "–")}/${this._esc(analysis.tx_average.attributes?.window_polls ?? "–")} Abrufe</span>` : ""}
    </div>` : "";
    return `<div class="analysis">
      ${this._config.show_recommendations?`<div class="analysis-item"><span class="analysis-label">Kanalempfehlung</span>${recommendationText}</div>`:""}
      ${this._config.show_analysis?`<div class="analysis-item"><span class="analysis-label">Umgebungsindex</span>${indexText}<span>Netzdichte, keine gemessene WLAN-Qualität</span></div>
      <div class="analysis-item ${validWarning && warning.state === "Erhöht" ? "high" : ""}"><span class="analysis-label">Auslastungshinweis</span><b>${warningText}</b></div>
      ${stats}`:""}
    </div>`;
  }

  _scanRows(networks, filters) {
    const rows = (Array.isArray(networks) ? networks : []).filter(n => n && typeof n === "object").map(n => ({
      ssid: typeof n.ssid === "string" ? n.ssid : null,
      reported_name: typeof n.reported_name === "string" ? n.reported_name : null,
      channel: Number.isInteger(n.channel) && n.channel > 0 && n.channel <= 233 ? n.channel : null,
      width_mhz: [20, 40, 80, 160, 320].includes(n.width_mhz) ? n.width_mhz : null,
      signal_dbm: typeof n.signal_dbm === "number" && n.signal_dbm >= -120 && n.signal_dbm < 0 ? n.signal_dbm : null,
      signal_percent: typeof n.signal_percent === "number" && n.signal_percent >= 0 && n.signal_percent <= 100 ? n.signal_percent : null,
    }));
    const name = n => n.ssid ?? n.reported_name ?? "";
    const filtered = rows.filter(n => {
      if (filters.channel === "unknown" && n.channel !== null) return false;
      if (filters.channel !== "all" && filters.channel !== "unknown" && String(n.channel) !== filters.channel) return false;
      if (filters.signal === "strong" && !(n.signal_dbm !== null && n.signal_dbm >= -70)) return false;
      if (filters.signal === "weak" && !(n.signal_dbm !== null && n.signal_dbm < -70)) return false;
      if (filters.signal === "percent" && n.signal_percent === null) return false;
      if (filters.signal === "unknown" && (n.signal_dbm !== null || n.signal_percent !== null)) return false;
      return true;
    });
    const byName = (a,b) => name(a).localeCompare(name(b), "de");
    const byChannel = (a,b) => (a.channel ?? Infinity) - (b.channel ?? Infinity) || byName(a,b);
    const byDbm = (a,b) => (b.signal_dbm ?? -Infinity) - (a.signal_dbm ?? -Infinity) || byChannel(a,b);
    const byPercent = (a,b) => (b.signal_percent ?? -Infinity) - (a.signal_percent ?? -Infinity) || byChannel(a,b);
    filtered.sort(filters.sort === "name" ? (a,b) => byName(a,b) || byChannel(a,b)
      : filters.sort === "channel" ? byChannel : filters.sort === "percent" ? byPercent : byDbm);
    return { rows, filtered };
  }

  _scanSummary(scan) {
    if (!this._usable(scan)) return null;
    const a = scan.attributes || {};
    const count = a.scan_count;
    if (!Number.isInteger(count) || count < 0) return null;
    const strongest = a.strongest_signal_dbm;
    return {
      count, complete: a.scan_complete === true,
      strongest: typeof strongest === "number" && strongest >= -120 && strongest < 0 ? strongest : null,
      attrs: a
    };
  }

  _overlap(scan, bandKey) {
    if (bandKey !== "24ghz") return "";
    const a = scan.attrs;
    const rows = (Array.isArray(a.overlap_channels) ? a.overlap_channels : []).filter(c =>
      c && Number.isInteger(c.channel) && c.channel >= 1 && c.channel <= 13 &&
      Number.isInteger(c.same_channel) && c.same_channel >= 0 &&
      Number.isInteger(c.adjacent_networks) && c.adjacent_networks >= 0);
    if (!rows.length) return '<div class="scan-note">20-MHz-Referenzmodell: keine geeigneten Kanaldaten.</div>';
    const max = Math.max(1, ...rows.map(c => c.same_channel + c.adjacent_networks));
    const list = rows.map(c => `<div class="overlap-row ${c.channel === a.scan_current_channel ? "overlap-current" : ""}">
      <span>K${c.channel}</span><div class="overlap-track" aria-hidden="true"><i class="overlap-same" style="width:${100*c.same_channel/max}%"></i><i class="overlap-near" style="width:${100*c.adjacent_networks/max}%"></i></div>
      <span>${c.same_channel} / ${c.adjacent_networks}</span></div>`).join("");
    return `<div class="overlap"><h4>20-MHz-Referenzmodell · 2,4 GHz</h4>
      <div class="scan-note">${this._esc(a.overlap_known_count ?? "–")}/${scan.count} Scan-Einträge auf Kanälen 1–13. Keine Messung realer Überlappung.${scan.complete ? "" : " Teildaten."}</div>
      <div class="overlap-legend"><span><i class="swatch overlap-same"></i>Gleicher Kanal</span><span><i class="swatch overlap-near"></i>Nachbarkanäle</span></div>
      ${list}</div>`;
  }

  _environment(band, host, bandKey) {
    const state = band?.analysis?.scan_count;
    if (!state) return "";
    const summary = this._scanSummary(state);
    if (!summary) return '<div class="scan-note">WLAN-Umgebung: Scan-Daten nicht verfügbar.</div>';
    const key = JSON.stringify([host, bandKey]);
    const escapedKey = this._esc(key);
    const filters = this._scanFilters.get(key) || {channel:"all",signal:"all",sort:"dbm"};
    const {rows, filtered} = this._scanRows(summary.attrs.scan_networks, filters);
    const channels = [...new Set(rows.map(n=>n.channel).filter(c=>c!==null))].sort((a,b)=>a-b);
    if (filters.channel !== "all" && filters.channel !== "unknown" && !channels.includes(Number(filters.channel))) channels.push(Number(filters.channel));
    const options = (values, selected) => values.map(([value,label]) =>
      `<option value="${this._esc(value)}"${String(value) === selected ? " selected" : ""}>${this._esc(label)}</option>`).join("");
    const select = (name, label, values) => `<label class="scan-control">${label}<select data-scan-key="${escapedKey}" data-filter="${name}">${options(values,filters[name])}</select></label>`;
    const body = filtered.map(n => {
      const name = n.ssid === "" ? "Versteckte SSID" : n.ssid ?? (n.reported_name ? `${n.reported_name} (Name)` : "SSID unbekannt");
      const signal = [n.signal_dbm === null ? null : `${this._esc(n.signal_dbm)} dBm`, n.signal_percent === null ? null : `${this._esc(n.signal_percent)} %`].filter(v=>v!==null).join(" / ") || "–";
      return `<tr><td class="network-name">${this._esc(name)}</td><td>${this._esc(n.channel ?? "–")}</td><td>${n.width_mhz === null ? "–" : `${n.width_mhz} MHz`}</td><td>${signal}</td></tr>`;
    }).join("");
    return `<details class="scan-details" data-scan-key="${escapedKey}"${this._scanOpen.has(key) ? " open" : ""}>
      <summary>WLAN-Umgebung · ${summary.count} Einträge${summary.complete ? "" : " (Teildaten)"}</summary>
      <div class="scan-note">${this._esc(summary.attrs.scan_channel_count ?? "–")}/${summary.count} mit Kanal · ${this._esc(summary.attrs.scan_dbm_count ?? "–")}/${summary.count} mit dBm-Wert${summary.strongest === null ? "" : ` · stärkster Wert: ${summary.strongest} dBm`}</div>
      ${this._overlap(summary,bandKey)}
      <div class="scan-filters">
        ${select("channel","Kanal",[["all","Alle"],...channels.map(c=>[c,`Kanal ${c}`]),["unknown","Unbekannt"]])}
        ${select("signal","Signal",[["all","Alle"],["strong","Ab −70 dBm"],["weak","Unter −70 dBm"],["percent","Prozentwerte"],["unknown","Unbekannt"]])}
        ${select("sort","Sortieren nach",[["dbm","Signal (dBm)"],["percent","Signal (%)"],["channel","Kanal"],["name","Name"]])}
      </div>
      <div class="scan-note">${filtered.length} von ${rows.length} Einträgen · dBm aus negativen AVM-Werten interpretiert; Prozentwerte werden nicht umgerechnet</div>
      ${filtered.length ? `<div class="scan-table-wrap" data-scan-key="${escapedKey}"><table class="scan-table"><thead><tr><th>SSID / Name</th><th>Kanal</th><th>Breite</th><th>Signal</th></tr></thead><tbody>${body}</tbody></table></div>` : '<div class="scan-note">Keine passenden Scan-Einträge.</div>'}
    </details>`;
  }

  // Recorder state durations, not independent radio measurements.
  _historyValue(value, kind) {
    if (typeof value !== "number" && (typeof value !== "string" || !/^\d+(?:\.\d+)?$/.test(value.trim()))) return null;
    const number = Number(value);
    if (!Number.isFinite(number)) return null;
    return kind === "channel"
      ? Number.isInteger(number) && number >= 1 && number <= 233 ? number : null
      : number >= 0 && number <= 100 ? number : null;
  }

  _historySeries(rows, kind, start, end) {
    const empty = {buckets:[], seconds:0, mean:null, peak:null, changes:[]};
    if (!Array.isArray(rows) || !rows.length || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) return empty;
    // Compressed history websocket format: state s, Unix seconds lu.
    // Reject malformed timestamps instead of bridging an unplaceable gap.
    const states = rows.map(row => ({
      time: typeof row?.lu === "number" ? row.lu : NaN,
      value: this._historyValue(row?.s, kind)
    }));
    if (states.some(row => !Number.isFinite(row.time))) return empty;
    states.sort((a,b) => a.time-b.time);
    const ordered = [];
    for (const row of states) {
      if (row.time >= end) break;
      if (ordered.length && ordered[ordered.length-1].time === row.time) ordered[ordered.length-1] = row;
      else ordered.push(row);
    }
    const buckets = [];
    if (kind !== "channel") {
      for (let hour = Math.floor(start/HISTORY_HOUR)*HISTORY_HOUR; hour < end; hour += HISTORY_HOUR) {
        buckets.push({start:Math.max(hour,start),end:Math.min(hour+HISTORY_HOUR,end),seconds:0,total:0,mean:null});
      }
    }
    let seconds=0, total=0, peak=null;
    const changes=[];
    let before=null, bucketIndex=0;
    for (let i=0; i<ordered.length; i++) {
      const {time,value} = ordered[i];
      const from=Math.max(start,time), to=Math.min(end,ordered[i+1]?.time ?? end);
      if (kind === "channel" && time > start && before !== null && value !== null && before !== value) {
        changes.push({time,from:before,to:value});
      }
      before=value; // unknown/unavailable break channel-change continuity
      if (to <= from || value === null) continue;
      const duration=to-from;
      seconds+=duration;
      total+=value*duration;
      peak=peak===null ? value : Math.max(peak,value);
      while (bucketIndex < buckets.length && buckets[bucketIndex].end <= from) bucketIndex++;
      for (let j=bucketIndex; j<buckets.length && buckets[j].start < to; j++) {
        const bucket=buckets[j], overlap=Math.min(to,bucket.end)-Math.max(from,bucket.start);
        if (overlap>0) {
          bucket.seconds+=overlap; bucket.total+=value*overlap;
        }
      }
    }
    for (const bucket of buckets) {
      // Show a mean only if at least half the bin's time has a valid state.
      if (bucket.seconds >= (bucket.end-bucket.start)/2) bucket.mean=bucket.total/bucket.seconds;
    }
    return {buckets,seconds,mean:seconds ? total/seconds : null,peak,changes};
  }

  _historyIds(band) {
    const ids=band?.historyIds || {};
    return Object.fromEntries(["tx","rx","index","channel"].filter(kind=>typeof ids[kind]==="string").map(kind=>[kind,ids[kind]]));
  }

  async _loadHistory(key, hours) {
    if (!this._config.show_history||![24,168].includes(hours)) return;
    const routerBand=this._discoverRouters().flatMap(router=>Object.entries(router.bands).map(([bandKey,band])=>[JSON.stringify([router.host,bandKey]),band])).find(([k])=>k===key)?.[1];
    const ids=this._historyIds(routerBand);
    if (!Object.keys(ids).length) return;
    const signature=JSON.stringify(ids);
    const source=this._hass?.connection;
    const previous=this._history.get(key);
    if (previous?.loading && previous.hours===hours && previous.signature===signature && previous.source===source) return;
    const entry={hours,signature,source,loading:true};
    this._history.set(key,entry);
    this._render();
    const end=Date.now()/1000, start=end-hours*HISTORY_HOUR;
    try {
      if (typeof this._hass?.callWS!=="function") throw new Error("History API unavailable");
      const data=await this._hass.callWS({
        type:"history/history_during_period",
        start_time:new Date(start*1000).toISOString(),
        end_time:new Date(end*1000).toISOString(),
        entity_ids:[...new Set(Object.values(ids))],
        include_start_time_state:true,
        significant_changes_only:true,
        minimal_response:true,
        no_attributes:true
      });
      if (this._history.get(key)!==entry) return; // a newer period/query wins
      if (!data || typeof data!=="object" || Array.isArray(data)) throw new Error("Unexpected history response");
      entry.series=Object.fromEntries(Object.entries(ids).map(([kind,id])=>[kind,this._historySeries(Object.hasOwn(data,id)?data[id]:null,kind,start,end)]));
      entry.start=start; entry.end=end;
    } catch {
      if (this._history.get(key)!==entry) return;
      entry.error=true;
    } finally {
      if (this._history.get(key)===entry) {
        entry.loading=false;
        this._render();
      }
    }
  }

  _historyTime(seconds, withDate=true, withOffset=false) {
    const zone=this._hass?.config?.time_zone;
    if (!this._historyFormatters || this._historyFormatters.zone!==zone) this._historyFormatters={zone,formats:new Map()};
    const key=JSON.stringify([withDate,withOffset]);
    let formatter=this._historyFormatters.formats.get(key);
    if (!formatter) {
      const options={hour:"2-digit",minute:"2-digit",hourCycle:"h23",...(withDate?{day:"2-digit",month:"2-digit"}:{}),...(withOffset?{timeZoneName:"shortOffset"}:{})};
      try { formatter=new Intl.DateTimeFormat("de-DE",{...options,timeZone:zone}); }
      catch { formatter=new Intl.DateTimeFormat("de-DE",options); }
      this._historyFormatters.formats.set(key,formatter);
    }
    return formatter.format(seconds*1000);
  }

  _historyChart(metrics, start, end, unit) {
    if (!metrics.some(({series})=>series?.buckets.some(b=>b.mean!==null))) return '<div class="scan-note">Keine ausreichend belegten Stundenabschnitte.</div>';
    const w=620,h=155,l=45,r=16,t=12,b=34,pw=w-l-r,ph=h-t-b;
    const x=time=>l+(time-start)/(end-start)*pw;
    const y=value=>t+(1-value/100)*ph;
    const grid=[0,25,50,75,100].map(v=>`<line x1="${l}" y1="${y(v)}" x2="${w-r}" y2="${y(v)}" class="grid"/><text x="${l-7}" y="${y(v)+4}" class="tick" text-anchor="end">${v}${unit==="%"?"%":""}</text>`).join("");
    const ticks=Array.from({length:5},(_,i)=>{
      const time=start+(end-start)*i/4;
      return `<text x="${x(time)}" y="${h-10}" class="tick" text-anchor="${i===0?"start":i===4?"end":"middle"}">${this._esc(this._historyTime(time,end-start>24*HISTORY_HOUR))}</text>`;
    }).join("");
    const paths=metrics.map(({kind,label,series})=>(series?.buckets||[]).filter(bucket=>bucket.mean!==null).map(bucket=>
      `<line x1="${x(bucket.start).toFixed(2)}" x2="${x(bucket.end).toFixed(2)}" y1="${y(bucket.mean).toFixed(2)}" y2="${y(bucket.mean).toFixed(2)}" class="history-line ${kind}"><title>${label}: Ø ${bucket.mean.toFixed(1)} ${unit} · ${this._esc(this._historyTime(bucket.start))}–${this._esc(this._historyTime(bucket.end))} · ${Math.round(bucket.seconds/(bucket.end-bucket.start)*100)} % gültige Zustandsdauer</title></line>`).join("")).join("");
    return `<div class="chart-wrap history-chart" data-chart-kind="history-${metrics[0].kind}"><svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Stundenmittel ${this._esc(metrics.map(m=>m.label).join(" und "))}">${grid}${paths}${ticks}</svg></div>
      <div class="legend">${metrics.map(({kind,label})=>`<span><i class="key ${kind}key"></i>${label}</span>`).join("")}</div>`;
  }

  _historySummary(entry) {
    const {series,start,end}=entry;
    const percentage=seconds=>Math.round(seconds/(end-start)*100);
    const stats=HISTORY_METRICS.map(([kind,label,unit])=>{
      const s=series[kind];
      if (!s?.seconds) return `<div><b>${label}</b> · Keine Verlaufsdaten</div>`;
      return `<div><b>${label}</b> · Ø ${s.mean.toFixed(1)} ${unit} · Spitze ${s.peak.toFixed(1)} ${unit} · ${percentage(s.seconds)} % gültige Zustandsdauer</div>`;
    }).join("");
    const candidates=["tx","rx"].flatMap(kind=>(series[kind]?.buckets||[]).filter(b=>b.end-b.start===HISTORY_HOUR&&b.mean!==null).map(b=>({...b,kind})));
    candidates.sort((a,b)=>b.mean-a.mean || a.start-b.start || a.kind.localeCompare(b.kind));
    const seenHours=new Set();
    const busiest=candidates.filter(b=>{
      if (seenHours.has(b.start)) return false;
      seenHours.add(b.start);
      return true;
    }).slice(0,3);
    const high=busiest.length ? busiest.map((b,i)=>`<div>${i===0?"Höchstes verfügbares Stundenmittel: ":"Weiteres Stundenmaximum im Vergleich: "}<b>${b.kind==="tx"?"Senden":"Empfangen"} ${b.mean.toFixed(1)} %</b> · ${this._esc(this._historyTime(b.start,true,true))}–${this._esc(this._historyTime(b.end,true,true))}</div>`).join("") : "Kein vollständiger Stundenabschnitt mit ausreichender Zustandsdauer für den Vergleich.";
    const channel=series.channel;
    const changes=channel?.seconds ? `<div><b>${channel.changes.length}</b> dokumentierte Kanalwechsel · ${percentage(channel.seconds)} % gültige Zustandsdauer</div>` : "<div>Keine Kanal-Verlaufsdaten</div>";
    const recent=channel?.changes.slice(-10).reverse()||[];
    return `<div class="history-summary"><b>Zusammenfassung</b>${stats}<div>${high}</div>${changes}</div>
      ${recent.length? `<div class="history-changes"><b>Letzte Kanalwechsel (bis zu 10)</b>${recent.map(change=>`<div>${this._esc(this._historyTime(change.time,true,true))} · Kanal ${change.from} → ${change.to}</div>`).join("")}</div>`:""}`;
  }

  _historyPanel(band,host,bandKey) {
    if (!this._config.show_history) return "";
    const ids=this._historyIds(band);
    if (!Object.keys(ids).length) return "";
    const key=JSON.stringify([host,bandKey]), escapedKey=this._esc(key);
    const entry=this._historyEntry(band,host,bandKey);
    const preferred=this._config.history_hours;
    const controls=[preferred,preferred===24?168:24].map(hours=>`<button type="button" data-history-key="${escapedKey}" data-history-hours="${hours}" class="${!entry&&hours===preferred?"history-default":""}" aria-pressed="${entry?.hours===hours}" ${entry?.loading&&entry.hours===hours?"disabled":""}>${!entry&&hours===preferred?"Verlauf laden · ":""}${hours===24?"24 Stunden":"7 Tage"}</button>`).join("");
    let body='<div class="scan-note">Noch nicht geladen. Zeitraum wählen, um den gespeicherten Verlauf abzurufen.</div>';
    if (entry?.loading) body='<div class="scan-note" role="status">Verlauf wird geladen …</div>';
    else if (entry?.error) body='<div class="scan-note" role="status">Verlauf konnte nicht geladen werden. Prüfe History/Recorder und Zugriffsrechte; erneut Zeitraum wählen.</div>';
    else if (entry?.series) {
      const {series,start,end}=entry;
      const zone=this._hass?.config?.time_zone;
      if (entry.renderedBody && entry.renderedZone===zone) body=entry.renderedBody;
      else {
        body=`<div class="scan-note">${this._esc(this._historyTime(start))} – ${this._esc(this._historyTime(end))} · Erneut wählen zum Aktualisieren.</div>
        ${Object.values(series).some(s=>s.seconds)?"":'<div class="scan-note">Keine aufgezeichneten gültigen Zustände im Zeitraum. Recorder-Aufbewahrung und Entitätsfilter prüfen.</div>'}
        <h4>AVM-Einzelwerte · Stundenmittel</h4>
        ${this._historyChart(HISTORY_METRICS.slice(0,2).map(([kind,label])=>({kind,label,series:series[kind]})),start,end,"%")}
        <h4>Umgebungsindex · Stundenmittel (Punkte)</h4>
        ${this._historyChart([{kind:"index",label:"Netzdichte-Index",series:series.index}],start,end,"Punkte")}
        ${this._historySummary(entry)}
        <div class="history-diagnosis"><b>Historischer Diagnosehinweis</b><div>${this._esc(this._channelHistoryDiagnosis(entry))}</div><div class="diagnosis-note">Prüfregel: mindestens 3 dokumentierte Kanalwechsel in einem rollierenden 24-Stunden-Fenster; keine Aussage über die Ursache.</div></div>
        <div class="scan-note">Zeitgewichtete Recorder-Zustände, keine lückenlose Funkmessung. Unbekannte Zustände und nicht belegte Zeiten bleiben Lücken; Stundenmittel ab 50 % gültiger Zustandsdauer. Nicht aufgezeichnete Ausfälle sind nicht erkennbar. Der Index bewertet nur gemeldete Netzdichte, nicht die WLAN-Qualität.</div>`;
        entry.renderedBody=body;
        entry.renderedZone=zone;
      }
    }
    return `<section class="history-panel"><h4>WLAN-Langzeitanalyse</h4><div class="history-buttons">${controls}</div>${body}</section>`;
  }

  _diagnosisNumber(value, max=Infinity) {
    if (typeof value !== "number" && (typeof value !== "string" || !/^\d+(?:\.\d+)?$/.test(value.trim()))) return null;
    const n=Number(value);
    return Number.isFinite(n) && n>=0 && n<=max ? n : null;
  }

  _diagnosisInfo(band) {
    const sensor=band?.analysis?.diagnosis_status;
    if (!band) return null;
    if (!this._usable(sensor) || !DIAGNOSIS_STATES.includes(sensor.state) || band.state?.attributes?.connection_ok===false) {
      return {status:"Nicht bewertbar", findings:[], missing:["Diagnose-Sensor nicht verfügbar"], actions:["Verbindung und verfügbare Entitäten prüfen."], unsupported:false, available:false};
    }
    const a=sensor.attributes || {};
    const number=(key,max)=>this._diagnosisNumber(a[key],max);
    const count=number("diagnosis_network_count");
    const weight=number("diagnosis_adjacent_weight");
    const threshold=number("diagnosis_airtime_threshold",100);
    const candidate=number("diagnosis_candidate",233);
    const reasonMap={
      blocked_channel:["Aktueller Kanal laut FRITZ!OS als blockiert gemeldet.","Kanalstatus in der FRITZ!Box prüfen; blockierte Kanäle nicht manuell erzwingen."],
      interference_reported:["FRITZ!OS meldet eine Störung am aktuellen Kanal.","Kanal- und Störungsübersicht im Router prüfen; Ursache nicht allein aus dem Flag ableiten."],
      airtime_high:[`AVM-Einzelwerte in Warnphase ab eingestellter Schwelle${threshold===null?"":` (${threshold} %)`} nach konfigurierter Abrufzahl.`,"Verlauf prüfen und eigene zeitgleiche Übertragungen untersuchen."],
      airtime_observe:[`AVM-Einzelwert ab Warnschwelle${threshold===null?"":` (${threshold} %)`}; weitere Abrufe abwarten.`,"Verlauf beobachten; ein einzelner Abruf belegt keine dauerhafte Überlastung."],
      airtime_window_high:[`Letzter Abruf unter der Schwelle, aber mindestens ein gleitender AVM-Mittelwert erreicht noch die Warnschwelle${threshold===null?"":` (${threshold} %)`}.`,"Den weiteren Verlauf abwarten; hohe ältere Werte liegen noch im Messfenster."],
      dense_channel:[`Hohe gemeldete Netzdichte am aktuellen Kanal${count===null?"":` (${count} Netze)`}.`,"Kanalkandidaten und WLAN-Umgebung vergleichen; geeignete Geräte gegebenenfalls auf ein anderes Band testen."],
      adjacent_reference:[`Mögliche 2,4-GHz-Nachbarkanalüberlappung im 20-MHz-Modell${weight===null?"":` (Faktor ${weight.toFixed(2)})`}.`,"Kanalbreiten und benachbarte Kanäle prüfen; das Modell misst keine reale Störung."]
    };
    const missingMap={
      band:"Frequenzband nicht gemeldet",
      channel:"Aktueller Kanal unbekannt",
      network_count:"Netzanzahl am aktuellen Kanal fehlt",
      blocked_flag:"Blockierungsstatus unbekannt",
      interference_flag:"Störungsstatus unbekannt",
      airtime:"AVM-Einzelwerte fehlen",
      airtime_warmup:"Noch keine drei gültigen Airtime-Abrufe"
    };
    const rawReasons=Array.isArray(a.diagnosis_reasons)?a.diagnosis_reasons:[];
    const rawMissing=Array.isArray(a.diagnosis_missing)?a.diagnosis_missing:[];
    const reasons=Object.keys(reasonMap).filter(code=>rawReasons.includes(code));
    const missing=Object.keys(missingMap).filter(code=>rawMissing.includes(code)).map(code=>missingMap[code]);
    // Treat unknown evidence/schema as incomplete, never turn it into green.
    const malformed=!Array.isArray(a.diagnosis_reasons)||!Array.isArray(a.diagnosis_missing)||rawReasons.some(code=>!Object.hasOwn(reasonMap,code))||rawMissing.some(code=>!Object.hasOwn(missingMap,code));
    if (malformed) missing.push("Diagnosedaten unvollständig");
    const actions=[...new Set(reasons.map(code=>reasonMap[code][1]))];
    if (this._config.show_recommendations && candidate!==null && Number.isInteger(candidate) && candidate>0) {
      const flags=[a.diagnosis_candidate_dfs===true?"DFS gemeldet":a.diagnosis_candidate_dfs!==false?"DFS unbekannt":null,
        a.diagnosis_candidate_interference!==false?"Störungsstatus nicht ausdrücklich frei":null].filter(Boolean);
      actions.push(`Kanal ${candidate} als Alternative prüfen${flags.length?` (${flags.join(", ")})`:""}; kein Nachweis einer Verbesserung.`);
    }
    const unsupported=rawMissing.includes("band");
    if (missing.length && !unsupported) actions.push("Fehlende Daten oder weitere Abrufe abwarten.");
    const status=sensor.state==="Unauffällig"&&(missing.length||reasons.length)?"Nicht bewertbar":sensor.state;
    return {status,findings:reasons.map(code=>reasonMap[code][0]),missing,actions,unsupported,available:true,
      overlap:weight, count, candidate};
  }

  _diagnosisPill(info) {
    if (!info) return "";
    const status=info.unsupported?"Band nicht gemeldet":info.status;
    const cls=info.status==="Auffällig"?"alert":info.status==="Beobachten"?"watch":info.status==="Unauffällig"?"clear":"unknown";
    return `<span class="diagnosis-pill ${cls}">${this._esc(status)}</span>`;
  }

  _diagnosisBand(band, bandKey) {
    const info=this._diagnosisInfo(band);
    if (!info) return "";
    const list=items=>items.length?`<ul class="diagnosis-list">${items.map(item=>`<li>${this._esc(item)}</li>`).join("")}</ul>`:"";
    return `<section class="diagnosis-band">
      <div class="diagnosis-head"><b>Aktuelle Diagnose</b>${this._diagnosisPill(info)}</div>
      ${info.findings.length?list(info.findings):info.status==="Unauffällig"?"<div>Keine Auffälligkeit in den bewerteten Kernindikatoren.</div>":""}
      ${info.missing.length?`<div class="diagnosis-note">Nicht bewertet: ${this._esc(info.missing.join(" · "))}</div>`:""}
      ${bandKey==="24ghz"&&info.overlap===null&&!info.unsupported&&info.available?"<div class='diagnosis-note'>20-MHz-Überlappungsmodell nicht bewertbar.</div>":""}
      ${info.actions.length?`<b>Was prüfen?</b>${list(info.actions)}`:""}
      <div class="diagnosis-note">Indikatoren aus FRITZ!OS, keine gemessene Verbindungsqualität.</div>
    </section>`;
  }

  _meshDiagnosis(routers, bandKey) {
    // All comparisons refer to each router's current channel, not the same AP
    // or necessarily synchronized observations. Don't compare unlike windows.
    const metrics=[["current_index","Umgebungsindex","Punkte"],["tx_average","Senden Ø","Prozentpunkte"],["rx_average","Empfangen Ø","Prozentpunkte"]];
    const findings=[];
    let comparisons=0;
    for (const [metric,label,unit] of metrics) {
      const groups=new Map();
      for (const router of routers) {
        const band=router.bands[bandKey];
        if (!this._usable(band?.state)) continue;
        const state=band.analysis?.[metric];
        if (!this._usable(state)) continue;
        const value=this._diagnosisNumber(state.state,100);
        if (value===null) continue;
        const a=state.attributes || {};
        let key="index";
        if (metric!=="current_index") {
          const interval=this._diagnosisNumber(a.scan_interval),window=this._diagnosisNumber(a.window_polls),n=this._diagnosisNumber(a.airtime_observations);
          if (!Number.isInteger(interval)||interval<30||interval>600||!Number.isInteger(window)||window<3||window>30||!Number.isInteger(n)||n<3||n>window) continue;
          key=JSON.stringify([interval,window,n]);
        }
        if (!groups.has(key)) groups.set(key,[]);
        groups.get(key).push({host:router.host,value});
      }
      for (const rows of groups.values()) {
        if (rows.length<2) continue;
        comparisons++;
        rows.sort((a,b)=>a.value-b.value || a.host.localeCompare(b.host));
        const low=rows[0],high=rows[rows.length-1],difference=high.value-low.value;
        if (difference>=MESH_DIFFERENCE) {
          const scale=metric==="current_index"?"Punkte":"%";
          findings.push(`${label}: ${low.host} ${low.value.toFixed(1)} ${scale} ↔ ${high.host} ${high.value.toFixed(1)} ${scale} · Differenz ${difference.toFixed(1)} ${unit}`);
        }
      }
    }
    return {findings,comparisons};
  }

  _meshDiagnosisHtml(routers, bandKey) {
    if (routers.length<2) return "";
    const {findings,comparisons}=this._meshDiagnosis(routers,bandKey);
    return `<div class="mesh-diagnosis">${findings.length?`<b>Mesh-Unterschiede zur Prüfung (ab ${MESH_DIFFERENCE})</b>${findings.map(f=>`<div>${this._esc(f)}</div>`).join("")}`:comparisons?"Keine Differenz ab 30 Punkten/Prozentpunkten in vergleichbaren Werten.":"Zu wenige vergleichbare Werte für Mesh-Diagnose."}
      <div class="diagnosis-note">Jeweils aktiver Kanal; TX/RX nur bei gleichen Abruffenstern und mindestens 3 Abrufen. Nicht synchronisierte Momentaufnahmen, keine Rangfolge der Mesh-Qualität.</div></div>`;
  }

  _historyEntry(band,host,bandKey) {
    if (!this._config.show_history) return null;
    const entry=this._history.get(JSON.stringify([host,bandKey]));
    if (!entry || entry.signature!==JSON.stringify(this._historyIds(band)) || entry.source!==this._hass?.connection) return null;
    return entry;
  }

  _channelHistoryDiagnosis(entry) {
    const channel=entry?.series?.channel;
    if (!channel?.seconds || !Number.isFinite(entry.start) || !Number.isFinite(entry.end) || entry.end<=entry.start) return "Keine ausreichenden Kanal-Verlaufsdaten.";
    // Largest number of documented changes in any rolling 24-hour window.
    const changes=channel.changes;
    let left=0, maximum=0;
    for (let right=0;right<changes.length;right++) {
      while (changes[right].time-changes[left].time>=24*HISTORY_HOUR) left++;
      maximum=Math.max(maximum,right-left+1);
    }
    if (maximum>=CHANNEL_CHANGE_REVIEW) return `Kanalwechsel-Häufung: ${maximum} dokumentierte Wechsel innerhalb von 24 Stunden. Automatische Kanalwahl und DFS-Ereignisse prüfen; Ursache unbekannt.`;
    if (channel.seconds/(entry.end-entry.start)<0.5) return "Zu wenig gültige Kanal-Zustandsdauer für die Häufungsbewertung.";
    return `Keine Häufung ab ${CHANNEL_CHANGE_REVIEW} dokumentierten Wechseln pro 24 Stunden im geladenen Zeitraum.`;
  }

  _diagnosisReport(routers,labels) {
    if (!this._config.show_diagnosis&&!this._config.show_report) return "";
    const lines=["FRITZ!Box WLAN-Diagnose", "Aktuelle FRITZ!OS-Indikatoren; keine gemessene WLAN-Qualität.", ""];
    const counts=Object.fromEntries(DIAGNOSIS_STATES.map(s=>[s,0]));
    let unsupported=0;
    for (const router of routers) {
      lines.push(router.host);
      for (const [bandKey,label] of labels) {
        const band=router.bands[bandKey],info=this._diagnosisInfo(band);
        if (!info) { lines.push(`  ${label}: Keine Entitäten`); continue; }
        if (info.unsupported) unsupported++;
        else counts[info.status]++;
        lines.push(`  ${label}: ${info.unsupported?"Band nicht gemeldet":info.status}`);
        const current=this._usable(band.state)?this._diagnosisNumber(band.state.state,233):null;
        const read=(key,max=100)=>this._usable(band.analysis?.[key])?this._diagnosisNumber(band.analysis[key].state,max):null;
        const fmt=(n,unit)=>n===null?"–":`${n} ${unit}`;
        lines.push(`    Kanal: ${current??"–"} · Netze am Kanal: ${info.count??"–"} · Index: ${fmt(read("current_index"),"Punkte")}`);
        lines.push(`    TX Ø/Spitze: ${fmt(read("tx_average"),"%")} / ${fmt(read("tx_peak"),"%")} · RX Ø/Spitze: ${fmt(read("rx_average"),"%")} / ${fmt(read("rx_peak"),"%")}`);
        const scan=this._scanSummary(band.analysis?.scan_count);
        if (scan) lines.push(`    Umgebung: ${scan.count} Scan-Einträge${scan.complete?"":" (Teildaten)"}`);
        lines.push(...info.findings.map(f=>`    - ${f}`),...info.missing.map(f=>`    Nicht bewertet: ${f}`),...info.actions.map(f=>`    Prüfen: ${f}`));
        const entry=this._historyEntry(band,router.host,bandKey);
        if (entry?.series) {
          lines.push(`    Verlauf (${this._historyTime(entry.start,true,true)} – ${this._historyTime(entry.end,true,true)}): ${this._channelHistoryDiagnosis(entry)}`);
          for (const [kind,metricLabel,unit] of HISTORY_METRICS) {
            const series=entry.series[kind];
            if (series?.seconds) lines.push(`      ${metricLabel}: Ø ${series.mean.toFixed(1)} ${unit}, Spitze ${series.peak.toFixed(1)} ${unit}, ${Math.round(series.seconds/(entry.end-entry.start)*100)} % gültige Zustandsdauer`);
            else lines.push(`      ${metricLabel}: keine Verlaufsdaten`);
          }
          if (entry.series.channel?.seconds) lines.push(`      Dokumentierte Kanalwechsel: ${entry.series.channel.changes.length}`);
        } else if (this._config.show_history) lines.push("    Verlauf nicht geladen oder nicht verfügbar.");
      }
      lines.push("");
    }
    if (this._config.show_mesh&&routers.length>1) {
      lines.push("Mesh-Vergleich (nicht synchronisierte Momentaufnahmen):");
      for (const [key,label] of labels) {
        const mesh=this._meshDiagnosis(routers,key);
        lines.push(`  ${label}: ${mesh.findings.length?mesh.findings.join("; "):mesh.comparisons?"Keine Differenz ab 30":"Nicht genügend vergleichbare Werte"}`);
      }
    }
    lines.push("", "Keine automatischen Router-Änderungen.");
    if (this._config.show_mesh) lines.push("Mesh-Differenzen sind Prüfhilfen.");
    if (this._config.show_history) lines.push("Kanalwechsel-Häufungen sind Prüfhilfen; nicht aufgezeichnete Ausfälle sind nicht erkennbar.");
    const summary=DIAGNOSIS_STATES.map(status=>`<span class="diagnosis-count">${this._diagnosisPill({status})}<b>${counts[status]}</b></span>`).join("");
    return `<section class="diagnosis-overview">
      ${this._config.show_diagnosis?`<div class="comparison-title">WLAN-Diagnose</div><div class="diagnosis-counts">${summary}</div>
      <div class="diagnosis-note">Frequenzbänder je Router · ${unsupported} nicht gemeldet · keine automatische Änderung von WLAN-Einstellungen.</div>`:""}
      ${this._config.show_report?`<details class="diagnosis-report" data-detail-key="report"${this._detailOpen.has("report")?" open":""}><summary>Diagnosebericht anzeigen</summary>
      <div class="diagnosis-note">Bericht mit Indikatoren der ausgewählten Router und Frequenzbänder${this._config.show_history?" und bereits geladenen Verläufen":""}. Text markieren und kopieren; Routeradressen vor dem Teilen prüfen.</div>
      <textarea data-diagnosis-report readonly aria-label="Kopierbarer WLAN-Diagnosebericht" rows="12">${this._esc(lines.join("\n"))}</textarea></details>`:""}</section>`;
  }

  _render() {
    if (!this.shadowRoot || !this._hass) return;
    // Keep details and filter focus stable across HA state updates.
    for (const details of this.shadowRoot.querySelectorAll?.("details[data-scan-key]") || []) {
      if (details.open) this._scanOpen.add(details.dataset.scanKey);
      else this._scanOpen.delete(details.dataset.scanKey);
    }
    for (const details of this.shadowRoot.querySelectorAll?.("details[data-detail-key]") || []) {
      const key=details.dataset.detailKey;
      if (this._resetLiveDetails&&key!=="report") continue;
      if (details.open) { this._detailOpen.add(key); this._detailClosed.delete(key); }
      else { this._detailOpen.delete(key); this._detailClosed.add(key); }
    }
    this._resetLiveDetails=false;
    const active=this.shadowRoot.activeElement;
    const focus = active?.dataset;
    const reportSelection=focus && Object.hasOwn(focus,"diagnosisReport")?[active.selectionStart,active.selectionEnd,active.scrollTop]:null;
    const scroll = new Map(Array.from(this.shadowRoot.querySelectorAll?.("div.scan-table-wrap[data-scan-key]") || [])
      .map(wrap=>[wrap.dataset.scanKey,[wrap.scrollTop,wrap.scrollLeft]]));
    const chartKey=wrap=>JSON.stringify([wrap.closest("article[data-band-key]")?.dataset.bandKey,wrap.dataset.chartKind]);
    const chartScroll=new Map(Array.from(this.shadowRoot.querySelectorAll?.("[data-chart-kind]")||[]).map(wrap=>[chartKey(wrap),wrap.scrollLeft]));
    const routers = this._discoverRouters();
    const labels = WLAN_BANDS.filter(([key])=>this._config.bands.includes(key));
    const comparison = this._config.show_mesh&&routers.length&&labels.length ? `
      <section class="comparison">
        <div class="comparison-title">Frequenzband-Vergleich der ausgewählten Geräte</div>
        <div class="comparison-bands">${labels.map(([key, label]) => {
          const rows = routers.map(router => {
            const band = router.bands[key];
            const scanState = band?.analysis?.scan_count;
            const scan = this._scanSummary(scanState);
            if (!this._usable(band?.state) && !scan) return `<div class="compare-row unavailable"><span class="compare-router">${this._esc(router.host)}</span><span>Keine Daten</span></div>`;
            const a = this._usable(band?.state) ? band.attributes || {} : {};
            const current = a.current_channel ?? (this._usable(band?.state) ? band.state.state : "–");
            const width = a.channel_width_mhz ? `${a.channel_width_mhz} MHz` : "–";
            const samples = this._usable(band.airtime?.state) ? band.airtime.attributes.airtime_samples : [];
            const latest = samples.length ? `${Number(samples[samples.length - 1].total_percent).toFixed(1)}%` : "–";
            const foreign = scanState ? scan?.count ?? "–" : a.foreign_network_count ?? "–";
            const signal = scan?.strongest == null ? "–" : `${scan.strongest} dBm`;
            return `<div class="compare-row"><span class="compare-router">${this._esc(router.host)}</span><span>Kanal <b>${this._esc(current)}</b></span><span><b>${this._esc(width)}</b></span><span>Funk <b>${this._esc(latest)}</b></span><span>Fremd <b>${this._esc(foreign)}${scan && !scan.complete ? " (Teil)" : ""}</b></span>${scanState ? `<span>Stärkstes Signal <b>${this._esc(signal)}</b></span>` : ""}</div>`;
          }).join("");
          return `<article class="compare-band"><h3>${label}</h3>${rows}${this._meshDiagnosisHtml(routers,key)}</article>`;
        }).join("")}</div>
      </section>` : "";

    const content = routers.length&&labels.length ? this._diagnosisReport(routers,labels) + comparison + routers.map(router => `
      <section class="router">
        <div class="router-head"><div><div class="router-title">${this._esc(router.host)}</div><div class="sub">FRITZ!Box / Mesh-Knoten · ${router.connectionError ? "Verbindung gestört" : Object.values(router.bands).some(band => this._usable(band.state)) ? "Letzter Abruf erfolgreich" : "Keine aktuellen Kanaldaten"}</div></div><span class="dot ${router.connectionError ? "error" : Object.values(router.bands).some(band => this._usable(band.state)) ? "" : "unknown"}"></span></div>
        <div class="bands">${labels.map(([key, label]) => {
          const band = router.bands[key];
          const detailKey=JSON.stringify([router.host,key,"live"]);
          const live=[
            this._analysis(band),
            this._config.show_channel_chart?this._chart(band,label):"",
            this._config.show_airtime_chart?this._airtimeChart(band):"",
            this._config.show_environment?this._environment(band,router.host,key):""
          ].join("");
          return `<article class="band" data-band-key="${this._esc(JSON.stringify([router.host,key]))}"><div class="band-head"><h3>${label}</h3>${this._usable(band?.state) ? `<span class="pill">${this._esc(band.attributes.channel_width_mhz ? `${band.attributes.channel_width_mhz} MHz` : "Band erkannt")}</span>` : `<span class="pill muted">Nicht verfügbar</span>`}</div>${this._config.show_diagnosis?this._diagnosisBand(band,key):""}${live?`<details class="live-details" data-detail-key="${this._esc(detailKey)}"${this._liveDetailsOpen(detailKey)?" open":""}><summary>Live-Messwerte und WLAN-Umgebung</summary>${live}</details>`:""}${this._historyPanel(band,router.host,key)}</article>`;
        }).join("")}</div>
      </section>`).join("") : !labels.length ? '<div class="empty global">Keine Frequenzbänder ausgewählt. Kartenkonfiguration bearbeiten.</div>' :
      this._config.routers!==null ? '<div class="empty global">Keine ausgewählten Router gefunden. Kartenkonfiguration und Integration prüfen.</div>' :
      `<div class="empty global">Noch keine FRITZ!Box-Kanaldaten gefunden. Prüfe, ob die Integration geladen ist und die Kanal-Sensoren Attribute wie <code>router_host</code> und <code>channels</code> besitzen.</div>`;

    this.shadowRoot.innerHTML = `
      <style>
        :host{display:block;width:100%;max-width:none;min-width:0;grid-column:1 / -1;color:var(--primary-text-color);font-family:var(--paper-font-body1_-_font-family,Roboto,"Arial",sans-serif)}
        ha-card{display:block;width:100%;max-width:none;box-sizing:border-box;padding:16px;background:var(--ha-card-background,var(--card-background-color));border-radius:var(--ha-card-border-radius,12px);overflow:hidden}
        .main-title{font-size:1.25rem;font-weight:600;margin:2px 0 16px}
        .comparison{border:1px solid var(--divider-color);border-radius:12px;margin:0 0 16px;padding:14px}.comparison-title{font-size:1rem;font-weight:650;margin:0 0 12px}.comparison-bands{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,250px),1fr));gap:10px}.compare-band{min-width:0;border:1px solid var(--divider-color);border-radius:9px;padding:10px}.compare-band h3{font-size:.95rem;margin:0 0 8px}.compare-row{display:flex;flex-wrap:wrap;align-items:center;gap:5px 10px;padding:8px 0;border-top:1px solid var(--divider-color);font-size:.74rem;color:var(--secondary-text-color)}.compare-router{font-weight:600;color:var(--primary-text-color);width:100%;overflow-wrap:anywhere}.compare-row b{color:var(--primary-text-color)}.compare-row.unavailable{opacity:.65}
        .router{border:1px solid var(--divider-color);border-radius:12px;margin:0 0 16px;overflow:hidden}
        .router-head{display:flex;align-items:center;justify-content:space-between;padding:14px 16px;background:var(--secondary-background-color)}
        .router-title{font-size:1.05rem;font-weight:600}.sub{font-size:.82rem;color:var(--secondary-text-color);margin-top:3px}
        .dot{width:9px;height:9px;border-radius:50%;background:var(--success-color,#43a047)}.dot.error{background:var(--error-color,#db4437)}.dot.unknown{background:var(--disabled-text-color,#999)}
        .bands{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,250px),1fr));gap:12px;padding:12px}
        .band{min-width:0;border:1px solid var(--divider-color);border-radius:10px;padding:12px}
        .band-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px}
        h3{font-size:1rem;margin:0;font-weight:600}.pill{font-size:.72rem;padding:4px 8px;border-radius:999px;background:var(--label-badge-background-color,var(--secondary-background-color));white-space:nowrap}.pill.muted{color:var(--secondary-text-color)}
        .chart-wrap{width:100%;overflow-x:auto;overflow-y:hidden}.chart-wrap svg{display:block;width:100%;min-width:340px;height:auto;max-height:220px}
        .grid{stroke:var(--divider-color);stroke-width:1}.tick{font-size:11px;fill:var(--secondary-text-color)}.value{font-size:10px;fill:var(--primary-text-color)}
        .bar{fill:var(--info-color,#42a5f5)}.bar.current{fill:var(--success-color,#66bb6a)}.bar.interference{fill:var(--warning-color,#ffb300)}.bar.blocked{fill:var(--disabled-text-color,#999)}
        .airtime-title{font-size:.82rem;font-weight:600;margin:16px 0 4px}.line{fill:none;stroke-width:2.5;stroke-linecap:round;stroke-linejoin:round}.line.tx{stroke:var(--success-color,#43a047)}.line.rx{stroke:var(--info-color,#42a5f5)}.legend{display:flex;flex-wrap:wrap;gap:8px 14px;font-size:.75rem;color:var(--secondary-text-color)}.key{display:inline-block;width:10px;height:3px;vertical-align:middle;margin-right:5px}.txkey{background:var(--success-color,#43a047)}.rxkey{background:var(--info-color,#42a5f5)}
        .stats{display:flex;flex-wrap:wrap;gap:8px 16px;padding-top:6px;font-size:.78rem;color:var(--secondary-text-color)}.stats b{color:var(--primary-text-color);margin-left:3px}
        .empty{padding:20px 8px;text-align:center;color:var(--secondary-text-color);font-size:.85rem}.global{padding:28px 12px}
        .analysis{display:grid;gap:8px;margin:10px 0 14px;padding:10px;border-radius:8px;background:var(--secondary-background-color);font-size:.77rem;overflow-wrap:anywhere}
        .analysis-item{display:flex;flex-direction:column;gap:3px;color:var(--secondary-text-color)}.analysis-item b{font-size:.9rem;color:var(--primary-text-color)}.analysis-label{font-weight:600}.analysis-item.high b{color:var(--warning-color,#e69500)}
        .scan-details{border:1px solid var(--divider-color);border-radius:8px;margin-top:12px;padding:8px;font-size:.78rem}
        .scan-details summary{cursor:pointer;font-weight:600;line-height:1.6;overflow-wrap:anywhere}
        .scan-note{color:var(--secondary-text-color);font-size:.72rem;margin:6px 0;overflow-wrap:anywhere}
        .scan-filters{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,105px),1fr));gap:6px;margin:10px 0}
        .scan-control{display:flex;flex-direction:column;gap:4px;min-width:0;color:var(--secondary-text-color)}
        .scan-control select{box-sizing:border-box;width:100%;min-width:0;font:inherit;color:var(--primary-text-color);background:var(--card-background-color);border:1px solid var(--divider-color);border-radius:5px;padding:5px}
        .scan-table-wrap{overflow:auto;max-height:320px}.scan-table{border-collapse:collapse;width:100%;font-size:.72rem;text-align:left}
        .scan-table th,.scan-table td{padding:7px 5px;border-bottom:1px solid var(--divider-color);vertical-align:top;white-space:nowrap}
        .scan-table th{position:sticky;top:0;background:var(--card-background-color);z-index:1}.scan-table .network-name{white-space:normal;overflow-wrap:anywhere;min-width:70px}
        .overlap{margin-top:10px}.overlap h4{font-size:.78rem;margin:0 0 4px}.overlap-legend{display:flex;flex-wrap:wrap;gap:6px 10px;font-size:.68rem;color:var(--secondary-text-color);margin:7px 0}
        .swatch{display:inline-block;width:10px;height:7px;margin-right:4px;border-radius:2px}.overlap-same{background:var(--info-color,#42a5f5)}.overlap-near{background:var(--warning-color,#ffb300)}
        .overlap-row{display:grid;grid-template-columns:25px minmax(0,1fr) 45px;align-items:center;gap:6px;font-size:.7rem;padding:3px 0;font-variant-numeric:tabular-nums}
        .overlap-current{font-weight:700;color:var(--primary-text-color)}.overlap-track{display:flex;height:8px;background:var(--divider-color);border-radius:2px;overflow:hidden}.overlap-track i{height:100%;flex:none}
        .history-panel{border:1px solid var(--divider-color);border-radius:8px;margin-top:12px;padding:8px;font-size:.78rem}
        .history-panel h4{font-size:.82rem;margin:6px 0 8px}.history-panel h4:not(:first-child){margin-top:12px}
        .history-buttons{display:flex;flex-wrap:wrap;gap:6px}.history-buttons button{font:inherit;cursor:pointer;padding:7px 10px;border:1px solid var(--divider-color);border-radius:6px;color:var(--primary-text-color);background:var(--card-background-color)}.history-buttons button[aria-pressed=true]{border-color:var(--primary-color);font-weight:600;background:var(--secondary-background-color)}.history-buttons button:disabled{opacity:.6;cursor:wait}
        .history-summary,.history-changes{display:grid;gap:5px;margin-top:10px;padding:8px;border-radius:6px;background:var(--secondary-background-color);font-size:.73rem;line-height:1.45;overflow-wrap:anywhere}
        .history-chart{overflow-x:auto}.history-chart svg{min-width:340px}
        .history-line{stroke-width:3;stroke-linecap:butt}.history-line.tx{stroke:var(--success-color,#43a047)}.history-line.rx{stroke:var(--info-color,#42a5f5)}.history-line.index{stroke:var(--primary-color,#9c6ade)}.indexkey{background:var(--primary-color,#9c6ade)}
        .diagnosis-overview{border:1px solid var(--divider-color);border-radius:12px;padding:14px;margin:0 0 16px}
        .diagnosis-counts{display:flex;flex-wrap:wrap;gap:8px 12px}.diagnosis-count{display:flex;align-items:center;gap:6px;font-size:.86rem;font-variant-numeric:tabular-nums}
        .diagnosis-pill{display:inline-block;font-size:.7rem;font-weight:650;padding:4px 8px;border:1px solid currentColor;border-radius:20px;line-height:1.35;overflow-wrap:anywhere}
        .diagnosis-pill.alert{color:var(--error-color,#b3261e)}.diagnosis-pill.watch{color:var(--warning-color,#986600)}.diagnosis-pill.clear{color:var(--success-color,#267642)}.diagnosis-pill.unknown{color:var(--secondary-text-color)}
        .diagnosis-band{display:grid;gap:6px;padding:10px;border:1px solid var(--divider-color);border-radius:8px;margin:8px 0;font-size:.78rem;line-height:1.45;overflow-wrap:anywhere}
        .diagnosis-head{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap}.diagnosis-list{padding-left:17px;margin:0}.diagnosis-list li+li{margin-top:4px}.diagnosis-note{font-size:.72rem;color:var(--secondary-text-color);line-height:1.4;overflow-wrap:anywhere}
        .mesh-diagnosis,.history-diagnosis{display:grid;gap:5px;border-top:1px solid var(--divider-color);padding:8px 0 0;margin-top:8px;font-size:.74rem;line-height:1.45;overflow-wrap:anywhere}
        .live-details,.diagnosis-report{border:1px solid var(--divider-color);border-radius:8px;padding:8px;margin-top:10px;font-size:.78rem}
        .live-details>summary,.diagnosis-report>summary{cursor:pointer;font-weight:600;line-height:1.6}
        .diagnosis-report textarea{display:block;width:100%;box-sizing:border-box;resize:vertical;min-height:110px;margin-top:8px;border:1px solid var(--divider-color);border-radius:6px;background:var(--card-background-color);color:var(--primary-text-color);padding:8px;font:inherit;line-height:1.45}
        ha-card{container-type:inline-size}
        .detailed .bands,.detailed .comparison-bands{grid-template-columns:repeat(auto-fit,minmax(min(100%,360px),1fr))}
        .history-buttons button.history-default{background:var(--secondary-background-color);border-color:var(--primary-color);font-weight:600}
        .band-head{flex-wrap:wrap}.pill{white-space:normal;overflow-wrap:anywhere}
        @container (max-width:560px){.bands,.comparison-bands,.detailed .bands,.detailed .comparison-bands{grid-template-columns:minmax(0,1fr)}.bands{padding:8px}.stats{gap:6px 12px}.router-head,.comparison,.diagnosis-overview{padding:10px}}
        @media(max-width:600px){ha-card{padding:12px}.bands,.comparison-bands,.detailed .bands,.detailed .comparison-bands{grid-template-columns:minmax(0,1fr)}.bands{padding:8px}.stats{gap:6px 12px}}
      </style>
      <ha-card class="${this._config.layout}">${this._config.title?`<div class="main-title">${this._esc(this._config.title)}</div>`:""}${content}</ha-card>`;
    for (const wrap of this.shadowRoot.querySelectorAll?.("div.scan-table-wrap[data-scan-key]") || []) {
      const position = scroll.get(wrap.dataset.scanKey);
      if (position) [wrap.scrollTop, wrap.scrollLeft] = position;
    }
    for (const wrap of this.shadowRoot.querySelectorAll?.("[data-chart-kind]")||[]) {
      const position=chartScroll.get(chartKey(wrap));
      if (position!==undefined) wrap.scrollLeft=position;
    }
    if (reportSelection) {
      const report=this.shadowRoot.querySelector?.("textarea[data-diagnosis-report]");
      if (report) {
        report.focus({preventScroll:true});
        report.setSelectionRange(Math.min(reportSelection[0],report.value.length),Math.min(reportSelection[1],report.value.length));
        report.scrollTop=reportSelection[2];
      }
    }
    if (focus?.historyKey && focus?.historyHours) {
      for (const button of this.shadowRoot.querySelectorAll?.("button[data-history-key]") || []) {
        if (button.dataset.historyKey===focus.historyKey && button.dataset.historyHours===focus.historyHours && !button.disabled) {
          button.focus({preventScroll:true}); break;
        }
      }
    }
    if (focus?.scanKey && focus?.filter) {
      for (const select of this.shadowRoot.querySelectorAll?.("select[data-scan-key]") || []) {
        if (select.dataset.scanKey === focus.scanKey && select.dataset.filter === focus.filter) {
          select.focus({preventScroll:true});
          break;
        }
      }
    }
  }
}

/* Native controls avoid depending on private HA frontend component APIs. */
class FritzboxWlanCardEditor extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({mode:"open"});
    this._raw={type:"custom:fritzbox-wlan-card"};
    this._config=normalizeWlanConfig(this._raw);
    this._hosts=[];
    this.shadowRoot.addEventListener("change",event=>this._changed(event.target));
    this.shadowRoot.addEventListener("input",event=>{
      if (event.target?.dataset?.field==="title") this._changed(event.target);
    });
    this._render();
  }

  setConfig(config) {
    const raw=config===undefined?{type:"custom:fritzbox-wlan-card"}:config && typeof config==="object"&&!Array.isArray(config)?{...config}:config;
    try {
      const normalized=normalizeWlanConfig(raw);
      if (!this._error&&JSON.stringify(raw)===JSON.stringify(this._raw)) return;
      this._config=normalized;
      this._raw=raw;
      this._error=null;
    } catch (error) {
      this._error=String(error.message||error);
    }
    this._render(false);
  }

  set hass(hass) {
    const hosts=wlanRouterHosts(hass);
    if (JSON.stringify(hosts)===JSON.stringify(this._hosts)) return;
    this._hosts=hosts;
    this._render(true);
  }

  _changed(target) {
    if (this._error||!target?.dataset) return;
    const {field,routerHost,bandKey}=target.dataset;
    let patch;
    if (field==="title") patch={title:target.value};
    else if (field==="layout"&&["compact","detailed"].includes(target.value)) patch={layout:target.value};
    else if (field==="history_hours"&&["24","168"].includes(target.value)) patch={history_hours:Number(target.value)};
    else if (CARD_SECTIONS.some(([key])=>key===field)) patch={[field]:Boolean(target.checked)};
    else if (field==="all_routers") patch={routers:target.checked?null:[...this._hosts]};
    else if (routerHost!==undefined&&this._config.routers!==null) {
      const selected=new Set(this._config.routers);
      if (target.checked) selected.add(routerHost); else selected.delete(routerHost);
      patch={routers:[...selected]};
    } else if (WLAN_BANDS.some(([key])=>key===bandKey)) {
      const selected=new Set(this._config.bands);
      if (target.checked) selected.add(bandKey); else selected.delete(bandKey);
      patch={bands:WLAN_BANDS.map(([key])=>key).filter(key=>selected.has(key))};
    }
    if (!patch) return;
    const next={...this._raw,...patch};
    if (JSON.stringify(next)===JSON.stringify(this._raw)) return;
    // Keep unrecognized HA fields such as type, visibility and grid_options.
    this._config=normalizeWlanConfig(next);
    this._raw=next;
    // Native text input stays in place while typing; the preview receives input immediately.
    if (field!=="title") this._render();
    this.dispatchEvent(new CustomEvent("config-changed",{detail:{config:next},bubbles:true,composed:true}));
  }

  _render(preserveDraft=false) {
    if (!this.shadowRoot) return;
    if (this._error) {
      this.shadowRoot.innerHTML=`<p role="alert">Kartenkonfiguration prüfen: ${escapeWlan(this._error)}. Bitte im YAML-Editor korrigieren.</p>`;
      return;
    }
    const a=this._config,esc=escapeWlan;
    const active=this.shadowRoot.activeElement;
    const focused=active?.dataset;
    const draftTitle=preserveDraft&&focused?.field==="title"&&active.value!==a.title?active.value:null;
    const selection=focused?.field==="title"?[active.selectionStart,active.selectionEnd]:null;
    const checkbox=(data,label,checked,disabled=false)=>`<label class="check"><input type="checkbox" ${data}${checked?" checked":""}${disabled?" disabled":""}><span>${esc(label)}</span></label>`;
    const available=new Set(this._hosts);
    const routerOptions=[...new Set([...this._hosts,...(a.routers||[])])].sort((x,y)=>x.localeCompare(y,undefined,{numeric:true}));
    this.shadowRoot.innerHTML=`<style>
      :host{display:block;color:var(--primary-text-color);font-family:var(--paper-font-body1_-_font-family,Roboto,Arial,sans-serif);font-size:.9rem}
      .editor{display:grid;gap:14px;min-width:0;padding:4px 0}
      fieldset{margin:0;min-width:0;box-sizing:border-box;border:1px solid var(--divider-color,#aaa);border-radius:8px;padding:12px;display:grid;gap:8px}
      legend{font-weight:600;padding:0 6px}.control{display:grid;gap:5px;font-weight:500;min-width:0}
      input[type=text],select{width:100%;min-width:0;box-sizing:border-box;border:1px solid var(--divider-color,#aaa);background:var(--card-background-color,#fff);color:var(--primary-text-color,#202124);border-radius:6px;padding:9px;font:inherit}
      .check{display:flex;align-items:flex-start;gap:8px;line-height:1.45;overflow-wrap:anywhere;cursor:pointer;min-height:26px}
      .check input{accent-color:var(--primary-color,#0876bd);margin:3px 0 0;width:17px;height:17px;flex:none}
      .check:has(input:disabled){opacity:.65;cursor:default}
      .choices{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr));gap:7px 10px}
      .note{font-size:.78rem;color:var(--secondary-text-color);line-height:1.45;margin:0}
      .notice{font-size:.8rem;color:var(--warning-color,#986600);margin:0}
      input:focus-visible,select:focus-visible{outline:2px solid var(--primary-color,#0876bd);outline-offset:2px}
    </style>
    <div class="editor">
      <fieldset><legend>Darstellung</legend>
        <label class="control">Kartentitel<input type="text" data-field="title" value="${esc(draftTitle??a.title)}"></label>
        <label class="control">Ansicht<select data-field="layout">
          <option value="compact"${a.layout==="compact"?" selected":""}>Kompakt · Live-Details eingeklappt</option>
          <option value="detailed"${a.layout==="detailed"?" selected":""}>Ausführlich · Live-Details geöffnet</option>
        </select></label>
      </fieldset>
      <fieldset><legend>Router und Mesh-Geräte</legend>
        ${checkbox('data-field="all_routers"',"Alle Router automatisch anzeigen",a.routers===null)}
        <div class="choices">${routerOptions.map(host=>checkbox(`data-router-host="${esc(host)}"`,host+(available.has(host)?"":" (derzeit nicht gefunden)"),a.routers===null||a.routers.includes(host),a.routers===null)).join("")}</div>
        ${routerOptions.length?"":'<p class="note">Noch keine Router entdeckt. Die Auswahl erscheint, sobald die Integration Daten liefert.</p>'}
        ${a.routers!==null&&!a.routers.length?'<p class="notice">Keine Router ausgewählt; die Karte zeigt keine Daten.</p>':""}
      </fieldset>
      <fieldset><legend>Frequenzbänder</legend><div class="choices">
        ${WLAN_BANDS.map(([key,label])=>checkbox(`data-band-key="${key}"`,label,a.bands.includes(key))).join("")}</div>
        ${a.bands.length?"":'<p class="notice">Keine Frequenzbänder ausgewählt.</p>'}
      </fieldset>
      <fieldset><legend>Sichtbare Bereiche</legend><div class="choices">
        ${CARD_SECTIONS.map(([key,label])=>checkbox(`data-field="${key}"`,label,a[key])).join("")}</div>
      </fieldset>
      <fieldset><legend>Verlaufsdiagramme</legend><label class="control">Standardzeitraum
        <select data-field="history_hours"${a.show_history?"":" disabled"}>
          <option value="24"${a.history_hours===24?" selected":""}>24 Stunden</option>
          <option value="168"${a.history_hours===168?" selected":""}>7 Tage</option>
        </select></label>
        <p class="note">Verläufe werden erst durch Auswahl eines Zeitraums in der Karte abgerufen.</p>
      </fieldset>
    </div>`;
    // Keep typing/keyboard focus during router discovery and HA config echoes.
    if (focused && (focused.field||focused.routerHost!==undefined||focused.bandKey)) {
      for (const control of this.shadowRoot.querySelectorAll("input,select")) {
        const d=control.dataset;
        if (d.field===focused.field&&d.routerHost===focused.routerHost&&d.bandKey===focused.bandKey&&!control.disabled) {
          control.focus({preventScroll:true});
          if (selection&&control.setSelectionRange) control.setSelectionRange(...selection);
          break;
        }
      }
    }
  }
}

if (!customElements.get("fritzbox-wlan-card-editor")) customElements.define("fritzbox-wlan-card-editor",FritzboxWlanCardEditor);
if (!customElements.get("fritzbox-wlan-card")) customElements.define("fritzbox-wlan-card", FritzboxWlanCard);
window.customCards = window.customCards || [];
if (!window.customCards.some(card => card.type === "fritzbox-wlan-card")) {
  window.customCards.push({ type: "fritzbox-wlan-card", name: "FRITZ!Box WLAN-Kanalbelegung", description: "Konfigurierbare WLAN-Kanaldiagramme und Diagnose für FRITZ!Box und Mesh", preview: true, documentationURL: "https://github.com/mksp1996/FRITZ-Box-WLAN-Kanalbelegung#eigene-lovelace-karte" });
}
console.info(`%c FRITZ!Box WLAN Card %c ${CARD_VERSION} `, "color:white;background:#0876bd;font-weight:bold", "color:#0876bd;background:white;font-weight:bold");
