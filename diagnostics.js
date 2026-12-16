// =========================================================================
// js/engines/diagnostics.js — pH-Lockout Gatekeeper, Differential Triage & AI Vision
// =========================================================================
import { AppState, $, esc, num, display, setStatus, save, validDate } from '../state/store.js';
import { journalEntries, journalOp, photoPattern, validateEntry, readJournalMedia, focusJournalEntry } from '../state/journal-db.js';
import {
  getGhReservoirState, syncGhSelectors, renderGhDosingCalculator,
  computeExactRemediationDosing, computePlantHarvestTimeline
} from './calculations.js';
import { workspace } from '../ui/command-hub.js';
import { render, TENT_ZONES, getPlantTentPositionLabel, getTentSpecSummary } from '../ui/daily-sheet.js';
import { findMatchingStrain } from '../ui/strains-ui.js';

let db = new Proxy({}, { get: (_, p) => AppState.db[p], set: (_, p, v) => { AppState.db[p] = v; return true; } });
let rec = new Proxy({}, { get: (_, p) => AppState.rec?.[p], set: (_, p, v) => { if (AppState.rec) AppState.rec[p] = v; return true; } });
let latestTelemetry = new Proxy({}, { get: (_, p) => AppState.latestTelemetry[p], set: (_, p, v) => { AppState.latestTelemetry[p] = v; return true; } });

