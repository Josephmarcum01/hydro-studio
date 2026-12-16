// =========================================================================
// js/engines/calculations.js — Pure Agronomic Math, 4-Digit EC, VPD & GH Dosing
// =========================================================================
import { AppState, $, esc, num, fmt, display, setStatus, save, slots, validDate, blankEvent } from '../state/store.js';
import { render, calculate, renderTentFootprints } from '../ui/daily-sheet.js';
import { workspace } from '../ui/command-hub.js';
import { runDiagnostic } from './diagnostics.js';

// MODULAR TESTABLE AGRONOMIC & SCHEMA ENGINES (`window.HydroEngines`)
    // Pure, deterministic functions with zero DOM side effects
    // =========================================================================
    const SCHEMA_VERSIONS = {
      records: 7,
      masterArchive: 104,
      journal: 1,
      strains: 1
    };

    const HydroEngines = {
      SCHEMA_VERSIONS,

      math: {
        parseStrictNumber(s) {
          if (s == null) return null;
          const str = String(s).trim();
          if (!str || !/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/.test(str)) return null;
          const n = Number(str);
          return Number.isFinite(n) ? n : null;
        },
        round(n, d = 2) {
          return Number.isFinite(n) ? Number(n.toFixed(d)) : null;
        }
      },

      units: {
        ML_PER_TSP: 4.92892159,
        ML_PER_TBSP: 14.7867648,
        ML_PER_FLOZ: 29.5735296,
        LITERS_PER_GAL: 3.785411784,

        formatFraction(val) {
          const whole = Math.floor(val + 1e-6);
          const rem = val - whole;
          const fracs = [
            [0, ''], [0.125, '⅛'], [0.25, '¼'], [0.333, '⅓'], [0.375, '⅜'],
            [0.5, '½'], [0.625, '⅝'], [0.667, '⅔'], [0.75, '¾'], [0.875, '⅞'], [1, '']
          ];
          let best = fracs[0], bestDiff = 99;
          for (const f of fracs) {
            const d = Math.abs(rem - f[0]);
            if (d < bestDiff) { bestDiff = d; best = f; }
          }
          if (best[0] === 1) return String(whole + 1);
          if (whole === 0) return best[1] || '0';
          return best[1] ? `${whole} ${best[1]}` : String(whole);
        },

        mlToUsMeasure(ml) {
          const v = Number(ml);
          if (!Number.isFinite(v) || v <= 0) return '0 tsp';
          const tsp = v / this.ML_PER_TSP;
          const tbsp = v / this.ML_PER_TBSP;
          const floz = v / this.ML_PER_FLOZ;
          if (v < 14.8) {
            return tsp < 0.2 ? `${tsp.toFixed(2)} tsp` : `${this.formatFraction(tsp)} tsp`;
          }
          if (v < 44.3) {
            return `${this.formatFraction(tbsp)} tbsp / ${this.formatFraction(tsp)} tsp (${floz.toFixed(2)} fl oz)`;
          }
          return `${floz.toFixed(2)} fl oz (${this.formatFraction(tbsp)} tbsp)`;
        },

        galToLiters(gal) {
          const g = Number(gal);
          return Number.isFinite(g) && g >= 0 ? +(g * this.LITERS_PER_GAL).toFixed(2) : null;
        }
      },

      vpd: {
        computeLeafVpdKpa(airF, rhPct, leafF) {
          if (![airF, rhPct, leafF].every(Number.isFinite)) return null;
          if (rhPct < 0 || rhPct > 100 || airF < -40 || airF > 150 || leafF < -40 || leafF > 150) return null;
          const satKpa = f => {
            const c = (f - 32) * 5 / 9;
            return 0.61078 * Math.exp((17.27 * c) / (c + 237.3));
          };
          return satKpa(leafF) - satKpa(airF) * (rhPct / 100);
        }
      },

      dli: {
        computeDliMol(ppfd, photoperiodHours) {
          if (![ppfd, photoperiodHours].every(Number.isFinite)) return null;
          if (ppfd < 0 || photoperiodHours <= 0 || photoperiodHours > 24) return null;
          return +((ppfd * photoperiodHours * 3600) / 1000000).toFixed(2);
        }
      },

      ec: {
        ecToPpm(ecMsCm, scaleFactor) {
          if (![ecMsCm, scaleFactor].every(Number.isFinite) || ecMsCm < 0 || scaleFactor <= 0 || scaleFactor > 2000) return null;
          return Math.round(ecMsCm * scaleFactor);
        },
        MAX_EC_MS: 20.0,
        formatEcPrecision(msCm) {
          if (!Number.isFinite(msCm)) return '';
          const rounded3 = +msCm.toFixed(3);
          const s3 = rounded3.toFixed(3);
          // Preserve exact 3rd decimal when non-zero (e.g., 1.394 -> "1.394"), otherwise format cleanly to 2 decimals ("1.45")
          return s3.endsWith('0') ? rounded3.toFixed(2) : s3;
        },
        normalizeMeterReading(rawValue, unit, activePpmScale = 500) {
          const v = HydroEngines.math.parseStrictNumber(rawValue);
          if (v === null || v < 0) return null;
          let msCm = null;
          if (unit === 'us') {
            msCm = v / 1000;
          } else if (unit === 'ms') {
            msCm = v;
          } else if (unit === 'ppm500') {
            msCm = v / 500;
          } else if (unit === 'ppm640') {
            msCm = v / 640;
          } else if (unit === 'ppm700') {
            msCm = v / 700;
          } else if (unit === 'ppm_active') {
            const sc = Number(activePpmScale);
            if (!Number.isFinite(sc) || sc <= 0) return null;
            msCm = v / sc;
          } else {
            return null;
          }
          // Enforce one unified physical maximum ceiling (20.0 mS/cm = 20,000 µS/cm) across all units
          if (!Number.isFinite(msCm) || msCm > this.MAX_EC_MS + 1e-9) return null;
          const usCm = Math.round(msCm * 1000);
          const msExactStr = this.formatEcPrecision(msCm);
          return {
            msCm: +msCm.toFixed(3),
            msExactStr,
            msCm2: +msCm.toFixed(2),
            usCm,
            ppm500: Math.round(msCm * 500),
            ppm640: Math.round(msCm * 640),
            ppm700: Math.round(msCm * 700)
          };
        },
        compareInputVsRunoff(inConv, outConv) {
          if (!inConv || !outConv) return null;
          const deltaMs = +(outConv.msCm - inConv.msCm).toFixed(3);
          const deltaUs = outConv.usCm - inConv.usCm;
          const delta500 = outConv.ppm500 - inConv.ppm500;
          const delta640 = outConv.ppm640 - inConv.ppm640;
          const delta700 = outConv.ppm700 - inConv.ppm700;
          let status = 'Balanced Uptake (Δ −0.20 to +0.50 mS/cm)';
          let level = 'ok';
          if (deltaMs > 0.50) {
            status = '⚠️ Salt Accumulation (Δ > +0.50 mS/cm · Leach/Flush)';
            level = 'warn';
          } else if (deltaMs < -0.25) {
            status = '📉 Heavy Nutrient Uptake (Δ < −0.25 mS/cm · Feed Strong)';
            level = 'info';
          }
          return { deltaMs, deltaUs, delta500, delta640, delta700, status, level };
        },
        computeFlowWeightedEcDelta(events) {
          let pairedIw = 0, pairedIv = 0, pairedOw = 0, pairedOv = 0;
          for (const ev of (events || [])) {
            const a = HydroEngines.math.parseStrictNumber(ev.inMl);
            const b = HydroEngines.math.parseStrictNumber(ev.outMl);
            const ie = HydroEngines.math.parseStrictNumber(ev.inEc);
            const oe = HydroEngines.math.parseStrictNumber(ev.outEc);
            if (a !== null && b !== null && a > 0 && b > 0 && ie !== null && oe !== null && String(ev.scope || '').trim()) {
              pairedIw += ie * a; pairedIv += a;
              pairedOw += oe * b; pairedOv += b;
            }
          }
          if (!pairedIv || !pairedOv) return null;
          return +((pairedOw / pairedOv) - (pairedIw / pairedIv)).toFixed(3);
        }
      },

      steering: {
        classifyDryback(avgPreVwc, drybackPp) {
          if (avgPreVwc !== null && avgPreVwc < 30) {
            return { code: 'low_floor', label: 'Low VWC Floor (<30%)' };
          }
          if (drybackPp === null || !Number.isFinite(drybackPp)) {
            return { code: 'unknown', label: 'Awaiting VWC Readings' };
          }
          if (drybackPp < 5) return { code: 'saturated', label: 'Saturated / Low Dryback (<5 pp)' };
          if (drybackPp <= 11) return { code: 'vegetative', label: 'Vegetative Steer (5–10 pp)' };
          if (drybackPp <= 30) return { code: 'generative', label: 'Generative Steer (15–30 pp)' };
          return { code: 'excessive', label: 'Excessive Dryback (>30 pp)' };
        }
      },

      dosing: {
        computeTopOffMassBalance(targetGal, targetEc, curGal, curEc, perGalSpec, isFlush = false) {
          if (![targetGal, targetEc, curGal, curEc].every(Number.isFinite) || targetGal <= 0 || curGal <= 0 || curGal > targetGal) {
            return null;
          }
          const addGal = +(targetGal - curGal).toFixed(2);
          const addLiters = +(addGal * HydroEngines.units.LITERS_PER_GAL).toFixed(2);
          if (addGal <= 0.05) {
            return { addGal: 0, addLiters: 0, addMicro: 0, addGro: 0, addBloom: 0, resultingEc: curEc };
          }
          const neededEcGal = +(targetGal * targetEc - curGal * curEc).toFixed(4);
          if (isFlush || neededEcGal <= 0.05 || targetEc <= 0) {
            return {
              addGal,
              addLiters,
              addMicro: 0,
              addGro: 0,
              addBloom: 0,
              resultingEc: +((curGal * curEc) / targetGal).toFixed(2)
            };
          }
          const equivFeedGal = neededEcGal / targetEc;
          return {
            addGal,
            addLiters,
            addMicro: +(perGalSpec.micro * equivFeedGal).toFixed(1),
            addGro: +(perGalSpec.gro * equivFeedGal).toFixed(1),
            addBloom: +(perGalSpec.bloom * equivFeedGal).toFixed(1),
            resultingEc: +targetEc.toFixed(2)
          };
        }
      },

      schema: {
        migrateMasterArchive(raw) {
          if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
            throw Error('Archive root must be a JSON object.');
          }
          if (raw.kind !== 'hydro-studio-master-archive') {
            throw Error('Unrecognized archive kind (expected hydro-studio-master-archive).');
          }
          const ver = Number(raw.schemaVersion || 103);
          if (!Number.isFinite(ver) || ver < 100 || ver > 200) {
            throw Error(`Unsupported archive schemaVersion: ${raw.schemaVersion}`);
          }
          if (!raw.recordsDB || typeof raw.recordsDB !== 'object') {
            throw Error('Missing recordsDB in master archive.');
          }
          return {
            ...raw,
            schemaVersion: SCHEMA_VERSIONS.masterArchive,
            migratedFrom: ver
          };
        }
      },

      executive: {
        computeDailyMassBalance(events) {
          let inMl = 0, outMl = 0, pairedIn = 0, pairedOut = 0;
          for (const ev of (events || [])) {
            const a = HydroEngines.math.parseStrictNumber(ev.inMl);
            const b = HydroEngines.math.parseStrictNumber(ev.outMl);
            if (a !== null && a > 0) inMl += a;
            if (b !== null && b > 0) outMl += b;
            if (a !== null && b !== null && a > 0 && String(ev.scope || '').trim()) {
              pairedIn += a;
              pairedOut += b;
            }
          }
          const uptakeMl = Math.max(0, inMl - outMl);
          const runoffPct = pairedIn > 0 ? +((pairedOut / pairedIn) * 100).toFixed(1) : null;
          return {
            inMl: Math.round(inMl),
            outMl: Math.round(outMl),
            uptakeMl: Math.round(uptakeMl),
            runoffPct
          };
        },
        computeVpdCompliance(fields) {
          const slotsList = ['on', 'mid', 'off'];
          let total = 0, inBand = 0, tooLow = 0, tooHigh = 0;
          for (const s of slotsList) {
            const v = HydroEngines.math.parseStrictNumber(fields?.['env-vpd-' + s]);
            if (v !== null && v >= 0) {
              total++;
              if (v < 0.75) tooLow++;
              else if (v > 1.65) tooHigh++;
              else inBand++;
            }
          }
          const pct = total > 0 ? Math.round((inBand / total) * 100) : null;
          return { total, inBand, tooLow, tooHigh, pct };
        },
        rankCultivarPerformance(fields, events, tentModel = '2x2x4') {
          const sqftPerPlant = tentModel === '4x4x8' ? 4.0 : 1.0;
          const posBySlot = {};
          const zones = [
            ['tent-pos-back-left', 'Back-L'],
            ['tent-pos-back-right', 'Back-R'],
            ['tent-pos-front-left', 'Front-L'],
            ['tent-pos-front-right', 'Front-R']
          ];
          for (const [zk, zlbl] of zones) {
            const sv = fields?.[zk];
            if (['0', '1', '2', '3'].includes(sv)) posBySlot[Number(sv)] = zlbl;
          }

          const rows = [];
          for (let i = 0; i < 4; i++) {
            const name = (fields?.['name-' + i] || '').trim() || `Plant ${i + 1}`;
            const unplanted = HydroEngines.math.parseStrictNumber(fields?.['rw-unplanted-' + i]);
            const planted = HydroEngines.math.parseStrictNumber(fields?.['rw-planted-' + i]);
            const estMassG = (unplanted !== null && planted !== null && planted >= unplanted) ? +(planted - unplanted).toFixed(1) : null;
            const poreEc = HydroEngines.math.parseStrictNumber(fields?.['sub-ec-' + i]);
            const vwcPre = HydroEngines.math.parseStrictNumber(fields?.['sub-vwcpre-' + i]);
            const vwcPost = HydroEngines.math.parseStrictNumber(fields?.['sub-vwcpost-' + i]);
            const swingPp = (vwcPre !== null && vwcPost !== null) ? +(vwcPost - vwcPre).toFixed(1) : null;

            let scopedInMl = 0, scopedOutMl = 0, ecDelta = null;
            for (const ev of (events || [])) {
              const sc = (ev.scope || '').trim().toLowerCase();
              if (sc === name.toLowerCase() || sc === `slot ${i + 1}` || sc === `plant ${i + 1}` || sc === 'all plants') {
                const a = HydroEngines.math.parseStrictNumber(ev.inMl);
                const b = HydroEngines.math.parseStrictNumber(ev.outMl);
                const ie = HydroEngines.math.parseStrictNumber(ev.inEc);
                const oe = HydroEngines.math.parseStrictNumber(ev.outEc);
                if (a !== null && a > 0) scopedInMl += (sc === 'all plants' ? a / 4 : a);
                if (b !== null && b > 0) scopedOutMl += (sc === 'all plants' ? b / 4 : b);
                if (ie !== null && oe !== null) ecDelta = +(oe - ie).toFixed(2);
              }
            }

            // Composite performance index prioritizing est biomass, uptake volume, and root stability
            const stabilityPenalty = (ecDelta !== null && ecDelta > 0.50) ? 25 : ((vwcPre !== null && vwcPre < 30) ? 20 : 0);
            const score = Math.round((estMassG || 0) * 0.4 + (scopedInMl * 0.05) + 50 - stabilityPenalty);
            rows.push({
              slotIdx: i,
              name,
              position: posBySlot[i] || `Slot ${i + 1}`,
              sqft: sqftPerPlant,
              estMassG,
              uptakeMl: Math.round(scopedInMl),
              runoffMl: Math.round(scopedOutMl),
              poreEc,
              ecDelta,
              swingPp,
              score
            });
          }
          return rows.sort((a, b) => b.score - a.score || b.uptakeMl - a.uptakeMl);
        }
      }
    };
    window.HydroEngines = HydroEngines;

