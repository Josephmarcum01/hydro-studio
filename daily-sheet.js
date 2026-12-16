// =========================================================================
// js/ui/daily-sheet.js — Fast Check-In (<60s), Master Sheet & Tent Footprint Map
// =========================================================================
import {
  AppState, $, slots, env, res, rw, sub, snapshotFields, noteFields, eventFields,
  today, blankEvent, blank, esc, num, fmt, display, setStatus,
  save, validDate, validateDB, load, field, matrix, parseBackup
} from '../state/store.js';
import {
  HydroEngines, scaleFor, measuredVpd, renderEcConverter,
  evaluateCropSteering, renderVpdReferenceChart, syncGhSelectors,
  getFlipDate, computePlantHarvestTimeline
} from '../engines/calculations.js';
import { populateDiagPlantDropdown, renderDashTentRoster, getSelectedPlantContext, onDiagPlantChange } from '../engines/diagnostics.js';
import { workspace, applyDashLayout, updateHomeHubBadges, dashboard } from './command-hub.js';
import { overview } from '../reporting/exporters.js';
import { findMatchingStrain } from './strains-ui.js';

let db = new Proxy({}, { get: (_, p) => AppState.db[p], set: (_, p, v) => { AppState.db[p] = v; return true; } });
let rec = new Proxy({}, { get: (_, p) => AppState.rec?.[p], set: (_, p, v) => { if (AppState.rec) AppState.rec[p] = v; return true; } });
let latestTelemetry = new Proxy({}, { get: (_, p) => AppState.latestTelemetry[p], set: (_, p, v) => { AppState.latestTelemetry[p] = v; return true; } });
let errors = new Proxy([], {
  get: (_, p) => typeof Array.prototype[p] === 'function' ? Array.prototype[p].bind(AppState.errors) : AppState.errors[p],
  set: (_, p, v) => { AppState.errors[p] = v; return true; }
});

// FAST DAILY-ENTRY MODE (<60s CHECK-IN) & ACCESSIBILITY HELPERS
    // =========================================================================
    const ENTRY_MODE_KEY = 'hydro-studio-entry-mode-v1';

    function setDailyEntryMode(mode) {
      const isFast = mode === 'fast';
      try { localStorage.setItem(ENTRY_MODE_KEY, isFast ? 'fast' : 'full'); } catch (e) {}
      const panel = $('fast-entry-panel');
      if (panel) panel.hidden = !isFast;
      if ($('btn-mode-fast')) $('btn-mode-fast').setAttribute('aria-pressed', String(isFast));
      if ($('btn-mode-full')) $('btn-mode-full').setAttribute('aria-pressed', String(!isFast));
      if (isFast) populateFastEntryFields();
    }

    function populateFastEntryFields() {
      if (!rec) return;
      const mapIds = ['env-temp-mid', 'env-rh-mid', 'env-leaf-mid', 'res-level-mid', 'res-ph-mid', 'res-ec-mid', 'note-health'];
      for (const fid of mapIds) {
        const el = $('fast-' + fid);
        if (el) el.value = rec.fields[fid] ?? '';
      }
      const ev0 = rec.events[0] || blankEvent();
      for (const k of ['inMl', 'outMl', 'outPh', 'outEc']) {
        const el = $('fast-ev0-' + k);
        if (el) el.value = ev0[k] ?? '';
      }
    }

    function syncFromFastField(fieldId, val) {
      if (!rec) return;
      rec.fields[fieldId] = val;
      const target = $(fieldId);
      if (target) target.value = val;
      calculate();
      save();
    }

    function syncFastEvent0(key, val) {
      if (!rec) return;
      if (!rec.events.length) rec.events.push(blankEvent());
      rec.events[0][key] = val;
      if (!rec.events[0].scope.trim() && String(val).trim() !== '') {
        rec.events[0].scope = 'All Plants';
        rec.events[0].phase = rec.events[0].phase || 'Daily Feed';
      }
      const rowInp = document.querySelector(`[data-row="0"][data-key="${key}"]`);
      if (rowInp) rowInp.value = val;
      const scopeInp = document.querySelector(`[data-row="0"][data-key="scope"]`);
      if (scopeInp) scopeInp.value = rec.events[0].scope;
      calculate();
      save();
    }

    function autoCalcFastVpd() {
      if (!rec) return;
      const a = num(rec.fields['env-temp-mid']);
      const h = num(rec.fields['env-rh-mid']);
      const l = num(rec.fields['env-leaf-mid']);
      const v = measuredVpd(a, h, l);
      if (v === null || v < 0) {
        setStatus('Enter Air Temp (°F), RH (%), and Leaf Temp (°F) first to calculate VPD.');
        return;
      }
      rec.fields['env-vpd-mid'] = v.toFixed(2);
      rec.fields['env-vpd-mid__prov'] = 'calc';
      render();
      save();
      setStatus(`Calculated Midday Leaf VPD: ${v.toFixed(2)} kPa.`);
    }

    function completeFastCheckIn() {
      setDailyEntryMode('full');
      setStatus('Fast Check-In synced to full daily sheet.');
    }


    // =========================================================================