// CROP DIAGNOSTIC ENGINE LOGIC
    // =========================================================================
    function populateDiagPlantDropdown() {
      const sel = $('diag-plant-select');
      if (!sel || !rec) return;
      const prev = sel.value || 'all';
      const names = [0, 1, 2, 3].map(i => (rec.fields['name-' + i] || '').trim() || ('Plant ' + (i + 1)));
      const extraScopes = [...new Set(rec.events.map(e => (e.scope || '').trim()).filter(s => s && !names.some(n => n.toLowerCase() === s.toLowerCase())))];

      let opts = `<option value="all">All Plants / Room Summary</option>`;
      names.forEach((n, i) => {
        opts += `<option value="slot-${i}">Slot ${i + 1}: ${esc(n)}</option>`;
      });
      extraScopes.forEach(s => {
        opts += `<option value="scope:${esc(s)}">Group / Scope: ${esc(s)}</option>`;
      });
      sel.innerHTML = opts;
      if ([...sel.options].some(o => o.value === prev)) sel.value = prev;
    }

    function getSelectedPlantContext() {
      const sel = $('diag-plant-select');
      const val = sel ? sel.value : 'all';
      const f = rec ? rec.fields : {};
      if (val.startsWith('slot-')) {
        const idx = Number(val.split('-')[1]);
        const name = (f['name-' + idx] || '').trim() || ('Plant ' + (idx + 1));
        const poreEc = num(f['sub-ec-' + idx]);
        const rootTemp = num(f['sub-temp-' + idx]);
        const vwcPre = num(f['sub-vwcpre-' + idx]);
        const vwcPost = num(f['sub-vwcpost-' + idx]);

        // Match any fertigation events scoped to this plant name or Slot X
        const matchedEvents = (rec.events || []).filter(ev => {
          const sc = (ev.scope || '').trim().toLowerCase();
          return sc && (sc === name.toLowerCase() || sc === ('slot ' + (idx + 1)) || sc === ('plant ' + (idx + 1)));
        });

        let evOutPh = null, evEcDelta = null;
        const outPhs = matchedEvents.map(e => num(e.outPh)).filter(v => v !== null);
        if (outPhs.length) evOutPh = outPhs.at(-1);

        let pInW = 0, pInV = 0, pOutW = 0, pOutV = 0;
        matchedEvents.forEach(e => {
          const a = num(e.inMl), b = num(e.outMl), ie = num(e.inEc), oe = num(e.outEc);
          if (a !== null && b !== null && a > 0 && b > 0 && ie !== null && oe !== null) {
            pInW += ie * a; pInV += a; pOutW += oe * b; pOutV += b;
          }
        });
        if (pInV > 0 && pOutV > 0) evEcDelta = (pOutW / pOutV) - (pInW / pInV);

        const tentLocLabel = getPlantTentPositionLabel(idx);
        return { val, slotIdx: idx, label: `${name} (Slot ${idx + 1}${tentLocLabel ? ' · ' + tentLocLabel : ''})`, shortName: name, tentPosition: tentLocLabel, poreEc, rootTemp, vwcPre, vwcPost, evOutPh, evEcDelta, matchedEventsCount: matchedEvents.length };
      }
      if (val.startsWith('scope:')) {
        const scopeName = val.slice(6);
        const matchedEvents = (rec.events || []).filter(ev => (ev.scope || '').trim().toLowerCase() === scopeName.toLowerCase());
        const outPhs = matchedEvents.map(e => num(e.outPh)).filter(v => v !== null);
        let pInW = 0, pInV = 0, pOutW = 0, pOutV = 0;
        matchedEvents.forEach(e => {
          const a = num(e.inMl), b = num(e.outMl), ie = num(e.inEc), oe = num(e.outEc);
          if (a !== null && b !== null && a > 0 && b > 0 && ie !== null && oe !== null) {
            pInW += ie * a; pInV += a; pOutW += oe * b; pOutV += b;
          }
        });
        return {
          val,
          label: scopeName,
          shortName: scopeName,
          poreEc: null,
          rootTemp: null,
          vwcPre: null,
          vwcPost: null,
          evOutPh: outPhs.length ? outPhs.at(-1) : null,
          evEcDelta: (pInV > 0 && pOutV > 0) ? ((pOutW / pOutV) - (pInW / pInV)) : null,
          matchedEventsCount: matchedEvents.length
        };
      }
      return { val: 'all', label: 'All Plants / Room Summary', shortName: 'All Plants', poreEc: null, rootTemp: null, vwcPre: null, vwcPost: null, evOutPh: null, evEcDelta: null, matchedEventsCount: 0 };
    }

    function onDiagPlantChange() {
      syncLogToDiagnostic();
    }

    function launchDiagnosticFromLog() {
      populateDiagPlantDropdown();
      syncLogToDiagnostic();
      workspace('diagnostic');
    }

    function inferStageFromLogText() {
      const txt = `${rec?.fields?.week || ''} ${rec?.fields?.area || ''}`.toLowerCase();
      if (!txt.trim()) return null;
      if (/seedling|clone|prop|rooting|germ/.test(txt)) return 'seedling';
      if (/veg|vegetative/.test(txt)) return 'veg';
      if (/late\s*flower|ripen|flush|wk\s*[789]|week\s*[789]/.test(txt)) return 'late_flower';
      if (/mid\s*flower|bulk|wk\s*[456]|week\s*[456]/.test(txt)) return 'mid_flower';
      if (/early\s*flower|stretch|flip|wk\s*[123]|week\s*[123]|bloom|flower/.test(txt)) return 'early_flower';
      return null;
    }

    function onDiagStageChange() {
      const stage = $('diag-stage')?.value || 'mid_flower';
      const stageToGhWeek = {
        seedling: 'g1',
        veg: 'g3',
        early_flower: 'b1',
        mid_flower: 'b3',
        late_flower: 'b7'
      };
      const mappedWeek = stageToGhWeek[stage];
      if (mappedWeek && rec) {
        rec.fields['gh-feed-week'] = mappedWeek;
        syncGhSelectors();
        save();
      }
      runDiagnostic();
    }

    function syncLogToDiagnostic() {
      populateDiagPlantDropdown();
      const ctx = getSelectedPlantContext();
      const { resMidPh, runoffOutPh, resMidEc, ecDelta, midVpd, midTemp } = latestTelemetry;

      // STRICT SEPARATION:
      // 1) Reservoir Tank pH comes ONLY from Section 02 Reservoir pH (never polluted by Runoff pH!)
      if (resMidPh !== null) {
        $('diag-res-ph').value = Math.min(8.2, Math.max(4.5, resMidPh)).toFixed(2);
        if ($('diag-res-ph-known')) $('diag-res-ph-known').checked = true;
      } else {
        if ($('diag-res-ph-known')) $('diag-res-ph-known').checked = false;
      }

      // 2) Runoff / Root-Zone pH comes ONLY from Section 05 Runoff pH (plant-specific or latest event)
      const effectiveRunoffPh = ctx.evOutPh ?? runoffOutPh;
      if (effectiveRunoffPh !== null) {
        $('diag-runoff-ph').value = Math.min(8.2, Math.max(4.5, effectiveRunoffPh)).toFixed(2);
        if ($('diag-runoff-ph-known')) $('diag-runoff-ph-known').checked = true;
      } else {
        if ($('diag-runoff-ph-known')) $('diag-runoff-ph-known').checked = false;
      }

      let effectiveEcDelta = ctx.evEcDelta ?? ecDelta;
      if (effectiveEcDelta === null && ctx.poreEc !== null && resMidEc !== null) {
        effectiveEcDelta = ctx.poreEc - resMidEc;
      }

      if (effectiveEcDelta !== null) $('diag-ec').value = Math.min(2.0, Math.max(-0.5, effectiveEcDelta)).toFixed(2);
      if (midVpd !== null) $('diag-vpd').value = Math.min(2.4, Math.max(0.4, midVpd)).toFixed(2);
      if (midTemp !== null) $('diag-temp').value = Math.min(96, Math.max(62, midTemp)).toFixed(1);

      // Two-way Growth Stage sync from GH Feed Week or Daily Log Stage/Area text
      const ghSt = getGhReservoirState();
      const inferredStage = inferStageFromLogText() || ghSt.diagStage;
      if ($('diag-stage') && inferredStage) {
        $('diag-stage').value = inferredStage;
      }

      const badgeParts = [];
      if (resMidPh !== null) badgeParts.push(`Tank pH: ${resMidPh.toFixed(2)}`);
      if (effectiveRunoffPh !== null) badgeParts.push(`Runoff pH: ${effectiveRunoffPh.toFixed(2)}`);
      if (ctx.poreEc !== null) badgeParts.push(`Pore EC: ${ctx.poreEc.toFixed(2)} mS/cm`);
      if (ctx.rootTemp !== null) badgeParts.push(`Root: ${ctx.rootTemp.toFixed(1)}°F`);
      if (ctx.matchedEventsCount > 0) badgeParts.push(`${ctx.matchedEventsCount} matched event(s)`);
      display('diag-plant-telemetry-badge', badgeParts.length ? badgeParts.join(' · ') : (ctx.val === 'all' ? 'Room-wide baseline' : 'No plant-specific substrate readings yet'));

      if (resMidEc !== null && $('diag-cur-ec')) $('diag-cur-ec').value = resMidEc.toFixed(2);
      syncGhSelectors();
      runDiagnostic();
      setStatus(`Synced independent Tank pH & Runoff pH for ${ctx.label}.`);
    }

    let diagLoc = 'lower';
    const diagSyms = new Set(['uniform_yellow']);
    let activeDiagResult = null;

    const DIAG_SYMPTOMS = [
      ['uniform_yellow',    'Uniform pale yellowing (no spots)'],
      ['interveinal',       'Interveinal chlorosis (green veins, yellow blade)'],
      ['marginal_necrosis', 'Brown / crispy scorched leaf margins & tips'],
      ['rust_spots',        'Irregular brown / rust spots across leaf'],
      ['dark_purple',       'Dark green / patchy purple blotches & red stems'],
      ['dark_claw',         'Glossy dark green + downward "clawing" tips'],
      ['tip_burn_all',      'Crispy burnt leaf tips uniformly across canopy'],
      ['upward_taco',       'Upward "taco" curling or upper leaf bleaching'],
      ['deformed_shoots',   'Deformed / twisted new shoots or dead tips'],
      ['white_powder',      'White talcum-powder patches on upper leaves'],
      ['stippling_web',     'Tiny pale stippling dots + underside webbing'],
      ['droop_rot',         'Heavy drooping leaves + brown slimy roots']
    ];

    const DIAG_KB = [
      {
        id: 'n_def', name: 'Nitrogen (N) Deficiency', cat: 'Mobile Macronutrient',
        locs: ['lower'], syms: ['uniform_yellow'], svg: 'yellow',
        phH: '5.5–6.5', phS: '6.0–7.0',
        phys: 'Mobile nutrient stripped from oldest lower fan leaves upward to fuel new shoots, creating uniform pale yellowing without spots or clawing.',
        fix: ['Verify root-zone pH first before adding N.', 'Increase vegetative/early-bloom Nitrogen feed by 15–25%.', 'In Late Flower (Wks 7+), lower leaf fade is normal senescence—do not add heavy N.']
      },
      {
        id: 'n_tox', name: 'Nitrogen (N) Toxicity ("The Claw")', cat: 'Nutrient Excess',
        locs: ['upper', 'whole', 'lower'], syms: ['dark_claw', 'tip_burn_all'], svg: 'claw',
        phH: '5.8–6.0', phS: '6.2–6.5',
        phys: 'Excess nitrate causes abnormally dark glossy foliage with downward-curling eagle-claw tips and burnt margins.',
        fix: ['Flush substrate with pH-balanced low-EC solution (0.6–0.8 mS/cm).', 'Switch to lower-N bloom base and cut nitrate supplements.']
      },
      {
        id: 'p_def', name: 'Phosphorus (P) Deficiency', cat: 'Mobile Macronutrient',
        locs: ['lower'], syms: ['dark_purple', 'uniform_yellow'], svg: 'purple',
        phH: '5.5–6.2', phS: '6.0–7.0',
        phys: 'Patchy dark/purple blotches on older leaves and undersides with slowed root vigor. Often triggered by cold root temps (<64°F) or low pH (<5.5).',
        fix: ['Verify root-zone temp is 68–71°F and pH > 5.6 (Hydro) / 6.1 (Soil).', 'Supplement MKP / bloom P booster at 50% incremental strength.']
      },
      {
        id: 'k_def', name: 'Potassium (K) Deficiency', cat: 'Mobile Macronutrient',
        locs: ['lower', 'middle'], syms: ['marginal_necrosis', 'interveinal'], svg: 'margins',
        phH: '5.5–6.5', phS: '6.0–7.0',
        phys: 'Yellow leaf margins scorching into crispy brown necrotic edges on older lower leaves while veins stay green.',
        fix: ['Check EC Delta first to rule out salt burn.', 'Boost Potassium during mid-flower peak bulk (Weeks 4–6).']
      },
      {
        id: 'ca_def', name: 'Calcium (Ca) Deficiency', cat: 'Immobile Secondary',
        locs: ['upper'], syms: ['rust_spots', 'deformed_shoots', 'marginal_necrosis'], svg: 'rust',
        phH: '5.6–6.4', phS: '6.2–7.0',
        phys: 'Immobile element relying on transpiration; shows in new upper growth as cupped/crinkled tips and rust-brown spots across leaf blades.',
        fix: ['Ensure VPD is 1.0–1.4 kPa and pH ≥ 5.7 (Hydro) / 6.2 (Soil).', 'Add 50–100 ppm chelated Cal-Mag (especially in RO water or Coco).']
      },
      {
        id: 'mg_def', name: 'Magnesium (Mg) Deficiency', cat: 'Mobile Secondary',
        locs: ['lower', 'middle'], syms: ['interveinal', 'marginal_necrosis'], svg: 'interveinal',
        phH: '5.8–6.5', phS: '6.2–7.0',
        phys: 'Mobile chlorophyll core element; older lower leaves show yellow tissue between dark green veins.',
        fix: ['Hold pH at 5.8–6.1 (Hydro) / 6.3–6.5 (Soil).', 'Provide 50–75 ppm Mg via Cal-Mag or Epsom salts (MgSO₄).']
      },
      {
        id: 'micro_def', name: 'Micronutrient Lockout (Fe, Mn, Zn, B)', cat: 'Immobile Micronutrients',
        locs: ['upper', 'middle'], syms: ['interveinal', 'deformed_shoots'], svg: 'interveinal',
        phH: '5.5–6.2', phS: '5.8–6.5',
        phys: 'High pH (>6.5 Hydro / >7.0 Soil) locks out Iron, Manganese, Zinc, and Boron, causing bright yellow new leaves with green veins.',
        fix: ['Lower solution/root pH to 5.7–5.9 (Hydro) or 6.0–6.3 (Soil) before adding trace elements.', 'Apply chelated Fe/micros if pH is already in range.']
      },
      {
        id: 'salt_burn', name: 'High-EC Osmotic Salt Burn', cat: 'Fertigation Excess',
        locs: ['upper', 'lower', 'whole'], syms: ['tip_burn_all', 'marginal_necrosis'], svg: 'margins',
        phH: '5.8–6.0', phS: '6.2–6.5',
        phys: 'Runoff EC exceeding Input EC by >0.50 mS/cm reverses osmotic pressure, scorching leaf tips uniformly.',
        fix: ['Increase runoff fraction to 18–25% with reduced-EC feed (−0.4 to −0.6 mS/cm).']
      },
      {
        id: 'heat_light', name: 'Heat Stress / LED Light Bleaching', cat: 'Environmental Stress',
        locs: ['upper'], syms: ['upward_taco', 'uniform_yellow'], svg: 'taco',
        phH: 'N/A', phS: 'N/A',
        phys: 'Canopy temps >85°F or excessive PPFD cause upper leaves to curl upward ("taco") or bleach white/yellow.',
        fix: ['Lower canopy temp below 82°F and dim/raise LEDs over upper colas.']
      },
      {
        id: 'pm_pest_rot', name: 'Pathogen / Pest / Root-Zone Rot', cat: 'Biotic / Root Stress',
        locs: ['whole', 'middle', 'lower'], syms: ['white_powder', 'stippling_web', 'droop_rot'], svg: 'spots',
        phH: '5.7–6.0', phS: '6.2–6.5',
        phys: 'White powder = Powdery Mildew; upper pin-dot stippling + webbing = Spider Mites; heavy droop + brown slimy roots = Pythium hypoxia.',
        fix: ['Quarantine & prune infected foliage; inspect leaf undersides at 60x.', 'For root rot: chill reservoir to 66–69°F, extend dry-back, and inoculate with beneficial Bacillus.']
      }
    ];

    const PH_BANDS = [
      ['N', 'Nitrogen', [5.5, 6.8], [6.0, 8.0]],
      ['P', 'Phosphorus', [5.5, 6.2], [6.0, 7.0]],
      ['K', 'Potassium', [5.5, 6.8], [6.0, 7.5]],
      ['Ca', 'Calcium', [5.6, 6.5], [6.2, 7.5]],
      ['Mg', 'Magnesium', [5.7, 6.6], [6.2, 7.8]],
      ['S', 'Sulfur', [5.5, 6.8], [6.0, 7.5]],
      ['Fe', 'Iron', [5.0, 6.2], [5.5, 6.5]],
      ['Mn', 'Manganese', [5.0, 6.2], [5.5, 6.5]],
      ['B', 'Boron', [5.2, 6.3], [5.5, 6.5]],
      ['Zn', 'Zinc', [5.0, 6.3], [5.5, 6.5]],
      ['Cu', 'Copper', [5.0, 6.3], [5.5, 6.5]],
      ['Mo', 'Molybdenum', [5.8, 7.5], [6.2, 8.0]]
    ];

    const MATRIX_COLS = ['N', 'P', 'K', 'Ca', 'S', 'Mg', 'Fe', 'Mn', 'B', 'Mo', 'Zn', 'Cu', 'Over-EC'];
    const MATRIX_DATA = [
      ['Upper Leaves Yellow',    [0,0,0,0,1,0,1,0,0,0,0,0,0]],
      ['Middle Leaves Yellow',   [0,0,0,0,0,0,0,0,0,1,0,0,0]],
      ['Lower Leaves Yellow',    [1,1,1,0,0,1,0,0,0,0,0,0,0]],
      ['Reddish / Purple Stems', [1,1,1,0,0,1,0,0,0,0,0,0,0]],
      ['Necrosis (Dead Tissue)', [0,0,1,0,0,1,0,1,1,0,0,1,0]],
      ['Rust / Brown Spots',     [0,0,0,1,0,0,0,1,0,0,0,0,0]],
      ['Dead Shoot Tips',        [0,0,0,0,0,0,0,0,1,0,0,0,0]],
      ['White Leaf Tips',        [0,0,0,0,0,1,0,0,0,0,1,0,0]],
      ['Stunted Growth',         [0,1,0,1,0,0,0,0,0,0,0,0,0]],
      ['Deformed New Growth',    [0,1,0,1,0,0,0,0,0,0,0,0,0]],
      ['Burnt / Yellow Tips',    [0,0,0,0,0,0,0,0,0,0,0,0,1]]
    ];

    function initDiagnostics() {
      $('diag-sym-grid').innerHTML = DIAG_SYMPTOMS.map(([id, label]) => `
        <label class="sym-item ${diagSyms.has(id) ? 'checked' : ''}">
          <input type="checkbox" ${diagSyms.has(id) ? 'checked' : ''} onchange="toggleDiagSym('${id}', this)" />
          <span>${esc(label)}</span>
        </label>
      `).join('');

      $('sym-matrix').innerHTML = '<thead><tr><th>Symptom</th>' + MATRIX_COLS.map(c => `<th>${c}</th>`).join('') + '</tr></thead><tbody>' +
        MATRIX_DATA.map(([sym, flags]) => `<tr><td>${esc(sym)}</td>${flags.map(f => `<td class="${f ? 'matrix-yes' : 'matrix-no'}">${f ? 'Yes' : 'No'}</td>`).join('')}</tr>`).join('') +
        '</tbody>';

      runDiagnostic();
    }

    function setDiagLoc(loc) {
      diagLoc = loc;
      document.querySelectorAll('.loc-btn').forEach(b => b.classList.toggle('selected', b.dataset.loc === loc));
      runDiagnostic();
    }

    function toggleDiagSym(id, el) {
      if (el.checked) { diagSyms.add(id); el.closest('label').classList.add('checked'); }
      else { diagSyms.delete(id); el.closest('label').classList.remove('checked'); }
      runDiagnostic();
    }

    function leafSvg(type) {
      let fill = '#2e7d32', vein = '#1b5e20', edge = '#1b5e20', extra = '';
      if (type === 'yellow') { fill = '#d4e157'; vein = '#afb42b'; }
      else if (type === 'interveinal') { fill = '#e6ee9c'; vein = '#1b5e20'; }
      else if (type === 'margins') { fill = '#689f38'; edge = '#795548'; }
      else if (type === 'purple') { fill = '#3b2854'; vein = '#6a1b9a'; }
      else if (type === 'rust') { fill = '#558b2f'; extra = '<circle cx="44" cy="48" r="3" fill="#8d4004"/><circle cx="57" cy="43" r="2.8" fill="#8d4004"/><circle cx="40" cy="60" r="2.5" fill="#8d4004"/>'; }
      else if (type === 'claw') { fill = '#103b1e'; }
      else if (type === 'taco') { fill = '#9ccc65'; edge = '#d84315'; }
      else if (type === 'spots') { fill = '#388e3c'; extra = '<circle cx="45" cy="46" r="6" fill="#fff" opacity="0.85"/><circle cx="58" cy="54" r="5" fill="#fff" opacity="0.8"/>'; }
      return `<svg viewBox="0 0 100 100" style="width:100%;height:100%;">
        <path d="M50 74 L50 93" stroke="${vein}" stroke-width="2.5"/>
        <path d="M50 74 Q22 76 12 64 Q26 60 50 74 Z" fill="${fill}" stroke="${edge}" stroke-width="1.5"/>
        <path d="M50 74 Q78 76 88 64 Q74 60 50 74 Z" fill="${fill}" stroke="${edge}" stroke-width="1.5"/>
        <path d="M50 74 Q20 56 16 36 Q34 44 50 74 Z" fill="${fill}" stroke="${edge}" stroke-width="1.5"/>
        <path d="M50 74 Q80 56 84 36 Q66 44 50 74 Z" fill="${fill}" stroke="${edge}" stroke-width="1.5"/>
        <path d="M50 74 Q37 42 50 10 Q63 42 50 74 Z" fill="${fill}" stroke="${edge}" stroke-width="1.5"/>
        <path d="M50 74 L50 16 M50 74 L21 41 M50 74 L79 41" stroke="${vein}" stroke-width="1.3" fill="none"/>
        ${extra}
      </svg>`;
    }


    function renderDiagStrainCard() {
      const box = $('diag-strain-profile-body');
      if (!box) return;
      const ctx = getSelectedPlantContext();

      // Case A: A single plant slot or scope is selected -> show full Strain Encyclopedia particulars for that cultivar
      if (ctx.val !== 'all') {
        const st = findMatchingStrain(ctx.shortName);
        if (st) {
          const badgeClass = st.type.toLowerCase().includes('sativa') ? 'sativa' : (st.type.toLowerCase().includes('indica') ? 'indica' : 'hybrid');
          box.innerHTML = `
            <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-start;gap:6px;margin-bottom:8px;">
              <div>
                <strong style="font-size:15px;color:var(--ink);">${esc(st.name)}</strong>
                ${ctx.tentPosition ? `<span class="mono" style="margin-left:6px;font-size:11px;background:#d1fae5;color:#065f46;padding:2px 7px;border-radius:999px;font-weight:700;">⛺ ${esc(ctx.tentPosition)}</span>` : ''}
                <div class="sub" style="font-weight:600;margin-top:2px;">${esc(st.lineage)} <span style="font-weight:400;">(${esc(st.breeder)})</span></div>
              </div>
              <span class="strain-badge ${badgeClass}">${esc(st.type)}</span>
            </div>
            <div class="strain-specs" style="margin-bottom:8px;">
              <div><span>Target Feed &amp; pH</span><strong>${esc(st.ec)}</strong></div>
              <div><span>Flowering Window</span><strong>${esc(st.flower)}</strong></div>
              <div><span>Stretch &amp; Structure</span><strong>${esc(st.stretch)}</strong></div>
              <div><span>Potency / Benchmark</span><strong>${esc([st.thc, st.yield].filter(Boolean).join(' · ') || '20–25% THC')}</strong></div>
            </div>
            <div style="margin-bottom:6px;">
              ${st.terps.map(t => `<span class="terp-pill">${esc(t)}</span>`).join('')}
              ${st.aroma ? `<span class="sub" style="margin-left:4px;font-size:11.5px;">Aroma: ${esc(st.aroma)}</span>` : ''}
            </div>
            <div style="background:#fff;border:1px solid var(--line);border-left:3px solid #165b47;border-radius:6px;padding:8px 10px;font-size:12px;line-height:1.45;color:#1b362d;">
              <strong>Growing &amp; Feeding Particulars:</strong> ${esc(st.notes)}
            </div>
          `;
        } else {
          box.innerHTML = `
            <div style="font-size:12.5px;color:var(--ink);">
              <strong>${esc(ctx.label)}</strong> is not yet matched to a Strain Encyclopedia card.
              <div class="sub" style="margin-top:4px;">Open <strong>Strain Encyclopedia</strong> and search <em>"${esc(ctx.shortName)}"</em> to auto-fetch its target EC, pH, stretch, and feeding notes.</div>
            </div>
          `;
        }
        return;
      }

      // Case B: "All Plants / Room Summary" is selected -> show a side-by-side table/list of ALL plants currently assigned to the tent!
      const assigned = TENT_ZONES.map(z => {
        const idxStr = rec?.fields?.[z.key] ?? '';
        if (idxStr === '' || !['0', '1', '2', '3'].includes(idxStr)) return null;
        const idx = Number(idxStr);
        const name = (rec?.fields?.['name-' + idx] || '').trim() || `Plant ${idx + 1}`;
        return { zone: z.short, fullZone: z.label, idx, name, strain: findMatchingStrain(name) };
      }).filter(Boolean);

      if (!assigned.length) {
        box.innerHTML = `<p class="sub" style="margin:0;">No plants are currently assigned to tent pads. Assign plants on the Dashboard or tap any pad on the left to view cultivar particulars.</p>`;
        return;
      }

      box.innerHTML = `
        <div class="sub" style="margin-bottom:6px;font-size:11.5px;">Showing Strain Encyclopedia specs for all <strong>${assigned.length}</strong> plants assigned to your tent (tap any row to focus triage on that plant):</div>
        <div style="display:flex;flex-direction:column;gap:7px;">
          ${assigned.map(item => {
            const st = item.strain;
            return `<div onclick="$('diag-plant-select').value='slot-${item.idx}';onDiagPlantChange();" style="cursor:pointer;background:#fff;border:1px solid var(--line);border-radius:8px;padding:8px 10px;transition:border-color 0.12s;" onmouseover="this.style.borderColor='#165b47'" onmouseout="this.style.borderColor='var(--line)'">
              <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:4px;">
                <strong style="color:var(--ink);font-size:12.5px;">⛺ ${esc(item.zone)}: ${esc(item.name)}</strong>
                <span class="mono" style="font-size:11px;color:var(--calc-ink);font-weight:700;">${st ? esc(st.ec) : 'No profile matched'}</span>
              </div>
              ${st ? `
                <div class="sub" style="font-size:11px;margin-top:2px;"><strong>${esc(st.type)}</strong> · Flower: ${esc(st.flower)} · Stretch: ${esc(st.stretch.split('·')[0].trim())}</div>
                <div style="font-size:11.5px;color:#243b33;margin-top:4px;line-height:1.38;">${esc(st.notes)}</div>
              ` : `<div class="sub" style="font-size:11px;margin-top:2px;">Click to select or look up "${esc(item.name)}" in Strain Encyclopedia.</div>`}
            </div>`;
          }).join('')}
        </div>
      `;
    }

    function renderDashTentRoster() {
      const wrap = $('dash-tent-strain-roster');
      if (!wrap || !rec) return;
      const items = TENT_ZONES.map(z => {
        const idxStr = rec.fields[z.key] ?? '';
        if (idxStr === '' || !['0', '1', '2', '3'].includes(idxStr)) return null;
        const idx = Number(idxStr);
        const name = (rec.fields['name-' + idx] || '').trim() || `Plant ${idx + 1}`;
        return { zone: z.short, idx, name, strain: findMatchingStrain(name) };
      }).filter(Boolean);

      if (!items.length) {
        wrap.innerHTML = `<div class="sub">Tap any tent pad to assign plants from Slots 1–4 and view their Strain Encyclopedia target EC/pH &amp; flower window here.</div>`;
        return;
      }

      wrap.innerHTML = items.map(it => {
        const st = it.strain;
        return `<div style="background:var(--wash);border:1px solid var(--line);border-radius:8px;padding:6px 9px;font-size:11.5px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:4px;">
            <strong style="color:var(--ink);">${esc(it.zone)} · ${esc(it.name)}</strong>
            <button type="button" onclick="triageStrainInDiagnostics('${esc(it.name)}')" style="min-height:22px;padding:1px 7px;font-size:10.5px;">🩺 Diagnose</button>
          </div>
          ${(() => {
            const tl = computePlantHarvestTimeline(st, db.active);
            const tlHtml = (tl && !tl.isAuto && tl.flowerDay >= 1)
              ? `<div class="mono" style="font-size:10.5px;margin-top:2px;color:#065f46;font-weight:700;">${esc(tl.phaseTag)} · Loupe: ${esc(tl.trichomeStart)} · Harvest: ${esc(tl.harvestStart)}–${esc(tl.harvestEnd)}</div>`
              : '';
            return st
              ? `<div class="sub" style="font-size:11px;margin-top:2px;"><strong>${esc(st.ec)}</strong> · ${esc(st.flower)} · ${esc(st.stretch.split('·')[0].trim())}</div>${tlHtml}`
              : `<div class="sub" style="font-size:10.5px;margin-top:2px;">Slot ${it.idx + 1} · Open Strain Encyclopedia to link profile</div>${tlHtml}`;
          })()}
        </div>`;
      }).join('');
    }


    // =========================================================================