let db = new Proxy({}, { get: (_, p) => AppState.db[p], set: (_, p, v) => { AppState.db[p] = v; return true; } });
let rec = new Proxy({}, { get: (_, p) => AppState.rec?.[p], set: (_, p, v) => { if (AppState.rec) AppState.rec[p] = v; return true; } });
let errors = new Proxy([], { get: (_, p) => typeof Array.prototype[p] === 'function' ? Array.prototype[p].bind(AppState.errors) : AppState.errors[p], set: (_, p, v) => { AppState.errors[p] = v; return true; } });

function scaleFor(f) {
  const n = num(f.scale === 'custom' ? f.customScale : (f.scale || '500'));
  return n !== null && n > 0 && n <= 2000 ? n : null;
}

// 4-DIGIT EC METER CONVERTER & OVERWRITE-PROTECTED DAILY LOG TRANSFER
    // =========================================================================
    function toggleEcConverterPanel(forceState) {
      const panel = $('ec-converter-panel');
      if (!panel) return;
      const next = typeof forceState === 'boolean' ? forceState : panel.hidden;
      panel.hidden = !next;
      if (next) renderEcConverter();
    }

    function formatConversionTableHtml(conv, labelPrefix) {
      if (!conv) return '';
      return `
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px;">
          <span><strong>${conv.usCm.toLocaleString()} µS/cm</strong> &middot; <strong>${conv.msExactStr} mS/cm</strong></span>
        </div>
        <div style="margin-top:3px;display:flex;flex-wrap:wrap;gap:5px;">
          <span style="background:#e0f2fe;color:#0c4a6e;padding:1px 6px;border-radius:4px;font-weight:700;">500: ${conv.ppm500} PPM</span>
          <span style="background:#fef3c7;color:#78350f;padding:1px 6px;border-radius:4px;font-weight:700;">640: ${conv.ppm640} PPM</span>
          <span style="background:#f3e8ff;color:#581c87;padding:1px 6px;border-radius:4px;font-weight:700;">700: ${conv.ppm700} PPM</span>
        </div>
      `;
    }

    function renderEcConverter() {
      const inVal = $('ec-conv-in-val')?.value ?? '';
      const inUnit = $('ec-conv-in-unit')?.value ?? 'us';
      const outVal = $('ec-conv-out-val')?.value ?? '';
      const outUnit = $('ec-conv-out-unit')?.value ?? 'us';
      const activeScale = scaleFor(rec?.fields || {}) || 500;

      const inConv = HydroEngines.ec.normalizeMeterReading(inVal, inUnit, activeScale);
      const outConv = HydroEngines.ec.normalizeMeterReading(outVal, outUnit, activeScale);

      const inBox = $('ec-conv-in-readout');
      const outBox = $('ec-conv-out-readout');
      const cmpBar = $('ec-conv-compare-bar');

      if (inBox) {
        if (String(inVal).trim() === '') {
          inBox.innerHTML = 'Enter 4-digit µS/cm (e.g. <strong>1450</strong>) or mS/cm (<strong>1.45</strong>).';
        } else if (!inConv) {
          inBox.innerHTML = '<span class="warning">Invalid reading (max 20.0 mS/cm · 20,000 µS/cm · 10k/12.8k/14k PPM).</span>';
        } else {
          inBox.innerHTML = formatConversionTableHtml(inConv, 'Input');
        }
      }

      if (outBox) {
        if (String(outVal).trim() === '') {
          outBox.innerHTML = 'Optional: enter runoff reading to compare Out − In.';
        } else if (!outConv) {
          outBox.innerHTML = '<span class="warning">Invalid runoff reading (max 20.0 mS/cm · 20,000 µS/cm · 10k/12.8k/14k PPM).</span>';
        } else {
          outBox.innerHTML = formatConversionTableHtml(outConv, 'Runoff');
        }
      }

      if (cmpBar) {
        if (inConv && outConv) {
          const cmp = HydroEngines.ec.compareInputVsRunoff(inConv, outConv);
          const sign = cmp.deltaMs >= 0 ? '+' : '';
          const deltaStr = HydroEngines.ec.formatEcPrecision(Math.abs(cmp.deltaMs));
          cmpBar.innerHTML = `
            <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:6px;">
              <span><strong>Input vs. Runoff EC Delta (Out − In):</strong>
                <span class="mono" style="font-weight:800;color:var(--ink);">${sign}${deltaStr} mS/cm (${sign}${cmp.deltaUs} µS/cm)</span>
                &middot; <span class="mono">500: ${sign}${cmp.delta500}</span> | <span class="mono">640: ${sign}${cmp.delta640}</span> | <span class="mono">700: ${sign}${cmp.delta700} PPM</span>
              </span>
              <span style="font-weight:700;color:${cmp.level === 'warn' ? 'var(--err-ink)' : 'var(--calc-ink)'};">${esc(cmp.status)}</span>
            </div>
          `;
        } else if (inConv) {
          cmpBar.innerHTML = `<strong>Ready to Transfer:</strong> Input <strong>${inConv.msExactStr} mS/cm</strong> (${inConv.usCm} µS/cm · ${inConv.ppm500} / ${inConv.ppm640} / ${inConv.ppm700} PPM). Add a Runoff reading on the right to see live EC Delta.`;
        } else if (outConv) {
          cmpBar.innerHTML = `<strong>Ready to Transfer:</strong> Runoff <strong>${outConv.msExactStr} mS/cm</strong> (${outConv.usCm} µS/cm · ${outConv.ppm500} / ${outConv.ppm640} / ${outConv.ppm700} PPM).`;
        } else {
          cmpBar.innerHTML = `<span class="sub">Enter an Input and/or Runoff meter value above for simultaneous 500 / 640 / 700 PPM conversion and safe transfer into your Daily Log.</span>`;
        }
      }

      // Hide any stale overwrite warning when user edits inputs
      const guardBox = $('ec-transfer-guard-box');
      if (guardBox) guardBox.hidden = true;
    }

    function resolveReservoirEcFieldKey(targetKey) {
      if (targetKey === 'res-ec-mid' || targetKey === 'res-mid') return { fieldKey: 'res-ec-mid', slot: 'mid', label: 'Reservoir EC (Midday)' };
      if (targetKey === 'res-ec-on' || targetKey === 'res-on') return { fieldKey: 'res-ec-on', slot: 'on', label: 'Reservoir EC (On +1h)' };
      if (targetKey === 'res-ec-off' || targetKey === 'res-off') return { fieldKey: 'res-ec-off', slot: 'off', label: 'Reservoir EC (Off +1h)' };
      return null;
    }

    function executeProtectedEcTransfer(targetKey, inConv, outConv, forceOverwrite = false) {
      if (!rec) return;
      const conflicts = [];
      const plan = [];

      const resTarget = resolveReservoirEcFieldKey(targetKey);
      if (resTarget) {
        if (!inConv) { setStatus('Enter an Input EC reading to transfer to Reservoir.'); return; }
        const existingVal = (rec.fields[resTarget.fieldKey] || '').trim();
        if (existingVal !== '') {
          conflicts.push({ label: resTarget.label, oldVal: existingVal + ' mS/cm', newVal: inConv.msExactStr + ' mS/cm' });
        }
        plan.push(() => {
          rec.fields[resTarget.fieldKey] = inConv.msExactStr;
          // Clean up any legacy orphan alias key if present
          if (Object.hasOwn(rec.fields, 'res-' + resTarget.slot)) delete rec.fields['res-' + resTarget.slot];
          if (resTarget.fieldKey === 'res-ec-mid' && $('fast-res-ec-mid')) {
            $('fast-res-ec-mid').value = inConv.msExactStr;
          }
        });
      } else if (targetKey.startsWith('sub-')) {
        const slotIdx = Number(targetKey.split('-')[1]);
        const chosen = outConv || inConv;
        if (!chosen) { setStatus('Enter an EC reading to transfer to Substrate Pore-Water EC.'); return; }
        const fieldKey = `sub-ec-${slotIdx}`;
        const existingVal = (rec.fields[fieldKey] || '').trim();
        const pName = (rec.fields[`name-${slotIdx}`] || '').trim() || `Plant ${slotIdx + 1}`;
        if (existingVal !== '') conflicts.push({ label: `${pName} Pore-Water EC`, oldVal: existingVal + ' mS/cm', newVal: chosen.msExactStr + ' mS/cm' });
        plan.push(() => { rec.fields[fieldKey] = chosen.msExactStr; });
      } else if (targetKey === 'irr-next-blank' || targetKey.startsWith('irr-')) {
        if (!inConv && !outConv) { setStatus('Enter an Input and/or Runoff EC reading first.'); return; }
        let rowIdx = 0;
        if (targetKey === 'irr-next-blank') {
          const blankIdx = rec.events.findIndex(ev => !(ev.inEc || '').trim() && !(ev.outEc || '').trim());
          if (blankIdx !== -1) {
            rowIdx = blankIdx;
          } else {
            rec.events.push(blankEvent());
            rowIdx = rec.events.length - 1;
          }
        } else {
          rowIdx = Number(targetKey.split('-')[1]);
          while (rec.events.length <= rowIdx) rec.events.push(blankEvent());
        }

        const ev = rec.events[rowIdx];
        if (inConv && (ev.inEc || '').trim() !== '') {
          conflicts.push({ label: `Event Row ${rowIdx + 1} Input EC`, oldVal: ev.inEc + ' mS/cm', newVal: inConv.msExactStr + ' mS/cm' });
        }
        if (outConv && (ev.outEc || '').trim() !== '') {
          conflicts.push({ label: `Event Row ${rowIdx + 1} Runoff EC`, oldVal: ev.outEc + ' mS/cm', newVal: outConv.msExactStr + ' mS/cm' });
        }

        plan.push(() => {
          if (inConv) ev.inEc = inConv.msExactStr;
          if (outConv) ev.outEc = outConv.msExactStr;
          if (!(ev.scope || '').trim()) ev.scope = 'All Plants';
          if (!(ev.phase || '').trim()) ev.phase = 'EC Meter Check';
        });
      }

      const guardBox = $('ec-transfer-guard-box');
      if (conflicts.length > 0 && !forceOverwrite) {
        if (guardBox) {
          guardBox.hidden = false;
          guardBox.innerHTML = `
            <div style="font-weight:800;margin-bottom:4px;">🛡️ Overwrite Protection: Existing Reading(s) Found</div>
            <ul style="margin:0 0 8px 18px;padding:0;">
              ${conflicts.map(c => `<li><strong>${esc(c.label)}:</strong> Existing <code>${esc(c.oldVal)}</code> → New <code>${esc(c.newVal)}</code></li>`).join('')}
            </ul>
            <div style="display:flex;flex-wrap:wrap;gap:7px;">
              <button type="button" onclick="confirmEcOverwrite()" style="min-height:32px;background:#b91c1c;color:#fff;border-color:#991b1b;">⚠️ Confirm Overwrite</button>
              ${targetKey.startsWith('irr-') && targetKey !== 'irr-next-blank' ? `<button type="button" onclick="transferEcToNextBlankRow()" style="min-height:32px;background:#fff;">➕ Save to Next Blank Event Row Instead</button>` : ''}
              <button type="button" onclick="$('ec-transfer-guard-box').hidden=true;setStatus('Transfer cancelled — existing readings preserved.');" style="min-height:32px;background:#fff;">Cancel (Keep Existing)</button>
            </div>
          `;
        }
        setStatus('Overwrite blocked — review existing reading(s) and confirm to replace.');
        return;
      }

      if (guardBox) guardBox.hidden = true;
      plan.forEach(fn => fn());
      render();
      save();
      setStatus(`✅ Transferred EC reading(s) safely into Daily Measurement Log (${db.active}).`);
    }

    function transferEcToDailyLog(forceOverwrite = false) {
      const activeScale = scaleFor(rec?.fields || {}) || 500;
      const inConv = HydroEngines.ec.normalizeMeterReading($('ec-conv-in-val')?.value ?? '', $('ec-conv-in-unit')?.value ?? 'us', activeScale);
      const outConv = HydroEngines.ec.normalizeMeterReading($('ec-conv-out-val')?.value ?? '', $('ec-conv-out-unit')?.value ?? 'us', activeScale);
      const targetKey = $('ec-transfer-target')?.value || 'res-ec-mid';
      executeProtectedEcTransfer(targetKey, inConv, outConv, forceOverwrite);
    }

    function confirmEcOverwrite() {
      transferEcToDailyLog(true);
    }

    function transferEcToNextBlankRow() {
      if ($('ec-transfer-target')) $('ec-transfer-target').value = 'irr-next-blank';
      transferEcToDailyLog(false);
    }