function renderEvents() {
      const header = ['Event', 'Time', 'Plant / group', 'Input mL', 'Input pH', 'Input EC', 'Input PPM', 'Temp °F', 'Runoff mL', 'Runoff %', 'Runoff pH', 'Runoff EC', 'Runoff PPM', 'Notes'];
      const cols = ['phase', 'time', 'scope', 'inMl', 'inPh', 'inEc', 'inPpm', 'solTemp', 'outMl', 'pct', 'outPh', 'outEc', 'outPpm', 'notes'];
      $('irr').innerHTML = '<thead><tr>' + header.map(h => `<th>${h}</th>`).join('') + '<th class="no-print">Del.</th></tr></thead><tbody>' +
        rec.events.map((r, i) => '<tr>' + cols.map(k => ['inPpm', 'pct', 'outPpm'].includes(k)
          ? `<td class="calc"><output id="e-${i}-${k}">—</output></td>`
          : `<td><input aria-label="Event ${i + 1} ${k}" data-row="${i}" data-key="${k}" type="text" ${['phase', 'time', 'scope', 'notes'].includes(k) ? '' : 'inputmode="decimal" class="numeric"'} value="${esc(r[k])}"></td>`
        ).join('') + `<td class="no-print"><button type="button" data-remove="${i}" aria-label="Delete event ${i + 1}">×</button></td></tr>`).join('') +
        '</tbody><tfoot><tr><td colspan="3">Recorded totals / EC avg</td>' +
        ['in', 'inph', 'inec', 'inppm', 'temp', 'out', 'pct', 'outph', 'outec', 'outppm', 'coverage'].map(k => `<td><output id="t-${k}">—</output></td>`).join('') +
        '<td class="no-print"></td></tr></tfoot>';
    }

    function render() {
      rec = db.records[db.active] ?? (db.records[db.active] = blank());
      $('date').value = db.active;
      for (const k of ['week', 'area', 'scale', 'customScale']) $(k).value = rec.fields[k] ?? (k === 'scale' ? '500' : '');
      $('history').innerHTML = Object.keys(db.records).sort().reverse().map(d => `<option value="${d}">${d}</option>`).join('');
      $('history').value = db.active;
      display('record-count', Object.keys(db.records).length + ' saved date(s)');
      $('snapshot').innerHTML = snapshotFields.map(([k, l]) => `<label>${esc(l)}${field('snapshot-' + k, 'text', l)}</label>`).join('');
      matrix('env', env, ['target', ...slots], ['Reference', 'On +1h', 'Midday', 'Off +1h']);
      matrix('res', res, slots, ['On +1h', 'Midday', 'Off +1h']);
      matrix('rw', rw, [0, 1, 2, 3], [0, 1, 2, 3].map(i => field('name-' + i, 'text', 'Plant ' + (i + 1))));
      matrix('sub', sub, [0, 1, 2, 3], [0, 1, 2, 3].map(i => `<span id="name-display-${i}">${esc(rec.fields['name-' + i] || 'Plant ' + (i + 1))}</span>`));
      renderEvents();
      $('notes').innerHTML = noteFields.map(([k, l]) => `<label>${esc(l)}${['health', 'actions', 'extra'].includes(k) ? `<textarea data-field="note-${k}" id="note-${k}" rows="2">${esc(rec.fields['note-' + k] ?? '')}</textarea>` : field('note-' + k, 'text', l)}</label>`).join('');
      calculate();
      populateDiagPlantDropdown();
      renderTentFootprints();
      syncGhSelectors();
      if (typeof renderEcConverter === 'function') renderEcConverter();
      if (typeof updateHomeHubBadges === 'function') updateHomeHubBadges();
      applyDashLayout();
      populateFastEntryFields();
      try { const m = localStorage.getItem(ENTRY_MODE_KEY); if (m === 'fast') setDailyEntryMode('fast'); } catch (e) {}
    }

    function checked(raw, min = 0, max = Infinity, element) {
      const n = num(raw);
      if ((n === null && String(raw ?? '').trim() !== '') || (n !== null && (n < min || n > max))) {
        if (element) element.classList.add('invalid');
        errors.push('Out-of-range reading');
        return null;
      }
      return n;
    }

    function read(k, min = 0, max = Infinity) { return checked(rec.fields[k], min, max, $(k)); }

    function calculate() {
      errors = [];
      document.querySelectorAll('.invalid').forEach(e => e.classList.remove('invalid'));
      const scale = scaleFor(rec.fields);
      $('customScale').hidden = rec.fields.scale !== 'custom';
      if (scale === null) errors.push('Invalid PPM multiplier');

      for (const s of slots) {
        const ec = read('res-ec-' + s);
        display('res-ppm-' + s, ec === null || scale === null ? '—' : Math.round(ec * scale));
        read('res-ph-' + s, 0, 14);
        read('res-level-' + s);
        read('res-added-' + s);
        read('res-do-' + s);
        read('res-temp-' + s, -459.67, 250);
      }

      for (const s of ['target', ...slots]) {
        read('env-rh-' + s, 0, 100);
        read('env-temp-' + s, -459.67, 250);
        read('env-leaf-' + s, -459.67, 250);
        for (const k of ['vpd', 'co2', 'ppfd', 'dli']) read('env-' + k + '-' + s);
      }

      for (let i = 0; i < 4; i++) {
        display('name-display-' + i, rec.fields['name-' + i] || 'Plant ' + (i + 1));
        const d = read('rw-dry-' + i), u = read('rw-unplanted-' + i), p = read('rw-planted-' + i), v = read('rw-volume-' + i, 0.001);
        const retained = d !== null && u !== null && u >= d ? u - d : null;
        const mass = u !== null && p !== null && p >= u ? p - u : null;
        if ((d !== null && u !== null && u < d) || (u !== null && p !== null && p < u) || (retained !== null && v !== null && retained > v)) errors.push('Check reference weights');
        display('rw-retained-' + i, fmt(retained));
        display('rw-mass-' + i, fmt(mass));
        display('rw-pct-' + i, mass !== null && p > 0 ? fmt(mass / p * 100) + '%' : '—');
        const a = read('sub-vwcpre-' + i, 0, 100), b = read('sub-vwcpost-' + i, 0, 100);
        display('sub-delta-' + i, a !== null && b !== null ? fmt(b - a) + ' pp' : '—');
        read('sub-pre-' + i);
        read('sub-post-' + i);
        read('sub-ec-' + i);
        read('sub-temp-' + i, -459.67, 250);
      }

      let ins = 0, outs = 0, ni = 0, no = 0, mi = 0, mo = 0, nm = 0, iw = 0, ow = 0, iv = 0, ov = 0, pairedIw = 0, pairedOw = 0, pairedIv = 0, pairedOv = 0;
      const inPhVals = [], outPhVals = [], solTemps = [];
      const active = [];

      rec.events.forEach((r, i) => {
        const get = (k, max = Infinity) => checked(r[k], 0, max, document.querySelector(`[data-row="${i}"][data-key="${k}"]`));
        const a = get('inMl'), b = get('outMl'), e = get('inEc'), f = get('outEc');
        const pIn = get('inPh', 14);
        const pOut = get('outPh', 14);
        const sTmp = checked(r.solTemp, -459.67, 250, document.querySelector(`[data-row="${i}"][data-key="solTemp"]`));
        if (pIn !== null) inPhVals.push(pIn);
        if (pOut !== null) outPhVals.push(pOut);
        if (sTmp !== null) solTemps.push(sTmp);

        if (a !== null) { ins += a; ni++; }
        if (b !== null) { outs += b; no++; }
        if (a !== null && b !== null && a > 0 && r.scope.trim()) {
          mi += a; mo += b; nm++;
          if (e !== null && f !== null && b > 0) {
            pairedIw += e * a; pairedIv += a;
            pairedOw += f * b; pairedOv += b;
          }
        }
        if (a !== null && a > 0 && e !== null) { iw += e * a; iv += a; }
        if (b !== null && b > 0 && f !== null) { ow += f * b; ov += b; }

        display(`e-${i}-inPpm`, e === null || scale === null ? '—' : Math.round(e * scale));
        display(`e-${i}-outPpm`, f === null || scale === null ? '—' : Math.round(f * scale));
        display(`e-${i}-pct`, a > 0 && b !== null && r.scope.trim() ? fmt(b / a * 100) + '%' : '—');

        if ((a !== null || b !== null) && !r.scope.trim()) errors.push('Specify plant/group for matched volume');
        if (a !== null && b !== null && b > a) errors.push('Runoff exceeds input: verify scope and carryover');
        if (a !== null && b === null) errors.push('Some return volumes unknown; ratio covers paired entries only');
        if (a !== null || b !== null) active.push({ a, b, time: r.time || r.phase || String(i + 1) });
      });

      const phSummary = arr => {
        if (!arr.length) return '—';
        const lo = Math.min(...arr), hi = Math.max(...arr);
        return Math.abs(hi - lo) < 0.005 ? lo.toFixed(2) : `${lo.toFixed(2)}–${hi.toFixed(2)}`;
      };
      const inPhStr = phSummary(inPhVals);
      const outPhStr = phSummary(outPhVals);
      const avgTemp = solTemps.length ? solTemps.reduce((x, y) => x + y, 0) / solTemps.length : null;

      const inEC = iv ? iw / iv : null, outEC = ov ? ow / ov : null, delta = pairedIv && pairedOv ? pairedOw / pairedOv - pairedIw / pairedIv : null;
      const pct = mi ? fmt(mo / mi * 100) + '%' : '—';
      const values = { in: ni ? fmt(ins, 0) : '—', out: no ? fmt(outs, 0) : '—', inec: fmt(inEC, 2), outec: fmt(outEC, 2), inppm: inEC === null || scale === null ? '—' : Math.round(inEC * scale), outppm: outEC === null || scale === null ? '—' : Math.round(outEC * scale), pct, coverage: `${nm} matched`, inph: inPhStr, outph: outPhStr, temp: fmt(avgTemp, 1) };
      for (const [k, v] of Object.entries(values)) display('t-' + k, v);

      const midVpd = num(rec.fields['env-vpd-mid']);
      const resPhCandidates = ['off', 'mid', 'on'].map(s => num(rec.fields['res-ph-' + s])).filter(v => v !== null);
      const resMidPh = resPhCandidates.length ? resPhCandidates[0] : null;
      const resEcCandidates = ['off', 'mid', 'on'].map(s => num(rec.fields['res-ec-' + s])).filter(v => v !== null);
      const resMidEc = resEcCandidates.length ? resEcCandidates[0] : null;
      const latestOutPh = outPhVals.length ? outPhVals.at(-1) : null;
      const midTemp = num(rec.fields['env-temp-mid']);

      const inChemDisplay = (inPhStr !== '—' || inEC !== null) ? `pH ${inPhStr} · ${inEC !== null ? fmt(inEC, 2) + ' EC' : '— EC'}` : '—';
      const outChemDisplay = (outPhStr !== '—' || outEC !== null) ? `pH ${outPhStr} · ${outEC !== null ? fmt(outEC, 2) + ' EC' : '— EC'}` : '—';

      display('sum-in-chem', inChemDisplay);
      display('sum-out-chem', outChemDisplay);
      display('sum-in', ni ? `${fmt(ins, 0)} mL (${(ins / 29.5735).toFixed(1)} fl oz)` : '—');
      display('sum-out', no ? `${fmt(outs, 0)} mL (${(outs / 29.5735).toFixed(1)} fl oz)` : '—');
      display('sum-pct', pct + (nm ? ` (${nm} rows; ${fmt(mi, 0)} mL paired)` : ''));
      display('sum-ec', delta === null ? '—' : `${delta >= 0 ? '+' : ''}${fmt(delta, 2)} mS/cm`);
      display('sum-vpd', midVpd === null ? '—' : `${fmt(midVpd, 2)} kPa`);
      const vpdBadge = $('sum-vpd-badge');
      if (vpdBadge) {
        if (midVpd === null) {
          vpdBadge.className = 'prov-badge prov-missing';
          vpdBadge.textContent = 'Missing';
        } else if (rec.fields['env-vpd-mid__prov'] === 'calc') {
          vpdBadge.className = 'prov-badge prov-calc';
          vpdBadge.textContent = 'Calc';
        } else {
          vpdBadge.className = 'prov-badge prov-measured';
          vpdBadge.textContent = 'Meas';
        }
      }
      display('warnings', [...new Set(errors)].join(' · '));

      latestTelemetry = { resMidPh, runoffOutPh: latestOutPh, resMidEc, ecDelta: delta, midVpd, midTemp };
      evaluateDriftAlerts();
      if (typeof evaluateCropSteering === 'function') evaluateCropSteering();
      if (typeof renderVpdReferenceChart === 'function') renderVpdReferenceChart();
      draw(active);
    }


    // =========================================================================