function classifyGraduatedAvailability(ph, lo, hi) {
      if (ph === null || !Number.isFinite(ph)) {
        return {
          tier: 'Unknown',
          bg: '#e5e7eb',
          fg: '#374151',
          barColor: '#9ca3af',
          severity: 0
        };
      }
      if (ph >= lo && ph <= hi) {
        return {
          tier: 'Normal availability',
          bg: '#d1fae5',
          fg: '#065f46',
          barColor: '#165b47',
          severity: 0
        };
      }
      const dist = ph < lo ? (lo - ph) : (ph - hi);
      if (dist <= 0.25) {
        return {
          tier: 'Reduced availability',
          bg: '#fef3c7',
          fg: '#92400e',
          barColor: '#d97706',
          severity: 1
        };
      }
      if (dist <= 0.55) {
        return {
          tier: 'Significantly reduced availability',
          bg: '#ffedd5',
          fg: '#9a3412',
          barColor: '#ea580c',
          severity: 2
        };
      }
      return {
        tier: 'Potential lockout',
        bg: '#fee2e2',
        fg: '#991b1b',
        barColor: '#dc2626',
        severity: 3
      };
    }

    function runDiagnostic() {
      const medium = $('diag-medium').value;
      const stage = $('diag-stage').value;

      const resPhKnown = Boolean($('diag-res-ph-known')?.checked);
      const resPh = resPhKnown ? parseFloat($('diag-res-ph').value) : null;

      const runoffPhKnown = Boolean($('diag-runoff-ph-known')?.checked);
      const runoffPh = runoffPhKnown ? parseFloat($('diag-runoff-ph').value) : null;

      const ecDelta = parseFloat($('diag-ec').value);
      const vpd = parseFloat($('diag-vpd').value);
      const temp = parseFloat($('diag-temp').value);

      display('diag-res-ph-lbl', resPh !== null ? resPh.toFixed(2) : 'Unknown');
      display('diag-runoff-ph-lbl', runoffPh !== null ? runoffPh.toFixed(2) : 'Unknown');
      display('diag-ec-lbl', (ecDelta >= 0 ? '+' : '') + ecDelta.toFixed(2));
      display('diag-vpd-lbl', vpd.toFixed(2));
      display('diag-temp-lbl', temp.toFixed(0) + '°F');
      display('ph-cursor-val', runoffPh !== null ? runoffPh.toFixed(2) : 'Unknown');
      renderDiagStrainCard();

      const minPh = medium === 'soil' ? 6.0 : 5.5;
      const maxPh = medium === 'soil' ? 7.0 : 6.5;
      const gk = $('diag-gatekeeper');

      // Evaluate root-zone gatekeeper using Runoff / Root-Zone pH (falling back to informational Tank pH note if Runoff is Unknown)
      const rootZoneEvalPh = runoffPh !== null ? runoffPh : resPh;
      const phSourceTag = runoffPh !== null ? 'Runoff / Root-Zone pH' : (resPh !== null ? 'Reservoir Tank pH (Runoff Unknown)' : 'pH Unknown');

      if (rootZoneEvalPh === null) {
        gk.className = 'gate-banner warn';
        gk.textContent = `ℹ️ Root-Zone & Reservoir pH Unknown: Log Section 02 Reservoir pH and/or Section 05 Runoff pH to evaluate uptake bounds and calculate acid/base dosing.`;
      } else if (rootZoneEvalPh > maxPh + 0.30) {
        gk.className = 'gate-banner lockout';
        gk.textContent = `🚨 POTENTIAL HIGH-pH LOCKOUT (${phSourceTag} ${rootZoneEvalPh.toFixed(2)} > ${maxPh.toFixed(1)}): Iron (Fe), Manganese (Mn), Zinc (Zn), and Boron (B) uptake is severely restricted.`;
      } else if (rootZoneEvalPh > maxPh) {
        gk.className = 'gate-banner warn';
        gk.textContent = `⚠️ REDUCED MICRONUTRIENT AVAILABILITY (${phSourceTag} ${rootZoneEvalPh.toFixed(2)} > ${maxPh.toFixed(1)}): Fe, Mn, Zn, and B availability is declining.`;
      } else if (rootZoneEvalPh < minPh - 0.30) {
        gk.className = 'gate-banner lockout';
        gk.textContent = `🚨 POTENTIAL LOW-pH LOCKOUT (${phSourceTag} ${rootZoneEvalPh.toFixed(2)} < ${minPh.toFixed(1)}): Phosphorus (P), Calcium (Ca), and Magnesium (Mg) uptake is severely restricted.`;
      } else if (rootZoneEvalPh < minPh) {
        gk.className = 'gate-banner warn';
        gk.textContent = `⚠️ REDUCED MACRONUTRIENT AVAILABILITY (${phSourceTag} ${rootZoneEvalPh.toFixed(2)} < ${minPh.toFixed(1)}): P, Ca, and Mg availability is declining.`;
      } else if (ecDelta > 0.50) {
        gk.className = 'gate-banner warn';
        gk.textContent = `⚠️ SALT ACCUMULATION (EC Delta +${ecDelta.toFixed(2)} > +0.50 mS/cm): Leach excess salts before increasing feed strength.`;
      } else {
        gk.className = 'gate-banner';
        gk.textContent = `✅ Gatekeeper Passed: ${phSourceTag} (${rootZoneEvalPh.toFixed(2)}) & EC Delta (${(ecDelta >= 0 ? '+' : '') + ecDelta.toFixed(2)}) are within normal uptake bounds.`;
      }

      // Differential Diagnosis Scoring with Stage Calibration + Symptom Specificity & Contradiction Filtering
      const scored = DIAG_KB.map(item => {
        let pts = 0;
        const cues = [];

        // 1. Canopy zone match
        if (item.locs.includes(diagLoc)) {
          pts += 2.8;
          cues.push('Canopy zone');
        } else {
          pts -= 1.2;
        }

        // 2. Visual symptom specificity & contradiction penalties
        let mCount = 0;
        item.syms.forEach(s => { if (diagSyms.has(s)) mCount++; });
        if (mCount > 0) {
          const recall = mCount / item.syms.length;
          const precision = diagSyms.size ? (mCount / diagSyms.size) : 0;
          pts += recall * 5.0 + precision * 3.8;
          cues.push(`${mCount} visual cue(s)`);
        }

        // Penalize contradictory visual patterns
        if (item.id === 'n_def' && (diagSyms.has('dark_claw') || diagSyms.has('interveinal') || diagSyms.has('rust_spots'))) pts -= 3.5;
        if (item.id === 'n_tox' && diagSyms.has('uniform_yellow')) pts -= 4.0;
        if (item.id === 'mg_def' && diagSyms.has('uniform_yellow') && !diagSyms.has('interveinal')) pts -= 2.0;

        // 3. Independent Root-Zone pH & EC Telemetry Evidence
        if (rootZoneEvalPh !== null) {
          if (item.id === 'micro_def' && rootZoneEvalPh > maxPh) {
            pts += rootZoneEvalPh > maxPh + 0.3 ? 4.2 : 2.6;
            cues.push(`pH ${rootZoneEvalPh.toFixed(2)} > ${maxPh.toFixed(1)}`);
          }
          if ((item.id === 'p_def' || item.id === 'ca_def' || item.id === 'mg_def') && rootZoneEvalPh < minPh) {
            pts += rootZoneEvalPh < minPh - 0.3 ? 3.4 : 2.0;
            cues.push(`pH ${rootZoneEvalPh.toFixed(2)} < ${minPh.toFixed(1)}`);
          }
        }
        if (item.id === 'salt_burn' && ecDelta > 0.50) {
          pts += ecDelta > 0.85 ? 5.0 : 3.6;
          cues.push(`EC Δ +${ecDelta.toFixed(2)}`);
        }
        if (item.id === 'heat_light' && temp > 85) {
          pts += 4.2;
          cues.push(`Temp ${temp.toFixed(0)}°F`);
        }
        if (item.id === 'ca_def' && (vpd < 0.70 || vpd > 1.65)) {
          pts += 1.6;
          cues.push(`VPD ${vpd.toFixed(2)} kPa`);
        }

        // 4. Growth Stage Synchronization Weighting
        if (stage === 'late_flower') {
          if (item.id === 'n_def') pts -= 2.8; // Natural senescence in late bloom
          if (item.id === 'k_def') pts += 1.4;
        } else if (stage === 'mid_flower') {
          if (item.id === 'k_def' || item.id === 'p_def' || item.id === 'ca_def') pts += 1.5;
        } else if (stage === 'early_flower') {
          if (item.id === 'ca_def' || item.id === 'mg_def') pts += 1.5;
        } else if (stage === 'veg' || stage === 'seedling') {
          if (item.id === 'n_def') pts += 1.5;
          if (item.id === 'salt_burn' && stage === 'seedling' && ecDelta > 0.25) pts += 2.0;
        }

        return { ...item, pts: Math.max(0.1, pts), cues };
      }).sort((a, b) => b.pts - a.pts);

      const top4 = scored.slice(0, 4);
      const sumPts = top4.reduce((a, b) => a + b.pts, 0);
      top4.forEach(x => {
        x.share = Math.round((x.pts / sumPts) * 100);
        x.fit = x.pts >= 8.5 ? 'Strong Fit' : (x.pts >= 5.5 ? 'Moderate Fit' : 'Partial Fit');
      });

      // Build Evidence, Confidence Ceiling & Missing Information Ledger
      const missingItems = [];
      if (runoffPh === null) missingItems.push('Runoff / Root-Zone pH is Unknown (root-zone lockout cannot be verified)');
      if (resPh === null) missingItems.push('Reservoir Tank pH is Unknown (acid/base dosing disabled until measured)');
      if (num(rec?.fields?.['env-leaf-mid']) === null) missingItems.push('Leaf Surface Temp (°F) not logged in Section 01');
      if (num(rec?.fields?.['env-ppfd-mid']) === null) missingItems.push('Canopy PPFD not logged (light burn vs. nutrient chlorosis unverified)');
      if (diagPhotoItems.length === 0 && diagMediaKind !== 'video') missingItems.push('No close-up foliage/underside photos attached');

      // Confidence score is capped by missing critical telemetry so the engine never overclaims certainty!
      const confidenceCeiling = Math.max(45, 96 - missingItems.length * 9);
      const rawConfidence = Math.min(confidenceCeiling, Math.round(42 + top4[0].pts * 4.5));
      const confBand = rawConfidence >= 80 ? 'HIGH CONFIDENCE' : (rawConfidence >= 62 ? 'MODERATE CONFIDENCE' : 'LOW CONFIDENCE (DATA GAPS)');

      activeDiagResult = { ...top4[0], confidence: rawConfidence, missingItems };
      renderGhDosingCalculator();

      const p = top4[0];
      display('diag-fit-badge', `${confBand} · ${rawConfidence}% (CAP ${confidenceCeiling}%)`);
      display('diag-cat', p.cat);
      display('diag-title', p.name);
      const plantCtx = getSelectedPlantContext();
      const tentInfo = getTentSpecSummary();
      display('diag-cues', `Target: ${plantCtx.label} · Tent: ${tentInfo.shortTitle} · Relative Share: ${p.share}%`);
      display('diag-phys', p.phys);
      display('diag-meta-info', `Optimal pH: ${medium === 'soil' ? p.phS : p.phH} | Medium: ${medium.toUpperCase()} | Stage: ${$('diag-stage').selectedOptions[0].textContent}`);
      $('diag-leaf-svg').innerHTML = leafSvg(p.svg);
      $('diag-steps').innerHTML = p.fix.map(s => `<li>${esc(s)}</li>`).join('');

      const ledgerEl = $('diag-evidence-ledger');
      if (ledgerEl) {
        const supportingList = p.cues.length ? p.cues : ['Canopy location baseline'];
        const missingHtml = missingItems.length
          ? `<div style="margin-top:6px;padding-top:6px;border-top:1px dashed #c5d6cd;">
              <span class="prov-badge prov-missing">Missing Info (Caps Confidence at ${confidenceCeiling}%)</span>
              <ul style="margin:4px 0 0 16px;padding:0;color:var(--warn-ink);">${missingItems.map(m => `<li>${esc(m)}</li>`).join('')}</ul>
            </div>`
          : `<div style="margin-top:6px;color:var(--ok-ink);font-weight:700;">✅ All primary telemetry channels present (Confidence Ceiling: ${confidenceCeiling}%).</div>`;

        ledgerEl.innerHTML = `
          <div>
            <span class="prov-badge prov-measured">Supporting Evidence</span>
            <span style="margin-left:5px;font-weight:600;color:var(--ink);">${esc(supportingList.join(' · '))}</span>
          </div>
          ${missingHtml}
        `;
      }

      const sNote = $('diag-stage-note');
      if (stage === 'late_flower' && (p.id === 'n_def' || p.id === 'mg_def' || p.id === 'k_def')) {
        sNote.textContent = '📅 Late Flower (Weeks 7+): Lower leaf yellowing during ripening/flush is natural nutrient mobilization—do NOT add heavy Nitrogen.';
        sNote.hidden = false;
      } else {
        sNote.hidden = true;
      }

      $('diag-secondary').innerHTML = top4.slice(1).map(sec => `
        <div style="display:flex;justify-content:space-between;font-size:12px;background:#fafcfb;border:1px solid var(--line);border-radius:5px;padding:5px 8px;">
          <span><strong>${esc(sec.name)}</strong> (${esc(sec.cat)})</span>
          <span class="mono">${sec.fit} (${sec.share}%)</span>
        </div>
      `).join('');

      // Graduated 5-Tier Nutrient Availability Chart (uses Runoff / Root-Zone pH independently of Tank pH!)
      const minS = 4.5, maxS = 8.5, span = maxS - minS;
      const curPct = runoffPh !== null ? Math.min(100, Math.max(0, ((runoffPh - minS) / span) * 100)) : null;
      $('ph-bars').innerHTML = PH_BANDS.map(([sym, name, hRng, sRng]) => {
        const [lo, hi] = medium === 'soil' ? sRng : hRng;
        const status = classifyGraduatedAvailability(runoffPh, lo, hi);
        return `<div class="ph-row" style="grid-template-columns:110px 1fr 165px;">
          <strong>${sym} (${name})</strong>
          <div class="ph-track" title="Normal range: ${lo.toFixed(1)}–${hi.toFixed(1)} pH">
            <div class="ph-band" style="left:${((lo - minS) / span * 100).toFixed(1)}%;width:${((hi - lo) / span * 100).toFixed(1)}%;background:${status.barColor};"></div>
            ${curPct !== null ? `<div class="ph-cursor" style="left:${curPct.toFixed(1)}%;"></div>` : ''}
          </div>
          <span style="text-align:right;font-size:10.5px;font-weight:700;padding:2px 6px;border-radius:4px;background:${status.bg};color:${status.fg};white-space:nowrap;">${esc(status.tier)}</span>
        </div>`;
      }).join('');
    }

    function sendDiagnosisToLog() {
      if (!activeDiagResult) return;
      const plantCtx = getSelectedPlantContext();
      const prefix = plantCtx.val === 'all' ? '[Diagnostic]' : `[Diagnostic · ${plantCtx.shortName}]`;
      const prevHealth = (rec.fields['note-health'] || '').trim();
      const prevActions = (rec.fields['note-actions'] || '').trim();
      const newHealthEntry = `${prefix} ${activeDiagResult.name} (${activeDiagResult.fit})`;
      const newActionEntry = `${prefix} ${activeDiagResult.fix[0]}`;

      rec.fields['note-health'] = prevHealth && !prevHealth.includes(newHealthEntry) ? `${prevHealth} | ${newHealthEntry}` : newHealthEntry;
      rec.fields['note-actions'] = prevActions && !prevActions.includes(newActionEntry) ? `${prevActions} | ${newActionEntry}` : newActionEntry;
      render();
      save();
      workspace('log');
      setStatus(`Copied diagnosis & action for ${plantCtx.label} to Section 06.`);
    }

    // =========================================================================

