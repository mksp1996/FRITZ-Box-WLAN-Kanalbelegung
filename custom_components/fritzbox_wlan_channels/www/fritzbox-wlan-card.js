/* FRITZ!Box WLAN custom Lovelace card - no third-party frontend dependencies. */
const CARD_VERSION = "0.8.0";

class FritzboxWlanCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._hass = null;
    this._config = { title: "FRITZ!Box WLAN-Kanalbelegung" };
  }

  setConfig(config) {
    this._config = { title: "FRITZ!Box WLAN-Kanalbelegung", ...config };
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    this._render();
  }

  getCardSize() { return 7; }

  static getStubConfig() { return { title: "FRITZ!Box WLAN-Kanalbelegung" }; }

  _discoverRouters() {
    if (!this._hass?.states) return [];
    const bands = { "2,4 GHz": "24ghz", "5 GHz": "5ghz", "6 GHz": "6ghz" };
    const routers = new Map();
    for (const [entityId, state] of Object.entries(this._hass.states)) {
      const a = state.attributes || {};
      if (!a.router_host || !a.frequency_band) continue;
      const bandKey = bands[a.frequency_band];
      if (!bandKey) continue;
      const host = String(a.router_host).replace(/^https?:\/\//, "").replace(/\/$/, "");
      if (!routers.has(host)) routers.set(host, { host, name: host, bands: {} });
      const router = routers.get(host);
      router.name = a.friendly_name || router.name;
      if (Array.isArray(a.channels)) router.bands[bandKey] = { entityId, state, attributes: a };
      if (Array.isArray(a.airtime_samples)) router.bands[bandKey] = { ...(router.bands[bandKey] || {}), airtime: { entityId, state, attributes: a } };
    }
    return [...routers.values()].sort((a, b) => a.host.localeCompare(b.host, undefined, { numeric: true }));
  }

  _esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  _chart(band, bandLabel) {
    if (!band) return `<div class="empty">Für dieses Frequenzband liegen keine Daten vor.</div>`;
    const a = band.attributes || {};
    const channelRows = (a.channels || []).map(c => ({
      channel: Number(c.value), count: Number(c.envApCount ?? 0),
      current: c.usedChannel === true || Number(c.value) === Number(a.current_channel ?? band.state.state),
      blocked: c.blocked === true, interference: c.interference === true,
      width: c.channelwidth
    })).filter(c => Number.isFinite(c.channel)).sort((x, y) => x.channel - y.channel);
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
    return `<div class="chart-wrap"><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${bandLabel} Kanalbelegung">${grid}${bars}</svg></div>
      <div class="stats"><span>Aktueller Kanal <b>${this._esc(current ?? "–")}</b></span><span>Kanalbreite <b>${this._esc(widthMHz ? `${widthMHz} MHz` : "–")}</b></span><span>Fremdnetze <b>${this._esc(foreign ?? "–")}</b></span></div>`;
  }

  _airtimeChart(band) {
    const samples = band?.airtime?.attributes?.airtime_samples || [];
    if (!samples.length) return `<div class="empty">Keine AVM-Airtime-Messwerte verfügbar.</div>`;
    const w=620,h=150,l=38,r=12,t=10,b=25,pw=w-l-r,ph=h-t-b;
    const x=i=>l+(samples.length<2?0:i/(samples.length-1))*pw;
    const y=v=>t+ph-(Math.max(0,Math.min(100,Number(v)||0))/100)*ph;
    const path=key=>samples.map((v,i)=>`${i?'L':'M'} ${x(i).toFixed(1)} ${y(v[key]).toFixed(1)}`).join(' ');
    const grid=[0,25,50,75,100].map(v=>`<line x1="${l}" y1="${y(v)}" x2="${w-r}" y2="${y(v)}" class="grid"/><text x="${l-7}" y="${y(v)+4}" class="tick" text-anchor="end">${v}%</text>`).join('');
    const last=samples[samples.length-1];
    return `<div class="airtime-title">Funkauslastung (AVM-Messwerte)</div><div class="chart-wrap"><svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Zeitverlauf der Funkauslastung">${grid}<path d="${path('tx_percent')}" class="line tx"/><path d="${path('rx_percent')}" class="line rx"/></svg></div><div class="legend"><span><i class="key txkey"></i>FRITZ!Box gesendet: ${Number(last.tx_percent).toFixed(1)}%</span><span><i class="key rxkey"></i>Empfangen / Fremdsignale: ${Number(last.rx_percent).toFixed(1)}%</span></div><div class="stats"><span>Gesamt <b>${Number(last.total_percent).toFixed(1)}%</b></span><span>${samples.length} Messpunkte</span></div>`;
  }

  _render() {
    if (!this.shadowRoot || !this._hass) return;
    const routers = this._discoverRouters();
    const labels = [["24ghz", "2,4 GHz"], ["5ghz", "5 GHz"], ["6ghz", "6 GHz"]];
    const comparison = routers.length ? `
      <section class="comparison">
        <div class="comparison-title">Frequenzband-Vergleich über alle Mesh-Geräte</div>
        <div class="comparison-bands">${labels.map(([key, label]) => {
          const rows = routers.map(router => {
            const band = router.bands[key];
            if (!band) return `<div class="compare-row unavailable"><span class="compare-router">${this._esc(router.host)}</span><span>Keine Daten</span></div>`;
            const a = band.attributes || {};
            const current = a.current_channel ?? band.state?.state ?? "–";
            const width = a.channel_width_mhz ? `${a.channel_width_mhz} MHz` : "–";
            const samples = band.airtime?.attributes?.airtime_samples || [];
            const latest = samples.length ? `${Number(samples[samples.length - 1].total_percent).toFixed(1)}%` : "–";
            const foreign = a.foreign_network_count ?? "–";
            return `<div class="compare-row"><span class="compare-router">${this._esc(router.host)}</span><span>Kanal <b>${this._esc(current)}</b></span><span><b>${this._esc(width)}</b></span><span>Funk <b>${this._esc(latest)}</b></span><span>Fremd <b>${this._esc(foreign)}</b></span></div>`;
          }).join("");
          return `<article class="compare-band"><h3>${label}</h3>${rows}</article>`;
        }).join("")}</div>
      </section>` : "";

    const content = routers.length ? comparison + routers.map(router => `
      <section class="router">
        <div class="router-head"><div><div class="router-title">${this._esc(router.host)}</div><div class="sub">FRITZ!Box / Mesh-Knoten · ${Object.values(router.bands).some(band => band?.attributes?.connection_ok === false) ? "Verbindung gestört" : "Letzter Abruf erfolgreich"}</div></div><span class="dot ${Object.values(router.bands).some(band => band?.attributes?.connection_ok === false) ? "error" : ""}"></span></div>
        <div class="bands">${labels.map(([key, label]) => {
          const band = router.bands[key];
          return `<article class="band"><div class="band-head"><h3>${label}</h3>${band ? `<span class="pill">${this._esc(band.attributes.channel_width_mhz ? `${band.attributes.channel_width_mhz} MHz` : "Band erkannt")}</span>` : `<span class="pill muted">Nicht verfügbar</span>`}</div>${this._chart(band, label)}${this._airtimeChart(band)}</article>`;
        }).join("")}</div>
      </section>`).join("") : `<div class="empty global">Noch keine FRITZ!Box-Kanaldaten gefunden. Prüfe, ob die Integration geladen ist und die Kanal-Sensoren Attribute wie <code>router_host</code> und <code>channels</code> besitzen.</div>`;

    this.shadowRoot.innerHTML = `
      <style>
        :host{display:block;width:100%;max-width:none;min-width:0;grid-column:1 / -1;color:var(--primary-text-color);font-family:var(--paper-font-body1_-_font-family,Roboto,"Arial",sans-serif)}
        ha-card{display:block;width:100%;max-width:none;box-sizing:border-box;padding:16px;background:var(--ha-card-background,var(--card-background-color));border-radius:var(--ha-card-border-radius,12px);overflow:hidden}
        .main-title{font-size:1.25rem;font-weight:600;margin:2px 0 16px}
        .comparison{border:1px solid var(--divider-color);border-radius:12px;margin:0 0 16px;padding:14px}.comparison-title{font-size:1rem;font-weight:650;margin:0 0 12px}.comparison-bands{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.compare-band{min-width:0;border:1px solid var(--divider-color);border-radius:9px;padding:10px}.compare-band h3{font-size:.95rem;margin:0 0 8px}.compare-row{display:flex;flex-wrap:wrap;align-items:center;gap:5px 10px;padding:8px 0;border-top:1px solid var(--divider-color);font-size:.74rem;color:var(--secondary-text-color)}.compare-router{font-weight:600;color:var(--primary-text-color);width:100%;overflow-wrap:anywhere}.compare-row b{color:var(--primary-text-color)}.compare-row.unavailable{opacity:.65}
        .router{border:1px solid var(--divider-color);border-radius:12px;margin:0 0 16px;overflow:hidden}
        .router-head{display:flex;align-items:center;justify-content:space-between;padding:14px 16px;background:var(--secondary-background-color)}
        .router-title{font-size:1.05rem;font-weight:600}.sub{font-size:.82rem;color:var(--secondary-text-color);margin-top:3px}
        .dot{width:9px;height:9px;border-radius:50%;background:var(--success-color,#43a047)}.dot.error{background:var(--error-color,#db4437)}
        .bands{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;padding:12px}
        .band{min-width:0;border:1px solid var(--divider-color);border-radius:10px;padding:12px}
        .band-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px}
        h3{font-size:1rem;margin:0;font-weight:600}.pill{font-size:.72rem;padding:4px 8px;border-radius:999px;background:var(--label-badge-background-color,var(--secondary-background-color));white-space:nowrap}.pill.muted{color:var(--secondary-text-color)}
        .chart-wrap{width:100%;overflow:hidden}.chart-wrap svg{display:block;width:100%;height:auto;max-height:220px}
        .grid{stroke:var(--divider-color);stroke-width:1}.tick{font-size:11px;fill:var(--secondary-text-color)}.value{font-size:10px;fill:var(--primary-text-color)}
        .bar{fill:var(--info-color,#42a5f5)}.bar.current{fill:var(--success-color,#66bb6a)}.bar.interference{fill:var(--warning-color,#ffb300)}.bar.blocked{fill:var(--disabled-text-color,#999)}
        .airtime-title{font-size:.82rem;font-weight:600;margin:16px 0 4px}.line{fill:none;stroke-width:2.5;stroke-linecap:round;stroke-linejoin:round}.line.tx{stroke:var(--success-color,#43a047)}.line.rx{stroke:var(--info-color,#42a5f5)}.legend{display:flex;flex-wrap:wrap;gap:8px 14px;font-size:.75rem;color:var(--secondary-text-color)}.key{display:inline-block;width:10px;height:3px;vertical-align:middle;margin-right:5px}.txkey{background:var(--success-color,#43a047)}.rxkey{background:var(--info-color,#42a5f5)}
        .stats{display:flex;flex-wrap:wrap;gap:8px 16px;padding-top:6px;font-size:.78rem;color:var(--secondary-text-color)}.stats b{color:var(--primary-text-color);margin-left:3px}
        .empty{padding:20px 8px;text-align:center;color:var(--secondary-text-color);font-size:.85rem}.global{padding:28px 12px}
        @media(max-width:900px){.bands,.comparison-bands{grid-template-columns:repeat(2,minmax(0,1fr))}}
        @media(max-width:600px){ha-card{padding:12px}.bands,.comparison-bands{grid-template-columns:1fr}.bands{padding:8px}.stats{gap:6px 12px}}
      </style>
      <ha-card><div class="main-title">${this._esc(this._config.title)}</div>${content}</ha-card>`;
  }
}

if (!customElements.get("fritzbox-wlan-card")) customElements.define("fritzbox-wlan-card", FritzboxWlanCard);
window.customCards = window.customCards || [];
if (!window.customCards.some(card => card.type === "fritzbox-wlan-card")) {
  window.customCards.push({ type: "fritzbox-wlan-card", name: "FRITZ!Box WLAN-Kanalbelegung", description: "Eigene WLAN-Kanaldiagramme für alle FRITZ!Box Mesh-Knoten", preview: true });
}
console.info(`%c FRITZ!Box WLAN Card %c ${CARD_VERSION} `, "color:white;background:#0876bd;font-weight:bold", "color:#0876bd;background:white;font-weight:bold");