function evaluateDriftAlerts() {
      const alerts = [];
      const { resMidPh, runoffOutPh, ecDelta, midVpd, midTemp } = latestTelemetry;
      if (resMidPh !== null && (resMidPh < 5.5 || resMidPh > 6.3)) alerts.push(`Reservoir Tank pH (${resMidPh.toFixed(2)}) outside 5.5–6.3 hydro range`);
      if (runoffOutPh !== null && (runoffOutPh < 5.5 || runoffOutPh > 6.6)) alerts.push(`Runoff pH (${runoffOutPh.toFixed(2)}) outside 5.5–6.6 root-zone range`);
      if (ecDelta !== null && ecDelta > 0.50) alerts.push(`Matched EC Delta (+${ecDelta.toFixed(2)} mS/cm) exceeds +0.50 salt threshold`);
      if (midVpd !== null && (midVpd < 0.75 || midVpd > 1.65)) alerts.push(`Midday VPD (${midVpd.toFixed(2)} kPa) outside 0.75–1.65 kPa window`);
      if (midTemp !== null && midTemp > 85) alerts.push(`Midday Air Temp (${midTemp.toFixed(1)}°F) exceeds 85°F`);

      const banner = $('drift-banner');
      const dot = $('diag-alert-dot');
      if (alerts.length > 0) {
        $('drift-text').textContent = alerts.join(' • ');
        banner.hidden = false;
        dot.classList.remove('hidden');
      } else {
        banner.hidden = true;
        dot.classList.add('hidden');
      }
    }

    function draw(rows) {
      const c = $('chart');
      if (rows.length > 60) { c.textContent = 'More than 60 recorded events; use CSV for complete event detail.'; return; }
      if (!rows.length) { c.innerHTML = ''; return; }
      const max = Math.max(1, ...rows.flatMap(r => [r.a ?? 0, r.b ?? 0])), step = 890 / rows.length;
      let parts = '';
      rows.forEach((r, i) => {
        const x = i * step + 40, w = Math.min(18, step * 0.34);
        for (const [v, dx, col] of [[r.a, 0, '#285a47'], [r.b, w + 2, '#7bb99a']]) if (v !== null) parts += `<rect x="${x + dx}" y="${70 - v / max * 60}" width="${w}" height="${v / max * 60}" fill="${col}"/>`;
        parts += `<text x="${x + w}" y="85" text-anchor="middle" font-size="9">${esc(r.time.slice(0, 12))}</text>`;
      });
      const srSummary = rows.map(r => `${r.time}: In ${r.a ?? 'unknown'} mL, Out ${r.b ?? 'unknown'} mL`).join('; ');
      c.innerHTML = `<div class="sub">Recorded volumes · dark input / light runoff · missing values omitted · max ${fmt(max, 0)} mL</div><svg viewBox="0 0 980 90" role="img" aria-label="Recorded water volumes by event: ${esc(srSummary)}">${parts}</svg><div class="sr-only">${esc(srSummary)}</div>`;
    }

    function selectDate(d) {
      if (!validDate(d)) { $('date').value = db.active; return; }
      db.active = d;
      render();
      save();
      if ($('tab-review').getAttribute('aria-pressed') === 'true') reviewRecord();
      if ($('tab-history').getAttribute('aria-pressed') === 'true') overview();
      if (!$('dashboard').hidden) dashboard();
      if (!$('journal').hidden) $('j-date').value = db.active;
    }

    $('sheet').addEventListener('input', e => {
      const t = e.target;
      if (t.dataset.field) { rec.fields[t.dataset.field] = t.value; if (t.dataset.field === 'env-vpd-mid') rec.fields['env-vpd-mid__prov'] = 'measured'; }
      else if (t.dataset.row !== undefined) rec.events[Number(t.dataset.row)][t.dataset.key] = t.value;
      else if (['week', 'area', 'scale', 'customScale'].includes(t.id)) rec.fields[t.id] = t.value;
      else return;
      calculate();
      save();
    });

    $('scale').addEventListener('change', e => { rec.fields.scale = e.target.value; calculate(); save(); });
    $('date').addEventListener('change', e => selectDate(e.target.value));
    $('history').onchange = e => selectDate(e.target.value);
    $('new').onclick = () => { const d = prompt('Date for new or existing record (YYYY-MM-DD)', today()); if (d !== null) { if (validDate(d)) selectDate(d); else setStatus('Enter a valid date.'); } };
    $('clear').onclick = () => { if (confirm('Clear this date’s measurements? Export a backup first if needed.')) { db.records[db.active] = blank(); render(); save(); } };
    $('add').onclick = () => { if (rec.events.length >= 1000) { setStatus('Event limit reached'); return; } rec.events.push(blankEvent()); renderEvents(); calculate(); save(); };
    $('irr').onclick = e => { const b = e.target.closest('[data-remove]'); if (!b) return; const i = Number(b.dataset.remove); if (Object.values(rec.events[i]).some(Boolean) && !confirm('Delete this recorded event?')) return; rec.events.splice(i, 1); renderEvents(); calculate(); save(); };

