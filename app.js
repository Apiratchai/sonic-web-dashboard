/**
 * SONiC Dashboard v2 — app.js
 * Full dynamic rendering + clickable port detail drawer.
 * Auto-refreshes every 10 seconds.
 */

const API = '';

function getAPI() {
  const ip = document.getElementById("target-ip").value;
  return API + "?ip=" + encodeURIComponent(ip);
}
const REFRESH_INTERVAL = 10;

let countdown = REFRESH_INTERVAL;
let countdownTimer = null;

// Cache for port data (used by drawer)
let _portsCache = [];

/* ═══════════════════════════════════╗
   NAVIGATION                        ║
╚══════════════════════════════════ */
function showSection(id, el) {
  document.querySelectorAll('.section').forEach(s => s.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  document.getElementById(`sec-${id}`).classList.add('active');
  if (el) el.classList.add('active');
}

function switchTab(section, tab, btn) {
  const prefix = `${section}-tab-`;
  document.querySelectorAll(`[id^="${prefix}"]`).forEach(el => el.classList.remove('active'));
  document.getElementById(`${prefix}${tab}`).classList.add('active');
  btn.closest('.tab-bar').querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
}

/* ═══════════════════════════════════╗
   HELPERS                           ║
╚══════════════════════════════════ */
async function apiFetch(path) {
  try {
    const targetIp = document.getElementById("target-ip").value;
    const sym = path.includes("?") ? "&" : "?";
    const res = await fetch(`${API}${path}${sym}ip=${encodeURIComponent(targetIp)}`);
    if (!res.ok) return null;
    return await res.json();
  } catch { return null; }
}

function statusBadge(status) {
  const s = (status || 'unknown').toLowerCase();
  if (s === 'up' || s === 'enabled')
    return `<span class="badge-up"><span class="badge-dot"></span>${s.toUpperCase()}</span>`;
  if (s === 'down' || s === 'disabled')
    return `<span class="badge-down"><span class="badge-dot"></span>${s.toUpperCase()}</span>`;
  return `<span class="badge-unknown"><span class="badge-dot"></span>${s.toUpperCase()}</span>`;
}

function featureBadge(state) {
  const s = (state || '').toLowerCase();
  if (s === 'enabled') return `<span class="badge-enabled">Enabled</span>`;
  if (s === 'disabled') return `<span class="badge-disabled">Disabled</span>`;
  return `<span class="badge-unknown">${state || '—'}</span>`;
}

function fmtBytes(n) {
  const v = parseInt(n) || 0;
  if (v === 0) return '—';
  const u = ['B','KB','MB','GB','TB'];
  let i = 0, x = v;
  while (x >= 1024 && i < u.length - 1) { x /= 1024; i++; }
  return `${x.toFixed(1)} ${u[i]}`;
}

function fmtNum(n) {
  const v = parseInt(n) || 0;
  return v === 0 ? '—' : v.toLocaleString();
}

function fmtSpeed(s) {
  if (!s) return '—';
  const n = parseInt(s);
  if (isNaN(n)) return s;
  if (n >= 1000) return `${n/1000}G`;
  return `${n}M`;
}

function emptyRow(colspan, msg = 'No data') {
  return `<tr><td colspan="${colspan}">
    <div class="empty-state">
      <svg width="28" height="28" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4"/></svg>
      <p>${msg}</p>
    </div>
  </td></tr>`;
}

function kvItem(key, val) {
  return `<div class="kv-item">
    <span class="kv-key">${key}</span>
    <span class="kv-val">${val || '—'}</span>
  </div>`;
}

/* ═══════════════════════════════════╗
   DETAIL DRAWER                     ║
╚══════════════════════════════════ */
function openDrawer(title, subtitle, tabsHtml, bodyHtml) {
  document.getElementById('drawer-title').textContent = title;
  document.getElementById('drawer-subtitle').textContent = subtitle;
  document.getElementById('drawer-tabs-row').innerHTML = tabsHtml;
  document.getElementById('drawer-body').innerHTML = bodyHtml;
  document.getElementById('detail-drawer').classList.add('open');
  document.getElementById('drawer-overlay').classList.add('open');
}

function closeDrawer() {
  document.getElementById('detail-drawer').classList.remove('open');
  document.getElementById('drawer-overlay').classList.remove('open');
}

function drawerTab(id, label, active = false) {
  return `<button class="drawer-tab ${active ? 'active' : ''}" onclick="switchDrawerTab('${id}',this)">${label}</button>`;
}

function switchDrawerTab(id, btn) {
  document.querySelectorAll('.drawer-tab-content').forEach(el => el.classList.remove('active'));
  document.querySelectorAll('.drawer-tab').forEach(b => b.classList.remove('active'));
  document.getElementById(`dtab-${id}`).classList.add('active');
  btn.classList.add('active');
}

async function openPortDrawer(portName) {
  // Show loading immediately
  document.getElementById('drawer-title').textContent = portName;
  document.getElementById('drawer-subtitle').textContent = 'Loading…';
  document.getElementById('drawer-tabs-row').innerHTML = '';
  document.getElementById('drawer-body').innerHTML = '<div class="spinner"></div>';
  document.getElementById('detail-drawer').classList.add('open');
  document.getElementById('drawer-overlay').classList.add('open');

  const d = await apiFetch(`/api/ports/${encodeURIComponent(portName)}`);
  if (!d || d.error) {
    document.getElementById('drawer-body').innerHTML = `<div class="empty-state"><p>Could not fetch port detail</p></div>`;
    return;
  }

  const alias = d.alias || portName;
  document.getElementById('drawer-subtitle').textContent = `${alias} · ${fmtSpeed(d.speed)} · ${(d.oper_status||'').toUpperCase()}`;

  // ── Tabs ──────────────────────────────────────────────────────────
  document.getElementById('drawer-tabs-row').innerHTML =
    drawerTab('info',   'Overview', true) +
    drawerTab('cntrs',  'Counters') +
    drawerTab('queues', 'Queues') +
    drawerTab('lldp',   'LLDP') +
    drawerTab('sfp',    'Transceiver');

  // ── Tab: Overview (config + state) ────────────────────────────────
  const infoFields = [
    ['Name',           d.name],
    ['Alias',          d.alias],
    ['Description',    d.description],
    ['Admin Status',   d.admin_status],
    ['Oper Status',    d.oper_status],
    ['Speed',          fmtSpeed(d.speed)],
    ['MTU',            d.mtu],
    ['Autoneg',        d.autoneg],
    ['FEC',            d.fec],
    ['PFC Async',      d.pfc_asym],
    ['Supported Speeds', d.supported_speeds],
    ['Error Status',   d.error_status],
    ['Index',          d.index],
    ['Lanes',          d.lanes],
    ['MAC Address',    d.mac],
  ].filter(([,v]) => v != null && v !== '');

  const counters = d.counters || {};
  const cntrs_overview = [
    ['RX Bytes', fmtBytes(counters.rx_bytes), 'cyan'],
    ['TX Bytes', fmtBytes(counters.tx_bytes), 'cyan'],
    ['RX Packets', fmtNum(counters.rx_packets), ''],
    ['TX Packets', fmtNum(counters.tx_packets), ''],
    ['RX Errors',  fmtNum(counters.rx_errors),  'red'],
    ['TX Errors',  fmtNum(counters.tx_errors),  'red'],
    ['RX Drops',   fmtNum(counters.rx_drops),   'yellow'],
    ['TX Drops',   fmtNum(counters.tx_drops),   'yellow'],
  ];

  const infoTab = `
  <div class="drawer-tab-content active" id="dtab-info">
    <div class="drawer-section">
      <div class="drawer-section-title">Configuration &amp; State</div>
      <div class="drawer-kv">${infoFields.map(([k,v]) => kvItem(k,v)).join('')}</div>
    </div>
    <div class="drawer-section">
      <div class="drawer-section-title">Traffic Summary</div>
      <div class="counter-grid">${cntrs_overview.map(([l,v,c]) =>
        `<div class="counter-item">
          <div class="counter-item-label">${l}</div>
          <div class="counter-item-value ${c}">${v}</div>
        </div>`).join('')}</div>
    </div>
    ${d.qos_map && Object.keys(d.qos_map).length ? `
    <div class="drawer-section">
      <div class="drawer-section-title">QoS Map</div>
      <div class="drawer-kv">${Object.entries(d.qos_map).map(([k,v]) => kvItem(k,v)).join('')}</div>
    </div>` : ''}
  </div>`;

  // ── Tab: Full counters ────────────────────────────────────────────
  const allCounters = [
    ['rx_bytes',          'RX Bytes',          fmtBytes, 'cyan'],
    ['tx_bytes',          'TX Bytes',          fmtBytes, 'cyan'],
    ['rx_packets',        'RX Unicast Pkts',   fmtNum, ''],
    ['tx_packets',        'TX Unicast Pkts',   fmtNum, ''],
    ['rx_multicast',      'RX Multicast Pkts', fmtNum, ''],
    ['tx_multicast',      'TX Multicast Pkts', fmtNum, ''],
    ['rx_broadcast',      'RX Broadcast Pkts', fmtNum, ''],
    ['tx_broadcast',      'TX Broadcast Pkts', fmtNum, ''],
    ['rx_errors',         'RX Errors',         fmtNum, 'red'],
    ['tx_errors',         'TX Errors',         fmtNum, 'red'],
    ['rx_drops',          'RX Drops',          fmtNum, 'yellow'],
    ['tx_drops',          'TX Drops',          fmtNum, 'yellow'],
    ['rx_non_ucast',      'RX Non-Unicast',    fmtNum, ''],
    ['tx_non_ucast',      'TX Non-Unicast',    fmtNum, ''],
    ['rx_unknown_protos', 'RX Unknown Proto',  fmtNum, 'yellow'],
    ['rx_pause',          'RX Pause',          fmtNum, ''],
    ['tx_pause',          'TX Pause',          fmtNum, ''],
  ];

  const cntrsTab = `
  <div class="drawer-tab-content" id="dtab-cntrs">
    <div class="drawer-section">
      <div class="drawer-section-title">All Port Counters</div>
      <div class="counter-grid">${allCounters.map(([key,label,fmt,cls]) =>
        `<div class="counter-item">
          <div class="counter-item-label">${label}</div>
          <div class="counter-item-value ${cls}">${fmt(counters[key] || '0')}</div>
        </div>`).join('')}</div>
    </div>
  </div>`;

  // ── Tab: Queue counters ───────────────────────────────────────────
  const qs = d.queues || [];
  const queuesTab = `
  <div class="drawer-tab-content" id="dtab-queues">
    <div class="drawer-section">
      <div class="drawer-section-title">Per-Queue Counters (${qs.length} queues)</div>
      ${qs.length ? `
      <table class="drawer-mini-table">
        <thead><tr><th>Queue</th><th>TX Pkts</th><th>TX Bytes</th><th>Dropped Pkts</th><th>WRED Drops</th></tr></thead>
        <tbody>${qs.map(q => `<tr>
          <td>Q${q.queue}</td>
          <td>${fmtNum(q.tx_packets)}</td>
          <td>${fmtBytes(q.tx_bytes)}</td>
          <td style="color:${parseInt(q.dropped_packets)>0?'var(--yellow)':'inherit'}">${fmtNum(q.dropped_packets)}</td>
          <td style="color:${parseInt(q.wred_dropped)>0?'var(--red)':'inherit'}">${fmtNum(q.wred_dropped)}</td>
        </tr>`).join('')}</tbody>
      </table>` : '<div class="empty-state"><p>No queue data</p></div>'}
    </div>
  </div>`;

  // ── Tab: LLDP ────────────────────────────────────────────────────
  const ln = d.lldp_neighbor;
  const lldpTab = `
  <div class="drawer-tab-content" id="dtab-lldp">
    <div class="drawer-section">
      <div class="drawer-section-title">LLDP Neighbor</div>
      ${ln ? `<div class="drawer-kv">${Object.entries(ln).map(([k,v]) => kvItem(k,v)).join('')}</div>`
           : '<div class="empty-state"><p>No LLDP neighbor on this port</p></div>'}
    </div>
  </div>`;

  // ── Tab: Transceiver ─────────────────────────────────────────────
  const sfp = d.transceiver;
  const sfpFields = sfp ? [
    ['Type',            sfp.type],
    ['Vendor',          sfp.vendor_name || sfp.vendor],
    ['Model',           sfp.model_number || sfp.model],
    ['Serial',          sfp.serial_number || sfp.serial],
    ['Revision',        sfp.hardware_rev || sfp.rev],
    ['Form Factor',     sfp.form_factor],
    ['Cable Type',      sfp.cable_type],
    ['Nominal BR',      sfp.nominal_bit_rate],
    ['Encoding',        sfp.encoding],
    ['Connector',       sfp.connector],
  ].filter(([,v]) => v) : [];

  const sfpTab = `
  <div class="drawer-tab-content" id="dtab-sfp">
    <div class="drawer-section">
      <div class="drawer-section-title">Transceiver / SFP Info</div>
      ${sfpFields.length ? `<div class="drawer-kv">${sfpFields.map(([k,v]) => kvItem(k,v)).join('')}</div>`
                         : '<div class="empty-state"><p>No transceiver data in STATE_DB</p></div>'}
    </div>
  </div>`;

  document.getElementById('drawer-body').innerHTML = infoTab + cntrsTab + queuesTab + lldpTab + sfpTab;
}

/* ═══════════════════════════════════╗
   SECTION RENDERERS                 ║
╚══════════════════════════════════ */

function renderHealth(data) {
  const badge  = document.getElementById('connection-badge');
  const text   = document.getElementById('conn-text');
  const banner = document.getElementById('offline-banner');
  if (data && data.connected) {
    badge.className = 'connected';
    text.textContent = `Connected  ${document.getElementById("target-ip").value}`;
    banner.classList.remove('visible');
    document.body.classList.remove('has-banner');
  } else {
    badge.className = 'disconnected';
    text.textContent = 'Offline';
    banner.classList.add('visible');
    document.body.classList.add('has-banner');
  }
}

function renderSystem(data) {
  const el = document.getElementById('system-kv');
  if (!data || data.error) { el.innerHTML = '<p style="color:var(--text-muted);padding:1rem">No data</p>'; return; }
  el.innerHTML = Object.entries(data)
    .map(([k, v]) => kvItem(k, v)).join('');
}

function renderCrm(data) {
  const el = document.getElementById('crm-bars');
  if (!data || data.error) { 
    if(el) el.innerHTML = '<p style="color:var(--text-muted)">No CRM data</p>'; 
    return; 
  }
  
  const parseNum = str => parseInt(str || '0', 10);
  const items = [];
  
  for (const [k, v] of Object.entries(data)) {
    if (k.endsWith('_available')) {
      const base = k.replace('_available', '');
      const available = parseNum(v);
      const used = parseNum(data[`${base}_used`]);
      const total = used + available;
      if (total > 0) items.push({ 
        name: base.replace('crm_stats_', '').replace(/_/g, ' ').toUpperCase(), 
        used, 
        total 
      });
    }
  }
  
  if (items.length === 0) { 
    if(el) el.innerHTML = '<p style="color:var(--text-muted)">No CRM data</p>'; 
    return; 
  }
  
  if(el) {
    el.innerHTML = items.map(i => {
      const pctNum = (i.total === 0) ? 0 : ((i.used / i.total) * 100);
      const pct = pctNum.toFixed(1);
      
      // Determine color based on usage percent
      let colorClass = 'safe';
      
      if (pctNum > 90) {
        colorClass = 'danger';
      } else if (pctNum > 75) {
        colorClass = 'warning';
      } else if (pctNum > 50) {
        colorClass = 'primary';
      }
      
      let fillBg = '';
      let shadowGlow = '';
      
      if (colorClass === 'safe') {
        fillBg = 'var(--green)';
        shadowGlow = '0 0 10px rgba(34,197,94,0.4)';
      } else if (colorClass === 'warning') {
        fillBg = 'var(--yellow)';
        shadowGlow = '0 0 10px rgba(245,158,11,0.4)';
      } else if (colorClass === 'danger') {
        fillBg = 'var(--red)';
        shadowGlow = '0 0 10px rgba(239,68,68,0.4)';
      } else {
        fillBg = 'var(--accent)';
        shadowGlow = '0 0 10px rgba(59,130,246,0.4)';
      }
      
      return `
        <div style="padding: 1rem; background: var(--bg-card); border-radius: 8px; border: 1px solid var(--border); box-shadow: 0 2px 8px rgba(0,0,0,0.2);">
          <div style="display:flex; justify-content:space-between; margin-bottom:0.75rem; align-items:center;">
            <div style="display:flex; align-items:center; gap: 0.5rem;">
              <div style="width: 8px; height: 8px; border-radius: 50%; background: ${fillBg}; box-shadow: ${shadowGlow}"></div>
              <span style="font-weight:600; font-size: 0.95rem; color: var(--text-primary); letter-spacing: 0.5px;">${i.name}</span>
            </div>
            <div style="text-align: right;">
              <span style="font-size: 1.1rem; font-weight: 700; color: var(--text-primary)">${pct}%</span>
              <div style="color:var(--text-secondary); font-size:0.75rem; margin-top:2px;">${i.used.toLocaleString()} / ${i.total.toLocaleString()}</div>
            </div>
          </div>
          <div style="height: 10px; background: rgba(0,0,0,0.5); border-radius: 5px; overflow: hidden; position: relative;">
            <div style="height: 100%; width: ${pct}%; background: ${fillBg}; transition: width 1s cubic-bezier(0.4, 0, 0.2, 1); border-radius: 5px; box-shadow: inset 0 0 5px rgba(255,255,255,0.2);"></div>
          </div>
        </div>
      `;
    }).join('');
  }
}

function renderPorts(data) {
  if (!Array.isArray(data)) return;
  _portsCache = data;
  document.getElementById('ports-count').textContent = `${data.length} ports`;
  document.getElementById('badge-ports').textContent = data.length;

  document.getElementById('ports-tbody').innerHTML = data.map(p => `
    <tr class="clickable" onclick="openPortDrawer('${p.name}')">
      <td>${p.name}</td>
      <td>${p.alias || '—'}</td>
      <td style="color:var(--text-muted);max-width:160px;overflow:hidden;text-overflow:ellipsis">${p.description || ''}</td>
      <td>${statusBadge(p.admin_status)}</td>
      <td>${statusBadge(p.oper_status)}</td>
      <td>${fmtSpeed(p.speed)}</td>
      <td>${p.mtu || '—'}</td>
      <td>${p.autoneg || '—'}</td>
      <td>${p.fec || '—'}</td>
    </tr>`).join('') || emptyRow(9);

  document.getElementById('counters-tbody').innerHTML = data.map(p => {
    const c = p.counters || {};
    return `<tr class="clickable" onclick="openPortDrawer('${p.name}')">
      <td>${p.name}</td>
      <td>${fmtBytes(c.rx_bytes)}</td>
      <td>${fmtBytes(c.tx_bytes)}</td>
      <td>${fmtNum(c.rx_packets)}</td>
      <td>${fmtNum(c.tx_packets)}</td>
      <td style="color:${parseInt(c.rx_errors)>0?'var(--red)':'inherit'}">${fmtNum(c.rx_errors)}</td>
      <td style="color:${parseInt(c.tx_errors)>0?'var(--red)':'inherit'}">${fmtNum(c.tx_errors)}</td>
      <td style="color:${parseInt(c.rx_drops)>0?'var(--yellow)':'inherit'}">${fmtNum(c.rx_drops)}</td>
      <td style="color:${parseInt(c.tx_drops)>0?'var(--yellow)':'inherit'}">${fmtNum(c.tx_drops)}</td>
      <td>${fmtNum(c.rx_pause)}</td>
      <td>${fmtNum(c.tx_pause)}</td>
    </tr>`;
  }).join('') || emptyRow(11);

  renderPortTiles(data);
  renderOverviewStats(data);
}

function renderPortTiles(ports) {
  document.getElementById('port-map-count').textContent = `${ports.length} ports`;
  document.getElementById('port-tiles').innerHTML = ports.map(p => {
    const status = (p.oper_status || 'unknown').toLowerCase();
    const cls = status === 'up' ? 'up' : status === 'down' ? 'down' : 'unknown';
    const short = (p.alias || p.name || '').replace('Ethernet', 'Eth');
    return `<div class="port-tile ${cls}" onclick="openPortDrawer('${p.name}')" title="${p.name}${p.description ? ' — '+p.description : ''}">
      <div class="port-tile-name">${short}</div>
      <div class="port-tile-speed">${fmtSpeed(p.speed)}</div>
      <div class="port-tile-status">${cls.toUpperCase()}</div>
    </div>`;
  }).join('');
}

function renderOverviewStats(ports) {
  const up   = ports.filter(p => (p.oper_status||'').toLowerCase() === 'up').length;
  const down = ports.filter(p => (p.oper_status||'').toLowerCase() === 'down').length;
  document.getElementById('overview-stats').innerHTML = `
    <div class="stat-card">
      <div class="stat-icon"><svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h16M4 12h16M4 18h16"/></svg></div>
      <div class="stat-number">${ports.length}</div><div class="stat-label">Total Ports</div>
    </div>
    <div class="stat-card" style="border-color:var(--green-dim)">
      <div class="stat-icon" style="background:var(--green-dim);color:var(--green)"><svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"/></svg></div>
      <div class="stat-number" style="color:var(--green)">${up}</div><div class="stat-label">Ports Up</div>
    </div>
    <div class="stat-card" style="border-color:var(--red-dim)">
      <div class="stat-icon" style="background:var(--red-dim);color:var(--red)"><svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/></svg></div>
      <div class="stat-number" style="color:var(--red)">${down}</div><div class="stat-label">Ports Down</div>
    </div>
    <div class="stat-card" style="border-color:var(--yellow-dim)">
      <div class="stat-icon" style="background:var(--yellow-dim);color:var(--yellow)"><svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01"/></svg></div>
      <div class="stat-number" style="color:var(--yellow)">${ports.length - up - down}</div><div class="stat-label">Unknown</div>
    </div>`;
}

function renderInterfaces(data) {
  const el = document.getElementById('ifaces-tbody');
  if (!Array.isArray(data)) { el.innerHTML = emptyRow(3); return; }
  const f = data.filter(i => i.prefix);
  document.getElementById('ifaces-count').textContent = `${f.length} entries`;
  document.getElementById('badge-ifaces').textContent = f.length;
  el.innerHTML = f.map(i => `<tr>
    <td><span class="badge-neutral">${i.type}</span></td>
    <td>${i.interface}</td><td>${i.prefix}</td>
  </tr>`).join('') || emptyRow(3);
}

function renderVlans(data) {
  const c = document.getElementById('vlans-container');
  if (!Array.isArray(data) || !data.length) { c.innerHTML = '<div class="empty-state" style="padding:3rem"><p>No VLANs</p></div>'; document.getElementById('badge-vlans').textContent = 0; return; }
  document.getElementById('badge-vlans').textContent = data.length;
  c.innerHTML = data.map(v => `
  <div class="table-wrap" style="margin-bottom:1rem">
    <div class="table-header"><span>${v.name}</span><span class="table-count">VLAN ID: ${v.vlanid||'—'} · ${(v.members||[]).length} members</span></div>
    <div style="overflow-x:auto"><table class="data-table">
      <thead><tr><th>Member Port</th><th>Tagging Mode</th></tr></thead>
      <tbody>${(v.members||[]).map(m => `<tr><td>${m.port}</td><td>${m.tagging_mode||'—'}</td></tr>`).join('') || '<tr><td colspan="2" style="text-align:center;color:var(--text-muted)">No members</td></tr>'}</tbody>
    </table></div>
  </div>`).join('');
}

function renderPortchannels(data) {
  const el = document.getElementById('pc-tbody');
  if (!Array.isArray(data) || !data.length) { el.innerHTML = emptyRow(5, 'None'); document.getElementById('badge-pc').textContent = 0; return; }
  document.getElementById('pc-count').textContent = `${data.length}`;
  document.getElementById('badge-pc').textContent = data.length;
  el.innerHTML = data.map(p => `<tr>
    <td>${p.name}</td><td>${statusBadge(p.admin_status)}</td><td>${p.mtu||'—'}</td>
    <td>${p.min_links||'—'}</td>
    <td style="color:var(--text-muted)">${(p.members||[]).map(m=>m.port).join(', ')||'—'}</td>
  </tr>`).join('');
}

function renderFdb(data) {
  const el = document.getElementById('fdb-tbody');
  if (!Array.isArray(data) || !data.length) { el.innerHTML = emptyRow(4, 'MAC table empty'); document.getElementById('badge-fdb').textContent = 0; return; }
  document.getElementById('fdb-count').textContent = `${data.length} entries`;
  document.getElementById('badge-fdb').textContent = data.length;
  el.innerHTML = data.map(f => `<tr>
    <td>${f.vlan}</td><td>${f.mac}</td>
    <td>${f.port||'—'}</td><td>${f.type||'—'}</td>
  </tr>`).join('');
}

function renderBgp(data) {
  const el = document.getElementById('bgp-tbody');
  if (!Array.isArray(data) || !data.length) { el.innerHTML = emptyRow(6, 'No BGP neighbors'); document.getElementById('badge-bgp').textContent = 0; return; }
  document.getElementById('bgp-count').textContent = `${data.length}`;
  document.getElementById('badge-bgp').textContent = data.length;
  el.innerHTML = data.map(n => `<tr>
    <td>${n.neighbor_ip}</td><td>${n.name||'—'}</td>
    <td>${n.asn||'—'}</td><td>${n.local_addr||n.local_address||'—'}</td>
    <td>${n.rhold_time||n.holdtime||'—'}</td><td>${n.keepalive||'—'}</td>
  </tr>`).join('');
}

function renderRoutes(data) {
  const el = document.getElementById('routes-tbody');
  if (!Array.isArray(data) || !data.length) { el.innerHTML = emptyRow(4, 'No routes'); document.getElementById('badge-routes').textContent = 0; return; }
  document.getElementById('routes-count').textContent = `${data.length}`;
  document.getElementById('badge-routes').textContent = data.length;
  el.innerHTML = data.map(r => `<tr>
    <td>${r.prefix}</td><td>${r.nexthop||'—'}</td>
    <td>${r.ifname||r.interface||'—'}</td><td>${r.protocol||'—'}</td>
  </tr>`).join('');
}

function renderRif(data) {
  const el = document.getElementById('rif-tbody');
  if (!Array.isArray(data) || !data.length) { el.innerHTML = emptyRow(7, 'No RIF data'); document.getElementById('badge-rif').textContent = 0; return; }
  document.getElementById('rif-count').textContent = `${data.length}`;
  document.getElementById('badge-rif').textContent = data.length;
  el.innerHTML = data.map(r => `<tr>
    <td>${r.interface}</td>
    <td>${fmtNum(r.rx_packets)}</td><td>${fmtNum(r.tx_packets)}</td>
    <td>${fmtBytes(r.rx_bytes)}</td><td>${fmtBytes(r.tx_bytes)}</td>
    <td style="color:${parseInt(r.rx_errors)>0?'var(--red)':'inherit'}">${fmtNum(r.rx_errors)}</td>
    <td style="color:${parseInt(r.tx_errors)>0?'var(--red)':'inherit'}">${fmtNum(r.tx_errors)}</td>
  </tr>`).join('');
}

function renderNeighbors(data) {
  const el = document.getElementById('neigh-tbody');
  if (!Array.isArray(data) || !data.length) { el.innerHTML = emptyRow(3, 'No ARP entries'); document.getElementById('badge-neigh').textContent = 0; return; }
  document.getElementById('neigh-count').textContent = `${data.length}`;
  document.getElementById('badge-neigh').textContent = data.length;
  el.innerHTML = data.map(n => `<tr>
    <td>${n.interface}</td><td>${n.ip}</td><td>${n.neigh||n.mac||'—'}</td>
  </tr>`).join('');
}

function renderAcl(data) {
  const c = document.getElementById('acl-container');
  if (!Array.isArray(data) || !data.length) { c.innerHTML = '<div class="empty-state" style="padding:3rem"><p>No ACL tables configured</p></div>'; document.getElementById('badge-acl').textContent = 0; return; }
  document.getElementById('badge-acl').textContent = data.length;
  c.innerHTML = data.map(t => {
    const rulesHtml = (t.rules||[]).length
      ? `<div style="overflow-x:auto"><table class="data-table">
          <thead><tr><th>Rule</th><th>Priority</th><th>IP Proto</th><th>Src IP</th><th>Dst IP</th><th>Src Port</th><th>Dst Port</th><th>Action</th></tr></thead>
          <tbody>${(t.rules||[]).map(r => `<tr>
            <td>${r.rule_name}</td>
            <td>${r.priority||'—'}</td>
            <td>${r.ip_protocol||'—'}</td>
            <td>${r.src_ip||'—'}</td><td>${r.dst_ip||'—'}</td>
            <td>${r.l4_src_port||r.l4_src_port_range||'—'}</td>
            <td>${r.l4_dst_port||r.l4_dst_port_range||'—'}</td>
            <td>${r.packet_action||'—'}</td>
          </tr>`).join('')}</tbody>
        </table></div>`
      : '<div style="padding:0.75rem 1.25rem;color:var(--text-muted);font-size:0.8rem">No rules</div>';

    return `<div class="table-wrap" style="margin-bottom:1rem">
      <div class="table-header">
        <span>${t.name}</span>
        <span class="table-count">Type: ${t.type||'—'} · Ports: ${(t.ports||'').toString()||'all'} · ${(t.rules||[]).length} rules</span>
      </div>
      ${rulesHtml}
    </div>`;
  }).join('');
}

function renderMirror(data) {
  const el = document.getElementById('mirror-tbody');
  if (!Array.isArray(data) || !data.length) { el.innerHTML = emptyRow(5, 'No mirror sessions'); document.getElementById('badge-mirror').textContent = 0; return; }
  document.getElementById('mirror-count').textContent = `${data.length}`;
  document.getElementById('badge-mirror').textContent = data.length;
  el.innerHTML = data.map(m => `<tr>
    <td>${m.name}</td><td>${m.type||'SPAN'}</td>
    <td>${m.src_port||'—'}</td><td>${m.dst_port||'—'}</td>
    <td>${m.direction||'—'}</td>
  </tr>`).join('');
}

function renderQueues(data) {
  const c = document.getElementById('queues-container');
  if (!data || typeof data !== 'object' || !Object.keys(data).length) {
    c.innerHTML = '<div class="empty-state" style="padding:3rem"><p>No queue counter data (COUNTERS_QUEUE_NAME_MAP may be empty)</p></div>';
    return;
  }
  c.innerHTML = Object.entries(data).map(([port, qs]) => `
    <div class="table-wrap" style="margin-bottom:1rem">
      <div class="table-header">${port} <span class="table-count">${qs.length} queues</span></div>
      <div style="overflow-x:auto"><table class="data-table">
        <thead><tr><th>Queue</th><th>TX Packets</th><th>TX Bytes</th><th>Dropped Pkts</th><th>Dropped Bytes</th><th>WRED Drops</th></tr></thead>
        <tbody>${qs.map(q => `<tr>
          <td>Q${q.queue}</td>
          <td>${fmtNum(q.tx_packets)}</td><td>${fmtBytes(q.tx_bytes)}</td>
          <td style="color:${parseInt(q.dropped_packets)>0?'var(--yellow)':'inherit'}">${fmtNum(q.dropped_packets)}</td>
          <td>${fmtBytes(q.dropped_bytes)}</td>
          <td style="color:${parseInt(q.wred_dropped)>0?'var(--red)':'inherit'}">${fmtNum(q.wred_dropped)}</td>
        </tr>`).join('')}</tbody>
      </table></div>
    </div>`).join('');
}

function renderQos(data) {
  const c = document.getElementById('qos-container');
  if (!data) { c.innerHTML = '<div class="empty-state" style="padding:3rem"><p>No QoS data</p></div>'; return; }

  function mapTable(title, obj) {
    if (!obj || !Object.keys(obj).length) return '';
    return `<div class="table-wrap" style="margin-bottom:1rem">
      <div class="table-header">${title} <span class="table-count">${Object.keys(obj).length} entries</span></div>
      <div style="overflow-x:auto"><table class="data-table">
        <thead><tr><th>Name</th><th>Fields</th></tr></thead>
        <tbody>${Object.entries(obj).map(([name, fields]) => `<tr>
          <td>${name}</td>
          <td style="color:var(--text-muted);white-space:normal">${Object.entries(fields).map(([k,v]) => `<b style="color:var(--text-secondary)">${k}</b>: ${v}`).join(' &nbsp;|&nbsp; ')}</td>
        </tr>`).join('')}</tbody>
      </table></div>
    </div>`;
  }

  c.innerHTML =
    mapTable('Schedulers',        data.scheduler) +
    mapTable('WRED Profiles',     data.wred_profile) +
    mapTable('Port QoS Maps',     data.port_qos_map) +
    mapTable('TC → Queue Map',    data.tc_to_queue) +
    mapTable('DSCP → TC Map',     data.dscp_to_tc) +
    mapTable('802.1p → TC Map',   data.dot1p_to_tc) +
    mapTable('PFC → Queue Map',   data.pfc_priority_to_queue) ||
    '<div class="empty-state" style="padding:3rem"><p>No QoS configuration found</p></div>';
}

function renderLldp(data) {
  const el = document.getElementById('lldp-tbody');
  if (!Array.isArray(data) || !data.length) { el.innerHTML = emptyRow(5, 'No LLDP neighbors'); document.getElementById('badge-lldp').textContent = 0; return; }
  document.getElementById('lldp-count').textContent = `${data.length}`;
  document.getElementById('badge-lldp').textContent = data.length;
  el.innerHTML = data.map(n => `<tr>
    <td>${n.local_port}</td>
    <td>${n.lldp_rem_sys_name||'—'}</td>
    <td>${n.lldp_rem_port_id||'—'}</td>
    <td style="color:var(--text-muted)">${n.lldp_rem_sys_cap_enabled||'—'}</td>
    <td style="color:var(--text-muted);max-width:220px;overflow:hidden;text-overflow:ellipsis">${n.lldp_rem_sys_desc||'—'}</td>
  </tr>`).join('');
}

function renderTransceivers(data) {
  const el = document.getElementById('sfp-tbody');
  if (!Array.isArray(data) || !data.length) { el.innerHTML = emptyRow(6, 'No transceiver data'); document.getElementById('badge-sfp').textContent = 0; return; }
  document.getElementById('sfp-count').textContent = `${data.length}`;
  document.getElementById('badge-sfp').textContent = data.length;
  el.innerHTML = data.map(t => `<tr class="clickable" onclick="openPortDrawer('${t.port}')">
    <td>${t.port}</td>
    <td>${t.type||'—'}</td><td>${t.vendor_name||t.vendor||'—'}</td>
    <td>${t.model_number||t.model||'—'}</td>
    <td>${t.hardware_rev||t.rev||'—'}</td>
    <td>${t.serial_number||t.serial||'—'}</td>
  </tr>`).join('');
}

function renderFeatures(data) {
  const el = document.getElementById('feat-tbody');
  if (!Array.isArray(data) || !data.length) { el.innerHTML = emptyRow(4, 'No features'); document.getElementById('badge-feat').textContent = 0; return; }
  document.getElementById('feat-count').textContent = `${data.length}`;
  document.getElementById('badge-feat').textContent = data.length;
  el.innerHTML = data.map(f => `<tr>
    <td>${f.name}</td>
    <td>${featureBadge(f.state)}</td>
    <td>${f.auto_restart||'—'}</td>
    <td>${f.has_timer||'—'}</td>
  </tr>`).join('');
}

function renderNtp(data) {
  const c = document.getElementById('ntp-container');
  if (!data) { c.innerHTML = '<div class="empty-state" style="padding:3rem"><p>No NTP data</p></div>'; return; }
  const servers = data.servers || [];
  const global  = data.global  || {};

  const globalHtml = Object.keys(global).length
    ? `<div class="kv-grid" style="margin-bottom:1rem">${Object.entries(global).map(([k,v]) => kvItem(k,v)).join('')}</div>`
    : '';

  const tableHtml = servers.length
    ? `<div class="table-wrap">
        <div class="table-header">NTP Servers <span class="table-count">${servers.length} entries</span></div>
        <div style="overflow-x:auto"><table class="data-table">
          <thead><tr><th>Server</th><th>Association Type</th><th>VRF</th></tr></thead>
          <tbody>${servers.map(s => `<tr><td>${s.server}</td><td>${s.association_type||'—'}</td><td>${s.vrf||'—'}</td></tr>`).join('')}</tbody>
        </table></div>
      </div>`
    : '<div class="empty-state" style="padding:3rem"><p>No NTP servers configured</p></div>';

  c.innerHTML = globalHtml + tableHtml;
}

function renderMclag(data) {
  const c = document.getElementById('mclag-container');
  if (!Array.isArray(data) || !data.length) { c.innerHTML = '<div class="empty-state" style="padding:3rem"><p>No MCLAG domains</p></div>'; document.getElementById('badge-mclag').textContent = 0; return; }
  document.getElementById('badge-mclag').textContent = data.length;
  c.innerHTML = data.map(d => {
    const fields = [
      ['Domain ID', d.domain_id],
      ['Source IP', d.source_ip],
      ['Peer IP',   d.peer_ip],
      ['Peer Link', d.peer_link],
      ['Session', d.session_status],
    ].filter(([,v]) => v);
    return `<div class="table-wrap" style="margin-bottom:1rem">
      <div class="table-header">MCLAG Domain ${d.domain_id} <span class="table-count">${(d.interfaces||[]).length} interfaces</span></div>
      <div style="padding:1rem 1.25rem">
        <div class="kv-grid" style="padding:0;border:none;background:none;margin-bottom:1rem">${fields.map(([k,v]) => kvItem(k,v)).join('')}</div>
        ${(d.interfaces||[]).length ? `<table class="drawer-mini-table"><thead><tr><th>Interface</th></tr></thead><tbody>${d.interfaces.map(i=>`<tr><td>${i.interface}</td></tr>`).join('')}</tbody></table>`:'' }
      </div>
    </div>`;
  }).join('');
}

function renderLogs(data) {
  const el   = document.getElementById('log-body');
  const note = document.getElementById('log-note');
  
  if (!data || data.error) { 
    el.innerHTML = '<div class="empty-state"><p>Log not accessible from this host</p></div>'; 
    return; 
  }
  
  // Set the note text if provided, otherwise clear it or use the file location if it exists
  if (data.note) {
      note.textContent = data.note;
  } else {
      note.textContent = data.file || '';
  }
  
  // No lines returned
  if (!data.lines || data.lines.length === 0) {
      el.innerHTML = `<div class="empty-state"><p>No activity lines found.</p></div>`;
      return;
  }
  
  // We want to display the lines but we'll reverse them so newest is at the bottom (or top depending on preference, but reverse is what was there)
  // Actually the backend returns recent keys (it doesn't order them by time strictly because there's no time).
  // But we'll format them anyway.
  const lines = data.lines;
  
  el.innerHTML = lines.map(line => {
    const isErr  = /error|crit|alert|emerg/i.test(line);
    const isWarn = /warn/i.test(line);
    const cls    = isErr ? 'log-err' : isWarn ? 'log-warn' : '';
    // Format timestamp nicely if we can match it
    const fmt    = line.replace(/^([A-Za-z]{3}\s+\d+\s+[\d:]+)/, '<span class="log-ts">$1</span>');
    return `<div class="log-line ${cls}">${fmt}</div>`;
  }).join('');
}

/* ═══════════════════════════════════╗
   REFRESH                           ║
╚══════════════════════════════════ */
async function refreshAll() {
  countdown = REFRESH_INTERVAL;
  const icon = document.getElementById('refresh-icon');
  icon.style.animation = 'spin360 0.5s linear';
  setTimeout(() => { icon.style.animation = ''; }, 500);

  const [
    health, system, crm, ports, ifaces, vlans, pc, fdb, bgp, routes, rif,
    neigh, acl, mirror, queues, qos, lldp, sfp, features, ntp, mclag, logs
  ] = await Promise.all([
    apiFetch('/api/health'),
    apiFetch('/api/system'),
    apiFetch('/api/crm'),
    apiFetch('/api/ports'),
    apiFetch('/api/interfaces'),
    apiFetch('/api/vlans'),
    apiFetch('/api/portchannels'),
    apiFetch('/api/fdb'),
    apiFetch('/api/bgp'),
    apiFetch('/api/routes'),
    apiFetch('/api/rif'),
    apiFetch('/api/neighbors'),
    apiFetch('/api/acl'),
    apiFetch('/api/mirror'),
    apiFetch('/api/queues'),
    apiFetch('/api/qos'),
    apiFetch('/api/lldp'),
    apiFetch('/api/transceivers'),
    apiFetch('/api/features'),
    apiFetch('/api/ntp'),
    apiFetch('/api/mclag'),
    apiFetch('/api/logs'),
  ]);

  renderHealth(health);
  renderSystem(system);
  renderCrm(crm);
  renderPorts(ports);
  renderInterfaces(ifaces);
  renderVlans(vlans);
  renderPortchannels(pc);
  renderFdb(fdb);
  renderBgp(bgp);
  renderRoutes(routes);
  renderRif(rif);
  renderNeighbors(neigh);
  renderAcl(acl);
  renderMirror(mirror);
  renderQueues(queues);
  renderQos(qos);
  renderLldp(lldp);
  renderTransceivers(sfp);
  renderFeatures(features);
  renderNtp(ntp);
  renderMclag(mclag);
  renderLogs(logs);
}

/* ═══════════════════════════════════╗
   COUNTDOWN                         ║
╚══════════════════════════════════ */
function startCountdown() {
  setInterval(() => {
    countdown--;
    document.getElementById('countdown').textContent = countdown;
    if (countdown <= 0) { countdown = REFRESH_INTERVAL; refreshAll(); }
  }, 1000);
}

// Inject spin keyframe
const _style = document.createElement('style');
_style.textContent = `@keyframes spin360 { to { transform: rotate(360deg); } }`;
document.head.appendChild(_style);

// Keyboard: Escape closes drawer
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeDrawer(); });

document.getElementById('target-ip').addEventListener('keypress', (e) => {
  if (e.key === 'Enter') refreshAll();
});

window.addEventListener('DOMContentLoaded', () => {
  refreshAll();
  startCountdown();
});