// INTERACTIVE DIMLUX LEAF VPD REFERENCE CHART & DLI CALCULATOR
    // =========================================================================
    const VPD_CHART_TEMPS_C = [15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35];
    const VPD_CHART_RHS = [90, 85, 80, 75, 70, 65, 60, 55, 50, 45, 40, 35, 30, 25, 20, 15, 10, 5, 0];

    function toggleVpdReferenceChart() {
      const panel = $('vpd-ref-panel');
      if (!panel) return;
      panel.hidden = !panel.hidden;
      if (!panel.hidden) renderVpdReferenceChart();
    }

    function calculateDliFromPpfd() {
      if (!rec) return;
      const hours = parseFloat($('env-photoperiod-hours')?.value || '18') || 18;
      let n = 0, skipped = 0;
      for (const slot of ['target', ...slots]) {
        const ppfd = num(rec.fields['env-ppfd-' + slot]);
        if (ppfd === null || ppfd < 0) { skipped++; continue; }
        const dli = (ppfd * hours * 3600) / 1000000;
        rec.fields['env-dli-' + slot] = dli.toFixed(2);
        n++;
      }
      if (n) { render(); save(); }
      setStatus(`DLI (${hours}h photoperiod): ${n} calculated; ${skipped} blank PPFD column(s) skipped.`);
    }

    function applyVpdPresetToReference(tempF, rh, vpdVal, offsetF) {
      if (!rec) return;
      rec.fields['env-temp-target'] = String(tempF);
      rec.fields['env-rh-target'] = String(rh);
      rec.fields['env-leaf-target'] = String(+(tempF - offsetF).toFixed(1));
      rec.fields['env-vpd-target'] = vpdVal.toFixed(2);
      render();
      save();
      setStatus(`Applied VPD chart target (${tempF}°F Air, ${rh}% RH, ${(tempF - offsetF).toFixed(1)}°F Leaf → ${vpdVal.toFixed(2)} kPa) to Reference column.`);
    }

    function renderVpdReferenceChart() {
      const container = $('vpd-matrix-container');
      const panel = $('vpd-ref-panel');
      if (!container || !panel || panel.hidden) return;

      const offsetF = parseFloat($('vpd-leaf-offset')?.value ?? '5');
      const offsetC = offsetF * 5 / 9;
      const satC = c => 0.61078 * Math.exp((17.27 * c) / (c + 237.3));

      // Detect active slot readings to highlight matching row/col on the chart
      const activeMarkers = [];
      for (const sl of ['target', ...slots]) {
        const tF = num(rec?.fields?.['env-temp-' + sl]);
        const h = num(rec?.fields?.['env-rh-' + sl]);
        const lF = num(rec?.fields?.['env-leaf-' + sl]);
        const vLogged = num(rec?.fields?.['env-vpd-' + sl]);
        if (tF !== null && h !== null) {
          const effLeafF = lF !== null ? lF : (tF - offsetF);
          const calcV = measuredVpd(tF, h, effLeafF);
          activeMarkers.push({
            slot: sl === 'target' ? 'Reference' : (sl === 'on' ? 'On +1h' : (sl === 'mid' ? 'Midday' : 'Off +1h')),
            tF,
            h,
            lF: effLeafF,
            vpd: vLogged !== null ? vLogged : calcV
          });
        }
      }

      const statusPill = $('vpd-live-status-pill');
      if (statusPill) {
        if (activeMarkers.length) {
          statusPill.innerHTML = activeMarkers.map(m => {
            const v = m.vpd;
            let zoneLabel = 'Danger Zone (<0.4 or >1.6 kPa)', cls = 'vpd-z-danger';
            if (v >= 0.4 && v < 0.8) { zoneLabel = 'Propagation / Early Veg (0.4–0.8 kPa)'; cls = 'vpd-z-veg'; }
            else if (v >= 0.8 && v < 1.2) { zoneLabel = 'Late Veg / Early Flower (0.8–1.2 kPa)'; cls = 'vpd-z-early'; }
            else if (v >= 1.2 && v <= 1.6) { zoneLabel = 'Mid / Late Flower (1.2–1.6 kPa)'; cls = 'vpd-z-late'; }
            return `<span class="${cls}" style="display:inline-block;padding:3px 9px;border-radius:6px;margin:2px 6px 2px 0;border:1px solid rgba(0,0,0,0.18);">
              <strong>${esc(m.slot)}:</strong> ${m.tF.toFixed(1)}°F Air / ${m.lF.toFixed(1)}°F Leaf / ${m.h.toFixed(0)}% RH → <strong>${v !== null ? v.toFixed(2) + ' kPa' : '—'}</strong> (${zoneLabel})
            </span>`;
          }).join('');
        } else {
          statusPill.innerHTML = `<span class="sub">Enter Air Temp (°F) and RH (%) in Section 01 above to highlight your live tent position on the chart.</span>`;
        }
      }

      // Snap active markers to nearest C row and nearest 5% RH column for visual outline
      const snappedSet = new Set(activeMarkers.map(m => {
        const cExact = (m.tF - 32) * 5 / 9;
        const nearC = VPD_CHART_TEMPS_C.reduce((best, c) => Math.abs(c - cExact) < Math.abs(best - cExact) ? c : best, VPD_CHART_TEMPS_C[0]);
        const nearRh = VPD_CHART_RHS.reduce((best, r) => Math.abs(r - m.h) < Math.abs(best - m.h) ? r : best, VPD_CHART_RHS[0]);
        return `${nearC}:${nearRh}`;
      }));

      let html = '<table class="vpd-matrix-table"><thead><tr><th>°C</th><th>°F</th>' +
        VPD_CHART_RHS.map(rh => `<th>${rh}%</th>`).join('') +
        '</tr></thead><tbody>';

      for (const c of VPD_CHART_TEMPS_C) {
        const fExact = c * 9 / 5 + 32;
        const fDisp = Math.round(fExact);
        html += `<tr><td class="vpd-temp-col">${c}</td><td class="vpd-temp-col">${fDisp}</td>`;
        for (const rh of VPD_CHART_RHS) {
          const vpd = satC(c - offsetC) - satC(c) * (rh / 100);
          let cls = 'vpd-z-danger';
          if (vpd >= 0.40 && vpd < 0.80) cls = 'vpd-z-veg';
          else if (vpd >= 0.80 && vpd < 1.20) cls = 'vpd-z-early';
          else if (vpd >= 1.20 && vpd <= 1.60) cls = 'vpd-z-late';
          const isHit = snappedSet.has(`${c}:${rh}`);
          html += `<td class="${cls} vpd-cell-btn ${isHit ? 'vpd-cell-active' : ''}" onclick="applyVpdPresetToReference(${fDisp}, ${rh}, ${vpd.toFixed(2)}, ${offsetF})" title="Air ${fDisp}°F (${c}°C) · Leaf ${(fDisp - offsetF).toFixed(0)}°F · RH ${rh}% → ${vpd.toFixed(2)} kPa (Click to set as Reference)">${vpd.toFixed(2)}</td>`;
        }
        html += '</tr>';
      }
      html += '</tbody></table>';
      container.innerHTML = html;
    }

