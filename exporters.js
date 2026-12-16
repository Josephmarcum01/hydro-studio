// =========================================================================
// js/reporting/exporters.js — CSV/JSON Exporters, Master Archive & QA Suite
// =========================================================================
import {
  AppState, $, snapshotFields, noteFields, eventFields,
  today, blankEvent, blank, esc, num, fmt, display, setStatus,
  save, validDate, validateDB, parseBackup
} from '../state/store.js';
import { journalEntries, journalOp, validateEntry, renderJournal } from '../state/journal-db.js';
import { HydroEngines, scaleFor, getFlipDate, FLIP_DATE_KEY, resolveReservoirEcFieldKey } from '../engines/calculations.js';
import { render, calculate, selectDate } from '../ui/daily-sheet.js';
import { dashboard, loadDashLayout, saveDashLayout, DASH_LAYOUT_KEY } from '../ui/command-hub.js';
import {
  loadCustomStrains, saveCustomStrains, loadHiddenStrains, saveHiddenStrains,
  renderStrainEncyclopedia
} from '../ui/strains-ui.js';

let db = new Proxy({}, { get: (_, p) => AppState.db[p], set: (_, p, v) => { AppState.db[p] = v; return true; } });
let rec = new Proxy({}, { get: (_, p) => AppState.rec?.[p], set: (_, p, v) => { if (AppState.rec) AppState.rec[p] = v; return true; } });

// 5. UNIFIED FULL-SYSTEM MASTER ARCHIVE (RECORDS + JOURNAL + STRAINS)
    // =========================================================================
    async function exportMasterArchive() {
      try {
        setStatus('Packaging Full Master Backup (all dates, journal photos/videos, custom & hidden strains)...');
        const jRows = await journalEntries();
        const masterPayload = {
          kind: 'hydro-studio-master-archive',
          schemaVersion: 103,
          exportedAt: new Date().toISOString(),
          recordsDB: db,
          journalEntries: jRows,
          customStrains: loadCustomStrains(),
          hiddenBuiltinStrains: loadHiddenStrains(),
          flipDate: getFlipDate(),
          dashLayout: loadDashLayout()
        };
        download('hydro-studio-MASTER-BACKUP-' + today() + '.json', JSON.stringify(masterPayload), 'application/json');
        setStatus(`Master Backup exported (${Object.keys(db.records).length} dates, ${jRows.length} journal items, ${loadCustomStrains().length} custom strains).`);
      } catch (err) {
        setStatus('Master Backup failed: ' + err.message);
      }
    }

    async function importMasterArchive(e) {
      const f = e.target.files[0];
      if (!f) return;
      try {
        if (f.size > 600e6) throw Error('Master backup exceeds 600 MB limit.');
        const rawParsed = JSON.parse(await f.text());
        const parsed = HydroEngines.schema.migrateMasterArchive(rawParsed);
        const validatedRecords = parseBackup(parsed.recordsDB);
        const rawJournal = Array.isArray(parsed.journalEntries) ? parsed.journalEntries.map(validateEntry) : [];
        const customArr = Array.isArray(parsed.customStrains) ? parsed.customStrains : [];
        const hiddenArr = Array.isArray(parsed.hiddenBuiltinStrains) ? parsed.hiddenBuiltinStrains : [];

        if (!confirm(`Restore Master Backup?
• ${Object.keys(validatedRecords.records).length} Daily Measurement Date(s)
• ${rawJournal.length} Photo & Equipment Journal Entries
• ${customArr.length} Custom Strain(s) & ${hiddenArr.length} Hidden Strain preference(s)

Matching dates/IDs will be updated while keeping non-conflicting local items.`)) {
          return;
        }

        if (AppState.storageBlocked) {
          setStatus('Storage conflict — reload page before restoring.');
          return;
        }

        db = {
          version: 7,
          active: validatedRecords.active,
          records: { ...db.records, ...validatedRecords.records }
        };
        save();

        if (rawJournal.length) {
          await journalOp('readwrite', s => { for (const r of rawJournal) s.put(r); });
        }

        const mergedCustomMap = new Map(loadCustomStrains().map(s => [s.name.toLowerCase(), s]));
        customArr.forEach(s => { if (s && s.name) mergedCustomMap.set(s.name.toLowerCase(), s); });
        saveCustomStrains([...mergedCustomMap.values()]);

        saveHiddenStrains([...loadHiddenStrains(), ...hiddenArr]);

        if (parsed.flipDate && validDate(parsed.flipDate)) {
          localStorage.setItem(FLIP_DATE_KEY, parsed.flipDate);
        }
        if (parsed.dashLayout && Array.isArray(parsed.dashLayout.order)) {
          saveDashLayout(parsed.dashLayout);
        }

        render();
        renderStrainEncyclopedia();
        renderJournal();
        dashboard();
        setStatus(`✅ Master Backup restored (${Object.keys(validatedRecords.records).length} dates & ${rawJournal.length} journal entries).`);
      } catch (err) {
        setStatus('Master Restore rejected: ' + err.message);
      } finally {
        e.target.value = '';
      }
    }

