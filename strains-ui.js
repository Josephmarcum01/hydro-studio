// =========================================================================
// js/ui/strains-ui.js — 58-Cultivar Strain Encyclopedia & Live AI Lookup
// =========================================================================
import { AppState, $, esc, display, setStatus, save, today } from '../state/store.js';
import { render } from './daily-sheet.js';
import { workspace } from './command-hub.js';
import { populateDiagPlantDropdown, syncLogToDiagnostic } from '../engines/diagnostics.js';
import { download } from '../reporting/exporters.js';

let db = new Proxy({}, { get: (_, p) => AppState.db[p], set: (_, p, v) => { AppState.db[p] = v; return true; } });
let rec = new Proxy({}, { get: (_, p) => AppState.rec?.[p], set: (_, p, v) => { if (AppState.rec) AppState.rec[p] = v; return true; } });

// STRAIN ENCYCLOPEDIA & CULTIVAR AGRONOMY LIBRARY
    // =========================================================================
    const CUSTOM_STRAINS_KEY = 'hydro-studio-custom-strains-v1';
    const HIDDEN_STRAINS_KEY = 'hydro-studio-hidden-strains-v1';

    function loadHiddenStrains() {
      try {
        const raw = localStorage.getItem(HIDDEN_STRAINS_KEY);
        const arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr.map(s => String(s).toLowerCase()) : [];
      } catch (e) {
        return [];
      }
    }

    function saveHiddenStrains(arr) {
      try {
        const uniq = [...new Set(arr.map(s => String(s).toLowerCase()))];
        localStorage.setItem(HIDDEN_STRAINS_KEY, JSON.stringify(uniq));
      } catch (e) {}
    }

    const BUILTIN_STRAINS = [
      {
        id: 'lion-strength',
        name: 'Lion Strength',
        breeder: 'Capulator',
        lineage: 'Super Lemon Haze #5/150 × MAC 11 (MAC 1 twin male)',
        type: 'Sativa-Dominant Hybrid',
        flower: '56–63 days (8–9 wks)',
        thc: '24–28% THC',
        yield: '450–550 g/m²',
        stretch: 'Low–Moderate (1.3x–1.6x) · Sturdy conical structure',
        terps: ['Terpinolene', 'Limonene', 'Caryophyllene'],
        ec: '1.8–2.2 mS/cm · pH 5.7–6.0',
        aroma: 'Sharp lemon zest, sweet haze incense, creamy MAC dough',
        notes: 'Slower vegetative pace with strong apical dominance that needs minimal trellising if left untopped. Pushes dense, resin-coated spears by week 8; can run to day 63 for fuller amber resin maturity. Responds well to moderate-high PPFD (850–1,000 µmol/m²/s) and steady Calcium/Magnesium through mid-flower.'
      },
      {
        id: 'gg4',
        name: 'GG4 (Original Glue)',
        breeder: 'GG Strains (Joesy Whales & Lone Watty)',
        lineage: "Chem's Sis × Sour Dubb × Chocolate Diesel",
        type: 'Balanced Hybrid',
        flower: '58–65 days (8.5–9.5 wks)',
        thc: '25–30% THC',
        yield: '500–600 g/m²',
        stretch: 'High (2.0x–2.5x) · Vigorous lateral branching',
        terps: ['Caryophyllene', 'Myrcene', 'Limonene'],
        ec: '2.0–2.4 mS/cm · pH 5.8–6.1',
        aroma: 'Pungent diesel fuel, sour earth, pine, dark chocolate',
        notes: 'Explosive stretch during the first 21 days after 12/12 flip—top early and install double-layer SCROG support before heavy trichome-laden colas lean. Heavy feeder in weeks 3–6; watch lower canopy airflow in late flower to prevent microclimate humidity spikes.'
      },
      {
        id: 'gmo-x-rootbeer',
        name: 'GMO × Rootbeer',
        breeder: 'Mean Gene / Skunktek Selection',
        lineage: 'GMO (Chemdog D × Girl Scout Cookies) × Rootbeer',
        type: 'Indica-Dominant Hybrid',
        flower: '63–70 days (9–10 wks)',
        thc: '25–29% THC',
        yield: '500–600 g/m²',
        stretch: 'Moderate–High (1.8x–2.2x) · Foxtailing spear colas',
        terps: ['Caryophyllene', 'Myrcene', 'Humulene'],
        ec: '2.1–2.5 mS/cm · pH 5.8–6.0',
        aroma: 'Savory garlic-fuel funk layered with sweet sassafras, vanilla, and anise',
        notes: 'Combines GMO’s heavy fuel/savory backbone with sweet spiced rootbeer cream notes. Appreciates strong Calcium, Magnesium, and Potassium support through weeks 4–7 and benefits from lower late-flower temperatures (74–77°F) and 45–50% RH to preserve volatile sweet-spice esters.'
      },
      {
        id: 'dirty-taxi',
        name: 'Dirty Taxi',
        breeder: 'Top Dawg Seeds',
        lineage: 'Chem i95 × GMO Cookies',
        type: 'Sativa-Dominant Hybrid',
        flower: '58–65 days (8.5–9.5 wks)',
        thc: '24–28% THC',
        yield: '450–550 g/m²',
        stretch: 'Moderate–High (1.8x–2.2x) · Dense stacked calyxes',
        terps: ['Limonene', 'Caryophyllene', 'Myrcene'],
        ec: '2.0–2.4 mS/cm · pH 5.7–6.0',
        aroma: 'Loud diesel exhaust, garlic-Chem funk, cracked black pepper, subtle citrus',
        notes: 'Fast cerebral uplift paired with a grounded body finish. Produces compact, sticky, resin-heavy flowers late in bloom—prioritize aggressive under-canopy defoliation at day 21 and strong oscillating airflow to keep internal bud VPD on target.'
      },
      {
        id: 'white-widow',
        name: 'White Widow',
        breeder: 'Green House Seed Co. (78 breeder releases)',
        lineage: 'Brazilian Sativa Landrace × South Indian Indica',
        type: 'Sativa-Dominant Hybrid',
        flower: '56 days (8 wks)',
        thc: '20% THC',
        yield: '450 g/m²',
        stretch: 'Moderate (1.5x–1.8x) · Resin-frosted medium bush',
        terps: ['Myrcene', 'Caryophyllene', 'Pinene'],
        ec: '1.8–2.1 mS/cm · pH 5.7–6.0',
        aroma: 'Earthy pine, sharp peppery spice, subtle floral incense',
        notes: 'THCFarmer top-discussed classic (197 community threads). Vigorous, forgiving cultivar that coats bracts and sugar leaves in thick white resin glands by week 7. Benefits from slightly lower humidity (42–48% RH) in weeks 6–8 and a 48-hour dark or cool finish to maximize trichome density.'
      },
      {
        id: 'blueberry',
        name: 'Blueberry',
        breeder: 'DJ Short (30 breeder releases)',
        lineage: 'Afghani Indica × Thai × Purple Thai',
        type: 'Indica-Dominant Hybrid',
        flower: '53 days (7.5–8 wks)',
        thc: '20–25% THC',
        yield: '500–600 g/m²',
        stretch: 'Low–Moderate (1.2x–1.5x) · Sturdy, compact, broad-leaf',
        terps: ['Myrcene', 'Pinene', 'Caryophyllene'],
        ec: '1.6–2.0 mS/cm · pH 5.8–6.1',
        aroma: 'Sweet ripe blueberry muffin, vanilla earth, subtle berry musk',
        notes: 'Fast-finishing 53-day Indica staple on THCFarmer. Sensitive to excessive Nitrogen and high EC spikes—keep feed moderate and watch for occasional leaf variegation/twist in early veg (normal DJ Short genetic trait). Cool night temps (66–68°F) bring out deep blue and lavender hues.'
      },
      {
        id: 'white-fire',
        name: 'White Fire (WiFi OG)',
        breeder: 'OG Raskal Genetics (2 breeder releases)',
        lineage: 'Fire OG × The White',
        type: 'Sativa-Dominant Hybrid',
        flower: '65 days (9–9.5 wks)',
        thc: '24–28% THC',
        yield: '450–550 g/m²',
        stretch: 'High (2.0x–2.4x) · Upright OG spears with heavy frost',
        terps: ['Limonene', 'Caryophyllene', 'Myrcene'],
        ec: '2.0–2.4 mS/cm · pH 5.8–6.0',
        aroma: 'Sour lemon fuel, earthy OG Kush pine, peppery gas',
        notes: 'Combines Fire OG’s loud lemon-diesel punch with The White’s extreme trichome coverage. Stretches noticeably in early flower; install trellis netting before flip and provide strong Calcium/Magnesium support during weeks 2–6.'
      },
      {
        id: 'tahoe-og',
        name: 'Tahoe OG',
        breeder: 'The Cali Connection / Tahoe Cut (3 breeder releases)',
        lineage: 'OG Kush (Tahoe Phenotype) × SFV OG Kush',
        type: 'Balanced Hybrid',
        flower: '63 days (9 wks)',
        thc: '20–25% THC',
        yield: '400–500 g/m²',
        stretch: 'High (2.0x–2.5x) · Vine-like OG stems requiring support',
        terps: ['Limonene', 'Caryophyllene', 'Myrcene'],
        ec: '1.9–2.3 mS/cm · pH 5.8–6.1',
        aroma: 'Pungent lemon-pine cleaner, earthy kush, fuel',
        notes: 'Heavy-hitting OG phenotype prized on THCFarmer for fast, sedating Kush potency. Slendor lateral branches need early topping and double-layer trellising to prevent lodging once dense golf-ball colas swell in weeks 6–9.'
      },
      {
        id: 'strawberry-cough',
        name: 'Strawberry Cough',
        breeder: 'Kyle Kushman / Dutch Passion (9 breeder releases)',
        lineage: 'Haze × Strawberry Fields',
        type: 'Sativa-Dominant Hybrid',
        flower: '67 days (9.5 wks)',
        thc: '23% THC',
        yield: '450–550 g/m²',
        stretch: 'High (2.0x–2.4x) · Tall, airy sativa-leaning colas',
        terps: ['Myrcene', 'Pinene', 'Caryophyllene'],
        ec: '1.7–2.1 mS/cm · pH 5.7–6.0',
        aroma: 'Fresh-picked sweet strawberries, skunky haze, herbal spice',
        notes: 'Renowned for sweet berry aroma and smooth expanding smoke. Prefers moderate EC feeding with lighter Nitrogen after week 3 of bloom; good airflow through upper colas prevents late-flower botrytis.'
      },
      {
        id: 'strawberry-diesel',
        name: 'Strawberry Diesel',
        breeder: 'Rezdog / Reservoir Seeds',
        lineage: "Kyle Kushman's Strawberry Cough × Sour Diesel (NYC Diesel)",
        type: 'Sativa-Dominant Hybrid',
        flower: '63–70 days (9–10 wks)',
        thc: '18–24% THC',
        yield: '400–500 g/m²',
        stretch: 'Moderate–High (1.8x–2.3x) · Medium-tall branching structure',
        terps: ['Myrcene', 'Caryophyllene', 'Limonene'],
        ec: '1.8–2.2 mS/cm · pH 5.7–6.0',
        aroma: 'Ripe sweet strawberry jam, lemon-fuel diesel pungency, cracked black pepper',
        notes: 'Apply LST early and level canopy before flip. Feed higher Nitrogen in veg, then shift to bloom P/K after week 3 while keeping late-flower RH around 40–45% to preserve volatile strawberry esters.'
      },
      {
        id: 'durban-poison',
        name: 'Durban Poison',
        breeder: 'Dutch Passion / South African Landrace (15 breeder releases)',
        lineage: 'Pure South African Sativa Landrace (Durban Port)',
        type: 'Sativa-Dominant Hybrid',
        flower: '56–63 days (8–9 wks)',
        thc: '15–25% THC',
        yield: '400 g/m²',
        stretch: 'Very High (2.2x–2.8x) · Tall lanky structure with long colas',
        terps: ['Terpinolene', 'Myrcene', 'Ocimene'],
        ec: '1.6–2.0 mS/cm · pH 5.7–5.9',
        aroma: 'Sweet anise/licorice, pine, tart citrus, herbal spice',
        notes: 'Fast-finishing pure landrace sativa (8–9 weeks) with oversized resin glands prized for extraction. Top early and use aggressive LST/SCROG in compact tents (especially 2×2×4) to manage vigorous vertical stretch.'
      },
      {
        id: 'big-bud',
        name: 'Big Bud',
        breeder: 'Sensi Seeds (15 breeder releases)',
        lineage: 'Afghani × Northern Lights × Skunk #1',
        type: 'Indica-Dominant Hybrid',
        flower: '53 days (7.5–8 wks)',
        thc: '20% THC',
        yield: '550–650 g/m² (Very High)',
        stretch: 'Low–Moderate (1.3x–1.6x) · Massive central colas',
        terps: ['Myrcene', 'Caryophyllene', 'Pinene'],
        ec: '1.9–2.3 mS/cm · pH 5.8–6.1',
        aroma: 'Sweet earthy spice, fruity hash, classic Skunk musk',
        notes: 'Commercial yield benchmark finishing in just 53 days. Colas become extraordinarily heavy and dense in weeks 6–8—stake or trellis every branch early and keep RH strictly below 48% in late bloom to protect thick flower clusters from bud rot.'
      },
      {
        id: 'northern-lights-auto',
        name: 'Northern Lights Auto',
        breeder: 'Royal Queen / Sensi Seeds (21 breeder releases)',
        lineage: 'Northern Lights (Afghani × Thai) × Ruderalis',
        type: 'Indica-Dominant Hybrid',
        flower: '60 days from sprout (Autoflower)',
        thc: '18–22% THC',
        yield: '450–550 g/m²',
        stretch: 'Low (1.2x–1.4x) · Compact 30–42 inch autoflower',
        terps: ['Myrcene', 'Caryophyllene', 'Pinene'],
        ec: '1.4–1.8 mS/cm · pH 5.7–6.0',
        aroma: 'Sweet pine forest, earthy hash, subtle herbal spice',
        notes: 'Fast, low-odor autoflower ideal for compact 2×2×4 tents under 18/6 or 20/4 lighting. Start in final container (no transplanting) and keep EC gentler (1.4–1.8 mS/cm) than photoperiod cultivars.'
      },
      {
        id: 'super-lemon-haze',
        name: 'Super Lemon Haze',
        breeder: 'Green House Seed Co. (11 breeder releases)',
        lineage: 'Lemon Skunk × Super Silver Haze',
        type: 'Sativa-Dominant Hybrid',
        flower: '65–73 days (9.5–10.5 wks)',
        thc: '25% THC',
        yield: '500–600 g/m²',
        stretch: 'High (2.0x–2.5x) · Elongated sativa colas',
        terps: ['Terpinolene', 'Caryophyllene', 'Myrcene'],
        ec: '1.7–2.1 mS/cm · pH 5.7–5.9',
        aroma: 'Candied lemon peel, tart citrus, sweet Haze spice',
        notes: 'Two-time Cannabis Cup winner and THCFarmer favorite (46 threads). Prefers slightly lighter Nitrogen after week 3 of flower to avoid leafy foxtailing and responds strongly to high PPFD (950–1,050 µmol/m²/s) with supplemental CO₂.'
      },
      {
        id: 'super-silver-haze',
        name: 'Super Silver Haze',
        breeder: 'Green House Seed Co. / Mr. Nice (20 breeder releases)',
        lineage: '(Skunk #1 × Northern Lights #5) × Haze',
        type: 'Sativa-Dominant Hybrid',
        flower: '63–70 days (9–10 wks)',
        thc: '23% THC',
        yield: '500–600 g/m²',
        stretch: 'Very High (2.2x–2.6x) · Tall branching Haze spear structure',
        terps: ['Myrcene', 'Caryophyllene', 'Limonene'],
        ec: '1.8–2.1 mS/cm · pH 5.7–6.0',
        aroma: 'Spicy cedar incense, bright citrus zest, sweet herbal skunk',
        notes: 'Legendary 90s Haze hybrid combining energetic clarity with strong yields. Flip early in height-limited tents and utilize SCROG weaving during the first 3 weeks of 12/12.'
      },
      {
        id: 'casey-jones',
        name: 'Casey Jones',
        breeder: 'Head Seeds / Devil’s Harvest (2 breeder releases)',
        lineage: '(Oriental Express: Trainwreck × Thai) × East Coast Sour Diesel',
        type: 'Sativa-Dominant Hybrid',
        flower: '63 days (9 wks)',
        thc: '24% THC',
        yield: '500–600 g/m²',
        stretch: 'High (2.0x–2.4x) · Long, chunky Sour Diesel-style colas',
        terps: ['Myrcene', 'Caryophyllene', 'Limonene'],
        ec: '1.9–2.3 mS/cm · pH 5.8–6.0',
        aroma: 'Sour fuel, earthy sweetness, tropical citrus funk',
        notes: 'Fast-finishing 9-week sativa hybrid that packs dense ECSD-influenced colas onto vigorous Trainwreck frames. Strong feeder in mid-bloom; benefits from day-21 lower canopy stripping.'
      },
      {
        id: 'sour-bubble',
        name: 'Sour Bubble',
        breeder: 'BOG Seeds (3 breeder releases)',
        lineage: 'Bubblegum (Selected Indica Phenotype Backcross)',
        type: 'Indica-Dominant Hybrid',
        flower: '52 days (7.5 wks)',
        thc: '28% THC',
        yield: '350–450 g/m²',
        stretch: 'Very Low (1.1x–1.3x) · Thick hollow stems, ultra-dense nuggets',
        terps: ['Caryophyllene', 'Limonene', 'Myrcene'],
        ec: '1.8–2.2 mS/cm · pH 5.8–6.1',
        aroma: 'Sour sweet bubblegum, earthy kush, fruity hash',
        notes: 'Cult THCFarmer indica famous for rock-hard, trichome-drenched buds and minimal stretch. Give extra vegetative time before flip so plants reach desired final canopy height, and strip oversized fan leaves to expose lower bud sites.'
      },
      {
        id: 'grape-ape',
        name: 'Grape Ape',
        breeder: 'Apothecary Genetics / Granddaddy Purps (8 breeder releases)',
        lineage: 'Mendocino Purps × Skunk #1 × Afghani',
        type: 'Indica-Dominant Hybrid',
        flower: '56 days (8 wks)',
        thc: '22–25% THC',
        yield: '450–550 g/m²',
        stretch: 'Low–Moderate (1.2x–1.5x) · Compact, chunky purple colas',
        terps: ['Myrcene', 'Pinene', 'Caryophyllene'],
        ec: '1.8–2.2 mS/cm · pH 5.8–6.1',
        aroma: 'Sweet concord grape candy, earthy berry, skunky hash',
        notes: '8-week purple indica that thrives in compact tents. Lowering late-flower night temperatures by 8–10°F intensifies deep violet calyx coloration without sacrificing resin output.'
      },
      {
        id: 'white-widow-auto',
        name: 'White Widow Auto',
        breeder: 'Dutch Passion / Dinafem (38 breeder releases)',
        lineage: 'White Widow × Ruderalis',
        type: 'Indica-Dominant Hybrid',
        flower: '64 days from sprout (Autoflower)',
        thc: '19–22% THC',
        yield: '400–500 g/m²',
        stretch: 'Low–Moderate (1.3x–1.5x) · Compact resinous autoflower',
        terps: ['Myrcene', 'Caryophyllene', 'Pinene'],
        ec: '1.5–1.8 mS/cm · pH 5.7–6.0',
        aroma: 'Earthy pine, woody spice, clean sweet hash',
        notes: 'Popular THCFarmer autoflower (38 breeder releases) delivering classic White Widow frost in ~9 weeks from seed. Responds well to gentle low-stress training (LST) in weeks 2–4 without topping.'
      },
      {
        id: 'bruce-banner',
        name: 'Bruce Banner',
        breeder: 'Dark Horse Genetics (17 breeder releases)',
        lineage: 'OG Kush × Strawberry Diesel',
        type: 'Sativa-Dominant Hybrid',
        flower: '65 days (9–9.5 wks)',
        thc: '28–30% THC',
        yield: '500 g/m²',
        stretch: 'High (2.0x–2.5x) · Vigorous apical spears with magenta hues',
        terps: ['Caryophyllene', 'Limonene', 'Myrcene'],
        ec: '2.0–2.4 mS/cm · pH 5.8–6.0',
        aroma: 'Sweet strawberry diesel, pungent fuel, earthy Kush',
        notes: 'High-potency powerhouse (28–30% THC on THCFarmer) that combines heavy OG/Diesel fuel with sweet berry undertones. Handles high light intensity and aggressive Potassium/Phosphorus feeding during weeks 4–7.'
      },
      {
        id: 'purple-urkle',
        name: 'Purple Urkle',
        breeder: 'Northern California Heritage Cut (7 breeder releases)',
        lineage: 'Mendocino Purps Phenotype Selection',
        type: 'Indica-Dominant Hybrid',
        flower: '60 days (8.5 wks)',
        thc: '15–25% THC',
        yield: '350–450 g/m²',
        stretch: 'Low (1.2x–1.4x) · Short, bushy, slow-vegging purple frame',
        terps: ['Myrcene', 'Pinene', 'Caryophyllene'],
        ec: '1.7–2.1 mS/cm · pH 5.8–6.1',
        aroma: 'Sweet grape, dark plum, skunk berry, earthy hash',
        notes: 'Classic California purple heirloom with slow vegetative growth—allow 1–2 extra weeks of veg and prune interior shaded shoots so dense purple nuggets finish evenly.'
      },
      {
        id: 'stardawg',
        name: 'Stardawg',
        breeder: 'Top Dawg Seeds (6 breeder releases)',
        lineage: 'Chemdog 4 × Tres Dawg',
        type: 'Sativa-Dominant Hybrid',
        flower: '60 days (8.5 wks)',
        thc: '22–26% THC',
        yield: '500–600 g/m²',
        stretch: 'Moderate–High (1.8x–2.2x) · Sparkling crystal-coated colas',
        terps: ['Caryophyllene', 'Limonene', 'Myrcene'],
        ec: '2.0–2.4 mS/cm · pH 5.8–6.0',
        aroma: 'Sharp chemical diesel, earthy pine, skunky funk',
        notes: 'High-yielding Chem-family staple prized for dense trichome coverage and loud fuel terps. Strong Calcium/Magnesium appetite in mid-flower; install carbon filtration early.'
      },
      {
        id: 'larry-og',
        name: 'Larry OG (Lemon Larry)',
        breeder: 'The Cali Connection / Orange County Cut (3 breeder releases)',
        lineage: 'OG Kush × SFV OG',
        type: 'Indica-Dominant Hybrid',
        flower: '63 days (9 wks)',
        thc: '24% THC',
        yield: '450–500 g/m²',
        stretch: 'Moderate–High (1.8x–2.1x) · Sturdy OG structure with orange pistils',
        terps: ['Limonene', 'Myrcene', 'Caryophyllene'],
        ec: '1.9–2.3 mS/cm · pH 5.8–6.0',
        aroma: 'Sweet Meyer lemon, pine kush, clean fuel',
        notes: 'Easier-growing, higher-yielding OG phenotype with bright citrus-pine aroma and dense calyxes. Trellis before week 3 of flower and maintain steady VPD (1.2–1.4 kPa) in mid-bloom.'
      },
      {
        id: 'skywalker-og',
        name: 'Skywalker OG',
        breeder: 'Reserva Privada / DNA Genetics (4 breeder releases)',
        lineage: 'Skywalker (Blueberry × Mazar) × OG Kush',
        type: 'Indica-Dominant Hybrid',
        flower: '74 days (10–10.5 wks)',
        thc: '26% THC',
        yield: '500–600 g/m²',
        stretch: 'Moderate–High (1.7x–2.0x) · Heavy, resin-dripping colas',
        terps: ['Myrcene', 'Caryophyllene', 'Limonene'],
        ec: '2.0–2.4 mS/cm · pH 5.8–6.1',
        aroma: 'Spicy herbal fuel, blueberry-earth kush, jet diesel',
        notes: 'Longer-flowering (74-day) OG hybrid on THCFarmer that rewards patience with massive late-bloom weight and 26% THC resin. Taper Nitrogen down after week 6 for a clean white-ash finish.'
      },
      {
        id: 'gorilla-glue-auto',
        name: 'Gorilla Glue Auto',
        breeder: 'FastBuds / Barney’s Farm (17 breeder releases)',
        lineage: 'GG4 (Original Glue) × Ruderalis',
        type: 'Balanced Hybrid',
        flower: '73 days from sprout (Autoflower)',
        thc: '24% THC',
        yield: '450–600 g/m²',
        stretch: 'Moderate (1.5x–1.8x) · Vigorous, sticky autoflower',
        terps: ['Caryophyllene', 'Myrcene', 'Limonene'],
        ec: '1.6–2.0 mS/cm · pH 5.7–6.0',
        aroma: 'Pine diesel, sour coffee-chocolate, pungent earth',
        notes: 'One of the heaviest-yielding, highest-resin autoflowers on THCFarmer. Feed gradually up to 1.8–2.0 mS/cm at peak flower and support side branches as buds pack on trichomes.'
      },
      {
        id: 'trainwreck',
        name: 'Trainwreck',
        breeder: 'Arcata Cut / Green House Seed Co. (20 breeder releases)',
        lineage: 'Mexican Sativa × Thai Sativa × Afghani Indica',
        type: 'Sativa-Dominant Hybrid',
        flower: '67 days (9.5 wks)',
        thc: '18–22% THC',
        yield: '500 g/m²',
        stretch: 'High (2.0x–2.5x) · Thin, flexible stems that flop under bud weight',
        terps: ['Terpinolene', 'Myrcene', 'Pinene'],
        ec: '1.7–2.1 mS/cm · pH 5.7–6.0',
        aroma: 'Sharp lemon-pine menthol, spicy cedar, sweet haze',
        notes: 'Arcata heritage cultivar famous for rapid cerebral onset and floppy, vine-like branches—requires full SCROG netting or bamboo stakes by week 3 of flower.'
      },
      {
        id: 'hindu-kush',
        name: 'Hindu Kush',
        breeder: 'Sensi Seeds / Landrace Mountain Selection (16 breeder releases)',
        lineage: 'Pure Indica Landrace (Hindu Kush Mountain Range)',
        type: 'Indica-Dominant Hybrid',
        flower: '48 days (7 wks)',
        thc: '15–22% THC',
        yield: '400–450 g/m²',
        stretch: 'Low (1.1x–1.3x) · Short, stocky, fast-finishing landrace',
        terps: ['Caryophyllene', 'Limonene', 'Myrcene'],
        ec: '1.7–2.1 mS/cm · pH 5.8–6.1',
        aroma: 'Sweet sandalwood, earthy hashish, pine incense',
        notes: 'Ultra-fast 48-day pure Indica landrace with high stress resilience and thick protective trichome coats. Ideal for tight 2×2×4 tents or rapid-turnaround cycles.'
      },
      {
        id: 'lemon-skunk',
        name: 'Lemon Skunk',
        breeder: 'DNA Genetics / Green House Seed Co. (12 breeder releases)',
        lineage: 'Las Vegas Lemon Skunk (Two Skunk #1 Phenotypes)',
        type: 'Sativa-Dominant Hybrid',
        flower: '60 days (8.5 wks)',
        thc: '22% THC',
        yield: '500–600 g/m²',
        stretch: 'Moderate–High (1.8x–2.2x) · Light-green, citrus-drenched colas',
        terps: ['Limonene', 'Caryophyllene', 'Myrcene'],
        ec: '1.8–2.2 mS/cm · pH 5.7–6.0',
        aroma: 'Zesty fresh-squeezed lemon candy, sharp skunk funk',
        notes: 'Fast 60-day skunk hybrid with vibrant lime-green flowers and high limonene content. Responds well to topping and lollipopping; strong carbon filter recommended.'
      },
      {
        id: 'cherry-pie',
        name: 'Cherry Pie',
        breeder: 'Pie Guy / Cookie Fam (8 breeder releases)',
        lineage: 'Granddaddy Purple × F1 Durban Poison',
        type: 'Indica-Dominant Hybrid',
        flower: '60 days (8.5 wks)',
        thc: '24–28% THC',
        yield: '450–550 g/m²',
        stretch: 'Moderate (1.5x–1.8x) · Dense buds with purple-tinted sugar leaves',
        terps: ['Myrcene', 'Caryophyllene', 'Pinene'],
        ec: '1.9–2.3 mS/cm · pH 5.8–6.1',
        aroma: 'Sweet-tart baked cherry pastry, earthy hash, subtle Durban spice',
        notes: 'Parent of GSC and Wedding Cake; delivers dense, sweet-and-sour cherry buds in 60 days. Watch inner canopy humidity in weeks 6–8 as tight GDP-style colas finish.'
      },
      {
        id: 'mac-1',
        name: 'MAC 1 (Miracle Alien Cookies)',
        breeder: 'Capulator',
        lineage: 'Alien Cookies F2 × Miracle 15 (Colombian × Starfighter)',
        type: 'Balanced Hybrid',
        flower: '63–70 days (9–10 wks)',
        thc: '24–28% THC',
        yield: '400–500 g/m²',
        stretch: 'Low–Moderate (1.4x–1.7x) · Thick woody stems',
        terps: ['Limonene', 'Pinene', 'Caryophyllene'],
        ec: '1.9–2.3 mS/cm · pH 5.8–6.0',
        aroma: 'Sweet orange cream, floral gas, earthy dough',
        notes: 'Slow-vegging cultivar requiring extra veg time to fill a canopy. Exceptionally high trichome density and rock-hard golf-ball buds; sensitive to over-saturation in rockwool—allow clean 25–35% dry-backs between generative irrigation shots.'
      },
      {
        id: 'gmo-cookies',
        name: 'GMO Cookies (Garlic Cookies)',
        breeder: 'Mamiko Seeds / Skunkmasterflex',
        lineage: 'Chemdog D × Girl Scout Cookies (Forum Cut)',
        type: 'Indica-Dominant Hybrid',
        flower: '68–75 days (9.5–11 wks)',
        thc: '26–30% THC',
        yield: '550–650 g/m²',
        stretch: 'Very High (2.2x–2.8x) · Tall lanky internodes',
        terps: ['Caryophyllene', 'Limonene', 'Myrcene'],
        ec: '2.2–2.6 mS/cm · pH 5.8–6.1',
        aroma: 'Roasted garlic, onion, raw diesel fuel, coffee earth',
        notes: 'Long-flowering powerhouse that stacks massive weight in weeks 7–10. Needs early trellising and aggressive lower lollipopping. Handles higher EC feeds well once established, provided runoff EC delta stays below +0.50 mS/cm.'
      },
      {
        id: 'wedding-cake',
        name: 'Wedding Cake (Triangle Mints #23)',
        breeder: 'Seed Junky Genetics',
        lineage: 'Triangle Kush × Animal Mints',
        type: 'Indica-Dominant Hybrid',
        flower: '56–63 days (8–9 wks)',
        thc: '25–28% THC',
        yield: '500–600 g/m²',
        stretch: 'Moderate (1.5x–1.8x) · Broad-leaf dense structure',
        terps: ['Limonene', 'Caryophyllene', 'Myrcene'],
        ec: '2.0–2.4 mS/cm · pH 5.8–6.1',
        aroma: 'Sweet vanilla frosting, earthy pepper, tangy Kush gas',
        notes: 'High-yielding commercial staple with heavy Calcium and Magnesium demand during early-to-mid bloom. Maintain VPD around 1.2–1.4 kPa in mid-flower to drive calcium transpiration into upper bract tissue.'
      },
      {
        id: 'blue-dream',
        name: 'Blue Dream',
        breeder: 'DJ Short / Santa Cruz Cut',
        lineage: 'Blueberry × Super Silver Haze',
        type: 'Sativa-Dominant Hybrid',
        flower: '63–70 days (9–10 wks)',
        thc: '21–24% THC',
        yield: '550–650 g/m²',
        stretch: 'High (2.0x–2.4x) · Large open cola structure',
        terps: ['Myrcene', 'Pinene', 'Caryophyllene'],
        ec: '1.8–2.2 mS/cm · pH 5.7–6.0',
        aroma: 'Sweet wild blueberry, herbal pine, floral haze',
        notes: 'Vigorous root system and high transpiration rate in hydro/rockwool. Monitor reservoir volume and top-off daily during peak stretch; resistant to most abiotic stress but susceptible to powdery mildew if night RH spikes above 65%.'
      },
      {
        id: 'gelato-41',
        name: 'Gelato #41 (Bacio Gelato)',
        breeder: 'Cookie Fam / Sherbinskis',
        lineage: 'Sunset Sherbet × Thin Mint Girl Scout Cookies',
        type: 'Indica-Dominant Hybrid',
        flower: '58–65 days (8.5–9.5 wks)',
        thc: '25–28% THC',
        yield: '450–550 g/m²',
        stretch: 'Moderate (1.6x–1.9x) · Deep purple anthocyanin finish',
        terps: ['Caryophyllene', 'Limonene', 'Linalool'],
        ec: '1.9–2.3 mS/cm · pH 5.8–6.0',
        aroma: 'Sweet creamy gelato, lavender berry, sharp fuel',
        notes: 'Expresses deep violet-black pigmentation when night canopy temperatures drop 8–10°F below daytime highs in weeks 7–9. Avoid excess late-flower Nitrogen to maximize color and terpene expression.'
      }
    ,
      {
        id: "sour-diesel",
        name: "Sour Diesel (East Coast Sour Diesel)",
        breeder: "AJ / Rezdog / NYC Heritage Cut",
        lineage: "Chemdog 91 \u00d7 Super Skunk (or DNL)",
        type: "Sativa-Dominant Hybrid",
        flower: "70 days (10 wks)",
        thc: "20\u201325% THC",
        yield: "450\u2013550 g/m\u00b2",
        stretch: "High (2.0x\u20132.5x) \u00b7 Tall lanky sativa frame",
        terps: ["Caryophyllene", "Limonene", "Myrcene"],
        ec: "1.8\u20132.2 mS/cm \u00b7 pH 5.7\u20136.0",
        aroma: "Pungent jet-fuel diesel, sour lemon zest, skunky pepper",
        notes: "Legendary 10-week New York cultivar requiring early topping and double-layer SCROG support before its 2x\u20132.5x stretch. Keep Nitrogen moderate after week 3 of flower and allow the full 70 days for calyxes to swell."
      },
      {
        id: "nyc-diesel",
        name: "NYC Diesel",
        breeder: "Soma Sacred Seeds",
        lineage: "Mexican Sativa \u00d7 Afghani Indica (Bagseed Diesel)",
        type: "Sativa-Dominant Hybrid",
        flower: "65\u201370 days (9.5\u201310 wks)",
        thc: "18\u201322% THC",
        yield: "400\u2013500 g/m\u00b2",
        stretch: "Moderate\u2013High (1.8x\u20132.2x) \u00b7 Bushy central spears",
        terps: ["Myrcene", "Limonene", "Caryophyllene"],
        ec: "1.8\u20132.1 mS/cm \u00b7 pH 5.7\u20136.0",
        aroma: "Ruby red grapefruit, sweet lime zest, sharp fuel",
        notes: "Cannabis Cup winner prized for sweet pink-grapefruit diesel aromatics. Tolerates moderate EC feeds and responds well to lollipopping lower shaded branches before week 3 of bloom."
      },
      {
        id: "chemdog-d",
        name: "Chemdog D (Diesel Ancestor)",
        breeder: "Chemdog (1991 Grateful Dead Lot Cut)",
        lineage: "Original 1991 Chemdog Seed #D (Diesel / OG Ancestor)",
        type: "Indica-Dominant Hybrid",
        flower: "63\u201370 days (9\u201310 wks)",
        thc: "24\u201328% THC",
        yield: "500\u2013600 g/m\u00b2",
        stretch: "Moderate\u2013High (1.8x\u20132.2x) \u00b7 Branchy, heavy-yielding frame",
        terps: ["Caryophyllene", "Myrcene", "Limonene"],
        ec: "2.0\u20132.4 mS/cm \u00b7 pH 5.8\u20136.1",
        aroma: "Raw chemical diesel fuel, garlic funk, earthy musk",
        notes: "Foundation cut behind Sour Diesel, GMO, and Stardawg. Shows natural harmless leaf variegation/twisting in veg; heavy Calcium and Magnesium feeder during mid-flower bulk."
      },
      {
        id: "chiesel",
        name: "Chiesel",
        breeder: "Big Buddha Seeds",
        lineage: "Big Buddha Cheese \u00d7 NYC Diesel",
        type: "Sativa-Dominant Hybrid",
        flower: "63\u201370 days (9\u201310 wks)",
        thc: "20\u201324% THC",
        yield: "450\u2013550 g/m\u00b2",
        stretch: "Moderate\u2013High (1.8x\u20132.2x) \u00b7 Dense cheese-diesel colas",
        terps: ["Caryophyllene", "Myrcene", "Limonene"],
        ec: "1.9\u20132.2 mS/cm \u00b7 pH 5.8\u20136.0",
        aroma: "Funky aged cheddar cheese fused with tangy grapefruit diesel",
        notes: "Combines UK Cheese density with NYC Diesel grapefruit fuel. Requires fresh activated-carbon filtration and strong oscillating airflow around chunky late-bloom colas."
      },
      {
        id: "sour-diesel-auto",
        name: "Sour Diesel Auto",
        breeder: "FastBuds / Humboldt Seed Org.",
        lineage: "Sour Diesel \u00d7 Ruderalis",
        type: "Sativa-Dominant Hybrid",
        flower: "65\u201370 days from sprout (Autoflower)",
        thc: "20\u201323% THC",
        yield: "450\u2013550 g/m\u00b2",
        stretch: "Moderate\u2013High (1.6x\u20132.0x) \u00b7 Tall autoflower (35\u201348 in)",
        terps: ["Caryophyllene", "Limonene", "Myrcene"],
        ec: "1.5\u20131.9 mS/cm \u00b7 pH 5.7\u20136.0",
        aroma: "Sharp sour citrus, classic fuel, earthy spice",
        notes: "One of the taller autoflowers\u2014apply gentle LST tie-downs in weeks 2\u20134 if running inside a 2\u00d72\u00d74 tent, and avoid heavy Nitrogen once pistils stack."
      },
      {
        id: "original-haze",
        name: "Original Haze",
        breeder: "Haze Brothers (Santa Cruz 1970s)",
        lineage: "Colombian \u00d7 Mexican \u00d7 Thai \u00d7 South Indian Sativa Landraces",
        type: "Sativa-Dominant Hybrid",
        flower: "77\u201390 days (11\u201313 wks)",
        thc: "18\u201322% THC",
        yield: "350\u2013450 g/m\u00b2",
        stretch: "Very High (2.5x\u20133.5x) \u00b7 Tall airy tropical spears",
        terps: ["Terpinolene", "Myrcene", "Ocimene"],
        ec: "1.4\u20131.8 mS/cm \u00b7 pH 5.7\u20135.9",
        aroma: "Spicy sandalwood incense, sweet cedar, bright citrus",
        notes: "Pure equatorial sativa ancestor of all Haze hybrids. Sensitive to high EC and heavy Nitrogen\u2014keep feed light (1.4\u20131.8 mS/cm) and flip to 12/12 early with aggressive SCROG training."
      },
      {
        id: "amnesia-haze",
        name: "Amnesia Haze",
        breeder: "Soma Sacred Seeds / Hy-Pro",
        lineage: "South Asian Indica \u00d7 Cambodian Sativa \u00d7 Haze",
        type: "Sativa-Dominant Hybrid",
        flower: "70\u201380 days (10\u201311.5 wks)",
        thc: "22\u201325% THC",
        yield: "500\u2013600 g/m\u00b2",
        stretch: "High (2.0x\u20132.6x) \u00b7 Heavy resinous Haze colas",
        terps: ["Terpinolene", "Myrcene", "Caryophyllene"],
        ec: "1.7\u20132.1 mS/cm \u00b7 pH 5.7\u20136.0",
        aroma: "Sweet candied lemon, earthy incense, black pepper",
        notes: "Dutch coffeeshop staple combining high yields with intense cerebral potency. Responds strongly to high PPFD (900\u20131,050 \u00b5mol/m\u00b2/s) and steady Magnesium through weeks 4\u20138."
      },
      {
        id: "purple-haze",
        name: "Purple Haze",
        breeder: "Jimi Hendrix Tribute / Positronics",
        lineage: "Purple Thai \u00d7 Haze",
        type: "Sativa-Dominant Hybrid",
        flower: "60\u201368 days (8.5\u20139.5 wks)",
        thc: "18\u201323% THC",
        yield: "400\u2013500 g/m\u00b2",
        stretch: "High (2.0x\u20132.5x) \u00b7 Elongated violet-tinted colas",
        terps: ["Terpinolene", "Myrcene", "Ocimene"],
        ec: "1.6\u20132.0 mS/cm \u00b7 pH 5.7\u20136.0",
        aroma: "Sweet dark berry, earthy grape, spicy Haze incense",
        notes: "Faster-finishing Haze hybrid (8.5\u20139.5 weeks) with vibrant lavender-purple bracts when night canopy temps drop 6\u201310\u00b0F in late flower."
      },
      {
        id: "silver-haze",
        name: "Silver Haze",
        breeder: "Sensi Seeds",
        lineage: "Haze \u00d7 Northern Lights #5",
        type: "Sativa-Dominant Hybrid",
        flower: "65\u201375 days (9.5\u201310.5 wks)",
        thc: "20\u201324% THC",
        yield: "450\u2013550 g/m\u00b2",
        stretch: "High (2.0x\u20132.4x) \u00b7 Frosted silver-white trichome spears",
        terps: ["Myrcene", "Caryophyllene", "Pinene"],
        ec: "1.7\u20132.1 mS/cm \u00b7 pH 5.7\u20136.0",
        aroma: "Sharp pine, sweet earthy incense, peppery citrus",
        notes: "First indoor-tamed Haze cross blending Haze cerebral energy with Northern Lights density and resin speed."
      },
      {
        id: "ghost-train-haze",
        name: "Ghost Train Haze",
        breeder: "Rare Dankness",
        lineage: "Ghost OG \u00d7 Nevil's Wreck (Neville's Haze \u00d7 Trainwreck)",
        type: "Sativa-Dominant Hybrid",
        flower: "65\u201375 days (9.5\u201310.5 wks)",
        thc: "25\u201329% THC",
        yield: "450\u2013550 g/m\u00b2",
        stretch: "High (2.0x\u20132.5x) \u00b7 Dense, ultra-frosted OG-Haze spears",
        terps: ["Terpinolene", "Myrcene", "Limonene"],
        ec: "1.9\u20132.3 mS/cm \u00b7 pH 5.7\u20136.0",
        aroma: "Sour citrus, floral Haze incense, pungent OG gas",
        notes: "High-THC Haze powerhouse with dense trichome coverage. Requires trellising before week 3 of flower and careful late-bloom humidity control (42\u201348% RH)."
      },
      {
        id: "nevilles-haze",
        name: "Neville's Haze",
        breeder: "Green House Seed Co. / Mr. Nice (Nevil Schoenmakers)",
        lineage: "(Northern Lights #5 \u00d7 Haze A) \u00d7 Haze C (75% Haze)",
        type: "Sativa-Dominant Hybrid",
        flower: "77\u201390 days (11\u201313 wks)",
        thc: "21\u201324% THC",
        yield: "450\u2013550 g/m\u00b2",
        stretch: "Very High (2.5x\u20133.0x) \u00b7 Towering Haze structure",
        terps: ["Terpinolene", "Myrcene", "Pinene"],
        ec: "1.5\u20131.9 mS/cm \u00b7 pH 5.7\u20135.9",
        aroma: "Frankincense, metallic pine, floral spice",
        notes: "Benchmark three-quarter Haze hybrid. Best suited for the 8 ft ceiling of your 4\u00d74\u00d78 tent; keep EC moderate and taper Nitrogen early."
      },
      {
        id: "skunk-1",
        name: "Skunk #1",
        breeder: "Sacred Seeds / Sam the Skunkman / Sensi Seeds",
        lineage: "Afghani Indica \u00d7 Acapulco Gold \u00d7 Colombian Gold",
        type: "Balanced Hybrid",
        flower: "56\u201360 days (8\u20138.5 wks)",
        thc: "18\u201322% THC",
        yield: "500\u2013600 g/m\u00b2",
        stretch: "Moderate (1.5x\u20131.8x) \u00b7 Uniform, vigorous, thick colas",
        terps: ["Myrcene", "Caryophyllene", "Pinene"],
        ec: "1.8\u20132.2 mS/cm \u00b7 pH 5.8\u20136.1",
        aroma: "Classic pungent skunk spray, sweet earthy musk, citrus",
        notes: "The genetic backbone of modern indoor cannabis breeding. Fast 8-week turnaround, uniform canopy height, and exceptional vigor in hydro/rockwool."
      },
      {
        id: "super-skunk",
        name: "Super Skunk",
        breeder: "Sensi Seeds",
        lineage: "Skunk #1 \u00d7 Afghani Hash Plant",
        type: "Indica-Dominant Hybrid",
        flower: "50\u201356 days (7\u20138 wks)",
        thc: "20\u201324% THC",
        yield: "500\u2013600 g/m\u00b2",
        stretch: "Low\u2013Moderate (1.3x\u20131.6x) \u00b7 Dense, heavy resin colas",
        terps: ["Caryophyllene", "Myrcene", "Humulene"],
        ec: "1.9\u20132.3 mS/cm \u00b7 pH 5.8\u20136.1",
        aroma: "Loud skunky hash, sweet earth, spicy kush",
        notes: "Extra-resinous Afghani backcross of Skunk #1 finishing in 7\u20138 weeks. Compact frame fits easily in a 2\u00d72\u00d74 tent; run strong carbon filtration."
      },
      {
        id: "island-sweet-skunk",
        name: "Island Sweet Skunk (Sweet Pink Grapefruit)",
        breeder: "Federation Seed Co. / Next Generation",
        lineage: "Sweet Pink Grapefruit \u00d7 Skunk #1",
        type: "Sativa-Dominant Hybrid",
        flower: "56\u201363 days (8\u20139 wks)",
        thc: "19\u201323% THC",
        yield: "450\u2013550 g/m\u00b2",
        stretch: "Moderate\u2013High (1.8x\u20132.2x) \u00b7 Bright lime-green buds with orange hairs",
        terps: ["Terpinolene", "Myrcene", "Pinene"],
        ec: "1.7\u20132.1 mS/cm \u00b7 pH 5.7\u20136.0",
        aroma: "Tropical pink grapefruit, sweet pineapple, skunky pine",
        notes: "Canadian sativa-skunk classic prized for loud tropical citrus terps and upbeat clarity. Prefers steady airflow and moderate EC."
      },
      {
        id: "shiva-skunk",
        name: "Shiva Skunk",
        breeder: "Sensi Seeds",
        lineage: "Northern Lights #5 \u00d7 Skunk #1",
        type: "Indica-Dominant Hybrid",
        flower: "50\u201356 days (7\u20138 wks)",
        thc: "20\u201324% THC",
        yield: "500\u2013600 g/m\u00b2",
        stretch: "Low\u2013Moderate (1.2x\u20131.5x) \u00b7 Compact, high-resin indica",
        terps: ["Myrcene", "Caryophyllene", "Limonene"],
        ec: "1.8\u20132.2 mS/cm \u00b7 pH 5.8\u20136.1",
        aroma: "Sweet musky hash, skunk funk, earthy citrus",
        notes: "Most potent Skunk hybrid released by Sensi Seeds\u2014compact, fast-finishing (50\u201356 days), and forgiving across hydro and coco."
      },
      {
        id: "uk-cheese",
        name: "UK Cheese (Exodus Cheese)",
        breeder: "Exodus Collective (UK Clone-Only Selection)",
        lineage: "Skunk #1 (1988\u201389 Sensi Seeds Phenotype Selection)",
        type: "Balanced Hybrid",
        flower: "56\u201363 days (8\u20139 wks)",
        thc: "18\u201322% THC",
        yield: "450\u2013550 g/m\u00b2",
        stretch: "Moderate\u2013High (1.7x\u20132.0x) \u00b7 Branchy, pungent light-green buds",
        terps: ["Caryophyllene", "Myrcene", "Limonene"],
        ec: "1.8\u20132.2 mS/cm \u00b7 pH 5.8\u20136.1",
        aroma: "Unmistakable sharp aged cheddar cheese, fermented skunk, sweet musk",
        notes: "Legendary British clone-only Skunk #1 phenotype. Produces notoriously loud savory cheese aromatics\u2014ensure fresh carbon filters before week 3 of flower."
      },
      {
        id: "blue-cheese",
        name: "Blue Cheese",
        breeder: "Big Buddha Seeds / Barney's Farm",
        lineage: "UK Cheese (Exodus Cut) \u00d7 Blueberry (DJ Short)",
        type: "Indica-Dominant Hybrid",
        flower: "56\u201363 days (8\u20139 wks)",
        thc: "18\u201322% THC",
        yield: "500\u2013550 g/m\u00b2",
        stretch: "Low\u2013Moderate (1.3x\u20131.6x) \u00b7 Stocky, dense, easy-to-manage bush",
        terps: ["Caryophyllene", "Myrcene", "Linalool"],
        ec: "1.6\u20132.0 mS/cm \u00b7 pH 5.8\u20136.1",
        aroma: "Creamy aged cheese layered with sweet blueberry jam",
        notes: "Compact, beginner-friendly indica hybrid finishing in 8\u20139 weeks. Keep peak bloom EC moderate (1.6\u20132.0 mS/cm) and maintain strong airflow around chunky colas."
      },
      {
        id: "sweet-cheese",
        name: "Sweet Cheese",
        breeder: "Sweet Seeds",
        lineage: "Cheese \u00d7 Black Jack (Black Domina \u00d7 Jack Herer)",
        type: "Sativa-Dominant Hybrid",
        flower: "63 days (9 wks)",
        thc: "20\u201324% THC",
        yield: "500\u2013600 g/m\u00b2",
        stretch: "Moderate\u2013High (1.7x\u20132.1x) \u00b7 Long central cola with heavy side spears",
        terps: ["Caryophyllene", "Terpinolene", "Myrcene"],
        ec: "1.8\u20132.2 mS/cm \u00b7 pH 5.7\u20136.0",
        aroma: "Aged spicy cheese blended with sweet Jack Herer incense",
        notes: "Bridges the Cheese and Jack Herer families with vigorous hybrid growth and dense, trichome-rich 9-week colas."
      },
      {
        id: "triple-cheese",
        name: "Triple Cheese",
        breeder: "Barney's Farm",
        lineage: "Blue Cheese \u00d7 Original UK Cheese",
        type: "Indica-Dominant Hybrid",
        flower: "50\u201355 days (7.5\u20138 wks)",
        thc: "20\u201323% THC",
        yield: "500\u2013600 g/m\u00b2",
        stretch: "Low (1.2x\u20131.4x) \u00b7 Short, compact, heavy-yielding frame",
        terps: ["Myrcene", "Caryophyllene", "Limonene"],
        ec: "1.7\u20132.1 mS/cm \u00b7 pH 5.8\u20136.1",
        aroma: "Intense tangy cheddar funk with dark berry undertones",
        notes: "Backcrossed for maximum Cheese terpene intensity and a fast 50\u201355 day harvest window; ideal for compact 2\u00d72\u00d74 setups."
      },
      {
        id: "jack-herer",
        name: "Jack Herer",
        breeder: "Sensi Seeds (Ben Dronkers)",
        lineage: "Haze \u00d7 Northern Lights #5 \u00d7 Shiva Skunk (Skunk #1)",
        type: "Sativa-Dominant Hybrid",
        flower: "60\u201370 days (8.5\u201310 wks)",
        thc: "18\u201324% THC",
        yield: "450\u2013600 g/m\u00b2",
        stretch: "Moderate\u2013High (1.7x\u20132.2x) \u00b7 Thick stems, resinous spear colas",
        terps: ["Terpinolene", "Caryophyllene", "Pinene"],
        ec: "1.7\u20132.1 mS/cm \u00b7 pH 5.7\u20136.0",
        aroma: "Sharp pine forest, spicy herbal pepper, fresh citrus zest",
        notes: "World-famous multi-Cup winner uniting Haze, NL #5, and Skunk #1. Harvest when trichomes are 85\u201390% cloudy with 5\u201310% amber to preserve its signature clear-headed pine-citrus profile."
      },
      {
        id: "jack-the-ripper",
        name: "Jack the Ripper",
        breeder: "TGA Subcool Seeds",
        lineage: "Jack's Cleaner \u00d7 Space Queen",
        type: "Sativa-Dominant Hybrid",
        flower: "56\u201363 days (8\u20139 wks)",
        thc: "20\u201325% THC",
        yield: "400\u2013500 g/m\u00b2",
        stretch: "Moderate\u2013High (1.7x\u20132.1x) \u00b7 Spear-shaped, high-resin colas",
        terps: ["Terpinolene", "Pinene", "Limonene"],
        ec: "1.7\u20132.1 mS/cm \u00b7 pH 5.7\u20136.0",
        aroma: "Tart lemon cleaner, sweet mango-pine, spicy Haze",
        notes: "Fast 8\u20139 week Jack Herer descendant known for intense lemon-pine terpinolene aroma and early trichome production."
      },
      {
        id: "j1",
        name: "J1 (Jack 1)",
        breeder: "Southern California Heritage Cut",
        lineage: "Skunk #1 \u00d7 Jack Herer",
        type: "Sativa-Dominant Hybrid",
        flower: "60\u201365 days (8.5\u20139.5 wks)",
        thc: "20\u201324% THC",
        yield: "500\u2013600 g/m\u00b2",
        stretch: "Moderate\u2013High (1.8x\u20132.1x) \u00b7 Vigorous, heavy-yielding hybrid",
        terps: ["Terpinolene", "Myrcene", "Pinene"],
        ec: "1.8\u20132.2 mS/cm \u00b7 pH 5.7\u20136.0",
        aroma: "Sweet tropical citrus, fresh pine, skunky Jack spice",
        notes: "SoCal commercial favorite pairing Jack Herer's upbeat terpinolene aroma with Skunk #1's speed and dense yields."
      },
      {
        id: "jack-frost",
        name: "Jack Frost",
        breeder: "Goldenseed",
        lineage: "Jack Herer \u00d7 White Widow \u00d7 Northern Lights #5",
        type: "Balanced Hybrid",
        flower: "56\u201363 days (8\u20139 wks)",
        thc: "20\u201324% THC",
        yield: "450\u2013550 g/m\u00b2",
        stretch: "Moderate (1.5x\u20131.8x) \u00b7 Dense, heavily frosted colas",
        terps: ["Terpinolene", "Myrcene", "Caryophyllene"],
        ec: "1.8\u20132.1 mS/cm \u00b7 pH 5.7\u20136.0",
        aroma: "Sweet woody pine, earthy citrus, spicy hash",
        notes: "Combines Jack Herer and White Widow for thick white trichome coverage in an 8\u20139 week indoor window."
      },
      {
        id: "cinderella-99",
        name: "Cinderella 99 (C99 \u00b7 Jack Herer Derivative)",
        breeder: "Brothers Grimm Seeds (MrSoul)",
        lineage: "Jack Herer (Princess Phenotype) \u00d7 Shiva Skunk Cubed",
        type: "Sativa-Dominant Hybrid",
        flower: "50\u201356 days (7\u20138 wks)",
        thc: "20\u201324% THC",
        yield: "450\u2013550 g/m\u00b2",
        stretch: "Moderate (1.4x\u20131.7x) \u00b7 Compact, fast-finishing sativa structure",
        terps: ["Myrcene", "Terpinolene", "Limonene"],
        ec: "1.7\u20132.1 mS/cm \u00b7 pH 5.7\u20136.0",
        aroma: "Sweet tropical pineapple, ripe grapefruit, subtle Jack pine",
        notes: "Bred directly from a standout Jack Herer seed\u2014delivers pure sativa energy and tropical pineapple terps in just 50\u201356 days, making it ideal for compact tents."
      }
    ];

    function loadCustomStrains() {
      try {
        const raw = localStorage.getItem(CUSTOM_STRAINS_KEY);
        const arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr : [];
      } catch (e) {
        return [];
      }
    }

    function saveCustomStrains(arr) {
      try {
        localStorage.setItem(CUSTOM_STRAINS_KEY, JSON.stringify(arr));
      } catch (e) {
        setStatus('Could not save custom cultivar to localStorage.');
      }
    }

    function getAllStrains() {
      const custom = loadCustomStrains();
      const hiddenSet = new Set(loadHiddenStrains());
      const map = new Map();
      BUILTIN_STRAINS.forEach(s => {
        if (!hiddenSet.has(s.name.toLowerCase())) {
          map.set(s.name.toLowerCase(), { ...s, isCustom: false });
        }
      });
      custom.forEach(s => map.set(s.name.toLowerCase(), { ...s, isCustom: true }));
      return [...map.values()];
    }

    function toggleCustomStrainForm(forceState) {
      const form = $('custom-strain-form');
      if (!form) return;
      const next = typeof forceState === 'boolean' ? forceState : form.hidden;
      form.hidden = !next;
      if (next) $('st-name').focus();
    }

    $('custom-strain-form').onsubmit = e => {
      e.preventDefault();
      const name = $('st-name').value.trim();
      if (!name) return;
      const terps = $('st-terps').value.split(',').map(t => t.trim()).filter(Boolean);
      const entry = {
        id: 'custom-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        name,
        breeder: $('st-breeder').value.trim() || 'Custom / House Cut',
        lineage: $('st-lineage').value.trim() || 'Unspecified Lineage',
        type: $('st-type').value,
        flower: $('st-flower').value.trim() || '56–63 days',
        thc: ($('st-thc')?.value || '').trim() || '20–25% THC',
        yield: '',
        stretch: $('st-stretch').value.trim() || 'Moderate (1.5x–2x)',
        terps: terps.length ? terps : ['Caryophyllene'],
        ec: $('st-ec').value.trim() || '1.8–2.2 mS/cm · pH 5.8–6.0',
        aroma: '',
        notes: $('st-notes').value.trim() || 'Custom cultivar profile.'
      };
      const existing = loadCustomStrains().filter(s => s.name.toLowerCase() !== name.toLowerCase());
      existing.unshift(entry);
      saveCustomStrains(existing);
      saveHiddenStrains(loadHiddenStrains().filter(h => h !== name.toLowerCase()));
      e.target.reset();
      toggleCustomStrainForm(false);
      renderStrainEncyclopedia();
      setStatus(`Saved "${name}" to Strain Encyclopedia.`);
    };

    function deleteStrainEntry(name) {
      const cleanLower = String(name || '').trim().toLowerCase();
      if (!cleanLower) return;
      if (!confirm(`Remove "${name}" from your Strain Encyclopedia?`)) return;

      const updatedCustom = loadCustomStrains().filter(s => s.name.toLowerCase() !== cleanLower);
      saveCustomStrains(updatedCustom);

      const isBuiltin = BUILTIN_STRAINS.some(s => s.name.toLowerCase() === cleanLower);
      if (isBuiltin) {
        const hidden = loadHiddenStrains();
        hidden.push(cleanLower);
        saveHiddenStrains(hidden);
      }

      renderStrainEncyclopedia();
      setStatus(`Removed "${name}" from Strain Encyclopedia.`);
    }

    function removeAllAutoflowerStrains() {
      const all = getAllStrains();
      const autos = all.filter(s => /auto|ruderalis/i.test(`${s.name} ${s.flower} ${s.lineage}`));
      if (!autos.length) {
        setStatus('No Autoflower cultivars are currently in your library.');
        return;
      }
      if (!confirm(`Remove all ${autos.length} Autoflower cultivar(s) (${autos.map(a => a.name).join(', ')}) from your Strain Encyclopedia?`)) return;

      const autoNames = new Set(autos.map(a => a.name.toLowerCase()));
      saveCustomStrains(loadCustomStrains().filter(s => !autoNames.has(s.name.toLowerCase())));

      const hidden = loadHiddenStrains();
      BUILTIN_STRAINS.forEach(s => {
        if (autoNames.has(s.name.toLowerCase())) hidden.push(s.name.toLowerCase());
      });
      saveHiddenStrains(hidden);

      renderStrainEncyclopedia();
      setStatus(`Removed ${autos.length} Autoflower cultivar(s) from Strain Encyclopedia.`);
    }

    function restoreHiddenBuiltinStrains() {
      const hidden = loadHiddenStrains();
      if (!hidden.length) return;
      if (!confirm(`Restore ${hidden.length} previously removed built-in cultivar(s) back into the Strain Encyclopedia?`)) return;
      saveHiddenStrains([]);
      renderStrainEncyclopedia();
      setStatus(`Restored ${hidden.length} built-in cultivar(s).`);
    }

    function assignStrainToSlot(strainName, slotIdx) {
      if (!rec) return;
      rec.fields['name-' + slotIdx] = strainName;
      render();
      save();
      renderStrainEncyclopedia();
      setStatus(`Assigned "${strainName}" to Slot ${slotIdx + 1} on ${db.active}.`);
    }

    function triageStrainInDiagnostics(strainName) {
      // Find matching slot if active today, otherwise open diagnostics
      let matchedSlot = 'all';
      for (let i = 0; i < 4; i++) {
        const slotName = (rec?.fields?.['name-' + i] || '').trim().toLowerCase();
        if (slotName && (slotName === strainName.toLowerCase() || strainName.toLowerCase().includes(slotName) || slotName.includes(strainName.toLowerCase()))) {
          matchedSlot = 'slot-' + i;
          break;
        }
      }
      populateDiagPlantDropdown();
      if (matchedSlot !== 'all') $('diag-plant-select').value = matchedSlot;
      syncLogToDiagnostic();
      workspace('diagnostic');
    }

    function exportStrainsJSON() {
      download('hydro-studio-strain-encyclopedia-' + today() + '.json', JSON.stringify(getAllStrains(), null, 2), 'application/json');
    }

    function renderStrainEncyclopedia() {
      const grid = $('strain-grid');
      if (!grid) return;

      const activeSlotNames = [0, 1, 2, 3].map(i => ({
        idx: i,
        name: (rec?.fields?.['name-' + i] || '').trim()
      }));

      const q = ($('strain-search')?.value || '').trim().toLowerCase();
      const typeFilter = $('strain-filter-type')?.value || 'all';
      const terpFilter = $('strain-filter-terp')?.value || 'all';

      const all = getAllStrains();
      const filtered = all.filter(s => {
        const matchedSlots = activeSlotNames.filter(sl => sl.name && (sl.name.toLowerCase() === s.name.toLowerCase() || s.name.toLowerCase().startsWith(sl.name.toLowerCase() + ' (')));
        if (typeFilter === 'active' && matchedSlots.length === 0) return false;
        if (typeFilter === 'custom' && !s.isCustom) return false;
        if (typeFilter.startsWith('family:')) {
          const fam = typeFilter.slice(7);
          const famHay = [s.name, s.lineage, s.notes].join(' ').toLowerCase();
          if (!famHay.includes(fam)) return false;
        } else if (typeFilter !== 'all' && typeFilter !== 'active' && typeFilter !== 'custom' && !s.type.toLowerCase().includes(typeFilter.toLowerCase())) {
          return false;
        }
        if (terpFilter !== 'all' && !s.terps.some(t => t.toLowerCase().includes(terpFilter.toLowerCase()))) return false;
        if (q) {
          const hay = [s.name, s.breeder, s.lineage, s.type, s.flower, s.aroma, s.notes, ...s.terps].join(' ').toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      const hiddenCount = loadHiddenStrains().length;
      const restoreBtn = $('btn-restore-hidden-strains');
      if (restoreBtn) {
        restoreBtn.hidden = hiddenCount === 0;
        restoreBtn.textContent = `♻️ Restore Hidden (${hiddenCount})`;
      }
      display('strain-count-bar', `Showing ${filtered.length} of ${all.length} cultivars${hiddenCount ? ` (${hiddenCount} built-in hidden)` : ''} · Active log slots: ${activeSlotNames.map(x => `Slot ${x.idx + 1}: ${x.name || '—'}`).join(' · ')}`);

      if (!filtered.length) {
        grid.innerHTML = `<div class="tile" style="grid-column:1/-1;"><p class="sub">No cultivars match your current filters. Clear search or click <strong>+ Add Custom Cultivar</strong> above.</p></div>`;
        return;
      }

      grid.innerHTML = filtered.map(s => {
        const matchedSlots = activeSlotNames.filter(sl => sl.name && (sl.name.toLowerCase() === s.name.toLowerCase() || s.name.toLowerCase().startsWith(sl.name.toLowerCase() + ' (')));
        const badgeClass = s.type.toLowerCase().includes('sativa') ? 'sativa' : (s.type.toLowerCase().includes('indica') ? 'indica' : 'hybrid');
        const activeTag = matchedSlots.length
          ? `<span class="strain-badge" style="background:#183d33;color:#fff;">Active: ${matchedSlots.map(m => 'Slot ' + (m.idx + 1)).join(', ')}</span>`
          : '';

        return `
          <article class="strain-card ${matchedSlots.length ? 'active-slot' : ''}">
            <div class="strain-card-head">
              <div>
                <h3>${esc(s.name)}</h3>
                <div class="sub" style="font-weight:600;">${esc(s.lineage)}</div>
                <div class="sub" style="font-size:11px;">Breeder: ${esc(s.breeder)}</div>
              </div>
              <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;">
                <span class="strain-badge ${badgeClass}">${esc(s.type)}</span>
                ${activeTag}
              </div>
            </div>
            <div class="strain-card-body">
              <div class="strain-specs">
                <div><span>Flowering Window</span><strong>${esc(s.flower)}</strong></div>
                <div><span>Potency / Yield</span><strong>${esc([s.thc, s.yield].filter(Boolean).join(' · ') || '20–25% THC')}</strong></div>
                <div><span>Target Feed &amp; pH</span><strong>${esc(s.ec)}</strong></div>
                <div><span>Stretch &amp; Frame</span><strong>${esc(s.stretch)}</strong></div>
              </div>
              <div>
                <div class="sub" style="font-size:11px;font-weight:700;margin-bottom:3px;">Dominant Terpenes</div>
                <div>${s.terps.map(t => `<span class="terp-pill">${esc(t)}</span>`).join('')}</div>
              </div>
              ${s.aroma ? `<div><strong style="font-size:11.5px;color:var(--ink);">Aroma &amp; Flavor:</strong> <span class="sub">${esc(s.aroma)}</span></div>` : ''}
              <div style="line-height:1.45;color:#243b33;">${esc(s.notes)}</div>
            </div>
            <div class="strain-card-foot">
              <div style="display:flex;align-items:center;gap:5px;">
                <select aria-label="Assign ${esc(s.name)} to slot" onchange="if(this.value !== ''){ assignStrainToSlot('${esc(s.name)}', Number(this.value)); this.value=''; }" style="min-height:30px;padding:3px 6px;border:1px solid #9eb5a8;border-radius:6px;font-size:11.5px;font-weight:600;background:#fff;">
                  <option value="">Assign to Slot...</option>
                  <option value="0">Slot 1 (${esc(activeSlotNames[0].name || 'Empty')})</option>
                  <option value="1">Slot 2 (${esc(activeSlotNames[1].name || 'Empty')})</option>
                  <option value="2">Slot 3 (${esc(activeSlotNames[2].name || 'Empty')})</option>
                  <option value="3">Slot 4 (${esc(activeSlotNames[3].name || 'Empty')})</option>
                </select>
                <button type="button" onclick="triageStrainInDiagnostics('${esc(s.name)}')" style="min-height:30px;padding:3px 8px;font-size:11.5px;">🩺 Triage</button>
              </div>
              <button type="button" onclick="deleteStrainEntry('${esc(s.name)}')" style="min-height:30px;padding:3px 9px;font-size:11.5px;background:var(--err-bg);color:var(--err-ink);border-color:#e6a895;" title="Remove cultivar from encyclopedia">🗑️ Remove</button>
            </div>
          </article>
        `;
      }).join('');
    }

    function findMatchingStrain(query) {
      const clean = String(query || '').trim().toLowerCase();
      if (!clean) return null;
      const all = getAllStrains();
      // 1. Exact name match
      let hit = all.find(s => s.name.toLowerCase() === clean);
      if (hit) return hit;
      // 2. Base name before parentheses matches (e.g., "gg4" matches "GG4 (Original Glue)")
      hit = all.find(s => s.name.toLowerCase().split('(')[0].trim() === clean);
      if (hit) return hit;
      // 3. Partial substring match if query is at least 4 characters
      if (clean.length >= 4) {
        hit = all.find(s => s.name.toLowerCase().includes(clean) || clean.includes(s.name.toLowerCase().split('(')[0].trim()));
        if (hit) return hit;
      }
      return null;
    }

    function previewStrainRecognition(val) {
      const q = String(val || '').trim();
      const btn = $('btn-ai-research-strain');
      if (!q) {
        display('ai-strain-status', '');
        if (btn) btn.textContent = '🔍 Recognize / Lookup Cultivar';
        return;
      }
      const match = findMatchingStrain(q);
      if (match) {
        display('ai-strain-status', `✅ Recognized in Encyclopedia: "${match.name}" (${match.lineage} · ${match.flower}) — tap button to open card.`);
        if (btn) btn.textContent = `📖 Open "${match.name}"`;
      } else {
        display('ai-strain-status', `🆕 Not yet in local library — tap button to auto-fetch genetics & hydro profile via Gemini AI.`);
        if (btn) btn.textContent = '✨ Fetch & Save with AI';
      }
    }

    async function researchStrainWithAI() {
      const query = ($('ai-strain-query')?.value || '').trim();
      if (!query) {
        display('ai-strain-status', '⚠️ Type a cultivar name first (e.g. Strawberry Diesel, Permanent Marker, or Jealousy).');
        $('ai-strain-query')?.focus();
        return;
      }

      // First: recognize existing cultivar immediately without re-adding or calling the API
      const recognized = findMatchingStrain(query);
      if (recognized) {
        $('strain-search').value = recognized.name;
        $('strain-filter-type').value = 'all';
        $('strain-filter-terp').value = 'all';
        renderStrainEncyclopedia();
        display('ai-strain-status', `✅ Recognized "${recognized.name}" (${recognized.lineage}) — displayed below.`);
        setStatus(`Recognized "${recognized.name}" in Strain Encyclopedia.`);
        return;
      }

      const apiKey = ($('gemini-api-key')?.value || '').trim();
      if (!apiKey) {
        display('ai-strain-status', '⚠️ Cultivar not in local library yet. Paste your free Gemini API key in Crop Diagnostics → Step 4 (or use + Manual Entry) to add it.');
        return;
      }
      if (!navigator.onLine) {
        display('ai-strain-status', '⚠️ Device is offline. Reconnect to internet to look up new cultivars.');
        return;
      }

      const btn = $('btn-ai-research-strain');
      btn.disabled = true;
      display('ai-strain-status', `⏳ Looking up "${query}" genetics, flowering window, terpenes, and hydro EC/pH profile...`);

      const prompt = [
        'You are an expert cannabis geneticist and commercial hydroponic agronomist.',
        `Generate an accurate cultivation & genetics profile for: "${query}".`,
        'Return ONLY valid raw JSON (no markdown fences, no commentary) matching this exact schema:',
        '{',
        '  "name": "Official Strain Name",',
        '  "breeder": "Original Breeder or Heritage Cut",',
        '  "lineage": "Parent A × Parent B",',
        '  "type": "Sativa-Dominant Hybrid | Indica-Dominant Hybrid | Balanced Hybrid",',
        '  "flower": "e.g. 58–65 days (8.5–9.5 wks)",',
        '  "thc": "e.g. 24–28% THC",',
        '  "yield": "e.g. 500–600 g/m²",',
        '  "stretch": "e.g. Moderate–High (1.8x–2.2x) · Canopy structure",',
        '  "terps": ["PrimaryTerpene", "SecondaryTerpene", "ThirdTerpene"],',
        '  "ec": "e.g. 2.0–2.4 mS/cm · pH 5.8–6.0",',
        '  "aroma": "Detailed aroma and flavor notes",',
        '  "notes": "Detailed 2–3 sentence hydroponic/indoor cultivation notes covering feeding sensitivity, canopy training/trellising, VPD/humidity management, and harvest timing."',
        '}'
      ].join('\n');

      const fallbackPool = ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-hydrogen'];
      let rawText = '';
      let sourceTitles = [];

      const callStrainEndpoint = async (modelName, useSearchGrounding) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 20000);
        try {
          const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent?key=${encodeURIComponent(apiKey)}`;
          const payload = {
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0.2,
              maxOutputTokens: 1200
            }
          };
          if (useSearchGrounding) {
            payload.tools = [{ google_search: {} }];
          }
          const resp = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify(payload)
          });
          clearTimeout(timer);
          const data = await resp.json();
          if (!resp.ok) {
            const err = new Error(data?.error?.message || `API HTTP ${resp.status}`);
            err.status = resp.status;
            throw err;
          }
          const cand = data?.candidates?.[0];
          const text = cand?.content?.parts?.filter(p => !p.thought).map(p => p.text || '').join('\n').trim();
          const chunks = cand?.groundingMetadata?.groundingChunks || [];
          const titles = [...new Set(chunks.map(c => c?.web?.title).filter(Boolean))].slice(0, 3);
          return { text, titles };
        } catch (err) {
          clearTimeout(timer);
          throw err;
        }
      };

      try {
        for (let i = 0; i < fallbackPool.length; i++) {
          const m = fallbackPool[i];
          if (i > 0) {
            display('ai-strain-status', `⏳ Switching to ${m}...`);
          }
          try {
            // First try with Live Google Search Grounding (works on Paid Tier keys)
            const res = await callStrainEndpoint(m, true);
            rawText = res.text;
            sourceTitles = res.titles;
            if (rawText) break;
          } catch (err) {
            // If Free Tier quota rejects Google Search Grounding (429 / quota / billing), automatically fall back to Free-Tier standard generation!
            if (err.status === 429 || err.status === 400 || /quota|billing|grounding|search|not supported|limit/i.test(err.message)) {
              display('ai-strain-status', `⏳ Free-tier key detected — fetching "${query}" via ${m} standard knowledge...`);
              try {
                const freeRes = await callStrainEndpoint(m, false);
                rawText = freeRes.text;
                sourceTitles = [];
                if (rawText) break;
              } catch (freeErr) {
                if (i === fallbackPool.length - 1) throw freeErr;
                continue;
              }
            }
            if (err.name === 'AbortError') {
              if (i === fallbackPool.length - 1) throw Error('Request timed out after 20s. Check API key or network.');
              continue;
            }
            const isTransient = err.status === 503 || err.status === 404 || /high demand|overloaded|not found|try again/i.test(err.message);
            if (!isTransient || i === fallbackPool.length - 1) throw err;
          }
        }

        const cleaned = rawText.replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();
        const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
        if (!jsonMatch) throw Error('Could not parse structured strain profile from AI response.');
        const parsed = JSON.parse(jsonMatch[0]);
        if (!parsed.name || !parsed.lineage) throw Error('Incomplete strain profile returned.');

        const sourceSuffix = sourceTitles.length ? ` [Sources: ${sourceTitles.join(', ')}]` : '';
        const entry = {
          id: 'custom-' + String(parsed.name).toLowerCase().replace(/[^a-z0-9]+/g, '-'),
          name: String(parsed.name).trim(),
          breeder: String(parsed.breeder || 'Community / Breeder Release').trim(),
          lineage: String(parsed.lineage).trim(),
          type: String(parsed.type || 'Balanced Hybrid').trim(),
          flower: String(parsed.flower || '56–63 days').trim(),
          thc: String(parsed.thc || '20–25% THC').trim(),
          yield: String(parsed.yield || '').trim(),
          stretch: String(parsed.stretch || 'Moderate (1.5x–2x)').trim(),
          terps: Array.isArray(parsed.terps) && parsed.terps.length ? parsed.terps.map(t => String(t).trim()) : ['Caryophyllene', 'Limonene'],
          ec: String(parsed.ec || '1.8–2.2 mS/cm · pH 5.8–6.0').trim(),
          aroma: String(parsed.aroma || '').trim(),
          notes: (String(parsed.notes || '').trim() + sourceSuffix).trim()
        };

        const existing = loadCustomStrains().filter(s => s.name.toLowerCase() !== entry.name.toLowerCase());
        existing.unshift(entry);
        saveCustomStrains(existing);

        $('ai-strain-query').value = '';
        btn.textContent = '🔍 Recognize / Lookup Cultivar';
        $('strain-search').value = entry.name;
        $('strain-filter-type').value = 'all';
        $('strain-filter-terp').value = 'all';
        renderStrainEncyclopedia();
        display('ai-strain-status', `✅ Saved "${entry.name}" (${entry.lineage})${sourceTitles.length ? ' · Web-grounded via ' + sourceTitles.join(', ') : ' · Saved via Gemini Free Tier'}!`);
        setStatus(`Added "${entry.name}" from live web reference.`);
      } catch (err) {
        display('ai-strain-status', '❌ Lookup failed: ' + err.message);
      } finally {
        btn.disabled = false;
      }
    }

    async function importStrainsJSON(e) {
      const f = e.target.files[0];
      if (!f) return;
      try {
        if (f.size > 5e6) throw Error('File too large (max 5 MB)');
        const arr = JSON.parse(await f.text());
        if (!Array.isArray(arr)) throw Error('Expected a JSON array of strain objects');
        const builtinNames = new Set(BUILTIN_STRAINS.map(s => s.name.toLowerCase()));
        const existing = loadCustomStrains();
        const map = new Map(existing.map(s => [s.name.toLowerCase(), s]));
        let added = 0;
        for (const item of arr) {
          if (!item || typeof item.name !== 'string' || !item.name.trim()) continue;
          const key = item.name.trim().toLowerCase();
          if (builtinNames.has(key) && !item.isCustom) continue;
          map.set(key, {
            id: 'custom-' + key.replace(/[^a-z0-9]+/g, '-'),
            name: item.name.trim(),
            breeder: String(item.breeder || 'Imported').trim(),
            lineage: String(item.lineage || 'Unspecified').trim(),
            type: String(item.type || 'Balanced Hybrid').trim(),
            flower: String(item.flower || '56–63 days').trim(),
            thc: String(item.thc || '').trim(),
            yield: String(item.yield || '').trim(),
            stretch: String(item.stretch || 'Moderate').trim(),
            terps: Array.isArray(item.terps) ? item.terps.map(String) : ['Caryophyllene'],
            ec: String(item.ec || '1.8–2.2 mS/cm · pH 5.8–6.0').trim(),
            aroma: String(item.aroma || '').trim(),
            notes: String(item.notes || '').trim()
          });
          added++;
        }
        saveCustomStrains([...map.values()]);
        renderStrainEncyclopedia();
        setStatus(`Imported ${added} custom cultivar(s) into Strain Encyclopedia.`);
      } catch (err) {
        setStatus('Strain import rejected: ' + err.message);
      } finally {
        e.target.value = '';
      }
    }

    // =========================================================================

export {
  CUSTOM_STRAINS_KEY, HIDDEN_STRAINS_KEY, BUILTIN_STRAINS,
  loadHiddenStrains, saveHiddenStrains, loadCustomStrains, saveCustomStrains,
  getAllStrains, findMatchingStrain, deleteStrainEntry, restoreHiddenBuiltinStrains,
  removeAllAutoflowerStrains, toggleCustomStrainForm, assignStrainToSlot,
  triageStrainInDiagnostics, exportStrainsJSON, importStrainsJSON,
  previewStrainRecognition, researchStrainWithAI, renderStrainEncyclopedia
};