function measuredVpd(air, rh, leaf) {
      if (![air, rh, leaf].every(Number.isFinite) || rh < 0 || rh > 100 || air < -40 || air > 150 || leaf < -40 || leaf > 150) return null;
      const sat = f => { const c = (f - 32) * 5 / 9; return 0.61078 * Math.exp(17.27 * c / (c + 237.3)); };
      return sat(leaf) - sat(air) * rh / 100;
    }

    $('vpdcalc').onclick = () => {
      let n = 0, skipped = 0;
      for (const slot of slots) {
        const a = num(rec.fields['env-temp-' + slot]), h = num(rec.fields['env-rh-' + slot]), l = num(rec.fields['env-leaf-' + slot]), v = measuredVpd(a, h, l);
        if (v === null || v < 0) { skipped++; continue; }
        const k = 'env-vpd-' + slot;
        if (rec.fields[k] !== undefined && rec.fields[k] !== '' && !confirm('Replace existing VPD for ' + slot + ' with calculated value?')) continue;
        rec.fields[k] = v.toFixed(2); rec.fields[k + '__prov'] = 'calc';
        n++;
      }
      if (n) { render(); save(); }
      setStatus('VPD: ' + n + ' calculated; ' + skipped + ' missing/invalid or condensation-risk readings skipped. Measured leaf temperature required.');
    };

    $('togglechart').onclick = () => { $('chart').hidden = !$('chart').hidden; };

    function reviewRecord() {
      calculate();
      const f = rec.fields;
      const list = [['Record date', db.active], ['PPM conversion factor', scaleFor(f) ?? 'Unspecified'], ['Input pH & EC (In)', $('sum-in-chem').textContent], ['Runoff pH & EC (Out)', $('sum-out-chem').textContent], ['EC Delta (Out − In)', $('sum-ec').textContent], ['Observed input / return vol', $('sum-in').textContent + ' → ' + $('sum-out').textContent + ' (' + $('sum-pct').textContent + ')'], ['Recorded observations', f['note-health'] || 'Not recorded'], ['Recorded follow-up', f['note-actions'] || 'Not recorded']];
      const warnings = [...new Set(errors)];
      $('reviewbody').innerHTML = '<div class="grid">' + list.map(([k, v]) => '<div class="review-item"><h3>' + esc(k) + '</h3><p>' + esc(v) + '</p></div>').join('') + '</div><div class="review-item"><h3>Measurement consistency</h3><p>' + esc(warnings.length ? warnings.join(' · ') : 'No consistency warnings detected. Missing values remain unknown.') + '</p></div>';
    }

    $('delete-day').onclick = () => {
      if (AppState.storageBlocked) { setStatus('Storage conflict — back up and reload first.'); return; }
      if (!confirm('Permanently delete ' + db.active + '? Export a backup before deleting.')) return;
      const old = db, records = { ...db.records };
      delete records[db.active];
      const active = Object.keys(records).sort().at(-1) || today();
      if (!records[active]) records[active] = blank();
      AppState.db = { version: 7, active, records };
      if (save()) { render(); workspace('log'); } else AppState.db = old;
    };

    // =========================================================================