function download(name, data, type) { const u = URL.createObjectURL(new Blob([data], { type })); const a = document.createElement('a'); a.href = u; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 1000); }
    const csvCell = v => { let s = String(v ?? ''); if (/^[\s\uFEFF]*[=+\-@]/.test(s) && num(s) === null) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };

    $('csv').onclick = () => {
      const lines = [['Date', db.active], ['Week', rec.fields.week], ['Area', rec.fields.area], ['PPM scale', scaleFor(rec.fields) ?? 'Unknown'], []];
      for (const id of ['env', 'res', 'rw', 'sub', 'irr']) {
        lines.push([id.toUpperCase()]);
        for (const tr of $(id).rows) lines.push([...tr.cells].filter(td => !td.classList.contains('no-print')).map(td => td.querySelector('input,select,textarea')?.value ?? td.textContent.trim()));
        lines.push([]);
      }
      for (const [k, l] of snapshotFields) lines.push([l, rec.fields['snapshot-' + k]]);
      for (const [k, l] of noteFields) lines.push([l, rec.fields['note-' + k]]);
      download('measurement-' + db.active + '.csv', '\uFEFF' + lines.map(r => r.map(csvCell).join(',')).join('\r\n'), 'text/csv;charset=utf-8');
    };

    $('masterbackup').onclick = exportMasterArchive;
    $('masterrestore').onclick = () => $('masterfile').click();
    $('masterfile').onchange = importMasterArchive;
    $('backup').onclick = () => download('measurement-backup-' + today() + '.json', JSON.stringify(db, null, 2), 'application/json');
    $('restore').onclick = () => $('file').click();
    $('file').onchange = async e => {
      try {
        const f = e.target.files[0];
        if (!f) return;
        if (f.size > 10e6) throw Error('Backup too large');
        const x = parseBackup(JSON.parse(await f.text()));
        const conflicts = Object.keys(x.records).filter(d => Object.hasOwn(db.records, d));
        if (confirm('Import ' + Object.keys(x.records).length + ' date(s). ' + conflicts.length + ' existing date(s) will be replaced; other dates will be retained. Continue?')) {
          if (AppState.storageBlocked) { setStatus('Storage blocked — export work and reload before importing.'); return; }
          const old = db;
          AppState.db = { version: 7, active: x.active, records: { ...db.records, ...x.records } };
          if (!save()) { AppState.db = old; return; }
          render();
        }
      } catch (err) {
        setStatus('Restore rejected: ' + err.message);
      } finally {
        e.target.value = '';
      }
    };
    $('print').onclick = () => window.print();

    function stepDate(n) { const d = new Date(db.active + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); selectDate(d.toISOString().slice(0, 10)); }
    $('prev').onclick = () => stepDate(-1);
    $('next').onclick = () => stepDate(1);

    $('copyref').onclick = () => {
      const dates = Object.keys(db.records).filter(d => d < db.active).sort();
      if (!dates.length) { setStatus('No earlier date available'); return; }
      const source = dates.at(-1);
      if (!confirm('Copy plant names, scale, dry block, unplanted reference and block volume from ' + source + '? Existing reference fields will be replaced.')) return;
      for (const [k, v] of Object.entries(db.records[source].fields)) if (/^(name-|rw-(dry|unplanted|volume)-|tent-)/.test(k) || k === 'scale' || k === 'customScale') rec.fields[k] = v;
      render();
      save();
    };

    function filteredDates() {
      const a = $('range-start').value, b = $('range-end').value, q = $('history-search').value.trim().toLowerCase();
      return Object.keys(db.records).filter(d => (!a || d >= a) && (!b || d <= b) && (!q || [d, ...Object.values(db.records[d].fields)].join(' ').toLowerCase().includes(q))).sort().reverse();
    }

    function overview() {
      const dates = filteredDates();
      $('overviewbody').innerHTML = '<p class="sub">' + dates.length + ' saved date(s) · ' + (dates[dates.length - 1] || '—') + ' to ' + (dates[0] || '—') + '</p><table><thead><tr><th>Date</th><th>Week / area</th><th>Recorded events</th><th>Notes</th></tr></thead><tbody>' +
        dates.map(d => { const r = db.records[d]; return '<tr><td><button data-date="' + d + '">' + d + '</button></td><td>' + esc([r.fields.week, r.fields.area].filter(Boolean).join(' / ')) + '</td><td>' + r.events.filter(e => Object.values(e).some(v => String(v).trim())).length + '</td><td>' + esc((r.fields['note-health'] || '').slice(0, 100)) + '</td></tr>'; }).join('') + '</tbody></table>';
      $('overview').hidden = false;
      drawTrend(dates);
    }

    function openHistoryRange() {
      const allSortedDates = Object.keys(db.records).sort();
      if (!$('range-start').value) {
        $('range-start').value = allSortedDates[0] || db.active;
      }
      if (!$('range-end').value) {
        $('range-end').value = allSortedDates.at(-1) || db.active;
      }
      overview();
    }

    for (const k of ['range-start', 'range-end', 'history-search', 'trend-metric']) $(k).addEventListener('input', overview);

    function drawTrend(dates) {
      const key = $('trend-metric').value, arr = dates.slice().reverse().map(d => ({ d, v: num(db.records[d].fields[key]) })).filter(x => x.v !== null);
      if (!arr.length) { $('trend').textContent = 'No readings for this metric in the selected dates.'; return; }
      const lo = Math.min(...arr.map(x => x.v)), hi = Math.max(...arr.map(x => x.v)), span = hi - lo || 1, t0 = Date.parse(arr[0].d), dt = Date.parse(arr.at(-1).d) - t0 || 1;
      const points = arr.map(x => [55 + (Date.parse(x.d) - t0) / dt * 825, 110 - (x.v - lo) / span * 80]);
      $('trend').innerHTML = '<p class="sub">' + esc($('trend-metric').selectedOptions[0].textContent) + ' · ' + arr.length + ' recorded values · no interpolation</p><svg viewBox="0 0 930 145" role="img" aria-label="Historical measurement points"><path d="M55 15V110H880" stroke="#aabbb1" fill="none"/>' + points.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3.5" fill="#275347"/>`).join('') + `<text x="5" y="32" font-size="11">${fmt(hi, 2)}</text><text x="5" y="113" font-size="11">${fmt(lo, 2)}</text><text x="55" y="132" font-size="11">${arr[0].d}</text><text x="880" y="132" text-anchor="end" font-size="11">${arr.at(-1).d}</text></svg>`;
    }

    function weeklyReport() {
      const allSortedDates = Object.keys(db.records).sort();
      const start = $('range-start').value || allSortedDates[0] || db.active;
      const end = $('range-end').value || allSortedDates.at(-1) || db.active;
      const dt = new Date(start + 'T12:00:00Z');
      const endMs = Date.parse(end + 'T12:00:00Z');
      const totalDays = Math.max(1, Math.round((endMs - dt.getTime()) / 86400000) + 1);
      const totalWeeks = Math.min(104, Math.max(1, Math.ceil(totalDays / 7)));
      const fields = ['res-ph-mid', 'res-ec-mid', 'res-level-mid', 'env-temp-mid', 'env-rh-mid', 'sub-pre-0', 'sub-pre-1', 'sub-pre-2', 'sub-pre-3'];
      const rows = [];
      for (let w = 0; w < totalWeeks; w++) {
        const from = dt.toISOString().slice(0, 10);
        dt.setUTCDate(dt.getUTCDate() + 6);
        const rawTo = dt.toISOString().slice(0, 10);
        const to = rawTo > end ? end : rawTo;
        dt.setUTCDate(dt.getUTCDate() + 1);
        const ds = Object.keys(db.records).filter(d => d >= from && d <= to);
        const latest = ds.sort().reverse().find(d => fields.some(k => num(db.records[d].fields[k]) !== null));
        rows.push([w + 1, from + ' – ' + to, ds.length, latest || '—', ...fields.map(k => latest ? db.records[latest].fields[k] || '—' : '—')]);
      }
      const h = ['Grow Wk', 'Date range', 'Saved days', 'Latest reading date', 'Reservoir pH', 'EC (mS/cm)', 'Volume (L)', 'Air °F', 'RH %', ...[0, 1, 2, 3].map(i => 'Slot ' + (i + 1) + ' pre (g)')];
      $('weekly-print').innerHTML = '<h1>Continuous grow cycle summary</h1><p>' + start + ' to ' + end + ' (' + totalWeeks + ' week' + (totalWeeks === 1 ? '' : 's') + ') · Latest date with a reading in each week from grow start to finish; midday reservoir/environment and pre-measurement weights. Plant columns follow recorded slot numbers; verify identity if names changed. Blanks are unknown.</p><table><thead><tr>' + h.map(v => '<th>' + v + '</th>').join('') + '</tr></thead><tbody>' + rows.map(r => '<tr>' + r.map(v => '<td>' + esc(v) + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
      document.body.classList.add('print-weekly');
      window.print();
      document.body.classList.remove('print-weekly');
    }
    $('history-print').onclick = weeklyReport;

    $('allcsv').onclick = () => {
      const rows = [['Date', 'Section', 'Field', 'Value']];
      for (const d of Object.keys(db.records).sort()) {
        const r = db.records[d];
        for (const [k, v] of Object.entries(r.fields)) if (v !== '') rows.push([d, 'measurement', k, v]);
        r.events.forEach((event, i) => { for (const [k, v] of Object.entries(event)) if (v !== '') rows.push([d, 'event ' + (i + 1), k, v]); });
      }
      download('measurement-history-' + today() + '.csv', '\uFEFF' + rows.map(r => r.map(csvCell).join(',')).join('\r\n'), 'text/csv;charset=utf-8');
    };

    window.addEventListener('storage', e => { if (e.key === KEY && e.newValue !== AppState.lastRaw) { AppState.storageBlocked = true; setStatus('Another tab changed records — export a backup and reload.'); } });
    window.addEventListener('beforeunload', e => { if (!AppState.storageOK || AppState.storageBlocked) { e.preventDefault(); e.returnValue = ''; } });

// NON-DESTRUCTIVE INTEGRITY & QA SUITE
    // =========================================================================
    function runChecks() {
      const checks = [];
      const test = (name, fn) => { try { checks.push([name, !!fn()]); } catch { checks.push([name, false]); } };
      // Core numeric, date & security tests
      test('Missing vs zero distinction', () => HydroEngines.math.parseStrictNumber('') === null && HydroEngines.math.parseStrictNumber('0') === 0);
      test('Nondecimal and nonfinite rejected', () => HydroEngines.math.parseStrictNumber('0x10') === null && HydroEngines.math.parseStrictNumber('Infinity') === null);
      test('Calendar & leap-year date validation', () => !validDate('2026-02-30') && !validDate('2026-02-29') && validDate('2024-02-29'));
      test('CSV formula-injection escaping', () => csvCell('=1+1').includes("'=1+1"));
      test('HTML XSS escaping', () => esc('<script>') === '&lt;script&gt;');
      // EC & PPM edge cases
      test('EC to PPM 500 / 700 / 640 scales', () => HydroEngines.ec.ecToPpm(1.8, 500) === 900 && HydroEngines.ec.ecToPpm(1.8, 700) === 1260 && HydroEngines.ec.ecToPpm(1.8, 640) === 1152);
      test('4-digit µS/cm to mS/cm & simultaneous 500/640/700 PPM', () => { const c = HydroEngines.ec.normalizeMeterReading('1450', 'us'); return c && c.msCm === 1.45 && c.msExactStr === '1.45' && c.ppm500 === 725 && c.ppm640 === 928 && c.ppm700 === 1015; });
      test('3-decimal EC precision preserved (1394 µS -> 1.394 mS)', () => { const c = HydroEngines.ec.normalizeMeterReading('1394', 'us'); return c && c.msExactStr === '1.394'; });
      test('Unified 20.0 mS/cm ceiling across µS, mS & 500/640/700 PPM', () => HydroEngines.ec.normalizeMeterReading('20001', 'us') === null && HydroEngines.ec.normalizeMeterReading('20.1', 'ms') === null && HydroEngines.ec.normalizeMeterReading('10001', 'ppm500') === null && HydroEngines.ec.normalizeMeterReading('14001', 'ppm700') === null && HydroEngines.ec.normalizeMeterReading('14000', 'ppm700')?.msCm === 20);
      test('Reservoir EC target key mapping (res-ec-mid)', () => resolveReservoirEcFieldKey('res-ec-mid')?.fieldKey === 'res-ec-mid' && resolveReservoirEcFieldKey('res-mid')?.fieldKey === 'res-ec-mid');
      test('Bidirectional PPM (640 & 700) to µS/cm & mS/cm', () => { const c = HydroEngines.ec.normalizeMeterReading('1400', 'ppm700'); return c && c.msCm === 2.0 && c.usCm === 2000 && c.ppm500 === 1000; });
      test('Input vs. Runoff EC comparison & salt accumulation flag', () => { const i = HydroEngines.ec.normalizeMeterReading('1500', 'us'); const o = HydroEngines.ec.normalizeMeterReading('2150', 'us'); const d = HydroEngines.ec.compareInputVsRunoff(i, o); return d && d.deltaMs === 0.65 && d.level === 'warn'; });
      test('Custom PPM multiplier bounds', () => scaleFor({ scale: 'custom', customScale: '640' }) === 640 && scaleFor({ scale: 'custom', customScale: '0' }) === null && scaleFor({ scale: 'custom', customScale: '2500' }) === null);
      test('Flow-weighted EC Delta (ignores unmatched rows)', () => HydroEngines.ec.computeFlowWeightedEcDelta([{ scope: 'P1', inMl: '1000', outMl: '200', inEc: '1.5', outEc: '2.0' }, { scope: '', inMl: '500', outMl: '100', inEc: '1.0', outEc: '3.0' }]) === 0.5);
      // VPD & DLI edge cases
      test('Psychrometric VPD saturation & bounds', () => Math.abs(HydroEngines.vpd.computeLeafVpdKpa(68, 100, 68)) < 1e-9 && HydroEngines.vpd.computeLeafVpdKpa(68, 110, 68) === null && HydroEngines.vpd.computeLeafVpdKpa(200, 50, 75) === null);
      test('Leaf VPD 80°F air / 75°F leaf / 55% RH accuracy', () => Math.abs(HydroEngines.vpd.computeLeafVpdKpa(80, 55, 75) - 1.11) < 0.03);
      test('DLI calculation 18h & 12h photoperiods', () => HydroEngines.dli.computeDliMol(600, 18) === 38.88 && HydroEngines.dli.computeDliMol(900, 12) === 38.88 && HydroEngines.dli.computeDliMol(600, 0) === null);
      // Crop steering & dryback edge cases
      test('Crop steering: <30% VWC capillary floor alert', () => HydroEngines.steering.classifyDryback(28, 12).code === 'low_floor');
      test('Crop steering: Vegetative (8 pp) vs Generative (20 pp)', () => HydroEngines.steering.classifyDryback(55, 8).code === 'vegetative' && HydroEngines.steering.classifyDryback(45, 20).code === 'generative');
      // Unit conversions & mass-balance dosing edge cases
      test('Metric to US liquid fractions (tsp / tbsp / fl oz)', () => HydroEngines.units.mlToUsMeasure(4.93).includes('1 tsp') && HydroEngines.units.mlToUsMeasure(14.79).includes('1 tbsp') && HydroEngines.units.mlToUsMeasure(59.15).includes('2.00 fl oz'));
      test('Gallon to Liter conversion accuracy', () => HydroEngines.units.galToLiters(3.5) === 13.25 && HydroEngines.units.galToLiters(-1) === null);
      test('Mass-balance tote top-off calculation', () => { const res = HydroEngines.dosing.computeTopOffMassBalance(3.5, 1.8, 2.5, 1.8, { micro: 5, gro: 5, bloom: 7 }); return res && res.addGal === 1.0 && res.addMicro === 5.0 && res.addBloom === 7.0; });
      test('Mass-balance dilution-only when current EC is high', () => { const res = HydroEngines.dosing.computeTopOffMassBalance(3.5, 1.5, 2.5, 2.1, { micro: 5, gro: 5, bloom: 7 }); return res && res.addGal === 1.0 && res.addMicro === 0 && res.resultingEc === 1.5; });
      // Schema & backup validation edge cases
      test('Archive schema round-trip', () => validateDB(JSON.parse(JSON.stringify(db))).active === db.active);
      test('Malformed archive rejection', () => { try { validateDB({ version: 7, active: 'bad', records: {} }); return false; } catch { return true; } });
      test('Master archive schema migration & validation', () => HydroEngines.schema.migrateMasterArchive({ kind: 'hydro-studio-master-archive', schemaVersion: 103, recordsDB: db }).schemaVersion === 104);
      // Executive ticker module tests
      test('Executive mass-balance uptake & runoff %', () => { const mb = HydroEngines.executive.computeDailyMassBalance([{ scope: 'All Plants', inMl: '2000', outMl: '400' }]); return mb.inMl === 2000 && mb.uptakeMl === 1600 && mb.runoffPct === 20.0; });
      test('Executive VPD compliance calculation', () => { const vc = HydroEngines.executive.computeVpdCompliance({ 'env-vpd-on': '0.95', 'env-vpd-mid': '1.35', 'env-vpd-off': '1.80' }); return vc.total === 3 && vc.inBand === 2 && vc.pct === 67; });
      test('Executive cultivar leaderboard ranking', () => { const rk = HydroEngines.executive.rankCultivarPerformance({ 'name-0': 'A', 'name-1': 'B', 'rw-unplanted-1': '100', 'rw-planted-1': '450' }, []); return rk[0].name === 'B' && rk[0].estMassG === 350; });
      return checks;
    }

    $('qa').onclick = () => {
      calculate();
      const messages = [...new Set(errors)];
      const used = rec.events.filter(e => Object.values(e).some(v => String(v).trim())).length;
      const checks = [
        ['Date validity', validDate(db.active)],
        ['Storage writable', AppState.storageOK && !AppState.storageBlocked],
        ['PPM multiplier', scaleFor(rec.fields) !== null],
        ['Record schema', (() => { try { validateDB(db); return true; } catch { return false; } })()],
        ['Measurement range / consistency', !messages.length]
      ];
      $('auditbody').innerHTML = '<p class="sub">Read-only checks on this record. No measurements were changed. ' + used + ' populated event rows; ' + Object.keys(db.records).length + ' saved dates.</p>' +
        checks.map(([k, v]) => '<p><strong>' + esc(k) + '</strong> — ' + (v ? 'Pass' : 'Review required') + '</p>').join('') +
        (messages.length ? '<p class="warning">' + esc(messages.join(' · ')) + '</p>' : '<p>No consistency warnings detected. Missing data are not proof of valid operating conditions.</p>') +
        '<h3>Non-destructive software checks</h3>' + runChecks().map(([name, ok]) => '<p>' + esc(name) + ' — <strong>' + (ok ? 'PASS' : 'FAIL') + '</strong></p>').join('');
      $('audit').hidden = false;
    };
    $('closeaudit').onclick = () => $('audit').hidden = true;

    // Header Dropdown Action Router & PWA Install Hook
    function runHeaderToolAction(sel) {
      const action = sel.value;
      sel.value = '';
      if (!action) return;
      const targetBtn = $(action);
      if (targetBtn) targetBtn.click();
    }

    let installPrompt = null;
    window.addEventListener('beforeinstallprompt', e => {
      e.preventDefault();
      installPrompt = e;
      $('install').hidden = false;
      if ($('opt-install')) $('opt-install').hidden = false;
    });
    $('install').onclick = async () => {
      if (!installPrompt) return;
      await installPrompt.prompt();
      installPrompt = null;
      $('install').hidden = true;
      if ($('opt-install')) $('opt-install').hidden = true;
    };
    window.addEventListener('appinstalled', () => {
      $('install').hidden = true;
      if ($('opt-install')) $('opt-install').hidden = true;
    });

    // =========================================================================

export {
  download, csvCell, stepDate, filteredDates, overview, openHistoryRange,
  drawTrend, weeklyReport, exportMasterArchive, importMasterArchive,
  runChecks, runHeaderToolAction
};