// MULTI-PHOTO & MULTI-REFERENCE AI VISION DIAGNOSIS (v9.6)
    // =========================================================================
    const API_KEY_STORAGE = 'hydro-studio-gemini-key-v1';
    const MAX_BULK_PHOTOS = 16;
    const PHOTO_ANGLE_PRESETS = [
      'Whole Plant / Canopy Overview',
      'Upper New Growth / Top Cola',
      'Middle Canopy / Mid-Tier Leaf',
      'Lower / Older Fan Leaf',
      'Leaf Underside (60x / Pests)',
      'Main Stem / Petiole Color',
      'Root Zone / Rockwool Block',
      'Flower / Bract / Trichome Close-Up'
    ];

    let diagPhotoItems = []; // Array<{ id, name, angle, dataUrl, base64, mime, width, height }>
    let diagMediaKind = null; // 'image' | 'video'
    let diagVideoFile = null;
    let diagVideoObjectUrl = null;
    let lastAiDiagnosisSummary = '';
    let lastAiFullDiagnosis = '';
    let lastAiSavedEntryId = null;

    function loadSavedApiKey() {
      try {
        const k = localStorage.getItem(API_KEY_STORAGE);
        if (k && $('gemini-api-key')) $('gemini-api-key').value = k;
      } catch (e) {}
    }

    function saveApiKeyLocal(val) {
      try {
        const trimmed = String(val || '').trim();
        if (trimmed) localStorage.setItem(API_KEY_STORAGE, trimmed);
        else localStorage.removeItem(API_KEY_STORAGE);
      } catch (e) {}
    }

    function triggerDiagPicker(inputId) {
      const inp = $(inputId);
      if (!inp) return;
      inp.value = '';
      inp.click();
    }

    function compressImageForAI(file, maxDim = 960) {
      return new Promise((resolve, reject) => {
        const isImgType = file && (file.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif|bmp)$/i.test(file.name || ''));
        if (!isImgType) {
          reject(Error('Selected file is not a supported image (JPEG, PNG, or WebP).'));
          return;
        }
        const reader = new FileReader();
        reader.onerror = () => reject(Error('Could not read image file.'));
        reader.onload = () => {
          const img = new Image();
          img.onerror = () => reject(Error('Invalid image data.'));
          img.onload = () => {
            /* adaptive maxDim */
            let w = img.width, h = img.height;
            if (w > maxDim || h > maxDim) {
              if (w > h) { h = Math.round(h * (maxDim / w)); w = maxDim; }
              else { w = Math.round(w * (maxDim / h)); h = maxDim; }
            }
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, w, h);
            const dataUrl = canvas.toDataURL('image/jpeg', 0.84);
            const base64 = dataUrl.split(',')[1];
            resolve({ dataUrl, base64, mime: 'image/jpeg', width: w, height: h });
          };
          img.src = reader.result;
        };
        reader.readAsDataURL(file);
      });
    }

    function readVideoAsBase64(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(Error('Could not read video file.'));
        reader.onload = () => {
          const dataUrl = String(reader.result || '');
          const base64 = dataUrl.split(',')[1];
          resolve({ base64, mime: file.type || 'video/mp4' });
        };
        reader.readAsDataURL(file);
      });
    }

    function updateDiagPhotoAngle(idx, newAngle) {
      if (diagPhotoItems[idx]) {
        diagPhotoItems[idx].angle = newAngle;
      }
    }

    function removeDiagPhotoItem(idx) {
      diagPhotoItems.splice(idx, 1);
      if (diagPhotoItems.length === 0) {
        diagMediaKind = null;
      }
      renderDiagMultiPhotoGrid();
    }

    function renderDiagMultiPhotoGrid() {
      const grid = $('diag-multi-photo-grid');
      const countBadge = $('diag-photo-count-badge');
      if (countBadge) countBadge.textContent = `${diagPhotoItems.length} / ${MAX_BULK_PHOTOS} photos`;
      if (!grid) return;

      if (!diagPhotoItems.length) {
        grid.hidden = true;
        grid.innerHTML = '';
        if (!diagVideoFile) {
          $('btn-clear-diag-photo').hidden = true;
          $('btn-run-ai-vision').disabled = true;
        }
        return;
      }

      grid.hidden = false;
      $('btn-clear-diag-photo').hidden = false;
      $('btn-run-ai-vision').disabled = false;

      grid.innerHTML = diagPhotoItems.map((item, idx) => `
        <div style="background:#fff;border:1px solid var(--line-strong);border-radius:8px;padding:6px;display:flex;flex-direction:column;gap:5px;position:relative;">
          <div style="position:relative;">
            <img src="${esc(item.dataUrl)}" alt="Photo ${idx + 1}" style="width:100%;height:88px;object-fit:cover;border-radius:6px;display:block;" />
            <span class="mono" style="position:absolute;top:4px;left:4px;background:rgba(15,53,43,0.88);color:#fff;font-size:10px;padding:1px 6px;border-radius:999px;font-weight:700;">#${idx + 1}</span>
            <button type="button" onclick="removeDiagPhotoItem(${idx})" title="Remove photo #${idx + 1}" style="position:absolute;top:4px;right:4px;min-height:22px;padding:0 6px;font-size:11px;background:rgba(255,255,255,0.92);border-radius:999px;">×</button>
          </div>
          <div class="sub" style="font-size:10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${esc(item.name)}">${esc(item.name)}</div>
          <select aria-label="Angle label for photo ${idx + 1}" onchange="updateDiagPhotoAngle(${idx}, this.value)" style="width:100%;min-height:28px;font-size:11px;font-weight:700;padding:2px 4px;border:1px solid #9eb5a8;border-radius:5px;background:var(--wash);color:var(--ink);">
            ${PHOTO_ANGLE_PRESETS.map(p => `<option value="${esc(p)}" ${item.angle === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}
          </select>
        </div>
      `).join('');
    }

    async function processBulkImageFiles(rawFileList) {
      const imageFiles = Array.from(rawFileList || []).filter(f =>
        f && (f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif|bmp)$/i.test(f.name || ''))
      );
      if (!imageFiles.length) {
        display('ai-vision-status', '⚠️ No valid image files (JPEG, PNG, WebP) found in selection.');
        return;
      }
      if (diagVideoFile) {
        if (diagVideoObjectUrl) { URL.revokeObjectURL(diagVideoObjectUrl); diagVideoObjectUrl = null; }
        diagVideoFile = null;
        $('diag-video-preview').hidden = true;
        $('diag-photo-preview-wrap').hidden = true;
      }
      const remainingSlots = Math.max(0, MAX_BULK_PHOTOS - diagPhotoItems.length);
      if (remainingSlots === 0) {
        display('ai-vision-status', `⚠️ Maximum ${MAX_BULK_PHOTOS} photos per bulk batch reached. Remove one or clear batch to add more.`);
        return;
      }
      const batch = imageFiles.slice(0, remainingSlots);
      const skippedCount = imageFiles.length - batch.length;
      const targetDim = (diagPhotoItems.length + batch.length) > 6 ? 840 : 960;

      for (let i = 0; i < batch.length; i++) {
        display('ai-vision-status', `⏳ Bulk loading & optimizing photo ${i + 1} of ${batch.length}...`);
        const f = batch[i];
        const res = await compressImageForAI(f, targetDim);
        const defaultAngle = PHOTO_ANGLE_PRESETS[diagPhotoItems.length % PHOTO_ANGLE_PRESETS.length];
        diagPhotoItems.push({
          id: Date.now() + '-' + i + '-' + Math.random().toString(36).slice(2, 7),
          name: f.name,
          angle: defaultAngle,
          dataUrl: res.dataUrl,
          base64: res.base64,
          mime: res.mime,
          width: res.width,
          height: res.height
        });
      }
      diagMediaKind = 'image';
      renderDiagMultiPhotoGrid();
      const skipNote = skippedCount > 0 ? ` (${skippedCount} extra file(s) skipped at ${MAX_BULK_PHOTOS}-photo limit)` : '';
      display('ai-vision-status', `✅ Bulk batch ready: ${diagPhotoItems.length} photo(s) loaded${skipNote}. Adjust any angle tags below or tap "🤖 Evaluate & Diagnose All Bulk Uploads".`);
    }

    async function handleDiagBulkDrop(e) {
      e.preventDefault();
      const dz = $('diag-bulk-dropzone');
      if (dz) { dz.style.borderColor = '#7fb39c'; dz.style.background = 'var(--wash)'; }
      if (e.dataTransfer?.files?.length) {
        try {
          await processBulkImageFiles(e.dataTransfer.files);
        } catch (err) {
          display('ai-vision-status', '⚠️ ' + err.message);
        }
      }
    }

    async function handleDiagMediaSelect(e, kind) {
      const files = Array.from(e.target.files || []);
      if (!files.length) return;
      try {
        if (kind === 'image') {
          await processBulkImageFiles(files);
        } else {
          const file = files[0];
          clearDiagMedia(false);
          const isVidType = file && (file.type.startsWith('video/') || /\.(mp4|mov|webm|mkv|avi|3gp|m4v)$/i.test(file.name || ''));
          if (!isVidType) {
            throw Error('Selected file is not a supported video (MP4, MOV, WebM).');
          }
          if (file.size > 500 * 1024 * 1024) {
            throw Error('Video exceeds 500 MB limit.');
          }
          diagMediaKind = 'video';
          diagVideoFile = file;
          diagMediaMime = file.type || 'video/mp4';
          diagVideoObjectUrl = URL.createObjectURL(file);
          const vidEl = $('diag-video-preview');
          vidEl.src = diagVideoObjectUrl;
          vidEl.hidden = false;
          $('diag-photo-preview').hidden = true;
          const mb = (file.size / (1024 * 1024)).toFixed(1);
          $('diag-photo-meta').textContent = `Video: ${file.name} (${mb} MB · ${diagMediaMime})`;
          $('diag-media-sub').textContent = file.size <= 15 * 1024 * 1024
            ? 'Direct fast upload (≤15 MB). Tip: pan slowly across upper colas, lower fan leaves, and leaf undersides.'
            : 'Large video (>15 MB): will upload via Gemini Files API automatically.';
          $('diag-photo-preview-wrap').hidden = false;
          $('btn-clear-diag-photo').hidden = false;
          $('btn-run-ai-vision').disabled = false;
          display('ai-vision-status', 'Video walkthrough loaded. Ready for multi-reference AI Vision analysis.');
        }
      } catch (err) {
        display('ai-vision-status', '⚠️ ' + err.message);
      }
    }

    function clearDiagMedia(resetInputs = true) {
      diagPhotoItems = [];
      diagMediaKind = null;
      diagVideoFile = null;
      if (diagVideoObjectUrl) {
        URL.revokeObjectURL(diagVideoObjectUrl);
        diagVideoObjectUrl = null;
      }
      if (resetInputs) {
        if ($('diag-photo-cam-input')) $('diag-photo-cam-input').value = '';
        if ($('diag-photo-input')) $('diag-photo-input').value = '';
        if ($('diag-folder-input')) $('diag-folder-input').value = '';
        if ($('diag-video-cam-input')) $('diag-video-cam-input').value = '';
        if ($('diag-video-input')) $('diag-video-input').value = '';
      }
      renderDiagMultiPhotoGrid();
      $('diag-photo-preview').hidden = true;
      $('diag-video-preview').hidden = true;
      $('diag-video-preview').removeAttribute('src');
      $('diag-photo-preview-wrap').hidden = true;
      $('btn-clear-diag-photo').hidden = true;
      $('btn-run-ai-vision').disabled = true;
      $('ai-vision-result').hidden = true;
      display('ai-vision-status', '');
    }

    async function uploadVideoToGeminiFilesAPI(file, apiKey) {
      const startResp = await fetch(`https://generativelanguage.googleapis.com/upload/v1beta/files?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        headers: {
          'X-Goog-Upload-Protocol': 'resumable',
          'X-Goog-Upload-Command': 'start',
          'X-Goog-Upload-Header-Content-Length': String(file.size),
          'X-Goog-Upload-Header-Content-Type': file.type || 'video/mp4',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ file: { display_name: file.name } })
      });
      if (!startResp.ok) throw Error(`Video upload init failed (HTTP ${startResp.status})`);
      const uploadUrl = startResp.headers.get('X-Goog-Upload-URL');
      if (!uploadUrl) throw Error('Missing resumable upload URL from Gemini Files API.');

      const uploadResp = await fetch(uploadUrl, {
        method: 'POST',
        headers: {
          'Content-Length': String(file.size),
          'X-Goog-Upload-Offset': '0',
          'X-Goog-Upload-Command': 'upload, finalize'
        },
        body: file
      });
      const fileMeta = await uploadResp.json();
      if (!uploadResp.ok) throw Error(fileMeta?.error?.message || `Video upload failed (HTTP ${uploadResp.status})`);

      let fileInfo = fileMeta.file;
      for (let attempt = 0; attempt < 25; attempt++) {
        if (fileInfo.state === 'ACTIVE') return fileInfo;
        if (fileInfo.state === 'FAILED') throw Error('Gemini video processing failed.');
        await new Promise(r => setTimeout(r, 2000));
        const pollResp = await fetch(`https://generativelanguage.googleapis.com/v1beta/${fileInfo.name}?key=${encodeURIComponent(apiKey)}`);
        if (pollResp.ok) fileInfo = await pollResp.json();
      }
      throw Error('Video processing timed out. Try a shorter 10–20 second clip.');
    }

    async function gatherMultiReferenceContext(plantCtx) {
      const refs = [];
      // Reference 1: 7-day historical telemetry trend for this plant & reservoir
      const sortedDates = Object.keys(db.records).filter(d => d <= db.active).sort().slice(-7);
      if (sortedDates.length > 1) {
        const trendRows = sortedDates.map(d => {
          const f = db.records[d].fields || {};
          const ph = f['res-ph-mid'] || '—';
          const ec = f['res-ec-mid'] || '—';
          const vpd = f['env-vpd-mid'] || '—';
          const temp = f['env-temp-mid'] || '—';
          const slotEc = plantCtx.slotIdx !== undefined ? (f[`sub-ec-${plantCtx.slotIdx}`] || '') : '';
          return `${d}: pH=${ph}, EC=${ec}${slotEc ? ', PoreEC=' + slotEc : ''}, Temp=${temp}°F, VPD=${vpd}`;
        });
        refs.push(`REFERENCE SOURCE A — 7-Day Historical Telemetry Trajectory:\n  ${trendRows.join('\n  ')}`);
      }

      // Reference 2: Prior saved journal observations & baseline photos for this plant
      const priorMediaParts = [];
      try {
        const allJ = (await journalEntries()).sort((a, b) => b.date.localeCompare(a.date));
        const matchingJ = allJ.filter(e =>
          e.subject.toLowerCase().includes(plantCtx.shortName.toLowerCase()) ||
          (plantCtx.slotIdx !== undefined && e.subject.toLowerCase().includes(`slot ${plantCtx.slotIdx + 1}`))
        ).slice(0, 3);

        if (matchingJ.length) {
          const jLines = matchingJ.map(e => `- [${e.date} | ${e.type}] ${e.title}: ${e.notes.slice(0, 220).replace(/\s+/g, ' ')}`);
          refs.push(`REFERENCE SOURCE B — Prior Saved Journal History for ${plantCtx.shortName}:\n  ${jLines.join('\n  ')}`);

          // Attach up to 2 prior baseline photos from journal so Gemini can compare progression over time!
          for (const prevEntry of matchingJ) {
            if (prevEntry.photo && photoPattern.test(prevEntry.photo) && priorMediaParts.length < 2) {
              const [meta, b64] = prevEntry.photo.split(',');
              const mime = meta.replace('data:', '').replace(';base64', '');
              priorMediaParts.push({
                label: `PRIOR BASELINE REFERENCE PHOTO (${prevEntry.date} — ${prevEntry.title})`,
                part: { inline_data: { mime_type: mime, data: b64 } }
              });
            }
          }
        }
      } catch (e) {}

      return { textBlock: refs.join('\n\n'), priorMediaParts };
    }

    async function analyzeMediaWithAI() {
      const apiKey = ($('gemini-api-key').value || '').trim();
      if (!apiKey) {
        display('ai-vision-status', '⚠️ Paste your free Google AI Studio Gemini API key above first.');
        $('gemini-api-key').focus();
        return;
      }
      if (diagMediaKind !== 'video' && diagPhotoItems.length === 0) {
        display('ai-vision-status', '⚠️ Take or upload at least 1 plant photo (or video clip) first.');
        return;
      }
      if (!navigator.onLine) {
        display('ai-vision-status', '⚠️ Device is offline. Reconnect to internet to run AI Vision analysis.');
        return;
      }

      const btn = $('btn-run-ai-vision');
      btn.disabled = true;

      const plantCtx = getSelectedPlantContext();
      const medium = $('diag-medium').value;
      const stage = $('diag-stage').value;
      const resPh = $('diag-res-ph-known')?.checked ? $('diag-res-ph').value : 'Unknown';
      const runoffPh = $('diag-runoff-ph-known')?.checked ? $('diag-runoff-ph').value : 'Unknown';
      const ecDelta = $('diag-ec').value;
      const vpd = $('diag-vpd').value;
      const temp = $('diag-temp').value;
      const selectedSyms = [...diagSyms].join(', ') || 'none selected';
      const ruleBasedTop = activeDiagResult ? activeDiagResult.name : 'None';
      const primaryModel = $('gemini-model-select').value || 'gemini-3.5-flash-lite';
      const useWebRef = Boolean($('ref-use-web')?.checked);
      const useHistoryRef = Boolean($('ref-use-history')?.checked);

      const tentSpecs = getTentSpecSummary();
      const dosingInfo = computeExactRemediationDosing();
      const ghSt = dosingInfo.st;
      const ppfdVal = rec?.fields?.['env-ppfd-mid'] || 'not logged';
      const dliVal = rec?.fields?.['env-dli-mid'] || 'not logged';
      const leafTempVal = rec?.fields?.['env-leaf-mid'] || 'not logged';
      const co2Val = rec?.fields?.['env-co2-mid'] || 'not logged';
      const matchedStrain = plantCtx.val !== 'all' ? findMatchingStrain(plantCtx.shortName) : null;

      let histRef = { textBlock: '', priorMediaParts: [] };
      if (useHistoryRef) {
        display('ai-vision-status', '⏳ Gathering 7-day telemetry & prior journal photo references...');
        histRef = await gatherMultiReferenceContext(plantCtx);
      }

      const angleManifest = diagMediaKind === 'video'
        ? 'Attached media: 1 canopy/plant video walkthrough.'
        : `Attached current inspection photos of ONE plant (${diagPhotoItems.length} angle(s)):\n` +
          diagPhotoItems.map((it, idx) => `  - Current Photo #${idx + 1}: ${it.angle} (${it.name})`).join('\n');

      const visionMode = $('ai-vision-mode')?.value || 'pathology';
      const timelineInfo = computePlantHarvestTimeline(matchedStrain, db.active);
      const timelineLine = timelineInfo
        ? `- 12/12 Flip Date: ${timelineInfo.flip} -> Currently ${timelineInfo.phaseTag}${timelineInfo.harvestStart ? ' (Cultivar Harvest Window: ' + timelineInfo.harvestStart + ' to ' + timelineInfo.harvestEnd + ')' : ''}`
        : '- 12/12 Flip Date: Not set';

      const promptText = visionMode === 'trichome' ? [
        'You are an expert commercial cannabis harvest master and post-harvest trichome microscopist.',
        `Perform a 60x–200x TRICHOME MATURITY & HARVEST WINDOW AUDIT for ONE target plant: ${plantCtx.label}.`,
        'CRITICAL AGRONOMIC RULES FOR TRICHOME MICROSCOPY:',
        '- Evaluate capitate-stalked glandular trichomes on true CALYX / BRACT tissue ONLY. Explicitly separate and discount sugar leaves, because sugar-leaf trichomes oxidize and turn amber 7–10 days earlier than flower bracts and cause premature harvests.',
        '- Account for artificial LED grow-light color cast (blurple/warm-white diodes can falsely tint clear heads amber or milky).',
        '- Distinguish intact bulbous resin heads from mechanically ruptured/headless stalks.',
        '',
        angleManifest,
        histRef.priorMediaParts.length ? `Attached historical baseline photos (${histRef.priorMediaParts.length}) for ripening progression comparison.` : '',
        '',
        'Cultivar & Cycle Context:',
        matchedStrain
          ? `- Cultivar: ${matchedStrain.name} (${matchedStrain.lineage}) | Official Flower Window: ${matchedStrain.flower} | Notes: ${matchedStrain.notes}`
          : '- Cultivar: Unspecified',
        timelineLine,
        `- Current Feed Program: ${ghSt.weekLabel} (${ghSt.strengthLabel})`,
        '',
        `Account for EVERY SINGLE uploaded photo (#1 through #${diagPhotoItems.length}). Structure your harvest audit into 5 clear sections:`,
        '1. Calyx vs. Sugar Leaf Separation & Image Quality Check (identify which photos show true calyx bracts vs. sugar leaves, and flag any LED glare or focus limits)',
        '2. Estimated Bract Trichome Ratio (Clear % / Cloudy-Milky % / Amber % across top, mid, and lower bud sites)',
        '3. Cultivar & Flip-Date Alignment (reconcile visual gland maturity against ' + (matchedStrain ? matchedStrain.flower : 'standard bloom timing') + ' and pistil/bract swell)',
        '4. Harvest & Flush Action Plan (exact days remaining to peak harvest window, when to initiate Week 9 plain-water flush, and whether top colas should be harvested in a staggered two-stage cut)',
        '5. Next 48–72 Hour Loupe Check Protocol'
      ].filter(Boolean).join('\n') : [
        'You are an expert commercial cannabis & hydroponic plant pathologist and agronomist.',
        `Perform a MULTI-ANGLE, MULTI-REFERENCE diagnosis for ONE target plant: ${plantCtx.label}.`,
        'Compare all attached current inspection angles (e.g., upper new growth vs. lower older fan leaves vs. leaf undersides/stems/roots) AND cross-reference against all agronomic reference sources below:',
        '',
        angleManifest,
        histRef.priorMediaParts.length ? `Attached historical baseline photos (${histRef.priorMediaParts.length}) from earlier dates for progression comparison.` : '',
        '',
        'REFERENCE SOURCE 1 — Live Reservoir, Lighting & Tent Telemetry:',
        `- Reservoir Hardware & Fill: Project Source Commander 5-Gal Tote filled to ${ghSt.gal.toFixed(1)} US gal (${ghSt.liters} Liters)`,
        `- Nutrient Program: General Hydroponics Flora Series 3-Part (${ghSt.strengthLabel} · ${ghSt.weekLabel})`,
        `- GH Flora Fresh Mix Target (${ghSt.gal.toFixed(1)} gal): FloraMicro ${ghSt.microMl} mL + FloraGro ${ghSt.groMl} mL + FloraBloom ${ghSt.bloomMl} mL | Target EC: ${ghSt.ecMin.toFixed(1)}–${ghSt.ecMax.toFixed(1)} mS/cm (${ghSt.ppm500} PPM)`,
        `- Current Tank EC: ${dosingInfo.curEc.toFixed(2)} mS/cm | Pre-Calculated EC Action: ${dosingInfo.ecAction.replace(/<[^>]+>/g, '')}`,
        `- Reservoir Tank pH: ${resPh} (used for tank dosing) | Runoff / Root-Zone pH: ${runoffPh} (used for nutrient uptake chart) | EC Delta (Out-In): ${ecDelta} mS/cm | Pre-Calculated Tank pH Action: ${dosingInfo.phAction.replace(/<[^>]+>/g, '')}`,
        `- Canopy Climate & Light: Midday PPFD=${ppfdVal} µmol/m²/s | DLI=${dliVal} | Leaf Temp=${leafTempVal}°F | Air Temp=${temp}°F | VPD=${vpd} kPa | CO2=${co2Val} ppm`,
        `- Tent Footprint: ${tentSpecs.label} (${tentSpecs.dimensions}, ${tentSpecs.spacingNote})`,
        plantCtx.tentPosition ? `- Target Plant Tent Position: ${plantCtx.tentPosition}` : '',
        `- Medium: ${medium} | Growth Stage: ${stage} | Reported Zone: ${diagLoc} | Checked Symptoms: ${selectedSyms}`,
        '',
        matchedStrain
          ? `REFERENCE SOURCE 2 — Cultivar Agronomy Profile (${matchedStrain.name}):\n  Lineage: ${matchedStrain.lineage} | Type: ${matchedStrain.type} | Flower: ${matchedStrain.flower} | Stretch: ${matchedStrain.stretch} | Target EC/pH: ${matchedStrain.ec} | Terps: ${matchedStrain.terps.join(', ')}\n  Cultivar Notes: ${matchedStrain.notes}`
          : 'REFERENCE SOURCE 2 — Cultivar Agronomy Profile: No custom cultivar match (use general hydro/cannabis agronomic standards).',
        '',
        `REFERENCE SOURCE 3 — Deterministic Rule-Based Gatekeeper Match: ${ruleBasedTop}`,
        histRef.textBlock ? '\n' + histRef.textBlock : '',
        '',
        `IMPORTANT BULK EVALUATION REQUIREMENT: You have been provided ${diagMediaKind === 'video' ? '1 video walkthrough' : diagPhotoItems.length + ' bulk-uploaded photos'}. You MUST inspect and account for EVERY SINGLE uploaded photo (#1 through #${diagPhotoItems.length}) in your evaluation—do not skip any image.`,
        'Provide a thorough, field-ready plant health & diagnostic evaluation structured into 6 clear sections:',
        '1. Overall Plant Health & Vigor Score (rate overall canopy health 1–10, turgor, chlorophyll density, internodal spacing, and flower/vegetative vigor across the entire bulk photo set)',
        '2. Photo-by-Photo Bulk Audit (briefly list what each uploaded photo #1..#N reveals across upper shoots, mid/lower leaves, undersides, stems, and roots, noting consistency or localized hotspots)',
        '3. Multi-Reference Cross-Check (reconcile all bulk visual findings against pH/EC lockout bounds, 7-day telemetry drift, cultivar genetics, prior baseline photos, and extension pathology references)',
        '4. Primary Diagnosis & Ranked Differentials (with confidence % and why competing deficiencies, toxicities, pests, or pathogens are ruled out)',
        '5. Exact Reservoir & Lighting Action Protocol (exact mL of GH pH Down/Up, exact mL of FloraMicro/FloraGro/FloraBloom for the ' + ghSt.gal.toFixed(1) + '-gal tote, and exact LED dimmer/height adjustment)',
        '6. 72-Hour Verification Check (what to re-test or re-photograph across these angles over the next 3 days)'
      ].filter(Boolean).join('\n');

      try {
        const contentParts = [{ text: promptText }];

        if (diagMediaKind === 'video') {
          if (diagVideoFile.size <= 15 * 1024 * 1024) {
            display('ai-vision-status', '⏳ Encoding & analyzing video walkthrough + multi-references...');
            const vidData = await readVideoAsBase64(diagVideoFile);
            contentParts.push({ inline_data: { mime_type: vidData.mime, data: vidData.base64 } });
          } else {
            display('ai-vision-status', '⏳ Uploading video to Gemini Files API & processing frames...');
            const uploaded = await uploadVideoToGeminiFilesAPI(diagVideoFile, apiKey);
            contentParts.push({ file_data: { mime_type: uploaded.mimeType || diagMediaMime, file_uri: uploaded.uri } });
          }
        } else {
          display('ai-vision-status', `⏳ Analyzing ${diagPhotoItems.length} photo angle(s) + ${useWebRef ? 'web & ' : ''}telemetry references...`);
          diagPhotoItems.forEach((item, idx) => {
            contentParts.push({ text: `[Current Plant Photo #${idx + 1} — ${item.angle}]` });
            contentParts.push({ inline_data: { mime_type: item.mime, data: item.base64 } });
          });
        }

        // Append historical baseline photos if present
        histRef.priorMediaParts.forEach(pm => {
          contentParts.push({ text: `[${pm.label}]` });
          contentParts.push(pm.part);
        });

        const callGeminiModel = async (targetModel, enableSearch) => {
          const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(targetModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;
          const payload = {
            contents: [{ parts: contentParts }],
            generationConfig: { temperature: 0.25, maxOutputTokens: 4096 }
          };
          if (enableSearch) {
            payload.tools = [{ google_search: {} }];
          }
          const resp = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          const data = await resp.json();
          if (!resp.ok) {
            const err = new Error(data?.error?.message || `API HTTP ${resp.status}`);
            err.status = resp.status;
            throw err;
          }
          return data;
        };

        const fallbackPool = ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-hydrogen'];
        const modelsToTry = [primaryModel, ...fallbackPool.filter(m => m !== primaryModel)];

        let data = null, candidate = null, rawText = '', usedModel = primaryModel, webSources = [];
        for (let idx = 0; idx < modelsToTry.length; idx++) {
          const m = modelsToTry[idx];
          usedModel = m;
          if (idx > 0) {
            display('ai-vision-status', `⏳ Switching to ${m}...`);
            await new Promise(r => setTimeout(r, 900));
          }
          try {
            data = await callGeminiModel(m, useWebRef);
            candidate = data?.candidates?.[0];
            rawText = candidate?.content?.parts?.filter(p => !p.thought).map(p => p.text || '').join('\n').trim();
            const chunks = candidate?.groundingMetadata?.groundingChunks || [];
            webSources = [...new Set(chunks.map(c => c?.web?.title).filter(Boolean))].slice(0, 4);
            if (rawText) break;
          } catch (err) {
            // If free-tier API key rejects google_search grounding, retry same model immediately without search tool
            if (useWebRef && (err.status === 429 || err.status === 400 || /quota|billing|grounding|search|not supported|limit/i.test(err.message))) {
              display('ai-vision-status', `⏳ Free-tier key detected — running multi-photo + local telemetry references on ${m}...`);
              try {
                data = await callGeminiModel(m, false);
                candidate = data?.candidates?.[0];
                rawText = candidate?.content?.parts?.filter(p => !p.thought).map(p => p.text || '').join('\n').trim();
                webSources = [];
                if (rawText) break;
              } catch (innerErr) {
                if (idx === modelsToTry.length - 1) throw innerErr;
                continue;
              }
            }
            const isTransient = err.status === 503 || err.status === 429 || /high demand|overloaded|temporarily unavailable|try again/i.test(err.message);
            if (!isTransient || idx === modelsToTry.length - 1) throw err;
          }
        }

        if (!rawText) {
          throw Error('Empty response returned from Gemini API. Try switching to Gemini 3.8 Flash in the dropdown.');
        }

        lastAiFullDiagnosis = rawText;
        lastAiDiagnosisSummary = rawText.replace(/\*\*/g, '').slice(0, 320).replace(/\s+/g, ' ');
        lastAiSavedEntryId = null;

        const formattedHtml = esc(rawText)
          .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
          .replace(/\n/g, '<br>');

        const modeTag = diagMediaKind === 'video' ? 'Video Walkthrough' : `${diagPhotoItems.length}-Photo Multi-Angle`;
        const refTags = [
          webSources.length ? `🌐 Web Refs: ${webSources.join(', ')}` : (useWebRef ? '📚 Agronomy KB' : ''),
          histRef.textBlock ? '📈 7-Day Telemetry' : '',
          histRef.priorMediaParts.length ? `🖼️ ${histRef.priorMediaParts.length} Baseline Photo(s)` : ''
        ].filter(Boolean);

        const autoSaveChecked = $('ai-autosave-journal')?.checked;
        let autoSaveNote = '';
        if (autoSaveChecked) {
          const savedId = await archiveAiDiagnosisToJournal(true);
          if (savedId) {
            autoSaveNote = ` · 💾 Archived ${diagMediaKind === 'video' ? 'video' : diagPhotoItems.length + ' photo(s)'} in Photo & Equipment Journal`;
          }
        }

        const resBox = $('ai-vision-result');
        resBox.innerHTML = `
          <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:6px;margin-bottom:6px;border-bottom:1px solid #c5d6cd;padding-bottom:6px;">
            <strong style="color:var(--ink);">🤖 AI ${modeTag} Diagnosis · ${esc(plantCtx.label)} <span class="mono sub">(${esc(usedModel)})</span></strong>
            <div style="display:flex;flex-wrap:wrap;gap:5px;">
              <button type="button" id="btn-save-ai-journal" onclick="archiveAiDiagnosisToJournal(false)" style="font-size:11px;padding:3px 8px;min-height:28px;background:var(--wash);">${lastAiSavedEntryId ? '✅ Saved in Journal (View)' : '📸 Save All Media + Report to Journal'}</button>
              <button type="button" onclick="sendAiDiagnosisToLog()" style="font-size:11px;padding:3px 8px;min-height:28px;">📋 Copy Note to Daily Log</button>
            </div>
          </div>
          ${refTags.length ? `<div class="sub mono" style="font-size:11px;margin-bottom:8px;color:var(--calc-ink);font-weight:700;">References Used: ${esc(refTags.join(' · '))}</div>` : ''}
          <div style="line-height:1.45;">${formattedHtml}</div>
        `;
        resBox.hidden = false;
        display('ai-vision-status', `✅ AI ${modeTag} diagnosis complete${autoSaveNote}.`);
      } catch (err) {
        display('ai-vision-status', '❌ AI Vision failed: ' + err.message);
      } finally {
        btn.disabled = false;
      }
    }

    async function archiveAiDiagnosisToJournal(isAuto = false) {
      if (!lastAiFullDiagnosis) return null;
      if (lastAiSavedEntryId && !isAuto) {
        workspace('journal');
        setTimeout(() => focusJournalEntry(lastAiSavedEntryId), 120);
        return lastAiSavedEntryId;
      }
      if (lastAiSavedEntryId && isAuto) return lastAiSavedEntryId;

      try {
        const plantCtx = getSelectedPlantContext();
        const tentSpecs = getTentSpecSummary();
        const modeTag = diagMediaKind === 'video' ? 'AI Video Diagnosis' : `AI ${diagPhotoItems.length}-Photo Diagnosis`;
        const ph = `Tank ${$('diag-res-ph-known')?.checked ? $('diag-res-ph').value : 'Unknown'} / Runoff ${$('diag-runoff-ph-known')?.checked ? $('diag-runoff-ph').value : 'Unknown'}`;
        const ecDelta = $('diag-ec')?.value || '';
        const vpd = $('diag-vpd')?.value || '';
        const temp = $('diag-temp')?.value || '';
        const ruleMatch = activeDiagResult ? activeDiagResult.name : 'None';

        const headerLines = [
          `[${modeTag} · ${tentSpecs.shortTitle}]`,
          `Plant: ${plantCtx.label}`,
          diagPhotoItems.length ? `Angles Captured: ${diagPhotoItems.map((x, i) => `#${i + 1} ${x.angle}`).join(' | ')}` : '',
          `Telemetry: pH ${ph} | EC Δ ${ecDelta} mS/cm | VPD ${vpd} kPa | Temp ${temp}°F | Canopy Zone: ${diagLoc}`,
          `Rule-Based Gatekeeper Match: ${ruleMatch}`,
          '----------------------------------------',
          lastAiFullDiagnosis.replace(/\*\*/g, '')
        ].filter(Boolean).join('\n');

        let firstEntryId = null;

        if (diagMediaKind === 'image' && diagPhotoItems.length > 0) {
          for (let idx = 0; idx < diagPhotoItems.length; idx++) {
            const item = diagPhotoItems[idx];
            const entryId = crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + idx + '-' + Math.random().toString(36).slice(2);
            if (idx === 0) firstEntryId = entryId;
            const row = validateEntry({
              id: entryId,
              date: db.active,
              type: 'Observation',
              subject: plantCtx.label.slice(0, 120),
              title: `${modeTag} [Angle ${idx + 1}/${diagPhotoItems.length}: ${item.angle}] — ${plantCtx.shortName}`.slice(0, 160),
              notes: (idx === 0 ? headerLines : `Angle ${idx + 1}/${diagPhotoItems.length} (${item.angle}) from multi-angle diagnostic session on ${db.active}.\n\n${headerLines}`).slice(0, 10000),
              photo: item.dataUrl || ''
            });
            await journalOp('readwrite', s => s.add(row));
          }
        } else {
          let vidDataUrl = '';
          if (diagMediaKind === 'video' && diagVideoFile && diagVideoFile.size <= 250 * 1024 * 1024) {
            try {
              const vidB64 = await readVideoAsBase64(diagVideoFile);
              vidDataUrl = `data:${vidB64.mime};base64,${vidB64.base64}`;
            } catch (e) {}
          }
          const entryId = crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2);
          firstEntryId = entryId;
          const row = validateEntry({
            id: entryId,
            date: db.active,
            type: 'Observation',
            subject: plantCtx.label.slice(0, 120),
            title: `${modeTag}: ${plantCtx.shortName} (${db.active})`.slice(0, 160),
            notes: headerLines.slice(0, 10000),
            photo: vidDataUrl
          });
          await journalOp('readwrite', s => s.add(row));
        }

        lastAiSavedEntryId = firstEntryId;

        const prefix = plantCtx.val === 'all' ? '[AI Vision]' : `[AI Vision · ${plantCtx.shortName}]`;
        const logStamp = `${prefix} ${lastAiDiagnosisSummary} (${diagMediaKind === 'video' ? 'Video' : diagPhotoItems.length + ' photos'} + full report archived in Journal)`;
        const prevExtra = (rec.fields['note-extra'] || '').trim();
        if (!prevExtra.includes(lastAiDiagnosisSummary.slice(0, 60))) {
          rec.fields['note-extra'] = prevExtra ? `${prevExtra}\n${logStamp}` : logStamp;
          save();
        }

        const btn = $('btn-save-ai-journal');
        if (btn) btn.textContent = '✅ Saved in Journal (View)';
        if (!isAuto) {
          setStatus(`Saved ${diagMediaKind === 'video' ? 'video' : diagPhotoItems.length + ' photo(s)'} + full AI diagnosis to Photo & Equipment Journal.`);
        }
        return firstEntryId;
      } catch (err) {
        if (!isAuto) display('ai-vision-status', '⚠️ Could not archive to Journal: ' + err.message);
        return null;
      }
    }

    function sendAiDiagnosisToLog() {
      if (!lastAiDiagnosisSummary) return;
      const plantCtx = getSelectedPlantContext();
      const tag = diagMediaKind === 'video' ? 'AI Video' : `AI ${diagPhotoItems.length}-Photo`;
      const prefix = plantCtx.val === 'all' ? `[${tag}]` : `[${tag} · ${plantCtx.shortName}]`;
      const prevExtra = (rec.fields['note-extra'] || '').trim();
      const entry = `${prefix} ${lastAiDiagnosisSummary}`;
      rec.fields['note-extra'] = prevExtra ? `${prevExtra}\n${entry}` : entry;
      render();
      save();
      workspace('log');
      setStatus(`Copied ${tag} diagnosis for ${plantCtx.label} to Section 06 Additional Notes.`);
    }

    // =========================================================================

export {
  populateDiagPlantDropdown, getSelectedPlantContext, onDiagPlantChange,
  launchDiagnosticFromLog, inferStageFromLogText, onDiagStageChange, syncLogToDiagnostic,
  DIAG_SYMPTOMS, DIAG_KB, PH_BANDS, MATRIX_COLS, MATRIX_DATA,
  initDiagnostics, setDiagLoc, toggleDiagSym, leafSvg,
  renderDiagStrainCard, renderDashTentRoster,
  classifyGraduatedAvailability, runDiagnostic, sendDiagnosisToLog,
  loadSavedApiKey, saveApiKeyLocal, triggerDiagPicker,
  compressImageForAI, readVideoAsBase64, updateDiagPhotoAngle, removeDiagPhotoItem,
  renderDiagMultiPhotoGrid, processBulkImageFiles, handleDiagBulkDrop,
  handleDiagMediaSelect, clearDiagMedia, gatherMultiReferenceContext,
  analyzeMediaWithAI, archiveAiDiagnosisToJournal, sendAiDiagnosisToLog
};
