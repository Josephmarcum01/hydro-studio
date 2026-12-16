// =========================================================================
// js/ui/command-hub.js — Welcome Command Hub, Sidebar, Records Dropdown & Executive Ticker
// =========================================================================
import { AppState, $, esc, num, fmt, display, setStatus, save, validDate, blank } from '../state/store.js';
import { selectDate, populated, calculate, renderTentFootprints, getActiveTentModel } from './daily-sheet.js';
import { download, csvCell, filteredDates, overview, openHistoryRange, drawTrend, weeklyReport } from '../reporting/exporters.js';
import { HydroEngines, evaluateCropSteering, reviewRecord } from '../engines/calculations.js';
import { populateDiagPlantDropdown, runDiagnostic } from '../engines/diagnostics.js';
import { renderStrainEncyclopedia } from './strains-ui.js';
import { renderJournal } from '../state/journal-db.js';

let db = new Proxy({}, { get: (_, p) => AppState.db[p], set: (_, p, v) => { AppState.db[p] = v; return true; } });
let rec = new Proxy({}, { get: (_, p) => AppState.rec?.[p], set: (_, p, v) => { if (AppState.rec) AppState.rec[p] = v; return true; } });
let errors = new Proxy([], { get: (_, p) => typeof Array.prototype[p] === 'function' ? Array.prototype[p].bind(AppState.errors) : AppState.errors[p], set: (_, p, v) => { AppState.errors[p] = v; return true; } });