// GENERAL HYDROPNICS FLORA SERIES 3-PART FEED PROGRAM & DOSING CALCULATOR
    // Official GH FloraMicro / FloraGro / FloraBloom ml/gal (3.78541 L/gal)
    // =========================================================================
    // =========================================================================
    // US LIQUID MEASUREMENT CONVERTER (mL -> tsp / tbsp / fl oz)
    // =========================================================================
    const ML_PER_TSP = 4.92892159;
    const ML_PER_TBSP = 14.7867648;
    const ML_PER_FLOZ = 29.5735296;

    function formatFraction(val) {
      const whole = Math.floor(val + 1e-6);
      const rem = val - whole;
      const fracs = [
        [0, ''],
        [0.125, '⅛'],
        [0.25, '¼'],
        [0.333, '⅓'],
        [0.375, '⅜'],
        [0.5, '½'],
        [0.625, '⅝'],
        [0.667, '⅔'],
        [0.75, '¾'],
        [0.875, '⅞'],
        [1, '']
      ];
      let best = fracs[0], bestDiff = 99;
      for (const f of fracs) {
        const d = Math.abs(rem - f[0]);
        if (d < bestDiff) { bestDiff = d; best = f; }
      }
      if (best[0] === 1) return String(whole + 1);
      if (whole === 0) return best[1] || '0';
      return best[1] ? `${whole} ${best[1]}` : String(whole);
    }

    function mlToUsMeasure(ml) {
      const v = Number(ml);
      if (!Number.isFinite(v) || v <= 0) return '0 tsp';
      const tsp = v / ML_PER_TSP;
      const tbsp = v / ML_PER_TBSP;
      const floz = v / ML_PER_FLOZ;

      if (v < 14.8) {
        // Under 1 tbsp -> show tsp (and drops/eighths for tiny pH doses)
        const tspStr = tsp < 0.2 ? `${(tsp).toFixed(2)} tsp` : `${formatFraction(tsp)} tsp`;
        return tspStr;
      }
      if (v < 44.3) {
        // 1 tbsp to 1.5 fl oz -> show tbsp + tsp + fl oz
        const tbspStr = `${formatFraction(tbsp)} tbsp`;
        const tspStr = `${formatFraction(tsp)} tsp`;
        return `${tbspStr} / ${tspStr} (${floz.toFixed(2)} fl oz)`;
      }
      // Larger volumes -> show fl oz + tbsp
      const tbspStr = `${formatFraction(tbsp)} tbsp`;
      return `${floz.toFixed(2)} fl oz (${tbspStr})`;
    }

    function fmtDoseDual(ml) {
      const v = Number(ml);
      if (!Number.isFinite(v) || v <= 0) return '0 mL (0 tsp)';
      return `${v.toFixed(1)} mL [${mlToUsMeasure(v)}]`;
    }


    // =========================================================================
    // 1. AUTOMATED HARVEST COUNTDOWN & TRICHOME CHECK TIMELINE (12/12 FLIP)
    // =========================================================================
    const FLIP_DATE_KEY = 'hydro-studio-flip-date-v1';

    function getFlipDate() {
      try {
        const v = localStorage.getItem(FLIP_DATE_KEY) || '';
        return validDate(v) ? v : '';
      } catch (e) { return ''; }
    }

    function setFlipDate(val) {
      try {
        if (val && validDate(val)) localStorage.setItem(FLIP_DATE_KEY, val);
        else localStorage.removeItem(FLIP_DATE_KEY);
      } catch (e) {}
      renderTentFootprints();
      if (!$('diagnostic').hidden) runDiagnostic();
      setStatus(val ? `12/12 Flip Date anchored to ${val}.` : '12/12 Flip Date cleared.');
    }

    function parseFlowerWindowDays(flowerStr) {
      const s = String(flowerStr || '');
      if (/autoflower|from sprout/i.test(s)) return null;
      const rangeMatch = s.match(/(\d{2})\s*[–-]\s*(\d{2})\s*days/i);
      if (rangeMatch) return [Number(rangeMatch[1]), Number(rangeMatch[2])];
      const singleMatch = s.match(/(\d{2})\s*days/i);
      if (singleMatch) {
        const d = Number(singleMatch[1]);
        return [d, d + 5];
      }
      const wkRange = s.match(/(\d+(?:\.\d+)?)\s*[–-]\s*(\d+(?:\.\d+)?)\s*wks/i);
      if (wkRange) return [Math.round(Number(wkRange[1]) * 7), Math.round(Number(wkRange[2]) * 7)];
      return [56, 65];
    }

    function addDaysToIso(isoDate, days) {
      const d = new Date(isoDate + 'T12:00:00Z');
      d.setUTCDate(d.getUTCDate() + days);
      return d.toISOString().slice(0, 10);
    }

    function computePlantHarvestTimeline(strainObj, refDate = db.active) {
      const flip = getFlipDate();
      if (!flip) return null;
      const refMs = Date.parse(refDate + 'T12:00:00Z');
      const flipMs = Date.parse(flip + 'T12:00:00Z');
      const flowerDay = Math.floor((refMs - flipMs) / 86400000) + 1;
      const flowerWeek = Math.max(1, Math.ceil(flowerDay / 7));
      const daysRange = strainObj ? parseFlowerWindowDays(strainObj.flower) : [56, 65];
      if (!daysRange) return { flip, flowerDay, flowerWeek, isAuto: true };

      const [minDays, maxDays] = daysRange;
      const trichomeStart = addDaysToIso(flip, Math.max(35, minDays - 14));
      const harvestStart = addDaysToIso(flip, minDays);
      const harvestEnd = addDaysToIso(flip, maxDays);
      const daysRemainingMin = minDays - flowerDay;
      const daysRemainingMax = maxDays - flowerDay;

      let phaseTag = 'Vegetative (Pre-Flip)';
      if (flowerDay >= 1) {
        if (flowerDay > maxDays) phaseTag = `Over-Window (+${flowerDay - maxDays}d past peak)`;
        else if (flowerDay >= minDays) phaseTag = '🎯 IN HARVEST WINDOW';
        else if (flowerDay >= minDays - 14) phaseTag = '🔬 Loupe Trichome Check Window';
        else phaseTag = `Bloom Day ${flowerDay} (Wk ${flowerWeek})`;
      }

      return {
        flip,
        flowerDay,
        flowerWeek,
        minDays,
        maxDays,
        trichomeStart,
        harvestStart,
        harvestEnd,
        daysRemainingMin,
        daysRemainingMax,
        phaseTag
      };
    }

    // =========================================================================
    // 2. CROP STEERING & DRYBACK ENGINE (ROCKWOOL & COCO)
    // =========================================================================
    function evaluateCropSteering() {
      const card = $('crop-steering-card');
      const pill = $('steering-mode-pill');
      if (!card || !rec) return null;

      // Gather today's VWC pre/post across populated slots
      const vwcPres = [], vwcPosts = [], intraDrops = [];
      for (let i = 0; i < 4; i++) {
        const pre = num(rec.fields['sub-vwcpre-' + i]);
        const post = num(rec.fields['sub-vwcpost-' + i]);
        if (pre !== null) vwcPres.push(pre);
        if (post !== null) vwcPosts.push(post);
        if (pre !== null && post !== null && post >= pre) intraDrops.push(post - pre);
      }

      const avgPre = vwcPres.length ? vwcPres.reduce((a, b) => a + b, 0) / vwcPres.length : null;
      const avgPost = vwcPosts.length ? vwcPosts.reduce((a, b) => a + b, 0) / vwcPosts.length : null;

      // Compare against previous logged day's post-irrigation peak VWC% for true overnight dryback (P3)
      const prevDates = Object.keys(db.records).filter(d => d < db.active).sort();
      let overnightDrybackPts = null;
      let prevDateUsed = null;
      if (prevDates.length && avgPre !== null) {
        for (let k = prevDates.length - 1; k >= Math.max(0, prevDates.length - 3); k--) {
          const prevRec = db.records[prevDates[k]];
          const prevPosts = [0, 1, 2, 3].map(i => num(prevRec.fields['sub-vwcpost-' + i])).filter(v => v !== null);
          if (prevPosts.length) {
            const prevAvgPost = prevPosts.reduce((a, b) => a + b, 0) / prevPosts.length;
            if (prevAvgPost >= avgPre) {
              overnightDrybackPts = +(prevAvgPost - avgPre).toFixed(1);
              prevDateUsed = prevDates[k];
              break;
            }
          }
        }
      }

      // Check consecutive logged days without runoff (EC Stacking Guardrail: warn at >=3 days)
      const recentSeq = [...prevDates.slice(-4), db.active];
      let noRunoffStreak = 0;
      for (let idx = recentSeq.length - 1; idx >= 0; idx--) {
        const rDay = db.records[recentSeq[idx]];
        if (!rDay) break;
        const hasAnyInput = rDay.events.some(ev => num(ev.inMl) !== null && num(ev.inMl) > 0);
        const hasAnyRunoff = rDay.events.some(ev => num(ev.outMl) !== null && num(ev.outMl) > 0);
        if (hasAnyInput && !hasAnyRunoff) noRunoffStreak++;
        else if (hasAnyRunoff) break;
      }

      let posture = 'Awaiting VWC Readings';
      let postureColor = 'var(--muted)';
      let guidance = 'Log Pre-irrigation and Post-irrigation VWC (%) above to calculate overnight dryback (P3), crop steering bias (Vegetative 5–10% vs. Generative 15–30%), and rockwool dry-floor safety.';

      const refDryback = overnightDrybackPts !== null ? overnightDrybackPts : (intraDrops.length ? +(intraDrops.reduce((a, b) => a + b, 0) / intraDrops.length).toFixed(1) : null);
      const drybackBasis = overnightDrybackPts !== null ? `Overnight Dryback vs. ${prevDateUsed}` : 'Single-Day VWC Swing';

      if (avgPre !== null && avgPre < 30) {
        posture = '⚠️ Low VWC Floor (<30%)';
        postureColor = 'var(--err-ink)';
        guidance = `Pre-irrigation VWC (${avgPre.toFixed(1)}%) dropped below the 30% rockwool capillary floor—risk of hydrophobic dry spots and root-tip dieback. Increase P1/P2 irrigation shot frequency.`;
      } else if (refDryback !== null) {
        if (refDryback < 5) {
          posture = '💧 Saturated / Low Dryback (<5 pp)';
          postureColor = '#1e3a8a';
          guidance = `${drybackBasis}: <strong>${refDryback.toFixed(1)} pp</strong>. Substrate is staying near saturation—reduce late-day P2 shots or stop irrigation 2–3 hrs before lights-off to pull oxygen into the root zone.`;
        } else if (refDryback <= 11) {
          posture = '🌿 Vegetative Steer (5–10 pp)';
          postureColor = 'var(--calc-ink)';
          guidance = `${drybackBasis}: <strong>${refDryback.toFixed(1)} pp</strong> (Avg Pre ${avgPre !== null ? avgPre.toFixed(1) + '%' : '—'} → Post ${avgPost !== null ? avgPost.toFixed(1) + '%' : '—'}). Promotes rapid foliar expansion and stem elongation (ideal for Veg and Mid-Flower Bulking).`;
        } else if (refDryback <= 30) {
          posture = '🌺 Generative Steer (15–30 pp)';
          postureColor = '#6b21a8';
          guidance = `${drybackBasis}: <strong>${refDryback.toFixed(1)} pp</strong> (Avg Pre ${avgPre !== null ? avgPre.toFixed(1) + '%' : '—'} → Post ${avgPost !== null ? avgPost.toFixed(1) + '%' : '—'}). Signals flower site stacking and resin/dry-matter density (ideal for Weeks 1–3 stretch & Weeks 6–8 ripening).`;
        } else {
          posture = '⚠️ Excessive Dryback (>30 pp)';
          postureColor = 'var(--warn-ink)';
          guidance = `${drybackBasis}: <strong>${refDryback.toFixed(1)} pp</strong> exceeds 30 pp—moderate dryback slightly to avoid osmotic salt stress.`;
        }
      }

      const stackAlert = noRunoffStreak >= 3
        ? `<div style="margin-top:5px;color:var(--warn-ink);font-weight:700;">⚠️ EC Stacking Guardrail: ${noRunoffStreak} consecutive irrigation days without recorded runoff—include a 15–20% runoff flush event today to prevent salt lock.</div>`
        : '';

      if (pill) pill.textContent = posture;
      card.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:3px;">
          <strong style="color:${postureColor};">🧭 Crop Steering &amp; Dryback: ${esc(posture)}</strong>
          <span class="mono" style="font-size:10.5px;color:var(--muted);">${avgPre !== null ? 'Pre ' + avgPre.toFixed(1) + '%' : ''}${avgPost !== null ? ' · Post ' + avgPost.toFixed(1) + '%' : ''}</span>
        </div>
        <div>${guidance}</div>
        ${stackAlert}
      `;
      return { posture, refDryback, avgPre, avgPost, noRunoffStreak };
    }

    // =========================================================================
    // 3. RESERVOIR TOP-OFF & MASS-BALANCE CALCULATOR (COMMANDER 5-GAL TOTE)
    // =========================================================================
    function renderTopOffCalculator() {
      const box = $('topoff-calc-output');
      if (!box) return;
      const st = getGhReservoirState();
      const targetGal = st.gal;
      const curGal = parseFloat($('topoff-cur-gal')?.value || '0');
      const curEc = parseFloat($('topoff-cur-ec')?.value || '0');

      if (!Number.isFinite(curGal) || curGal <= 0 || curGal > 5.0 || !Number.isFinite(curEc) || curEc < 0) {
        box.innerHTML = '<span class="sub">Enter a valid current tote level (0.2–5.0 gal) and current Tank EC.</span>';
        return;
      }

      const addGal = +(targetGal - curGal).toFixed(2);
      const addLiters = +(addGal * LITERS_PER_GAL).toFixed(2);
      const targetEc = st.targetEcMid;

      if (addGal <= 0.05) {
        box.innerHTML = `✅ Tote is already at working fill volume (<strong>${curGal.toFixed(1)} gal</strong>). Use the main feed recipe above if EC needs adjustment.`;
        return;
      }

      // Mass balance: Total EC-gallons needed = targetGal * targetEc; Current EC-gallons = curGal * curEc
      const neededEcGal = +(targetGal * targetEc - curGal * curEc).toFixed(3);
      if (st.weekKey === 'b9' || neededEcGal <= 0.05) {
        const resultingEc = +((curGal * curEc) / targetGal).toFixed(2);
        box.innerHTML = `
          <div><strong>1. Top-Off Water:</strong> Add <strong>${addGal} gal (${addLiters} L / ${(addGal * 128).toFixed(0)} fl oz)</strong> of pH-balanced plain water to bring tote back to <strong>${targetGal.toFixed(1)} gal</strong>.</div>
          <div style="margin-top:3px;"><strong>2. Nutrients:</strong> Add <strong>0 mL (0 tsp)</strong>—diluting ${curGal.toFixed(1)} gal @ ${curEc.toFixed(2)} EC with ${addGal} gal plain water brings tank EC right to <strong>~${resultingEc.toFixed(2)} mS/cm</strong> (Target: ${st.ecMin.toFixed(1)}–${st.ecMax.toFixed(1)}).</div>
        `;
        return;
      }

      // Equivalent full-strength feed gallons needed to supply `neededEcGal`
      const equivFeedGal = neededEcGal / Math.max(0.2, targetEc);
      const addMicro = +(st.perGal.micro * equivFeedGal).toFixed(1);
      const addGro = +(st.perGal.gro * equivFeedGal).toFixed(1);
      const addBloom = +(st.perGal.bloom * equivFeedGal).toFixed(1);

      box.innerHTML = `
        <div><strong>1. Top-Off Water:</strong> Add <strong>${addGal} gal (${addLiters} L / ${(addGal * 128).toFixed(0)} fl oz)</strong> of fresh water to restore <strong>${targetGal.toFixed(1)} gal</strong> fill level.</div>
        <div style="margin-top:4px;"><strong>2. Top-Off Nutrients (to hit ${targetEc.toFixed(2)} mS/cm):</strong>
          Mix <strong>${fmtDoseDual(addMicro)} FloraMicro</strong> → <strong>${fmtDoseDual(addGro)} FloraGro</strong> → <strong>${fmtDoseDual(addBloom)} FloraBloom</strong>, then pH to 5.8–5.9.
        </div>
      `;
    }

    // =========================================================================
    // 4. TRICHOME RIPENESS & HARVEST WINDOW AI VISION MODE (60x–200x LOUPE)
    // =========================================================================
    function onAiVisionModeChange() {
      const mode = $('ai-vision-mode')?.value || 'pathology';
      const btn = $('btn-run-ai-vision');
      const sub = $('diag-media-sub');
      if (mode === 'trichome') {
        if (btn) btn.textContent = '🔬 Evaluate Trichome Ripeness & Harvest Timing';
        if (sub) sub.textContent = '60x–200x Loupe Mode: Upload close-up calyx/bract photos from top, middle, and lower buds under neutral white light (AI ignores faster-ambering sugar leaves).';
      } else {
        if (btn) btn.textContent = '🤖 Evaluate & Diagnose All Bulk Uploads + Multi-References';
        if (sub) sub.textContent = 'Upload up to 16 photos in bulk (whole canopy, upper new shoots, lower fan leaves, leaf undersides, stems, roots, or multiple plants) — AI Vision evaluates every single uploaded photo together with your telemetry and references.';
      }
    }

    // =========================================================================

    const LITERS_PER_GAL = 3.785411784;
    const GH_FLORA_SCHEDULE = {
      g1: {
        label: 'Grow Wk 1 · Seedling / Clone (18H)',
        diagStage: 'seedling',
        light:      { micro: 1.8, gro: 1.8, bloom: 1.8, ec: [0.4, 0.5], ppm500: '200–300', nPpm: 45 },
        medium:     { micro: 2.0, gro: 2.0, bloom: 2.0, ec: [0.5, 0.6], ppm500: '250–350', nPpm: 50 },
        aggressive: { micro: 2.5, gro: 2.5, bloom: 2.5, ec: [0.6, 0.8], ppm500: '300–400', nPpm: 60 }
      },
      g2: {
        label: 'Grow Wk 2 · Early Growth (18H)',
        diagStage: 'veg',
        light:      { micro: 3.6, gro: 3.4, bloom: 2.6, ec: [0.9, 1.1], ppm500: '400–550', nPpm: 95 },
        medium:     { micro: 4.2, gro: 3.8, bloom: 3.0, ec: [1.0, 1.2], ppm500: '500–650', nPpm: 110 },
        aggressive: { micro: 5.2, gro: 4.8, bloom: 3.7, ec: [1.3, 1.5], ppm500: '600–800', nPpm: 135 }
      },
      g3: {
        label: 'Grow Wk 3 · Early Growth (18H)',
        diagStage: 'veg',
        light:      { micro: 4.9, gro: 4.6, bloom: 3.4, ec: [1.2, 1.4], ppm500: '550–750', nPpm: 125 },
        medium:     { micro: 5.6, gro: 5.2, bloom: 3.8, ec: [1.3, 1.6], ppm500: '650–850', nPpm: 145 },
        aggressive: { micro: 7.0, gro: 6.5, bloom: 4.8, ec: [1.7, 2.1], ppm500: '850–1050', nPpm: 180 }
      },
      g4: {
        label: 'Grow Wk 4 · Late Growth (18H)',
        diagStage: 'veg',
        light:      { micro: 6.0, gro: 5.6, bloom: 4.2, ec: [1.4, 1.7], ppm500: '700–900', nPpm: 150 },
        medium:     { micro: 6.8, gro: 6.4, bloom: 4.8, ec: [1.6, 2.0], ppm500: '800–1000', nPpm: 170 },
        aggressive: { micro: 8.5, gro: 8.0, bloom: 6.0, ec: [2.0, 2.5], ppm500: '1050–1250', nPpm: 210 }
      },
      b1: {
        label: 'Bloom Wk 1 · Early Bloom (12H)',
        diagStage: 'early_flower',
        light:      { micro: 5.3, gro: 4.6, bloom: 6.0, ec: [1.4, 1.7], ppm500: '700–850', nPpm: 125 },
        medium:     { micro: 6.1, gro: 5.3, bloom: 6.8, ec: [1.6, 1.9], ppm500: '800–1000', nPpm: 145 },
        aggressive: { micro: 7.6, gro: 6.6, bloom: 8.5, ec: [2.0, 2.4], ppm500: '1000–1200', nPpm: 180 }
      },
      b2: {
        label: 'Bloom Wk 2 · Early Bloom (12H)',
        diagStage: 'early_flower',
        light:      { micro: 5.3, gro: 4.6, bloom: 6.0, ec: [1.4, 1.7], ppm500: '700–850', nPpm: 125 },
        medium:     { micro: 6.1, gro: 5.3, bloom: 6.8, ec: [1.6, 1.9], ppm500: '800–1000', nPpm: 145 },
        aggressive: { micro: 7.6, gro: 6.6, bloom: 8.5, ec: [2.0, 2.4], ppm500: '1000–1200', nPpm: 180 }
      },
      b3: {
        label: 'Bloom Wk 3 · Mid Bloom (12H)',
        diagStage: 'mid_flower',
        light:      { micro: 4.6, gro: 4.6, bloom: 6.6, ec: [1.4, 1.7], ppm500: '700–850', nPpm: 115 },
        medium:     { micro: 5.3, gro: 5.3, bloom: 7.6, ec: [1.6, 1.9], ppm500: '800–1000', nPpm: 130 },
        aggressive: { micro: 6.6, gro: 6.6, bloom: 9.5, ec: [1.9, 2.4], ppm500: '950–1200', nPpm: 160 }
      },
      b4: {
        label: 'Bloom Wk 4 · Mid Bloom (12H)',
        diagStage: 'mid_flower',
        light:      { micro: 4.6, gro: 4.6, bloom: 6.6, ec: [1.4, 1.7], ppm500: '700–850', nPpm: 115 },
        medium:     { micro: 5.3, gro: 5.3, bloom: 7.6, ec: [1.6, 1.9], ppm500: '800–1000', nPpm: 130 },
        aggressive: { micro: 6.6, gro: 6.6, bloom: 9.5, ec: [1.9, 2.4], ppm500: '950–1200', nPpm: 160 }
      },
      b5: {
        label: 'Bloom Wk 5 · Mid Bloom (12H)',
        diagStage: 'mid_flower',
        light:      { micro: 4.6, gro: 4.6, bloom: 6.6, ec: [1.4, 1.7], ppm500: '700–850', nPpm: 115 },
        medium:     { micro: 5.3, gro: 5.3, bloom: 7.6, ec: [1.6, 1.9], ppm500: '800–1000', nPpm: 130 },
        aggressive: { micro: 6.6, gro: 6.6, bloom: 9.5, ec: [1.9, 2.4], ppm500: '950–1200', nPpm: 160 }
      },
      b6: {
        label: 'Bloom Wk 6 · Late Bloom (12H)',
        diagStage: 'late_flower',
        light:      { micro: 3.3, gro: 3.3, bloom: 4.0, ec: [0.9, 1.1], ppm500: '450–600', nPpm: 80 },
        medium:     { micro: 3.8, gro: 3.8, bloom: 4.5, ec: [1.0, 1.3], ppm500: '500–650', nPpm: 90 },
        aggressive: { micro: 4.7, gro: 4.7, bloom: 5.7, ec: [1.3, 1.6], ppm500: '650–800', nPpm: 115 }
      },
      b7: {
        label: 'Bloom Wk 7 · Late Bloom / Ripen (12H)',
        diagStage: 'late_flower',
        light:      { micro: 3.3, gro: 3.3, bloom: 4.0, ec: [0.9, 1.1], ppm500: '450–600', nPpm: 80 },
        medium:     { micro: 3.8, gro: 3.8, bloom: 4.6, ec: [1.0, 1.3], ppm500: '500–650', nPpm: 90 },
        aggressive: { micro: 4.7, gro: 4.7, bloom: 5.7, ec: [1.3, 1.6], ppm500: '650–800', nPpm: 115 }
      },
      b8: {
        label: 'Bloom Wk 8 · Ripen Taper (12H)',
        diagStage: 'late_flower',
        light:      { micro: 2.0, gro: 2.0, bloom: 3.2, ec: [0.6, 0.8], ppm500: '300–400', nPpm: 60 },
        medium:     { micro: 2.3, gro: 2.3, bloom: 3.6, ec: [0.7, 0.9], ppm500: '350–450', nPpm: 70 },
        aggressive: { micro: 2.8, gro: 2.8, bloom: 4.5, ec: [0.9, 1.1], ppm500: '450–550', nPpm: 85 }
      },
      b9: {
        label: 'Bloom Wk 9 · Flush (Water Only)',
        diagStage: 'late_flower',
        light:      { micro: 0.0, gro: 0.0, bloom: 0.0, ec: [0.0, 0.2], ppm500: '0–100', nPpm: 0 },
        medium:     { micro: 0.0, gro: 0.0, bloom: 0.0, ec: [0.0, 0.2], ppm500: '0–100', nPpm: 0 },
        aggressive: { micro: 0.0, gro: 0.0, bloom: 0.0, ec: [0.0, 0.2], ppm500: '0–100', nPpm: 0 }
      }
    };

    function getGhReservoirState() {
      const gal = parseFloat(rec?.fields?.['res-working-gal'] || '3.5') || 3.5;
      const strength = rec?.fields?.['gh-feed-strength'] || 'medium';
      const weekKey = rec?.fields?.['gh-feed-week'] || 'b3';
      const wkObj = GH_FLORA_SCHEDULE[weekKey] || GH_FLORA_SCHEDULE.b3;
      const spec = wkObj[strength] || wkObj.medium;
      const liters = gal * LITERS_PER_GAL;
      const microMl = +(spec.micro * gal).toFixed(1);
      const groMl = +(spec.gro * gal).toFixed(1);
      const bloomMl = +(spec.bloom * gal).toFixed(1);
      const targetEcMid = +(((spec.ec[0] + spec.ec[1]) / 2)).toFixed(2);
      return {
        gal,
        liters: +liters.toFixed(2),
        strength,
        strengthLabel: strength === 'aggressive' ? 'Aggressive Feed' : (strength === 'light' ? 'Light Feed' : 'Medium Feed'),
        weekKey,
        weekLabel: wkObj.label,
        diagStage: wkObj.diagStage,
        perGal: spec,
        microMl,
        groMl,
        bloomMl,
        ecMin: spec.ec[0],
        ecMax: spec.ec[1],
        targetEcMid,
        ppm500: spec.ppm500,
        nPpm: spec.nPpm
      };
    }

    function onResCalibChange(field, val) {
      if (!rec) return;
      if (field === 'gal') {
        rec.fields['res-working-gal'] = String(val);
        const liters = (parseFloat(val) * LITERS_PER_GAL).toFixed(2);
        rec.fields['res-level-mid'] = liters;
        if ($('res-level-mid')) $('res-level-mid').value = liters;
      } else if (field === 'strength') {
        rec.fields['gh-feed-strength'] = String(val);
      } else if (field === 'week') {
        rec.fields['gh-feed-week'] = String(val);
        const wkObj = GH_FLORA_SCHEDULE[val];
        if (wkObj && $('diag-stage')) {
          $('diag-stage').value = wkObj.diagStage;
        }
      }
      syncGhSelectors();
      calculate();
      save();
      if (!$('diagnostic').hidden) runDiagnostic();
      const st = getGhReservoirState();
      setStatus(`Updated Commander 5-Gal Tote: ${st.gal.toFixed(1)} gal (${st.liters} L) · ${st.strengthLabel} · ${st.weekLabel}`);
    }

    function syncGhSelectors() {
      const st = getGhReservoirState();
      if ($('res-working-gal')) $('res-working-gal').value = st.gal.toFixed(1);
      if ($('diag-working-gal')) $('diag-working-gal').value = st.gal.toFixed(1);
      if ($('gh-feed-strength')) $('gh-feed-strength').value = st.strength;
      if ($('diag-gh-strength')) $('diag-gh-strength').value = st.strength;
      if ($('gh-feed-week')) $('gh-feed-week').value = st.weekKey;
      if ($('diag-gh-week')) $('diag-gh-week').value = st.weekKey;

      display('res-gal-badge', `${st.gal.toFixed(1)} gal (${st.liters} L)`);
      display('diag-dosing-vol-tag', `${st.gal.toFixed(1)} gal (${st.liters} L)`);

      const logBar = $('log-gh-recipe-bar');
      if (logBar) {
        if (st.weekKey === 'b9') {
          logBar.innerHTML = `<strong>💧 Flush Week (Water Only):</strong> Fill tote to <strong>${st.gal.toFixed(1)} gal (${st.liters} L)</strong> with pH-balanced plain water (pH 5.7–6.0 · EC 0.0–0.2 mS/cm).`;
        } else {
          logBar.innerHTML = `
            <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:4px;margin-bottom:4px;">
              <strong style="color:var(--ink);">Fresh Batch Mix for ${st.gal.toFixed(1)} gal (${st.liters} L) · ${esc(st.strengthLabel)}</strong>
              <span class="mono" style="font-size:11px;color:var(--calc-ink);font-weight:700;">Target EC: ${st.ecMin.toFixed(1)}–${st.ecMax.toFixed(1)} mS/cm (${st.ppm500} PPM · ${st.nPpm} ppm N)</span>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:8px;font-weight:700;">
              <span style="background:#f3e8ff;color:#581c87;padding:3px 8px;border-radius:6px;">1️⃣ FloraMicro: ${fmtDoseDual(st.microMl)} <small style="font-weight:400;">(${st.perGal.micro} ml/gal)</small></span>
              <span style="background:#dcfce7;color:#14532d;padding:3px 8px;border-radius:6px;">2️⃣ FloraGro: ${fmtDoseDual(st.groMl)} <small style="font-weight:400;">(${st.perGal.gro} ml/gal)</small></span>
              <span style="background:#fce7f3;color:#831843;padding:3px 8px;border-radius:6px;">3️⃣ FloraBloom: ${fmtDoseDual(st.bloomMl)} <small style="font-weight:400;">(${st.perGal.bloom} ml/gal)</small></span>
            </div>
            <div class="sub" style="font-size:10.5px;margin-top:4px;">US Quick Guide: <strong>1 tsp</strong> ≈ 5 mL &middot; <strong>1 tbsp</strong> = 3 tsp (≈ 15 mL) &middot; <strong>1 fl oz</strong> = 2 tbsp (≈ 30 mL). Mix <strong>FloraMicro</strong> first, then <strong>FloraGro</strong>, then <strong>FloraBloom</strong>.</div>
          `;
        }
      }
      renderGhDosingCalculator();
      if (typeof renderTopOffCalculator === 'function') renderTopOffCalculator();
    }

    function computeExactRemediationDosing() {
      const st = getGhReservoirState();
      const resPhKnown = Boolean($('diag-res-ph-known')?.checked);
      const curResPh = resPhKnown ? parseFloat($('diag-res-ph')?.value || '5.85') : null;
      const runoffPhKnown = Boolean($('diag-runoff-ph-known')?.checked);
      const curRunoffPh = runoffPhKnown ? parseFloat($('diag-runoff-ph')?.value || '5.95') : null;
      const curEc = parseFloat($('diag-cur-ec')?.value ?? rec?.fields?.['res-ec-mid'] ?? '1.50');
      const diagId = activeDiagResult?.id || '';
      const targetPh = 5.85;

      // 1. Reservoir Tank pH Correction (Strictly uses Reservoir Tank pH, NEVER Runoff pH!)
      let phDiff = null;
      let phAction = '';
      let phMlEstimate = 0;

      if (curResPh === null || !Number.isFinite(curResPh)) {
        phAction = '⚠️ <strong>Reservoir Tank pH is Unknown:</strong> Measure your Commander tote solution pH in Section 02 (or check "Known" on Reservoir Tank pH above) before adding pH Down or pH Up. <em>(Runoff pH is intentionally excluded from tank dosing.)</em>';
      } else {
        phDiff = +(curResPh - targetPh).toFixed(2);
        if (curResPh > 6.05) {
          phMlEstimate = Math.max(0.2, +((phDiff * 0.70) * st.gal).toFixed(1));
          phAction = `Tank pH is <strong>${curResPh.toFixed(2)}</strong> → Add <strong>${fmtDoseDual(phMlEstimate)} GH pH Down</strong> to your ${st.gal.toFixed(1)}-gal tote (start with <strong>${fmtDoseDual(+(phMlEstimate * 0.65).toFixed(1))}</strong>, circulate 15 min, re-test to hit 5.8–5.9).`;
        } else if (curResPh < 5.60) {
          phMlEstimate = Math.max(0.2, +((Math.abs(phDiff) * 0.75) * st.gal).toFixed(1));
          phAction = `Tank pH is <strong>${curResPh.toFixed(2)}</strong> → Add <strong>${fmtDoseDual(phMlEstimate)} GH pH Up</strong> to your ${st.gal.toFixed(1)}-gal tote (start with <strong>${fmtDoseDual(+(phMlEstimate * 0.65).toFixed(1))}</strong>, circulate 15 min, re-test to hit 5.8–5.9).`;
        } else {
          phAction = `✅ Tank pH (<strong>${curResPh.toFixed(2)}</strong>) is already in the 5.60–6.05 hydro sweet spot—no acid/base dosing needed.`;
        }
        if (curRunoffPh !== null && Math.abs(curRunoffPh - curResPh) >= 0.45) {
          phAction += ` <span class="sub">(Note: Runoff pH is ${curRunoffPh.toFixed(2)}, Δ ${(curRunoffPh - curResPh) >= 0 ? '+' : ''}${(curRunoffPh - curResPh).toFixed(2)} vs. tank—address via runoff flush/volume rather than over-acidifying the reservoir.)</span>`;
        }
      }

      // 2. EC / 3-Part Nutrient Adjustment Calculation
      const ecGap = +(st.targetEcMid - curEc).toFixed(2);
      let ecAction = '';
      let addMicro = 0, addGro = 0, addBloom = 0;
      let diluteGal = 0;

      if (st.weekKey === 'b9') {
        ecAction = `Flush week active: Drain tote and refill with <strong>${st.gal.toFixed(1)} gal (${st.liters} L)</strong> of plain pH-balanced water (0 mL nutrients).`;
      } else if (Number.isFinite(curEc) && curEc > st.ecMax + 0.10) {
        const targetAfterDilute = st.targetEcMid;
        const keepGal = +(st.gal * (targetAfterDilute / curEc)).toFixed(2);
        diluteGal = Math.max(0.25, +(st.gal - keepGal).toFixed(2));
        const diluteL = +(diluteGal * LITERS_PER_GAL).toFixed(1);
        ecAction = `Tank EC (${curEc.toFixed(2)}) exceeds ${st.weekLabel} max (${st.ecMax.toFixed(1)} mS/cm): Remove <strong>${diluteGal} gal (${diluteL} L)</strong> from tote and replace with fresh pH-balanced water to drop EC to ~${targetAfterDilute.toFixed(2)} mS/cm.`;
      } else if (Number.isFinite(curEc) && ecGap >= 0.15 && st.targetEcMid > 0) {
        const fraction = Math.min(1.0, ecGap / st.targetEcMid);
        addMicro = +(st.microMl * fraction).toFixed(1);
        addGro = +(st.groMl * fraction).toFixed(1);
        addBloom = +(st.bloomMl * fraction).toFixed(1);

        let diagNudgeNote = '';
        if (diagId === 'n_def') {
          addMicro = +(addMicro * 1.15).toFixed(1);
          addGro = +(addGro * 1.20).toFixed(1);
          diagNudgeNote = ' (+15–20% Micro/Gro boost for N deficiency)';
        } else if (diagId === 'p_def' || diagId === 'k_def') {
          addBloom = +(addBloom * 1.20).toFixed(1);
          diagNudgeNote = ' (+20% FloraBloom boost for P/K demand)';
        } else if (diagId === 'ca_def' || diagId === 'mg_def') {
          addMicro = +(addMicro * 1.15).toFixed(1);
          diagNudgeNote = ' (+15% FloraMicro + 2–3 ml/gal CALiMAGic)';
        }

        ecAction = `Raise Tank EC by <strong>+${ecGap.toFixed(2)} mS/cm</strong> (${curEc.toFixed(2)} → ${st.targetEcMid.toFixed(2)} mS/cm) in your <strong>${st.gal.toFixed(1)} gal</strong> tote: add <strong>${fmtDoseDual(addMicro)} FloraMicro</strong> → <strong>${fmtDoseDual(addGro)} FloraGro</strong> → <strong>${fmtDoseDual(addBloom)} FloraBloom</strong>${diagNudgeNote}.`;
      } else {
        ecAction = `✅ Tank EC (<strong>${curEc.toFixed(2)} mS/cm</strong>) matches ${st.weekLabel} target (${st.ecMin.toFixed(1)}–${st.ecMax.toFixed(1)} mS/cm).`;
      }

      // 3. Canopy Lighting / PPFD Check
      const ppfd = num(rec?.fields?.['env-ppfd-mid']);
      const dli = num(rec?.fields?.['env-dli-mid']);
      const leafTemp = num(rec?.fields?.['env-leaf-mid']);
      const co2 = num(rec?.fields?.['env-co2-mid']);
      let lightAction = 'No PPFD reading logged in Section 01 yet (log Midday PPFD to calculate exact dimmer/height shifts).';
      if (ppfd !== null) {
        const isBloom = st.weekKey.startsWith('b');
        const targetPpfd = st.weekKey === 'g1' ? 300 : (!isBloom ? 550 : (co2 && co2 > 900 ? 1000 : 850));
        if (ppfd > targetPpfd + 120) {
          const cutPct = Math.min(35, Math.round(((ppfd - targetPpfd) / ppfd) * 100));
          lightAction = `⚠️ High Light (${ppfd} µmol/m²/s vs. ~${targetPpfd} target): Dim LED by ~<strong>${cutPct}%</strong> or raise light <strong>4–6 inches</strong> to prevent upper-canopy bleaching/tacoing.`;
        } else if (ppfd < targetPpfd - 150) {
          const boostPct = Math.min(35, Math.round(((targetPpfd - ppfd) / Math.max(200, ppfd)) * 100));
          lightAction = `💡 Low Light (${ppfd} µmol/m²/s vs. ~${targetPpfd} target): Increase LED dimmer by ~<strong>+${boostPct}%</strong> or lower fixture <strong>3–4 inches</strong> for stronger photosynthesis.`;
        } else {
          lightAction = `✅ Canopy PPFD (${ppfd} µmol/m²/s${dli !== null ? ' · DLI ' + dli : ''}) is well matched to ${st.weekLabel}.`;
        }
      }

      return { st, curPh: curResPh, curRunoffPh, curEc, phDiff, phAction, phMlEstimate, ecAction, addMicro, addGro, addBloom, diluteGal, lightAction, ppfd, dli, leafTemp };
    }

    function renderGhDosingCalculator() {
      const out = $('diag-gh-dosing-output');
      if (!out) return;
      const d = computeExactRemediationDosing();
      const st = d.st;

      out.innerHTML = `
        <div style="background:#fff;border:1px solid var(--line);border-radius:7px;padding:8px 10px;margin-bottom:8px;">
          <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px;margin-bottom:4px;">
            <strong style="color:var(--ink);">Full Fresh Reservoir Mix (${st.gal.toFixed(1)} gal / ${st.liters} L):</strong>
            <span class="mono" style="font-size:11px;color:var(--calc-ink);font-weight:700;">Target ${st.ecMin.toFixed(1)}–${st.ecMax.toFixed(1)} mS/cm (${st.ppm500} PPM)</span>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;font-weight:700;font-size:11.5px;">
            <span style="background:#f3e8ff;color:#581c87;padding:2px 7px;border-radius:5px;">FloraMicro: ${fmtDoseDual(st.microMl)}</span>
            <span style="background:#dcfce7;color:#14532d;padding:2px 7px;border-radius:5px;">FloraGro: ${fmtDoseDual(st.groMl)}</span>
            <span style="background:#fce7f3;color:#831843;padding:2px 7px;border-radius:5px;">FloraBloom: ${fmtDoseDual(st.bloomMl)}</span>
          </div>
        </div>
        <div style="background:#fff;border:1px solid #9ecbb2;border-left:3.5px solid #165b47;border-radius:7px;padding:8px 10px;line-height:1.45;">
          <div style="margin-bottom:4px;"><strong>1. Reservoir Tank pH Correction (${d.curPh !== null ? 'Tank pH ' + d.curPh.toFixed(2) : 'Tank pH Unknown'}):</strong> ${d.phAction}</div>
          <div style="margin-bottom:4px;"><strong>2. Nutrient / EC Correction:</strong> ${d.ecAction}</div>
          <div><strong>3. Canopy Light Check:</strong> ${d.lightAction}</div>
        </div>
      `;
    }

export {
  SCHEMA_VERSIONS, HydroEngines, scaleFor,
  toggleEcConverterPanel, formatConversionTableHtml, renderEcConverter,
  resolveReservoirEcFieldKey, executeProtectedEcTransfer, transferEcToDailyLog,
  confirmEcOverwrite, transferEcToNextBlankRow,
  VPD_CHART_TEMPS_C, VPD_CHART_RHS, toggleVpdReferenceChart, calculateDliFromPpfd,
  applyVpdPresetToReference, renderVpdReferenceChart, measuredVpd, reviewRecord,
  ML_PER_TSP, ML_PER_TBSP, ML_PER_FLOZ, formatFraction, mlToUsMeasure, fmtDoseDual,
  FLIP_DATE_KEY, getFlipDate, setFlipDate, parseFlowerWindowDays, addDaysToIso,
  computePlantHarvestTimeline, evaluateCropSteering, renderTopOffCalculator,
  onAiVisionModeChange, LITERS_PER_GAL, GH_FLORA_SCHEDULE,
  getGhReservoirState, onResCalibChange, syncGhSelectors,
  computeExactRemediationDosing, renderGhDosingCalculator
};
