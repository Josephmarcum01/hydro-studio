// =========================================================================
// js/state/store.js — Reactive State Store, Schema Validation & Persistence
// =========================================================================
import { HydroEngines } from '../engines/calculations.js';

const $ = id => document.getElementById(id), KEY = 'hydro-log-v7', slots = ['on', 'mid', 'off'];
    const env = [['temp', 'Air temp (°F)'], ['rh', 'RH (%)'], ['vpd', 'VPD (kPa)'], ['co2', 'CO₂ (ppm)'], ['leaf', 'Leaf temp (°F)'], ['ppfd', 'PPFD (µmol/m²/s)'], ['dli', 'DLI (mol/m²/d)']];
    const res = [['level', 'Volume (L)'], ['ph', 'pH'], ['ec', 'EC (mS/cm)'], ['ppm', 'PPM (calc)', 1], ['temp', 'Temperature (°F)'], ['do', 'Dissolved O₂ (mg/L)'], ['added', 'Water added (L)']];
    const rw = [['dry', 'Dry block'], ['unplanted', 'Unplanted, wet/drained'], ['planted', 'Planted, wet/drained'], ['mass', 'Est. plant mass', 1], ['pct', 'Plant % of total', 1], ['retained', 'Reference water', 1], ['volume', 'Block volume (cm³)']];
    const sub = [['pre', 'Pre total weight (g)'], ['post', 'Post total weight (g)'], ['vwcpre', 'VWC pre (%)'], ['vwcpost', 'VWC post (%)'], ['delta', 'VWC change (pp)', 1], ['ec', 'Pore-water EC (mS/cm)'], ['temp', 'Root temp (°F)'], ['times', 'Pre/post times', 'text']];
    const snapshotFields = [['tankName', 'Reservoir ID'], ['startVol', 'Start volume (legacy units)'], ['endVol', 'End volume (legacy units)'], ['ph', 'Snapshot pH (time unspecified)'], ['ec', 'Snapshot EC (mS/cm)'], ['temp', 'Snapshot temperature (°F)'], ['doOrp', 'DO / ORP (as recorded)'], ['notes', 'Snapshot notes']];
    const noteFields = [['batch', 'Batch / stock tank ID'], ['source', 'Source-water pH / EC'], ['cal', 'Instrument / calibration date'], ['pump', 'Pump runtime / measured flow'], ['leak', 'Leak / equipment inspection'], ['san', 'Sanitizer / line cleaner'], ['ipm', 'IPM / lot / REI'], ['by', 'Recorded by'], ['health', 'Observations / plant health'], ['actions', 'Actions / follow-up'], ['extra', 'Additional notes']];
    const eventFields = ['phase', 'time', 'scope', 'inMl', 'inPh', 'inEc', 'solTemp', 'outMl', 'outPh', 'outEc', 'notes'];

    const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const blankEvent = () => Object.fromEntries(eventFields.map(k => [k, '']));
    const blank = () => ({
      fields: {
        week: '',
        area: '',
        scale: '500',
        'name-0': 'Lion Strength',
        'name-1': 'GG4',
        'name-2': 'GMO x Rootbeer',
        'name-3': 'Dirty Taxi',
        'tent-model': '2x2x4',
        'tent-pos-back-left': '0',
        'tent-pos-back-right': '1',
        'tent-pos-front-left': '2',
        'tent-pos-front-right': '3',
        'res-working-gal': '3.5',
        'gh-feed-strength': 'medium',
        'gh-feed-week': 'b3',
        'res-level-mid': '13.25'
      },
      events: Array.from({ length: 5 }, blankEvent)
    });

    let db = { version: 7, active: today(), records: {} }, rec, storageOK = true, errors = [], storageBlocked = false, lastRaw = null;
    let latestTelemetry = { midPh: null, ecDelta: null, midVpd: null, midTemp: null };

    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const num = s => s == null || !/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/.test(String(s).trim()) || !Number.isFinite(Number(s)) ? null : Number(s);
    const fmt = (n, d = 1) => n === null || !Number.isFinite(n) ? '—' : n.toFixed(d);
    const display = (id, v) => { const e = $(id); if (e) e.textContent = v; };
    function setStatus(s) { display('status', s); }

    function save(force = false) {
      if (storageBlocked && !force) { setStatus('Storage protected — back up your current work, then restore a valid backup.'); return false; }
      try {
        const current = localStorage.getItem(KEY);
        if (current !== lastRaw) { storageBlocked = true; setStatus('Another tab changed records — export a backup and reload.'); return false; }
        const raw = JSON.stringify(db);
        localStorage.setItem(KEY, raw);
        lastRaw = raw;
        storageOK = true;
        storageBlocked = false;
        setStatus('Saved locally · ' + new Date().toLocaleTimeString());
        return true;
      } catch (e) {
        storageOK = false;
        setStatus('Storage unavailable — export a JSON backup before closing.');
        return false;
      }
    }

    function validDate(s) {
      return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s)) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
    }

    function validateDB(x) {
      if (!x || ![2, 3, 4, 5, 6, 7].includes(x.version) || !validDate(x.active) || !x.records || typeof x.records !== 'object' || Array.isArray(x.records)) throw Error('Not a valid Studio v2–v7 backup');
      if (Object.keys(x.records).length > 2000) throw Error('Too many records for a single import');
      const out = { version: 7, active: x.active, records: {} };
      for (const [date, r] of Object.entries(x.records)) {
        if (!validDate(date) || !r || !r.fields || typeof r.fields !== 'object' || Array.isArray(r.fields) || !Array.isArray(r.events) || r.events.length > 1000 || Object.keys(r.fields).length > 400) throw Error('Invalid record: ' + date);
        const fields = {};
        for (const [k, v] of Object.entries(r.fields)) {
          if (!/^[\w-]+$/.test(k) || ['__proto__', 'constructor', 'prototype'].includes(k) || typeof v !== 'string' || v.length > 10000) throw Error('Invalid field');
          fields[k] = v;
        }
        out.records[date] = {
          fields,
          events: r.events.map(e => {
            if (!e || typeof e !== 'object' || Array.isArray(e)) throw Error('Invalid event');
            return Object.fromEntries(eventFields.map(k => {
              const v = e[k] ?? '';
              if (typeof v !== 'string' || v.length > 10000) throw Error('Invalid event field');
              return [k, v];
            }));
          })
        };
      }
      if (!Object.hasOwn(out.records, out.active) && Object.keys(out.records).length) throw Error('Active date missing from backup');
      return out;
    }

    function load() {
      try {
        lastRaw = localStorage.getItem(KEY);
        const raw = lastRaw ?? localStorage.getItem('hydro-log-v6') ?? localStorage.getItem('hydro-log-studio-v5') ?? localStorage.getItem('hydro-log-v4') ?? localStorage.getItem('hydro-log-v3') ?? localStorage.getItem('hydro-log-v2');
        if (raw) {
          db = parseBackup(JSON.parse(raw));
          lastRaw = localStorage.getItem(KEY);
        } else {
          const legacy = localStorage.getItem('hydroponic_cultivation_studio_db_v4');
          if (legacy) { db = parseBackup(JSON.parse(legacy)); lastRaw = localStorage.getItem(KEY); }
        }
        return true;
      } catch (e) {
        storageBlocked = true;
        setStatus('Saved data could not be read or storage is unavailable. Export a backup before closing.');
        return false;
      }
    }

    function field(id, type = 'number', label = '') {
      const val = rec.fields[id] ?? '';
      return `<input data-field="${esc(id)}" id="${esc(id)}" aria-label="${esc(label || id)}" type="${type === 'number' ? 'text' : type}" ${type === 'number' ? 'inputmode="decimal" class="numeric"' : ''} value="${esc(val)}">`;
    }

    function matrix(id, rows, columns, headers) {
      $(id).innerHTML = '<thead><tr><th>Measurement</th>' + headers.map(x => `<th>${x}</th>`).join('') + '</tr></thead><tbody>' +
        rows.map(([k, label, kind]) => `<tr><td>${esc(label)}</td>${columns.map(c => {
          const key = `${id}-${k}-${c}`;
          return kind === 1 ? `<td class="calc"><output id="${key}">—</output></td>` : `<td>${field(key, kind === 'text' ? 'text' : 'number', label + ' ' + c)}</td>`;
        }).join('')}</tr>`).join('') + '</tbody>';
    }


    // =========================================================================