const populated = r => !!r && (Object.entries(r.fields).some(([k, v]) => v.trim() && !/^(name-|week$|area$|scale$|customScale$)/.test(k)) || r.events.some(e => Object.values(e).some(v => v.trim())));

// GROW TENT FOOTPRINT & SPATIAL PLACEMENT ENGINE (2x2x4 & 4x4x8)
    // =========================================================================
    const TENT_ZONES = [
      { key: 'tent-pos-back-left', label: 'Back-Left', short: 'Back-L' },
      { key: 'tent-pos-back-right', label: 'Back-Right', short: 'Back-R' },
      { key: 'tent-pos-front-left', label: 'Front-Left (Door)', short: 'Front-L' },
      { key: 'tent-pos-front-right', label: 'Front-Right (Door)', short: 'Front-R' }
    ];

    const TENT_CONFIGS = {
      '2x2x4': {
        shortTitle: '2×2×4 ft Tent',
        label: '2×2×4 ft (Veg / Compact Canopy · 4 sq ft)',
        dimensions: '2 ft × 2 ft × 4 ft height',
        sqft: 4,
        spacingNote: '1.0 sq ft per plant (tight canopy; watch lateral crowding, lower airflow, and LED headroom under 4 ft ceiling)',
        agronomyTip: '2×2×4 ft Footprint (1 sq ft/plant): Keep plant height compact with early LST/topping due to the 4 ft ceiling, and run a clip fan below the canopy to prevent microclimate humidity pockets.'
      },
      '4x4x8': {
        shortTitle: '4×4×8 ft Flower Tent',
        label: '4×4×8 ft (Full Flower Canopy · 16 sq ft)',
        dimensions: '4 ft × 4 ft × 8 ft height',
        sqft: 16,
        spacingNote: '4.0 sq ft per plant (2×2 ft grid per plant; full 8 ft vertical headroom for stretch and double-layer SCROG)',
        agronomyTip: '4×4×8 ft Flower Footprint (4 sq ft / 2×2 ft per plant): Ample lateral room and 8 ft vertical headroom for 1.8×–2.5× flower stretch; verify even PPFD distribution across back corners vs. center.'
      }
    };

    function getActiveTentModel() {
      const m = rec?.fields?.['tent-model'];
      return (m === '4x4x8' || m === '2x2x4') ? m : '2x2x4';
    }

    function setActiveTent(model) {
      if (!rec) return;
      rec.fields['tent-model'] = model;
      save();
      renderTentFootprints();
      if (!$('diagnostic').hidden) runDiagnostic();
      const cfg = TENT_CONFIGS[model];
      setStatus(`Switched active footprint to ${cfg ? cfg.shortTitle : model}.`);
    }

    function autoFillTentDefault() {
      if (!rec) return;
      rec.fields['tent-pos-back-left'] = '0';
      rec.fields['tent-pos-back-right'] = '1';
      rec.fields['tent-pos-front-left'] = '2';
      rec.fields['tent-pos-front-right'] = '3';
      save();
      renderTentFootprints();
      if (!$('diagnostic').hidden) runDiagnostic();
      setStatus('Placed Slots 1–4 into Back-Left, Back-Right, Front-Left, and Front-Right.');
    }

    let activeTentPicker = null; // { zoneKey, containerId }

    function setTentZoneSlot(zoneKey, slotVal) {
      if (!rec) return;
      // Only swap if another corner holds this same slot index; never steal silently during cycling
      if (slotVal !== '') {
        for (const z of TENT_ZONES) {
          if (z.key !== zoneKey && rec.fields[z.key] === slotVal) {
            rec.fields[z.key] = rec.fields[zoneKey] || '';
          }
        }
      }
      rec.fields[zoneKey] = slotVal;
      activeTentPicker = null;
      save();
      renderTentFootprints();
      if (!$('diagnostic').hidden) runDiagnostic();
    }

    function openTentPadPicker(zoneKey, containerId, selectForDiag = false) {
      if (!rec) return;
      const cur = rec.fields[zoneKey] ?? '';
      if (selectForDiag && cur !== '') {
        const sel = $('diag-plant-select');
        if (sel) {
          sel.value = 'slot-' + cur;
          onDiagPlantChange();
          renderTentFootprints();
          return;
        }
      }
      if (activeTentPicker && activeTentPicker.zoneKey === zoneKey && activeTentPicker.containerId === containerId) {
        activeTentPicker = null;
      } else {
        activeTentPicker = { zoneKey, containerId };
      }
      renderTentFootprints();
    }

    function closeTentPadPicker() {
      activeTentPicker = null;
      renderTentFootprints();
    }

    function buildTentPickerPopoverHtml() {
      if (!activeTentPicker || !rec) return '';
      const zoneObj = TENT_ZONES.find(z => z.key === activeTentPicker.zoneKey);
      if (!zoneObj) return '';
      const curVal = rec.fields[zoneObj.key] ?? '';

      // Map which corner each slot currently occupies
      const slotLocationMap = {};
      for (const z of TENT_ZONES) {
        const v = rec.fields[z.key] ?? '';
        if (['0', '1', '2', '3'].includes(v)) slotLocationMap[v] = z.short;
      }

      const slotBtns = ['0', '1', '2', '3'].map(idxStr => {
        const idx = Number(idxStr);
        const name = (rec.fields['name-' + idx] || '').trim() || `Plant ${idx + 1}`;
        const where = slotLocationMap[idxStr];
        const isCurrent = curVal === idxStr;
        const statusTag = isCurrent
          ? 'Current'
          : (where ? `In ${where} (swap)` : 'Unassigned');
        const btnBg = isCurrent
          ? '#165b47'
          : (!where ? '#ecfdf5' : '#fff');
        const btnColor = isCurrent ? '#fff' : '#0f352b';
        const borderCol = !where ? '#10b981' : '#b4c9bf';
        return `<button type="button" onclick="setTentZoneSlot('${zoneObj.key}', '${idxStr}')"
          style="display:flex;justify-content:space-between;align-items:center;gap:6px;width:100%;padding:6px 9px;min-height:34px;border:1.5px solid ${borderCol};border-radius:7px;background:${btnBg};color:${btnColor};font-size:12px;text-align:left;">
          <span><strong>Slot ${idx + 1}:</strong> ${esc(name)}</span>
          <span class="mono" style="font-size:10px;opacity:0.88;">${esc(statusTag)}</span>
        </button>`;
      }).join('');

      return `<div style="margin-top:8px;background:#fff;border:2px solid #165b47;border-radius:10px;padding:9px 10px;box-shadow:0 6px 18px rgba(9,34,27,0.16);">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
          <strong style="font-size:12px;color:var(--ink);">📍 Assign ${esc(zoneObj.label)} Pad</strong>
          <button type="button" onclick="closeTentPadPicker()" style="min-height:24px;padding:1px 7px;font-size:11px;">✕</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:5px;">
          ${slotBtns}
          <button type="button" onclick="setTentZoneSlot('${zoneObj.key}', '')"
            style="width:100%;padding:5px 9px;min-height:30px;border:1px dashed #9eb5a8;border-radius:7px;background:#f8faf9;color:var(--muted);font-size:11.5px;">
            Clear Pad (Set Empty)
          </button>
        </div>
      </div>`;
    }

    function getPlantTentPositionLabel(slotIdx) {
      if (!rec) return '';
      const sStr = String(slotIdx);
      const found = TENT_ZONES.find(z => (rec.fields[z.key] ?? '') === sStr);
      return found ? found.label : '';
    }

    function getTentSpecSummary() {
      const model = getActiveTentModel();
      const cfg = TENT_CONFIGS[model];
      const mapParts = TENT_ZONES.map(z => {
        const idxStr = rec?.fields?.[z.key] ?? '';
        if (idxStr === '') return `${z.label}: Empty`;
        const idx = Number(idxStr);
        const name = (rec?.fields?.['name-' + idx] || '').trim() || `Plant ${idx + 1}`;
        return `${z.label}: Slot ${idx + 1} (${name})`;
      });
      return { ...cfg, model, fullMapString: mapParts.join(' | ') };
    }

    function buildTentFloorHtml(isDiagMode = false, containerId = 'dash') {
      const diagSelVal = $('diag-plant-select')?.value || 'all';
      const padsHtml = TENT_ZONES.map(z => {
        const idxStr = rec?.fields?.[z.key] ?? '';
        const hasPlant = idxStr !== '' && ['0', '1', '2', '3'].includes(idxStr);
        const idx = hasPlant ? Number(idxStr) : null;
        const name = hasPlant ? ((rec?.fields?.['name-' + idx] || '').trim() || `Plant ${idx + 1}`) : 'Empty Pad';
        const isSelectedInDiag = isDiagMode && hasPlant && diagSelVal === ('slot-' + idx);
        const isPickingThis = activeTentPicker && activeTentPicker.zoneKey === z.key && activeTentPicker.containerId === containerId;
        const subText = hasPlant ? `Slot ${idx + 1}` : 'Tap to choose';
        return `<button type="button" class="tent-pad ${hasPlant ? 'occupied' : ''} ${isSelectedInDiag || isPickingThis ? 'selected-triage' : ''}" onclick="openTentPadPicker('${z.key}', '${containerId}', ${isDiagMode})" title="${esc(z.label)}: ${esc(name)}">
          <span class="tent-pad-pos">${esc(z.short)}</span>
          <span class="tent-pad-plant">${esc(name)}</span>
          <span class="tent-pad-sub">${esc(subText)}</span>
        </button>`;
      }).join('');

      return `<span class="tent-back-label">BACK WALL / EXHAUST</span>${padsHtml}<span class="tent-door-label">FRONT ZIPPER DOOR</span>`;
    }

    function renderTentFootprints() {
      if (!rec) return;
      const model = getActiveTentModel();
      const cfg = TENT_CONFIGS[model];

      // Update toggle button states across Daily Log, Diagnostics, and Dashboard
      for (const prefix of ['', 'diag-', 'dash-']) {
        const b2 = $(prefix + 'btn-tent-2x2');
        const b4 = $(prefix + 'btn-tent-4x4');
        if (b2) b2.setAttribute('aria-pressed', String(model === '2x2x4'));
        if (b4) b4.setAttribute('aria-pressed', String(model === '4x4x8'));
      }

      const renderFloorWithPicker = (elId, isDiag, cid) => {
        const floorEl = $(elId);
        if (!floorEl) return;
        floorEl.className = 'tent-floor' + (model === '4x4x8' ? ' tent-4x4' : '');
        floorEl.innerHTML = buildTentFloorHtml(isDiag, cid);
        let popSlot = $(elId + '-picker-slot');
        if (!popSlot) {
          popSlot = document.createElement('div');
          popSlot.id = elId + '-picker-slot';
          floorEl.insertAdjacentElement('afterend', popSlot);
        }
        popSlot.innerHTML = (activeTentPicker && activeTentPicker.containerId === cid) ? buildTentPickerPopoverHtml() : '';
      };

      renderFloorWithPicker('daily-tent-floor', false, 'daily');
      renderFloorWithPicker('diag-tent-floor', true, 'diag');
      renderFloorWithPicker('dash-tent-floor', false, 'dash');

      display('tent-dim-badge', cfg.label);
      display('tent-agronomy-tip', cfg.agronomyTip);
      const flipVal = getFlipDate();
      if ($('dash-flip-date')) $('dash-flip-date').value = flipVal;
      const baseTl = computePlantHarvestTimeline(null, db.active);
      display('dash-flower-day-badge', baseTl
        ? (baseTl.flowerDay >= 1 ? `🌸 Bloom Day ${baseTl.flowerDay} (Week ${baseTl.flowerWeek})` : `🌱 Veg (${Math.abs(baseTl.flowerDay - 1)}d until flip)`)
        : 'Veg / Pre-Flip (Set Flip Date for Harvest Countdown)');
      display('dash-tent-subtitle', `${cfg.label} · ${getTentSpecSummary().fullMapString}`);
      renderDashTentRoster();

      const ctx = getSelectedPlantContext();
      const recognizedStrain = ctx.val !== 'all' ? findMatchingStrain(ctx.shortName) : null;
      const strainTag = recognizedStrain
        ? ` · 🧬 Recognized Genetics: ${recognizedStrain.lineage} (${recognizedStrain.flower}, Target ${recognizedStrain.ec}, Terps: ${recognizedStrain.terps.join('/')})`
        : '';
      display('diag-tent-spatial-note', (ctx.tentPosition
        ? `Selected plant sits in ${ctx.tentPosition} of your ${cfg.shortTitle} (${cfg.spacingNote}).`
        : `Active tent: ${cfg.shortTitle}. Tap any occupied pad above to target that corner plant.`) + strainTag);

      // Render 4 corner dropdown selectors in Daily Log
      const selWrap = $('daily-tent-selectors');
      if (selWrap) {
        const slotNames = [0, 1, 2, 3].map(i => (rec.fields['name-' + i] || '').trim() || `Plant ${i + 1}`);
        selWrap.innerHTML = TENT_ZONES.map(z => {
          const curVal = rec.fields[z.key] ?? '';
          return `<div class="tent-zone-select">
            <label>${esc(z.label)}</label>
            <select aria-label="${esc(z.label)} plant" onchange="setTentZoneSlot('${z.key}', this.value)">
              <option value="" ${curVal === '' ? 'selected' : ''}>— Empty —</option>
              ${slotNames.map((n, i) => `<option value="${i}" ${curVal === String(i) ? 'selected' : ''}>Slot ${i + 1}: ${esc(n)}</option>`).join('')}
            </select>
          </div>`;
        }).join('');
      }
    }

export {
  ENTRY_MODE_KEY, setDailyEntryMode, populateFastEntryFields,
  syncFromFastField, syncFastEvent0, autoCalcFastVpd, completeFastCheckIn,
  renderEvents, render, checked, read, calculate, evaluateDriftAlerts, draw,
  selectDate, populated,
  TENT_ZONES, TENT_CONFIGS, getActiveTentModel, setActiveTent,
  autoFillTentDefault, setTentZoneSlot, openTentPadPicker, closeTentPadPicker,
  buildTentPickerPopoverHtml, getPlantTentPositionLabel, getTentSpecSummary,
  buildTentFloorHtml, renderTentFootprints
};