// WORKSPACE SWITCHING, SIDEBAR & RECORDS DROPDOWN (v10.7)
    // =========================================================================
    const ALL_WORKSPACES = ['home', 'dashboard', 'log', 'diagnostic', 'strains', 'history', 'review', 'journal'];
    const PANEL_IDS = { home: 'home-hub', dashboard: 'dashboard', log: 'sheet', diagnostic: 'diagnostic', strains: 'strains', history: 'overview', review: 'review', journal: 'journal' };
    const DROPDOWN_WORKSPACES = ['history', 'review', 'journal'];

    function toggleCommandSidebar() {
      const sb = $('command-sidebar');
      if (sb) sb.classList.toggle('collapsed');
    }

    function toggleSidebarGroup(groupId) {
      const grp = $(groupId);
      if (grp) grp.hidden = !grp.hidden;
    }

    function onRecordsDropdownNav(val) {
      if (!val) return;
      workspace(val);
    }

    function updateHomeHubBadges() {
      if (!rec) return;
      display('hub-badge-date', db.active);
      display('hub-badge-days', Object.keys(db.records).length + 'd');
      const mb = HydroEngines.executive.computeDailyMassBalance(rec.events);
      display('hub-badge-uptake', mb.uptakeMl > 0 ? mb.uptakeMl + ' mL' : 'Ready');
      const alertCount = new Set(errors).size;
      display('hub-badge-alerts', alertCount > 0 ? alertCount + ' Check' : 'SOP OK');

      // Populate upgraded v10.7 Welcome Hub live status strip
      display('hub-stat-date', db.active);
      const ph = num(rec.fields['res-ph-mid']);
      const ec = num(rec.fields['res-ec-mid']);
      display('hub-stat-chem', (ph !== null ? ph.toFixed(2) + ' pH' : '— pH') + ' · ' + (ec !== null ? ec.toFixed(2) + ' EC' : '— EC'));
      const vpd = num(rec.fields['env-vpd-mid']);
      display('hub-stat-vpd', vpd !== null ? vpd.toFixed(2) + ' kPa' : '— kPa');
      display('hub-stat-tent', getActiveTentModel() === '4x4x8' ? '4×4×8 ft' : '2×2×4 ft');
    }

    function workspace(name) {
      for (const k of ALL_WORKSPACES) {
        const tabBtn = $('tab-' + k);
        if (tabBtn) { tabBtn.setAttribute('aria-pressed', String(k === name)); tabBtn.setAttribute('aria-selected', String(k === name)); }
        const sbBtn = $('sb-' + k);
        if (sbBtn) sbBtn.setAttribute('aria-pressed', String(k === name));
        const mobBtn = $('mob-' + k);
        if (mobBtn) mobBtn.setAttribute('aria-pressed', String(k === name));
        const panel = $(PANEL_IDS[k]);
        if (panel) panel.hidden = k !== name;
      }

      // Sync the Records & Logs dropdown selector
      const recDrop = $('records-nav-dropdown');
      if (recDrop) {
        if (DROPDOWN_WORKSPACES.includes(name)) {
          recDrop.value = name;
          recDrop.classList.add('is-active-group');
        } else {
          recDrop.value = '';
          recDrop.classList.remove('is-active-group');
        }
      }

      if (name === 'home') updateHomeHubBadges();
      else if (name === 'dashboard') dashboard();
      else if (name === 'history') openHistoryRange();
      else if (name === 'review') reviewRecord();
      else if (name === 'diagnostic') { populateDiagPlantDropdown(); runDiagnostic(); }
      else if (name === 'strains') { renderStrainEncyclopedia(); }
      else if (name === 'journal') { $('j-date').value = db.active; $('j-search').value = ''; renderJournal(); }
    }

    $('tab-home').onclick = () => workspace('home');
    $('tab-dashboard').onclick = () => workspace('dashboard');
    $('tab-log').onclick = () => workspace('log');
    $('tab-diagnostic').onclick = () => workspace('diagnostic');
    $('tab-strains').onclick = () => workspace('strains');
    $('tab-history').onclick = () => workspace('history');
    $('tab-review').onclick = () => workspace('review');
    $('tab-journal').onclick = () => workspace('journal');
    $('showhistory').onclick = () => workspace('history');
    $('closehistory').onclick = () => workspace('log');
    $('review-close').onclick = () => workspace('log');
    $('dash-open').onclick = () => workspace('log');
    $('dash-audit').onclick = () => $('qa').click();
    $('overviewbody').addEventListener('click', e => { if (e.target.closest('[data-date]')) workspace('log'); });


    // =========================================================================
    // INTERACTIVE MODULAR DASHBOARD ENGINE (Drag-and-Drop, Compact Dock, Presets)
    // =========================================================================
    const DASH_LAYOUT_KEY = 'hydro-studio-dash-layout-v2';
    const DASH_WIDGET_META = {
      tent: '⛺ Active tent footprint',
      kpis: '📊 Telemetry KPIs',
      coverage: '📅 Grow coverage',
      health: '🛡️ Status & checks',
      recent: '🕒 Recent records'
    };

    function getDefaultDashLayout() {
      return {
        order: ['tent', 'kpis', 'coverage', 'health', 'recent'],
        minimized: ['kpis', 'coverage', 'health', 'recent']
      };
    }

    function loadDashLayout() {
      try {
        const raw = localStorage.getItem(DASH_LAYOUT_KEY);
        if (!raw) return getDefaultDashLayout();
        const parsed = JSON.parse(raw);
        const validIds = Object.keys(DASH_WIDGET_META);
        const order = Array.isArray(parsed.order) ? parsed.order.filter(id => validIds.includes(id)) : [];
        for (const id of validIds) if (!order.includes(id)) order.push(id);
        return {
          order,
          minimized: Array.isArray(parsed.minimized) ? parsed.minimized.filter(id => validIds.includes(id)) : []
        };
      } catch (e) {
        return getDefaultDashLayout();
      }
    }

    function saveDashLayout(state) {
      try {
        localStorage.setItem(DASH_LAYOUT_KEY, JSON.stringify(state));
      } catch (e) {}
    }

    function applyDashLayout() {
      const container = $('dash-widgets-container');
      if (!container) return;
      const state = loadDashLayout();

      for (const id of state.order) {
        const el = container.querySelector(`[data-widget-id="${id}"]`);
        if (el) {
          container.appendChild(el);
          el.hidden = state.minimized.includes(id);
        }
      }

      const dockBar = $('dash-dock-bar');
      const dockChips = $('dash-dock-chips');
      if (dockBar && dockChips) {
        const minimizedOrdered = state.order.filter(id => state.minimized.includes(id));
        if (minimizedOrdered.length > 0) {
          dockBar.hidden = false;
          dockChips.innerHTML = minimizedOrdered.map(id =>
            `<button type="button" class="dash-dock-chip" onclick="toggleDashWidgetCollapse('${id}', false)" title="Expand ${esc(DASH_WIDGET_META[id])} onto dashboard">+ ${esc(DASH_WIDGET_META[id])}</button>`
          ).join('');
        } else {
          dockBar.hidden = true;
          dockChips.innerHTML = '';
        }
      }
    }

    function moveDashWidget(id, dir) {
      const state = loadDashLayout();
      const idx = state.order.indexOf(id);
      if (idx === -1) return;
      let targetIdx = idx + dir;
      while (targetIdx >= 0 && targetIdx < state.order.length && state.minimized.includes(state.order[targetIdx])) {
        targetIdx += dir;
      }
      if (targetIdx < 0 || targetIdx >= state.order.length) return;
      const [moved] = state.order.splice(idx, 1);
      state.order.splice(targetIdx, 0, moved);
      saveDashLayout(state);
      applyDashLayout();
    }

    function toggleDashWidgetCollapse(id, minimizeFlag) {
      const state = loadDashLayout();
      if (minimizeFlag) {
        if (!state.minimized.includes(id)) state.minimized.push(id);
      } else {
        state.minimized = state.minimized.filter(x => x !== id);
      }
      saveDashLayout(state);
      applyDashLayout();
    }

    function applyDashPreset(preset) {
      if (preset === 'tent-focus') {
        saveDashLayout({
          order: ['tent', 'kpis', 'coverage', 'health', 'recent'],
          minimized: ['kpis', 'coverage', 'health', 'recent']
        });
        setStatus('Tent Only mode active (other panels docked as compact pills).');
      } else if (preset === 'full-overview') {
        const cur = loadDashLayout();
        saveDashLayout({
          order: cur.order,
          minimized: []
        });
        setStatus('All dashboard panels expanded.');
      }
      applyDashLayout();
    }

    function initDashDragAndDrop() {
      const container = $('dash-widgets-container');
      if (!container) return;
      let draggedId = null;

      container.addEventListener('dragstart', e => {
        const card = e.target.closest('.dash-widget');
        if (!card) return;
        draggedId = card.dataset.widgetId;
        card.classList.add('dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', draggedId);
        }
      });

      container.addEventListener('dragend', e => {
        const card = e.target.closest('.dash-widget');
        if (card) card.classList.remove('dragging');
        container.querySelectorAll('.drag-over').forEach(el => el.classList.remove('drag-over'));
        draggedId = null;
      });

      container.addEventListener('dragover', e => {
        e.preventDefault();
        const overCard = e.target.closest('.dash-widget');
        container.querySelectorAll('.drag-over').forEach(el => {
          if (el !== overCard) el.classList.remove('drag-over');
        });
        if (overCard && overCard.dataset.widgetId !== draggedId) {
          overCard.classList.add('drag-over');
        }
      });

      container.addEventListener('drop', e => {
        e.preventDefault();
        const dropCard = e.target.closest('.dash-widget');
        container.querySelectorAll('.drag-over').forEach(el => el.classList.remove('drag-over'));
        if (!dropCard || !draggedId || dropCard.dataset.widgetId === draggedId) return;

        const targetId = dropCard.dataset.widgetId;
        const state = loadDashLayout();
        const fromIdx = state.order.indexOf(draggedId);
        const toIdx = state.order.indexOf(targetId);
        if (fromIdx !== -1 && toIdx !== -1) {
          state.order.splice(fromIdx, 1);
          state.order.splice(toIdx, 0, draggedId);
          saveDashLayout(state);
          applyDashLayout();
          setStatus('Dashboard layout updated.');
        }
      });
    }


    // =========================================================================
    // EXECUTIVE COMMAND TICKER RENDERER & BRIEF EXPORT (v10.6)
    // =========================================================================
    let execEventLimit = 5;

    function toggleExecTicker() {
      const shell = $('exec-ticker-shell');
      const btn = $('btn-toggle-exec-ticker');
      if (!shell) return;
      shell.hidden = !shell.hidden;
      if (btn) btn.setAttribute('aria-pressed', String(!shell.hidden));
      if (!shell.hidden) renderExecutiveTicker();
    }

    function setExecEventLimit(limit) {
      execEventLimit = limit;
      for (const [id, val] of [['exec-ev-5', 5], ['exec-ev-10', 10], ['exec-ev-all', 99]]) {
        if ($(id)) $(id).setAttribute('aria-pressed', String(limit === val));
      }
      renderExecutiveTicker();
    }

    function exportExecutiveBriefCsv() {
      if (!rec) return;
      const mb = HydroEngines.executive.computeDailyMassBalance(rec.events);
      const vpdComp = HydroEngines.executive.computeVpdCompliance(rec.fields);
      const ranked = HydroEngines.executive.rankCultivarPerformance(rec.fields, rec.events, getActiveTentModel());
      const rows = [
        ['HYDRO STUDIO EXECUTIVE BRIEF', db.active],
        ['Stage / Area', rec.fields.area || 'Unspecified'],
        ['Active Tent', getActiveTentModel()],
        ['Delivered Feed (mL)', mb.inMl],
        ['Plant Uptake (mL)', mb.uptakeMl],
        ['Runoff / Drain (mL)', mb.outMl],
        ['Matched Runoff (%)', mb.runoffPct !== null ? mb.runoffPct + '%' : 'Unknown'],
        ['VPD In-Band Compliance (%)', vpdComp.pct !== null ? vpdComp.pct + '%' : 'Unknown'],
        [],
        ['Rank', 'Slot', 'Cultivar', 'Tent Zone', 'Est Plant Mass (g)', 'Uptake (mL)', 'Pore EC (mS/cm)', 'EC Delta (mS/cm)', 'Performance Score']
      ];
      ranked.forEach((r, idx) => {
        rows.push([idx + 1, 'Slot ' + (r.slotIdx + 1), r.name, r.position, r.estMassG ?? '—', r.uptakeMl, r.poreEc ?? '—', r.ecDelta ?? '—', r.score]);
      });
      download('executive-brief-' + db.active + '.csv', '\uFEFF' + rows.map(r => r.map(csvCell).join(',')).join('\r\n'), 'text/csv;charset=utf-8');
      setStatus('Exported Executive Daily Brief CSV for ' + db.active + '.');
    }

    function renderExecutiveTicker() {
      const shell = $('exec-ticker-shell');
      if (!shell || shell.hidden || !rec) return;

      const f = rec.fields;
      const dtObj = new Date(db.active + 'T12:00:00Z');
      const prettyDate = isNaN(dtObj.getTime()) ? db.active : dtObj.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
      display('exec-ticker-date', prettyDate);

      // Compare with previous logged day for directional deltas
      const prevDates = Object.keys(db.records).filter(d => d < db.active).sort();
      const prevRec = prevDates.length ? db.records[prevDates.at(-1)] : null;

      const mb = HydroEngines.executive.computeDailyMassBalance(rec.events);
      const prevMb = prevRec ? HydroEngines.executive.computeDailyMassBalance(prevRec.events) : null;
      const vpdComp = HydroEngines.executive.computeVpdCompliance(f);
      const ecDelta = latestTelemetry.ecDelta;
      const midPh = latestTelemetry.resMidPh;

      // Action directive banner (management by exception)
      const directiveEl = $('exec-action-directive');
      if (directiveEl) {
        if (ecDelta !== null && ecDelta > 0.50) {
          directiveEl.style.background = '#fee2e2';
          directiveEl.style.color = '#991b1b';
          directiveEl.style.borderColor = '#fca5a5';
          directiveEl.textContent = `🚨 Action Required: Runoff EC Delta is +${ecDelta.toFixed(2)} mS/cm (> +0.50 threshold) — run a 20% runoff flush event today.`;
        } else if (midPh !== null && (midPh < 5.5 || midPh > 6.3)) {
          directiveEl.style.background = '#fef3c7';
          directiveEl.style.color = '#92400e';
          directiveEl.style.borderColor = '#fcd34d';
          directiveEl.textContent = `⚠️ Action Required: Midday Reservoir pH (${midPh.toFixed(2)}) drifted outside 5.5–6.3 — adjust tote pH to 5.85.`;
        } else if (vpdComp.pct !== null && vpdComp.pct < 70) {
          directiveEl.style.background = '#fef3c7';
          directiveEl.style.color = '#92400e';
          directiveEl.style.borderColor = '#fcd34d';
          directiveEl.textContent = `⚠️ Climate Action: Only ${vpdComp.pct}% of today's VPD slots are in-band — tune exhaust/dehumidifier.`;
        } else {
          directiveEl.style.background = '#d1fae5';
          directiveEl.style.color = '#065f46';
          directiveEl.style.borderColor = '#6ee7b7';
          directiveEl.textContent = `✅ On Target: All active telemetry channels are operating within agronomic SOP bounds.`;
        }
      }

      // Top-Line Hero Delta Cards (Today's Uptake & Root-Zone Net Balance)
      const uptakeDiffPct = (prevMb && prevMb.uptakeMl > 0) ? (((mb.uptakeMl - prevMb.uptakeMl) / prevMb.uptakeMl) * 100) : null;
      const uptakeBadgeHtml = uptakeDiffPct !== null
        ? `<span class="exec-delta-badge ${uptakeDiffPct >= 0 ? 'exec-delta-up' : 'exec-delta-down'}">${uptakeDiffPct >= 0 ? '▲' : '▼'} ${Math.abs(uptakeDiffPct).toFixed(1)}% vs prior</span>`
        : `<span class="exec-delta-badge exec-delta-flat">● Baseline Day</span>`;

      const ecDeltaStr = ecDelta !== null ? `${ecDelta >= 0 ? '+' : ''}${ecDelta.toFixed(2)} mS/cm` : '—';
      const ecHealthy = ecDelta === null || (ecDelta >= -0.25 && ecDelta <= 0.50);
      const ecBadgeHtml = ecDelta !== null
        ? `<span class="exec-delta-badge ${ecHealthy ? 'exec-delta-up' : 'exec-delta-down'}">${ecHealthy ? '▲ Optimal Salt Balance' : '▼ Salt Drift Alert'}</span>`
        : `<span class="exec-delta-badge exec-delta-flat">◌ Awaiting Runoff EC</span>`;

      const heroBox = $('exec-hero-kpis');
      if (heroBox) {
        heroBox.innerHTML = `
          <div class="exec-kpi-pill">
            <div class="exec-kpi-label">Canopy Solution Uptake</div>
            <div class="exec-kpi-val">${mb.uptakeMl.toLocaleString()} mL <small style="font-size:13px;font-weight:600;color:var(--muted);">(${(mb.uptakeMl / 1000).toFixed(2)} L)</small></div>
            ${uptakeBadgeHtml}
          </div>
          <div class="exec-kpi-pill ${ecHealthy ? 'tint-green' : 'tint-amber'}">
            <div class="exec-kpi-label">Root-Zone EC Net Delta</div>
            <div class="exec-kpi-val">${esc(ecDeltaStr)}</div>
            ${ecBadgeHtml}
          </div>
        `;
      }

      // Card 1: Today's Fertigation & Telemetry Stream (modeled after Most Recent Sales)
      const feedBox = $('exec-events-feed');
      if (feedBox) {
        const populatedEvs = rec.events
          .map((ev, idx) => ({ ...ev, idx }))
          .filter(ev => Object.values(ev).some((v, k) => k !== 'idx' && String(v).trim() !== ''))
          .reverse();

        if (!populatedEvs.length) {
          feedBox.innerHTML = `<p class="sub" style="margin:6px 0;">No fertigation events logged on ${esc(db.active)} yet. Use <strong>⚡ Fast Check-In</strong> in Daily Log to record today’s feed and runoff.</p>`;
        } else {
          const slice = populatedEvs.slice(0, execEventLimit);
          feedBox.innerHTML = `
            <table class="exec-table">
              <thead>
                <tr>
                  <th>Time / Phase</th>
                  <th>Plant / Scope</th>
                  <th>In → Out (mL)</th>
                  <th>In / Out EC</th>
                  <th>Runoff %</th>
                </tr>
              </thead>
              <tbody>
                ${slice.map((ev, i) => {
                  const a = num(ev.inMl), b = num(ev.outMl), ie = num(ev.inEc), oe = num(ev.outEc);
                  const pct = (a && a > 0 && b !== null) ? `${((b / a) * 100).toFixed(0)}%` : '—';
                  return `<tr class="${i === 0 ? 'is-top' : ''}">
                    <td class="mono">${esc(ev.time || ev.phase || 'Event ' + (ev.idx + 1))}</td>
                    <td>${esc(ev.scope || 'All Plants')}</td>
                    <td class="mono">${a !== null ? a : '—'} → ${b !== null ? b : '—'}</td>
                    <td class="mono">${ie !== null ? ie.toFixed(2) : '—'} / ${oe !== null ? oe.toFixed(2) : '—'}</td>
                    <td class="mono">${pct}</td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          `;
        }
      }

      // Card 2: 3-Bar Solution Mass-Balance Chart (Delivered Feed vs. Plant Uptake vs. Drain Runoff)
      const balBox = $('exec-balance-chart');
      if (balBox) {
        const maxBar = Math.max(100, mb.inMl, mb.uptakeMl, mb.outMl);
        const hIn = Math.round((mb.inMl / maxBar) * 110);
        const hUp = Math.round((mb.uptakeMl / maxBar) * 110);
        const hOut = Math.round((mb.outMl / maxBar) * 110);
        balBox.innerHTML = `
          <svg viewBox="0 0 260 155" style="width:100%;max-height:175px;display:block;" role="img" aria-label="Solution balance: Delivered ${mb.inMl} mL, Uptake ${mb.uptakeMl} mL, Drain ${mb.outMl} mL">
            <line x1="25" y1="125" x2="245" y2="125" stroke="#b4c9bf" stroke-width="1.5"/>
            <rect x="42" y="${125 - hIn}" width="42" height="${hIn}" rx="4" fill="#174538"/>
            <text x="63" y="${120 - hIn}" text-anchor="middle" font-size="10" font-weight="700" fill="#0f352b">${mb.inMl}</text>
            <text x="63" y="140" text-anchor="middle" font-size="10" font-weight="700" fill="#3d524a">Delivered</text>

            <rect x="109" y="${125 - hUp}" width="42" height="${hUp}" rx="4" fill="#10b981"/>
            <text x="130" y="${120 - hUp}" text-anchor="middle" font-size="10" font-weight="700" fill="#065f46">${mb.uptakeMl}</text>
            <text x="130" y="140" text-anchor="middle" font-size="10" font-weight="700" fill="#3d524a">Uptake</text>

            <rect x="176" y="${125 - hOut}" width="42" height="${hOut}" rx="4" fill="#94a3b8"/>
            <text x="197" y="${120 - hOut}" text-anchor="middle" font-size="10" font-weight="700" fill="#334155">${mb.outMl}</text>
            <text x="197" y="140" text-anchor="middle" font-size="10" font-weight="700" fill="#3d524a">Drain (${mb.runoffPct !== null ? mb.runoffPct + '%' : '—'})</text>
          </svg>
          <div class="sub" style="font-size:11px;margin-top:4px;">
            ${mb.runoffPct === null ? 'Log paired Input &amp; Runoff mL to compute leachate ratio.' : (mb.runoffPct < 12 ? 'Low drain fraction (<12%) — increase shot size if EC rises.' : (mb.runoffPct > 28 ? 'High drain fraction (>28%) — trim shot volume to save nutrients.' : 'Target 15–25% runoff achieved.'))}
          </div>
        `;
      }

      // Card 3: Climate & Steering Allocation Ring
      const pieBox = $('exec-climate-pie');
      if (pieBox) {
        const steer = typeof evaluateCropSteering === 'function' ? evaluateCropSteering() : null;
        const pct = vpdComp.pct ?? 0;
        const r = 36, c = 2 * Math.PI * r;
        const dash = vpdComp.pct !== null ? ((pct / 100) * c).toFixed(1) : '0';
        pieBox.innerHTML = `
          <div style="display:flex;align-items:center;gap:14px;margin-bottom:8px;">
            <svg width="92" height="92" viewBox="0 0 92 92" role="img" aria-label="VPD compliance ${vpdComp.pct ?? 0}%">
              <circle cx="46" cy="46" r="${r}" fill="none" stroke="#e2ece7" stroke-width="11"/>
              <circle cx="46" cy="46" r="${r}" fill="none" stroke="#10b981" stroke-width="11" stroke-dasharray="${dash} ${c.toFixed(1)}" transform="rotate(-90 46 46)"/>
              <text x="46" y="50" text-anchor="middle" font-size="14" font-weight="800" fill="#0f352b">${vpdComp.pct !== null ? vpdComp.pct + '%' : '—'}</text>
            </svg>
            <div style="font-size:12px;line-height:1.5;">
              <div><span style="display:inline-block;width:9px;height:9px;border-radius:2px;background:#10b981;margin-right:5px;"></span><strong>In-Band VPD:</strong> ${vpdComp.inBand} / ${vpdComp.total} slots</div>
              <div><span style="display:inline-block;width:9px;height:9px;border-radius:2px;background:#3b82f6;margin-right:5px;"></span><strong>Low VPD (&lt;0.75):</strong> ${vpdComp.tooLow} slots</div>
              <div><span style="display:inline-block;width:9px;height:9px;border-radius:2px;background:#f59e0b;margin-right:5px;"></span><strong>High VPD (&gt;1.65):</strong> ${vpdComp.tooHigh} slots</div>
            </div>
          </div>
          <div style="background:var(--wash);border:1px solid var(--line);border-radius:7px;padding:6px 9px;font-size:11.5px;">
            <strong>Steering Posture:</strong> ${esc(steer ? steer.posture : 'Awaiting VWC')}
          </div>
        `;
      }

      // Card 4: Cultivar & Tent Corner Leaderboard (modeled after Top Performers)
      const lbBox = $('exec-cultivar-leaderboard');
      if (lbBox) {
        const ranked = HydroEngines.executive.rankCultivarPerformance(f, rec.events, getActiveTentModel());
        lbBox.innerHTML = `
          <table class="exec-table">
            <thead>
              <tr>
                <th>Cultivar / Slot</th>
                <th>Tent Pad</th>
                <th>Uptake / Est. Mass</th>
                <th>Root EC / Δ</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              ${ranked.map((r, idx) => `
                <tr class="${idx === 0 ? 'is-top' : ''}">
                  <td><strong>${esc(r.name)}</strong> <span class="sub mono">(S${r.slotIdx + 1})</span></td>
                  <td class="mono">${esc(r.position)}</td>
                  <td class="mono">${r.uptakeMl} mL${r.estMassG !== null ? ' · ' + r.estMassG + 'g' : ''}</td>
                  <td class="mono">${r.poreEc !== null ? r.poreEc.toFixed(2) : '—'}${r.ecDelta !== null ? ' (' + (r.ecDelta >= 0 ? '+' : '') + r.ecDelta.toFixed(2) + ')' : ''}</td>
                  <td><button type="button" onclick="triageStrainInDiagnostics('${esc(r.name)}')" style="min-height:24px;padding:1px 7px;font-size:11px;">🩺 Triage</button></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        `;
      }
    }

    function dashboard() {
      calculate();
      const f = rec.fields;
      display('dash-date', db.active + ' · ' + (f.area || 'No area entered'));
      const items = [
        ['Saved dates', Object.keys(db.records).length, 'Local archive'],
        ['Midday reservoir pH', fmt(num(f['res-ph-mid']), 2), 'Recorded reading'],
        ['Midday EC', fmt(num(f['res-ec-mid']), 2), 'mS/cm'],
        ['Record checks', new Set(errors).size, 'Consistency warnings']
      ];
      $('dash-cards').innerHTML = items.map(([a, b, c]) => `<div class="dashcard"><small>${esc(a)}</small><strong>${esc(b)}</strong><small>${esc(c)}</small></div>`).join('');

      const start = new Date(db.active + 'T12:00:00Z');
      start.setUTCDate(start.getUTCDate() - 97);
      let n = 0, html = '';
      for (let i = 0; i < 98; i++) {
        const date = start.toISOString().slice(0, 10), has = populated(db.records[date]);
        if (has) n++;
        html += `<button data-open-date="${date}" class="${has ? 'has' : ''} ${date === db.active ? 'current' : ''}" title="${date}: ${has ? 'recorded' : 'no readings'}" aria-label="${date}: ${has ? 'recorded' : 'no readings'}"></button>`;
        start.setUTCDate(start.getUTCDate() + 1);
      }
      $('coverage').innerHTML = html;
      const allSorted = Object.keys(db.records).filter(d => populated(db.records[d])).sort();
      const spanText = allSorted.length ? `Continuous span: ${allSorted[0]} → ${allSorted.at(-1)} (${allSorted.length} total recorded day${allSorted.length === 1 ? '' : 's'}) · ` : '';
      display('coverage-label', spanText + n + ' of recent 98 days active.');
      $('dash-health').innerHTML = `<p>Storage: <strong>${AppState.storageBlocked ? 'Conflict / recovery required' : AppState.storageOK ? 'Available' : 'Unavailable'}</strong></p><p>${esc($('status').textContent)}</p><p>Backup exports are portable; browser storage is not a substitute for a backup.</p>`;
      $('dash-recent').innerHTML = Object.keys(db.records).sort().reverse().slice(0, 7).map(d => `<button data-open-date="${d}"><span>${d}</span><span>${esc(db.records[d].fields.area || 'Unspecified area')} · ${populated(db.records[d]) ? 'Recorded' : 'Blank'}</span></button>`).join('');
      renderTentFootprints();
      renderExecutiveTicker();
    }
    $('dashboard').addEventListener('click', e => { const d = e.target.closest('[data-open-date]')?.dataset.openDate; if (d) { selectDate(d); workspace('log'); } });

    // =========================================================================

export {
  ALL_WORKSPACES, PANEL_IDS, DROPDOWN_WORKSPACES,
  toggleCommandSidebar, toggleSidebarGroup, onRecordsDropdownNav,
  updateHomeHubBadges, workspace,
  DASH_LAYOUT_KEY, DASH_WIDGET_META, getDefaultDashLayout, loadDashLayout,
  saveDashLayout, applyDashLayout, moveDashWidget, toggleDashWidgetCollapse,
  applyDashPreset, initDashDragAndDrop,
  toggleExecTicker, setExecEventLimit, exportExecutiveBriefCsv,
  renderExecutiveTicker, dashboard
};