function parseBackup(x) {
      if (x && [2, 3, 4, 5, 6, 7].includes(x.version)) return validateDB(x);
      if (x && x.schemaVersion === 4 && x.records && typeof x.records === 'object' && !Array.isArray(x.records)) {
        const entries = Object.entries(x.records); if (!entries.length || entries.length > 2000) throw Error('Invalid archive size');
        const records = {}; let active = null;
        for (const [id, r] of entries) {
          const converted = parseBackup(r), date = converted.active;
          if (Object.hasOwn(records, date)) throw Error('Multiple records on ' + date + '; export them separately or resolve duplicate dates first');
          records[date] = converted.records[date]; if (id === x.activeRecordId) active = date;
        }
        return validateDB({ version: 7, active: active || Object.keys(records).sort().at(-1), records });
      }
      if (!x || !validDate(x.metaDate) || !Array.isArray(x.cultivars) || x.cultivars.length !== 4 || !Array.isArray(x.irrigationRows) || x.irrigationRows.length > 1000 || !x.env || !x.rw || !x.sub || !x.sign) throw Error('Unrecognized legacy backup');
      const r = blank(), f = r.fields;
      const put = (k, v) => { if (v == null) return; if (!['string', 'number'].includes(typeof v) || String(v).length > 10000) throw Error('Invalid legacy value'); f[k] = String(v); };
      for (const [k] of snapshotFields) put('snapshot-' + k, x.reservoir?.[k]);
      put('week', x.metaWeek); put('area', x.metaStage);
      const rawScale = x.ppmScale;
      put('scale', rawScale === 'other' ? 'custom' : rawScale == null ? '500' : ['500', '700', '640'].includes(String(rawScale)) ? rawScale : 'custom');
      put('customScale', rawScale === 'other' ? x.customPpmFactor : !['500', '700', '640'].includes(String(rawScale)) && rawScale != null ? rawScale : x.customPpmFactor);
      x.cultivars.forEach((v, i) => put('name-' + i, v));
      for (const [k] of env) for (const t of ['target', ...slots]) put('env-' + k + '-' + t, x.env[k]?.[t]);
      for (const [k] of rw) for (let i = 0; i < 4; i++) if (['dry', 'unplanted', 'planted', 'volume'].includes(k)) put('rw-' + k + '-' + i, x.rw[k]?.[i]);
      for (const [old, k] of [['vwcPre', 'vwcpre'], ['vwcPost', 'vwcpost'], ['poreEc', 'ec'], ['rootTemp', 'temp']]) for (let i = 0; i < 4; i++) put('sub-' + k + '-' + i, x.sub[old]?.[i]);
      for (const [old, k] of [['batch', 'batch'], ['sanitizer', 'san'], ['ipm', 'ipm'], ['epa', 'extra'], ['health', 'health'], ['actions', 'actions'], ['recorded', 'by']]) put('note-' + k, x.sign[old]);
      f['note-extra'] = [f['note-extra'], x.notes, x.subReadingTimes ? 'Reading times: ' + x.subReadingTimes : '', 'Legacy import: original volume scope ' + (x.volScope || 'unspecified') + '. Review measurement basis before using ratios. Reservoir snapshot retained separately.'].filter(Boolean).join('\n');
      r.events = x.irrigationRows.map(e => {
        if (!e || typeof e !== 'object' || Array.isArray(e)) throw Error('Invalid legacy event');
        const row = blankEvent();
        for (const k of eventFields) { const v = e[k] ?? ''; if (!['string', 'number'].includes(typeof v) || String(v).length > 10000) throw Error('Invalid legacy event field'); row[k] = String(v); }
        if (x.volScope !== 'zone_total') {
          if (row.inMl !== '' || row.outMl !== '') row.notes = [row.notes, 'Legacy volume scope ' + (x.volScope || 'unspecified') + ': input ' + (row.inMl || 'unknown') + ' mL; return ' + (row.outMl || 'unknown') + ' mL (verify totals)'].filter(Boolean).join(' | ');
          row.inMl = ''; row.outMl = '';
        }
        row.scope = '';
        return row;
      });
      return validateDB({ version: 7, active: x.metaDate, records: { [x.metaDate]: r } });
    }

export const AppState = {
  get db() { return db; },
  set db(v) { db = v; },
  get rec() { return rec; },
  set rec(v) { rec = v; },
  get storageOK() { return storageOK; },
  set storageOK(v) { storageOK = v; },
  get errors() { return errors; },
  set errors(v) { errors = v; },
  get storageBlocked() { return storageBlocked; },
  set storageBlocked(v) { storageBlocked = v; },
  get lastRaw() { return lastRaw; },
  set lastRaw(v) { lastRaw = v; },
  get latestTelemetry() { return latestTelemetry; },
  set latestTelemetry(v) { latestTelemetry = v; }
};

export {
  $, KEY, slots, env, res, rw, sub, snapshotFields, noteFields, eventFields,
  today, blankEvent, blank, esc, num, fmt, display, setStatus,
  save, validDate, validateDB, load, field, matrix, parseBackup
};
