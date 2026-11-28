/* Bait & Nuke — app.js (split from the monolith, v53) */

// If this runs, the app is alive — remove the static-preview warning.
(function(){ const n = document.getElementById('nojsNote'); if(n) n.remove(); })();

// ---- Storage shim: inside claude.ai artifacts window.storage exists natively.
// In the exported standalone file it doesn't, so fall back to localStorage.
// Without this, calls like window.storage.get(...) throw and break the page.
if(!window.storage){
  (function(){
    const P = 'bn:';
    window.storage = {
      async get(key){
        const v = localStorage.getItem(P + key);
        if(v === null) throw new Error('key not found: ' + key);
        return { key, value: v, shared: false };
      },
      async set(key, value){
        localStorage.setItem(P + key, String(value));
        return { key, value: String(value), shared: false };
      },
      async delete(key){
        localStorage.removeItem(P + key);
        return { key, deleted: true, shared: false };
      },
      async list(prefix = ''){
        const keys = [];
        for(let i = 0; i < localStorage.length; i++){
          const k = localStorage.key(i);
          if(k && k.startsWith(P) && k.slice(P.length).startsWith(prefix)) keys.push(k.slice(P.length));
        }
        return { keys, prefix, shared: false };
      }
    };
  })();
}
const STATUS = document.getElementById('status');
const SEARCH = document.getElementById('search');
const SUGG = document.getElementById('suggestions');
const RESULT = document.getElementById('result');

let POKEMON = [];      // array of {speciesId, speciesName, types, fastMoves, chargedMoves}
let MOVES = {};        // moveId -> move object
let searchIndex = [];  // {name, lower, ref}
let squad = [];         // up to 3 { speciesId, speciesName, types, fast, charged, cycleDps, casts, totalDamage, totalTimeS }
let currentMonBest = null;

/* ═══ THE MEGA EVOLUTION BONUS MOVE ═══════════════════════════════════════
   Marth, Sept 3 2026, from the field with three screenshots:

     > "1 I don't think he account for mega evolutions & 2 when I type a mon,
     >  if eligible; there's no slot for a mega pokemons 4th move."

   His Mega Mewtwo Y shows FOUR moves in game — Psycho Cut, Psystrike,
   Thunderbolt, and **Future Sight+** under a pink MEGA EVOLUTION BONUS tag.
   The app had no concept of it: `chargedMoves` was the only move source in the
   entire file, and no species referenced a `_PLUS` move.

   ── WHAT THIS MOVE IS, AND THE DESIGN THAT FOLLOWS FROM IT ─────────────────
   ⭐ IT IS GRANTED, NOT CHOSEN. He cannot TM Future Sight+ off his Mewtwo and
   he did not pick it — mega evolving hands it to him. That single fact decides
   the UI: the bonus move is a READ-ONLY slot, never a fourth `<select>`. A
   dropdown would invite a choice the game does not offer, which is a lie told
   in the shape of a control. It sits BESIDE the two he really picks, labelled
   as what it is.
   ⭐ IT IS IN ADDITION, NOT INSTEAD. His screenshot shows all four at once.

   ⚠ NOT MEGA-ONLY, whatever the name says. Cramorant and its two forms carry
   Gulp Missile in this very field. Key off the DATA, never off /_mega/.
   ⚠ AND THE POWER NUMBER HERE IS THE PvP ONE. The game shows Future Sight+ as
   130 in Trainer Battles and 140 in Gyms & Raids, plus a "+N" bonus component
   in both. This app has never had a raid path — Izumi checked: the strings
   "raid" and "gym" appear nowhere in this file — and our move table holds one
   power per move. So 130 is right for what this app is, the raid figure is
   correctly ABSENT rather than wrong, and what the "+N" represents is not
   something our data can say. It is not modelled and must not be invented. */
function bonusMovesOf(mon){
  return ((mon && mon.extraChargedMoves) || []).map(id => MOVES[id]).filter(Boolean);
}

/* ═══ OFF THE BOARDS ══════════════════════════════════════════════════════
   Megas and primals cannot be brought to GO Battle League, so this app has
   always excluded them as CANDIDATES on any nightmare or sleeper board. That
   exclusion is correct and stays.

   ⚠ WHAT WAS NOT CORRECT was what the app did with the silence. The rule lived
   as a bare regex in two places, and everything downstream read "not on the
   board" as "not a threat". So Sprocket, asked *"mewtwo mega y vs gyarados"*,
   answered **"Neither hard-counters the other... even fight, play it clean."**
   That is not an incomplete answer, it is a confident WRONG one: the mega was
   never allowed onto the board to be counted, so the engine had no opinion at
   all and Sprocket reported its absence as a finding. Marth's line was
   *"I don't think he account for mega evolutions"* — this is the sharpest form
   of it, and it is this house's own law being broken inside its own app:
   **VALUE / ABSENT / REFUSED are three states, and an empty answer is not a
   negative answer.**

   So the rule gets ONE name, asked rather than re-typed, and callers that speak
   to a human must check it and say *I cannot rule on this* instead of guessing.
   ⚠ IT DOES NOT SUPPRESS THE MON ANYWHERE ELSE — you can still search a mega,
   read its moves, see its own board. It only means it is not offered as a pick
   against somebody else. */
/* the plain fact, with no policy attached — "is this a mega or a primal form".
   Split out on Obito's note: `offTheBoards(x)` was being called with one
   argument in two places to mean exactly this, which worked but read as
   something else, and a future change to the single-argument behaviour of
   `offTheBoards` would have silently broken them with nothing at the call site
   to notice. One name per question. */
function isMegaOrPrimal(idOrMon){
  const id = typeof idOrMon === 'string' ? idOrMon : (idOrMon && idOrMon.speciesId) || '';
  const name = (typeof idOrMon === 'object' && idOrMon && idOrMon.speciesName) || '';
  return /_mega|_primal/.test(id) || /\(Mega|\(Primal/.test(name);
}

function offTheBoards(idOrMon, cupCtx){
  /* ⭐ CUP-AWARE, Sept 4 2026. Marth: *"the cups should be updated because this
     is now a standing feature."* He was right about the scale of it — Niantic's
     next season runs a Mega Edition format in SEVEN of twelve weekly rotations,
     so a blanket exclusion is not a small staleness, it is the app being wrong
     more often than it is right.

     ⚠ IT READS A FIELD, NOT THE NAME. The only thing that previously said megas
     were legal was the words "Megas allowed" inside the cup's NAME. Matching
     that string would have worked today and broken on the first mega cup named
     differently — matching a MENTION instead of measuring a PROPERTY, which is
     the defect this house repeats most.

     ⚠ AND THE MATH NEEDED NOTHING. The real cups temporarily reduce a mega's CP
     to the league cap, which is exactly what `cappedProduct()` already does to
     every candidate — so a mega is scaled down like everything else rather than
     bulldozing a 1500 board. Verified against Niantic's own announcement, not
     assumed. Master League: Mega Edition stays excluded for the reason already
     written at the CUPS header: it has no cap and requires actual mega
     evolution, which this cup model cannot express. */
  if(cupCtx && cupCtx.megasAllowed) return false;
  return isMegaOrPrimal(idOrMon);
}

/* ⚠ ONE ANSWER TO "WHICH CUP ARE WE REASONING ABOUT", because the app had two
   and they disagreed. The banner reasons about `CUPS[selectedCupIndex]` — which
   defaults to the LIVE cup, picked by the clock, with no click required. The
   boards reasoned about `cupFilterActive ? CUPS[selectedCupIndex] : null`, so
   they only ever saw a cup after he clicked the cup name.

   THAT SPLIT IS FINE FOR THE TYPE FILTER and must stay: narrowing search to a
   cup's types is opt-in, and always was. It is NOT fine for mega legality,
   because the banner would sit there saying "Now in GBL: Mega Edition week,
   Megas allowed" directly above a board that had silently dropped every mega —
   the app contradicting itself on his screen, which is the state he found it in.

   The banner ALREADY changes on a date rollover with no user action. Boards
   following the banner is consistency, not surprise. */
function cupContext(){
  if(typeof CUPS === 'undefined' || !CUPS.length) return null;
  const c = CUPS[typeof selectedCupIndex === 'number' ? selectedCupIndex : 0] || null;
  if(!c) return null;

  /* ⚠⚠ A CUP'S RULES APPLY ONLY IN THE LEAGUE IT IS PLAYED IN — Shisui's catch,
     and it was a hole in the first version of this very function. `cupContext`
     returned the selected cup no matter which league the user was looking at,
     so selecting the Great League mega cup and then switching the league
     dropdown to Master let megas onto Master boards. He measured it: **45,382
     mega candidate appearances**, with Mega Rayquaza and Mega Latias sitting at
     Tier 2 in a league the cup does not govern.

     That is the exact defect I had just written a comment congratulating myself
     for avoiding at the CUPS header ("Master League: Mega Edition stays
     excluded"). It was excluded by intention and nothing else.

     ⚠ AND THE LEAGUE LIST IS A FIELD, NOT THE NAME. This cup's name reads
     "GL · UL · ML, Megas allowed" and parsing that would be matching a mention
     for the third time in one feature. `leagues` says it in data; absent, a cup
     governs only its own declared league. */
  const lg = (typeof LEAGUE_SELECT !== 'undefined' && LEAGUE_SELECT)
    ? LEAGUE_SELECT.value : 'Great League';
  const runsIn = (Array.isArray(c.leagues) && c.leagues.length) ? c.leagues : [c.league];
  return runsIn.indexOf(lg) === -1 ? null : c;
}

const THEMES = {
  dark: {
    label:'Dark', typeLabel:'Dark type',
    // True dark base (OLED-friendly), with GREY accent surfaces rather than
    // navy-tinted ones. Text pulled back off pure-white to kill halation —
    // bright text on true black glares/blooms on OLED during long sessions.
    vars:{bg:'#000000', panel:'#161b21', panel2:'#0d1116', line:'#272e36',
          text:'#d5dfe7', textDim:'#8b9aa8', signal:'#4de8c9', signalDim:'#235952',
          amber:'#ffb454', glow:'77,232,201'},
    suggestions:[{name:'Morpeko (Full Belly)', w:60},{name:'Umbreon', w:15},{name:'Houndoom', w:6},
                 {name:'Sneasel', w:8},{name:'Purrloin', w:6},{name:'Absol', w:2},
                 {name:'Impidimp', w:4},{name:'Darkrai', w:2}]
  },
  orange: {
    label:'Fire', typeLabel:'Fire type',
    // Already dark; just deepened the base and warmed the panels a touch so
    // the ember tones read as ember rather than muddy brown.
    vars:{bg:'#120c07', panel:'#241710', panel2:'#1b110c', line:'#3d2719',
          text:'#f0e3d8', textDim:'#c2a184', signal:'#ff8a3d', signalDim:'#7a3d15',
          amber:'#ffd23f', glow:'255,138,61'},
    suggestions:[{name:'Charizard', w:60},{name:'Solrock', w:25},{name:'Torkoal', w:15}]
  },
  yellow: {
    label:'Electric', typeLabel:'Electric type',
    // v22: pushed deeper + more saturated. Panel luminance 88 -> 71. This is a
    // real amber-parchment now, not "white with a hint of yellow." Text darkened
    // alongside it so contrast HOLDS (10.9:1, AAA) — dimming a surface without
    // re-darkening the text is how you make something dim AND unreadable.
    vars:{bg:'#ddc98c', panel:'#ecdaa4', panel2:'#cfb877', line:'#b09b5e',
          text:'#2e2510', textDim:'#584a26', signal:'#8a6200', signalDim:'#c4ab6b',
          amber:'#9c4e08', glow:'138,98,0'},
    suggestions:[{name:'Pikachu', w:50},{name:'Regieleki', w:37},{name:'Makuhita', w:9},
                 {name:'Typhlosion', w:2},{name:'Victini', w:1},{name:'Togepi', w:1}]
  },
  pink: {
    label:'Fairy', typeLabel:'Fairy type',
    // v22: was the brightest of the three. Panel luminance 91 -> 70, hue pushed
    // to a real rose. Text/panel 10.7:1 (AAA).
    vars:{bg:'#e5bccf', panel:'#f0d2e0', panel2:'#d9a8c1', line:'#c48fac',
          text:'#3d1d28', textDim:'#743c53', signal:'#a5125a', signalDim:'#d093ae',
          amber:'#8f2f5c', glow:'165,18,90'},
    suggestions:[{name:'Clefairy', w:55},{name:'Exeggcute', w:20},{name:'Mime (Jr)', w:5},
                 {name:'Cleffa', w:4},{name:'Skitty', w:4},{name:'Igglybuff', w:3},
                 {name:'Corsola', w:2},{name:'Mewtwo', w:2},{name:'Mew', w:1}]
  },
  grey: {
    label:'Normal', typeLabel:'Normal type / grey',
    // v22: deepest of the light set. Panel luminance 85 -> 67. Still the
    // iOS-keyboard-grey base + warm Claude-clay panel pairing, just dialed
    // down to a level you can sit in front of for an hour. 10.3:1 (AAA).
    vars:{bg:'#b9bec6', panel:'#d8d6cd', panel2:'#c6cad0', line:'#a3a9b2',
          text:'#22272c', textDim:'#4b545c', signal:'#2f4c5e', signalDim:'#9dafb9',
          amber:'#7a5734', glow:'47,76,94'},
    suggestions:[{name:'Snorlax', w:20},{name:'Onix', w:15},{name:'Eevee', w:15},
                 {name:'Machamp', w:10},{name:'Nosepass', w:10},{name:'Rhydon', w:10},
                 {name:'Aggron', w:8},{name:'Skarmory', w:7},{name:'Registeel', w:5}]
  }
};
let currentTheme = 'dark';

function weightedPick(list){
  const total = list.reduce((s,x)=>s+x.w, 0);
  let r = Math.random() * total;
  for(const item of list){
    if(r < item.w) return item.name;
    r -= item.w;
  }
  return list[0].name;
}

/* THE BACKGROUND BUBBLES (Oct 3 2026). Marth: "the tiny bubbles should just be apart of the back ground", then
   "Fewer", then "Yes exactly". A sparse, still scatter of tiny rings behind everything, in the two colours that sit
   opposite the theme's own colour on the wheel (hue +150 and +210): magenta and orange on the dark teal theme, the
   pair his eye caught in the rain. Seeded, so it is the same scatter on every load; redrawn on every theme change;
   painted by body::before (styles.css), so it holds no node, takes no tap, and can never cover a control. */
function bubbleColours(vars){
  const n = parseInt(String(vars.signal).slice(1), 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  const hue = !d ? 0 : 60 * (mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4);
  const m = parseInt(String(vars.bg).slice(1), 16);
  const light = (((m >> 16) & 255) + ((m >> 8) & 255) + (m & 255)) / 765 > 0.5;
  /* Track B item 3 (Oct 5): never the danger hue. On grey the theme hue is 203, so +150 landed on 353 — red, and a
     red ring beside a warning read as an alarm. A bubble within 15° of red (--danger, hue 0) slides 30° on round
     the wheel, away from it: 353 -> 323 (magenta). Dark's orange at 18 is outside the band and untouched. */
  const clear = h => h >= 345 ? h - 30 : h < 15 ? h + 30 : h;
  return [150, 210].map(off => 'hsl(' + Math.round(clear((hue + off) % 360)) + ' ' + (light ? 65 : 85) + '% ' + (light ? 40 : 62) + '%)');
}
function paintBubbles(vars){
  const cols = bubbleColours(vars);
  let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let rings = '';
  for(let i = 0; i < 24; i++){
    const r = (2 + rnd() * 4.5).toFixed(1);
    rings += '<circle cx="' + (rnd() * 600).toFixed(0) + '" cy="' + (rnd() * 900).toFixed(0) + '" r="' + r + '" fill="none" stroke="' + cols[i % 2] + '" stroke-width="1.3" opacity="' + (0.55 + rnd() * 0.4).toFixed(2) + '"/>';
  }
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900">' + rings + '</svg>';
  document.documentElement.style.setProperty('--bubbles', 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")');
}
function applyTheme(id){
  currentTheme = id;
  const t = THEMES[id];
  const root = document.documentElement.style;
  root.setProperty('--bg', t.vars.bg);
  root.setProperty('--panel', t.vars.panel);
  root.setProperty('--panel-2', t.vars.panel2);
  root.setProperty('--line', t.vars.line);
  root.setProperty('--text', t.vars.text);
  root.setProperty('--text-dim', t.vars.textDim);
  root.setProperty('--signal', t.vars.signal);
  root.setProperty('--signal-dim', t.vars.signalDim);
  root.setProperty('--amber', t.vars.amber);
  root.setProperty('--glow-rgb', t.vars.glow);
  paintBubbles(t.vars);
  // fast-mirror the palette so the next boot can paint it before first pixel
  try{ localStorage.setItem('bn:recon-theme-fast', JSON.stringify({id:id, vars:t.vars})); }catch(e){}

  [...document.querySelectorAll('.swatch')].forEach(el=>{
    el.classList.toggle('active', el.dataset.theme === id);
    el.classList.remove('flash'); // reset in case of rapid re-selection
  });

  const activeSwatch = document.querySelector(`.swatch[data-theme="${id}"]`);
  if(activeSwatch){
    activeSwatch.classList.add('flash');
    setTimeout(()=> activeSwatch.classList.remove('flash'), 70);
  }

  rerollSearchPlaceholder();
  window.storage?.set('recon-theme', id, false).catch(()=>{});
}

function rerollSearchPlaceholder(){
  const t = THEMES[currentTheme];
  const suggestion = weightedPick(t.suggestions);
  SEARCH.placeholder = `Try ${suggestion} or misspell it — auto-correct will catch it.`;
}

function renderThemeRow(){
  const row = document.getElementById('themeRow');
  Object.entries(THEMES).forEach(([id, t])=>{
    const btn = document.createElement('button');
    btn.className = 'swatch' + (id===currentTheme ? ' active' : '');
    btn.dataset.theme = id;
    btn.dataset.label = t.label;
    btn.style.background = t.vars.signal;
    btn.title = t.typeLabel;
    btn.addEventListener('click', ()=> applyTheme(id));
    row.appendChild(btn);
  });
}

function levenshtein(a, b){
  a = a.toLowerCase(); b = b.toLowerCase();
  const m = a.length, n = b.length;
  const dp = Array.from({length:m+1}, (_,i)=>[i, ...Array(n).fill(0)]);
  for(let j=0;j<=n;j++) dp[0][j]=j;
  for(let i=1;i<=m;i++){
    for(let j=1;j<=n;j++){
      dp[i][j] = a[i-1]===b[j-1] ? dp[i-1][j-1] : 1 + Math.min(dp[i-1][j-1], dp[i-1][j], dp[i][j-1]);
    }
  }
  return dp[m][n];
}

function fastMoveStats(move){
  const cd = move.cooldown / 1000;
  const dps = cd > 0 ? move.power / cd : 0;
  const eps = cd > 0 ? (move.energyGain||0) / cd : 0;
  return {dps, eps, turns: Math.round(move.cooldown/500)};
}

function chargedMoveStats(move){
  // PvP charged moves cost ENERGY, not time — the dataset's 500ms "cooldown"
  // is a placeholder, so dividing by it produced fake PvE-looking DPS (130/0.5=260).
  // Damage Per Energy (DPE) is the real PvP currency: higher = more efficient.
  const dpe = (move.energy||0) > 0 ? move.power / move.energy : 0;
  return {dpe};
}

// "Paired once" cycle: enough fast moves to afford one charged move, then that charged move.
//
// ⚠ THIS LINE USED TO CARRY A REAL BUG. It read:
//     totalTimeMs = casts * fast.cooldown + charged.cooldown;
// ...and charged.cooldown was the fake 500ms placeholder. So every Dmg/sec
// figure the app has ever displayed had a phantom half-second added to its
// denominator. The handoffs kept warning "never divide by the placeholder" —
// but this was *adding* it, which nobody thought to check.
//
// In PvP a charged move resolves outside the fast-move turn economy; the real
// time cost of a nuke is the fast-move turns spent CHARGING it. So the cycle
// time is the fast-move time, full stop. Charged moves no longer carry a
// cooldown field at all now, so this can never silently regress.
function cycleStats(fast, charged){
  const cost = charged.energy || 0;
  const gain = fast.energyGain || 1;
  const casts = Math.max(1, Math.ceil(cost / gain));
  const totalDamage = casts * fast.power + charged.power;
  const totalTimeMs = casts * fast.cooldown;
  const totalTimeS = totalTimeMs / 1000;
  const cycleDps = totalTimeS > 0 ? totalDamage / totalTimeS : 0;
  return {casts, totalDamage, totalTimeS, cycleDps};
}

// Reads PvPoke's own archetype taxonomy on the move object — not a guess.
// Standard Pokémon type colors — fixed palette, doesn't shift with app theme
// since type identity is a fixed convention, not a UI accent.
const TYPE_COLORS = {
  normal:{bg:'#A8A878',fg:'#2b2b1f'}, fire:{bg:'#F08030',fg:'#fff'},
  water:{bg:'#6890F0',fg:'#fff'}, electric:{bg:'#F8D030',fg:'#3a2f00'},
  grass:{bg:'#78C850',fg:'#fff'}, ice:{bg:'#98D8D8',fg:'#123'},
  fighting:{bg:'#C03028',fg:'#fff'}, poison:{bg:'#A040A0',fg:'#fff'},
  ground:{bg:'#E0C068',fg:'#3a2f00'}, flying:{bg:'#A890F0',fg:'#fff'},
  psychic:{bg:'#F85888',fg:'#fff'}, bug:{bg:'#A8B820',fg:'#222'},
  rock:{bg:'#B8A038',fg:'#2b2400'}, ghost:{bg:'#705898',fg:'#fff'},
  dragon:{bg:'#7038F8',fg:'#fff'}, dark:{bg:'#705848',fg:'#fff'},
  steel:{bg:'#B8B8D0',fg:'#23232f'}, fairy:{bg:'#EE99AC',fg:'#3a1420'}
};

function typeBadgeHtml(t){
  const c = TYPE_COLORS[(t||'').toLowerCase()];
  if(!c) return `<span class="type-badge">${t}</span>`;
  return `<span class="type-badge" style="background:${c.bg};color:${c.fg};border-color:${c.bg};">${t}</span>`;
}

// Turn real Niantic buff data into an honest, human phrase. The whole point is
// the distinction the raw archetype string can't make: Sand Sear Storm ALWAYS
// drops the opponent's attack; Muddy Water only does 30% of the time. A tool
// that treats those the same is lying by omission. Returns '' if no effect.
function moveBuffText(move){
  const b = move && move.buff;
  if(!b || !b.effects || !b.effects.length) return '';
  const arrow = s => s > 0 ? '↑'.repeat(Math.min(2,Math.abs(s))) : '↓'.repeat(Math.min(2,Math.abs(s)));
  const parts = b.effects.map(e=>{
    const stat = e.stat === 'atk' ? 'ATK' : 'DEF';
    const who  = e.who === 'self' ? 'your' : 'foe';
    return `${arrow(e.stages)}${stat} ${who}`;
  });
  const chance = b.chance >= 1 ? 'guaranteed' : `${Math.round(b.chance*100)}% chance`;
  return `${parts.join(' ')} · ${chance}`;
}
function moveBuffBadge(move){
  const txt = moveBuffText(move);
  if(!txt) return '';
  const b = move.buff;
  const good = b.effects[0].who === 'self';        // buffing yourself vs debuffing foe
  const sure = b.chance >= 1;
  const cls = good ? 'buff-self' : 'buff-foe';
  return `<span class="move-buff ${cls}${sure?' buff-sure':''}" title="${txt}">${txt}</span>`;
}

// Shield icons give an at-a-glance bulk read: broken shield = fragile,
// up to 3 full shields = very tanky. Matches the intensity, not just a label.
function bulkBadgeHtml(bulk, role){
  const isGlass = bulk.label === 'Fragile' && role === 'Nuke';
  const label = isGlass ? 'Glass Cannon' : bulk.label;
  const icons = {Fragile:mark('shield-cracked'), Moderate:mark('shield'), Bulky:mark('shield').repeat(2), Tanky:mark('shield').repeat(3)}[bulk.label] || mark('shield');
  const weak = (bulk.weaknesses||[]).slice(0,3);
  const weakNote = weak.length
    ? ` — weak to ${weak.map(w=>`${w.type}${w.mult>=4?' (4x)':''}`).join(', ')}`
    : '';
  return `<span class="type-badge bulk-badge" title="${label}${weakNote}">${icons} ${label}</span>`;
}

/* U2: our own marks. Balanced and High Energy carry no mark — the word is the meaning (Itachi's brief). */
const ROLE_MARK = { 'Nuke':'bomb', 'Bait/Spam':'hook', 'Boost':'arrow-up', 'Debuff':'arrow-down' };
function roleBadgeHtml(role){
  const m = ROLE_MARK[role];
  return `<span class="type-badge">${m ? mark(m) + ' ' : ''}${role}</span>`;
}

// One-glance 1-2 word verdict combining role + bulk into a single archetype tag.
function archetypeLabel(role, bulkLabel){
  if(bulkLabel === 'Fragile' && role === 'Nuke') return 'Glass Cannon';
  if(bulkLabel === 'Fragile') return 'Fragile Attacker';
  if((bulkLabel === 'Tanky' || bulkLabel === 'Bulky') && role === 'Nuke') return 'Wallbreaker';
  if((bulkLabel === 'Tanky' || bulkLabel === 'Bulky') && role === 'Bait/Spam') return 'Stone Wall';
  if(role === 'Bait/Spam') return 'Spammer';
  if(role === 'Boost') return 'Set-Up';
  if(role === 'Debuff') return 'Debuffer';
  if(role === 'High Energy') return 'Fast Charger';
  return 'All-Rounder';
}

function moveRole(move){
  const arch = (move && move.archetype) || '';
  const a = arch.toLowerCase();
  if(a.includes('nuke')) return 'Nuke';
  if(a.includes('spam') || a.includes('bait')) return 'Bait/Spam';
  if(a.includes('boost')) return 'Boost';
  if(a.includes('debuff')) return 'Debuff';
  if(a.includes('high energy')) return 'High Energy';
  // fallback heuristic if a move has no archetype tag: cheap = spam-ish, pricey = nuke-ish
  if(move && move.energy){
    if(move.energy <= 35) return 'Bait/Spam';
    if(move.energy >= 55) return 'Nuke';
  }
  return 'Balanced';
}

// Bulk = def x hp from base stats. Buckets are rough, PvP-community-style thresholds.
// Standard type chart: attacker -> {defenderType: multiplier}. Only non-1x entries stored.


function weaknessesFor(defTypes){
  const types = Object.keys(TYPE_CHART);
  const out = [];
  types.forEach(atk=>{
    let mult = 1;
    defTypes.forEach(dt=>{
      const chart = TYPE_CHART[atk];
      if(chart && chart[dt] !== undefined) mult *= chart[dt];
    });
    if(mult >= 2) out.push({type:atk, mult});
  });
  return out.sort((a,b)=>b.mult-a.mult);
}

// PvP IV strategy is counterintuitive and league-dependent: Attack IV counts
// more toward CP than Defense/HP (CP formula weights it without a square root),
// so in a CP-capped league, a LOWER Attack IV lets you power up further before
// hitting the cap — more total bulk than a "perfect" 15/15/15 at the same CP.
// Master League has no CP cap at all, so that trade-off disappears entirely —
// there, maximizing every IV is correct, full stop.
// Real per-half-level CPM table, levels 1-51 (matches PvPoke's verified array,
// which itself matches Niantic's own values — cross-checked Jul 12 '26).
const CPM_TABLE = [0.094,0.13513743,0.16639787,0.19265091,0.21573247,0.23657266,0.25572005,0.27353038,0.29024988,0.30605738,0.3210876,0.33544503,0.34921268,0.36245775,0.37523559,0.38759241,0.39956728,0.41119355,0.42250001,0.43292641,0.44310755,0.45305995,0.46279839,0.47233608,0.48168495,0.49085581,0.49985844,0.50870176,0.51739395,0.52594251,0.53435433,0.54263576,0.55079269,0.5588306,0.56675452,0.57456915,0.58227891,0.58988791,0.59740001,0.60482366,0.61215729,0.61940411,0.62656713,0.63364918,0.64065295,0.64758096,0.65443563,0.66121926,0.667934,0.6745819,0.68116492,0.68768491,0.69414365,0.70054289,0.70688421,0.7131691,0.71939909,0.72557562,0.7317,0.73474101,0.73776948,0.74078557,0.74378943,0.74678121,0.74976104,0.75272911,0.75568551,0.75863037,0.76156384,0.76448607,0.76739717,0.77029727,0.7731865,0.77606495,0.77893275,0.78179006,0.78463697,0.78747358,0.79030001,0.79280395,0.79530001,0.79780392,0.8003,0.80280389,0.8053,0.80780386,0.81029999,0.81280383,0.81529999,0.81780381,0.82029998,0.82280378,0.82529998,0.82780375,0.83029997,0.83280375,0.83530003,0.83780376,0.84030002,0.84280373,0.84530002];
function cpmForLevel(level){
  const idx = Math.round((level-1)*2);
  return CPM_TABLE[Math.max(0, Math.min(CPM_TABLE.length-1, idx))];
}
function cpAtStats(atk, def, hp, cpm){
  return Math.floor(atk*Math.sqrt(def*hp)*cpm*cpm/10);
}
// CP is monotonically increasing in level and in each IV independently, so
// the absolute floor/ceiling for a species is always at the two extremes —
// no search needed, just evaluate both corners directly.
// ---- IV SOLVER (v30 — rewritten) --------------------------------------------
//
// ⚠ WHAT WAS WRONG: the old solver DEMANDED a level as input. Pokémon GO never
// shows you your Pokémon's level, so the founder was guessing — scrolling the
// dropdown until something stuck. Worse, it then said "Pinned exactly ✅" when
// it had found exactly one spread AT THE GUESSED LEVEL, while 20+ other valid
// (level, IV) answers existed at other levels. It claimed certainty it had not
// earned. His Typhlosion came back 14/13/15 when he knows it's a low-Attack mon.
//
// NOW: level is an OUTPUT, not an input. We solve for level and IVs together
// from what the player can actually READ OFF THE SCREEN:
//   • CP            (required)
//   • HP            (required — prunes hardest, and it's right there)
//   • appraisal ★    (optional — bounds the IV TOTAL)
//   • red stat bars (optional — a red bar in GO means that IV is 15)
// And if several answers survive, we SHOW THEM ALL instead of picking one and
// pretending. "Pinned exactly" is now only said when it is literally true.

// Appraisal star tier -> total IV range (out of 45). Straight from the game.
const APPRAISAL_TIERS = {
  '0': [0, 22],   // no stars
  '1': [23, 29],
  '2': [30, 36],
  '3': [37, 44],
  '4': [45, 45]   // hundo
};

function solveIVs(baseStats, CP, HP, opt){
  opt = opt || {};
  const bA = baseStats.atk||1, bD = baseStats.def||0, bH = baseStats.hp||0;
  const [tlo, thi] = (opt.stars && APPRAISAL_TIERS[opt.stars]) || [0, 45];
  const lockLevel = opt.level ? Number(opt.level) : null;
  const out = [];
  for(let li=0; li<CPM_TABLE.length; li++){
    const lvl = 1 + li*0.5;
    if(lockLevel && lvl !== lockLevel) continue;
    const c = CPM_TABLE[li];
    for(let h=0; h<=15; h++){
      // HP prunes hardest, so test it first — keeps this fast enough to run
      // on every keystroke without a worker.
      if(Math.floor((bH+h)*c) !== HP) continue;
      if(opt.maxHp && h !== 15) continue;
      for(let a=0; a<=15; a++){
        if(opt.maxAtk && a !== 15) continue;
        for(let d=0; d<=15; d++){
          if(opt.maxDef && d !== 15) continue;
          const tot = a+d+h;
          if(tot < tlo || tot > thi) continue;
          if(Math.floor((bA+a)*Math.sqrt((bD+d)*(bH+h))*c*c/10) !== CP) continue;
          out.push({level:lvl, atk:a, def:d, hp:h, total:tot});
        }
      }
    }
  }
  // most-typical-first, so if we must show a list the sane one is on top
  out.sort((x,y)=>{
    const dx=(x.atk-8)**2+(x.def-11)**2+(x.hp-11)**2;
    const dy=(y.atk-8)**2+(y.def-11)**2+(y.hp-11)**2;
    return dx-dy;
  });
  return out;
}

function cpBounds(baseStats){
  const bA = baseStats.atk||1, bD = baseStats.def||0, bH = baseStats.hp||0;
  return {
    minCP: cpAtStats(bA, bD, bH, CPM_TABLE[0]),
    maxCP: cpAtStats(bA+15, bD+15, bH+15, CPM_TABLE[CPM_TABLE.length-1])
  };
}

// ---- #3: rank-1 (max-bulk) IV spread under a league's CP cap -----------------
// The single spread that maximizes stat product (Atk*Def*HP, level-scaled)
// without exceeding the cap. This IS what "rank 1 for bulk" means — verified
// against known GL cores. We present it as MAX BULK UNDER CAP (which it provably
// is), not as "matches website X's rank 1" (which we can't verify here). For an
// uncapped league it's simply 15/15/15. Everything is derived from the same CP
// formula the rest of the app uses — no new data, no guessing.
function bestStatSpreadUnderCap(base, cap, iv){
  let bestCpm = 0, bestLvl = 0, bestCp = 0;
  for(let i = CPM_TABLE.length - 1; i >= 0; i--){
    const c = CPM_TABLE[i];
    const cp = cpAtStats(base.atk + iv.a, base.def + iv.d, base.hp + iv.h, c);
    if(cp <= cap){ bestCpm = c; bestLvl = 1 + i*0.5; bestCp = cp; break; }
  }
  if(!bestCpm) return null;
  const A = (base.atk + iv.a) * bestCpm;
  const D = (base.def + iv.d) * bestCpm;
  const H = Math.floor((base.hp + iv.h) * bestCpm);
  return { lvl: bestLvl, cp: bestCp, prod: A * D * H };
}

function rankOneSpread(baseStats, league){
  const cap = league === 'Great League' ? 1500 : league === 'Ultra League' ? 2500 : null;
  if(!cap){
    return { league, cap:null, best:{a:15,d:15,h:15,lvl:51}, hundoGap:0, uncapped:true };
  }
  let best = null;
  for(let a=0;a<=15;a++) for(let d=0;d<=15;d++) for(let h=0;h<=15;h++){
    const s = bestStatSpreadUnderCap(baseStats, cap, {a,d,h});
    if(s && (!best || s.prod > best.prod)) best = {a,d,h,...s};
  }
  if(!best) return { league, cap, unreachable:true };
  const hundo = bestStatSpreadUnderCap(baseStats, cap, {a:15,d:15,h:15});
  const hundoGap = hundo ? (best.prod - hundo.prod) / best.prod : 0;
  return { league, cap, best, hundo, hundoGap };
}

// ---- SMART LEAGUE SWITCHER -------------------------------------------------
// Founder, Aug 22 2026, after peaking at 1854 with a squad he built blind:
//
//   "when you're inputting a team, and their limits are below a leagues cap
//    (morpeko for example or Altria - ultra league) we should have Bait&Nuke
//    automatically smartly indicate we may be in the wrong league"
//
// He is describing a HARD ceiling, and it is fully derivable. Every species has
// a maximum CP it can ever reach — 15/15/15 at the top level — and if that
// number is below a league's cap, no amount of stardust, XL candy or IV luck
// will ever get it to the cap. It is not a weak pick. It is a pick that cannot
// legally arrive at full size.
//
// MEASURED on his own squad, and he was right twice over:
//   Morpeko (Full Belly)  ceiling 2222  — Ultra's cap is 2500, short by 278
//   Cramorant             ceiling 2450  — short by 50
//   Meowscarada           ceiling 3231  — fits
//   Altaria               ceiling 2293  — his other example, also short
//
// ⚠ THE MATH WAS PROVED AGAINST ANSWERS THE WHOLE PLAYERBASE ALREADY KNOWS
// BEFORE IT WAS POINTED AT ANYTHING NEW: Mewtwo tops out at 4724 and Slaking at
// 5010 — both reproduced exactly. A new instrument does not get to report a
// number until it has been run against one somebody can check.
const LVL_IDX = { 40: 78, 50: 98, 51: 100 };   // CPM_TABLE is half-levels from L1

// ⚠ THE CEILING IS TAKEN AT LEVEL 50, NOT 51, AND THE REASON IS A REAL-WORLD ONE.
// Level 51 needs Best Buddy — and only ONE Pokémon can be your buddy at a time,
// so at most one member of a three-mon squad can ever stand at 51. Quoting a
// squad-wide ceiling at a level two of three cannot hold simultaneously is a
// number that is true of nobody's actual team.
// ⭐ AND IT MAKES THE PROOF AND THE PRODUCT THE SAME NUMBER. Obito caught the
// earlier version asserting Mewtwo 4724 / Slaking 5010 — which verify level 50 —
// while every figure rendered to the founder came from level 51, a path with no
// known answer behind it at all. Two different numbers presented as one proof.
// Now the figures he reads are the figures the playerbase can check.
const CEIL_LVL = 50;
function ceilingCP(baseStats, lvl){
  const cpm = CPM_TABLE[LVL_IDX[lvl || CEIL_LVL]];
  if(!cpm || !baseStats) return null;
  return cpAtStats((baseStats.atk||0)+15, (baseStats.def||0)+15, (baseStats.hp||0)+15, cpm);
}

// The level a perfect one of these sits at when it reaches a league's cap.
// ⭐ THE FACT THE FIRST VERSION HAD AND DID NOT USE. A ceiling under the cap says
// "too small for this league"; this says "too big for it" — Mewtwo reaches 1500
// at about level 13. Both are hard facts, and answering only the first meant the
// switcher could confidently tell him to take a Mewtwo to Great League.
function levelAtCap(baseStats, cap){
  if(!baseStats || !cap) return null;
  const s = bestStatSpreadUnderCap(baseStats, cap, {a:15,d:15,h:15});
  return s ? s.lvl : null;
}

// How low is "too low"? Never a number I picked — the median level at which the
// mons THIS APP RANKS for that league sit when they hit the cap. Same technique
// as the Master median, which survived being attacked for a false positive.
const _capLvlMedian = {};
function capLevelMedian(league, cap){
  if(_capLvlMedian[league] !== undefined) return _capLvlMedian[league];
  let out = null;
  const key = cap === 1500 ? '1500' : cap === 2500 ? '2500' : null;
  if(key && typeof META_SCORES !== 'undefined' && META_SCORES[key]){
    const lv = Object.keys(META_SCORES[key])
      .map(id => (POKEMON.find(p => p.speciesId === id) || {}).baseStats)
      .filter(Boolean).map(bs => levelAtCap(bs, cap)).filter(v => v !== null).sort((a,b)=>a-b);
    if(lv.length >= 20) out = lv[Math.floor(lv.length/2)];
  }
  _capLvlMedian[league] = out;
  return out;
}

// The highest CAPPED league a species can actually be built to the cap of.
// Master is deliberately not "home" for anything — it has no cap to reach, so
// reaching it proves nothing. Saying otherwise would be inventing a threshold.
function homeLeague(baseStats){
  const c = ceilingCP(baseStats);
  if(c === null) return null;
  if(c >= 2500) return 'Ultra League';
  if(c >= 1500) return 'Great League';
  return null;                                  // cannot fill even Great's cap
}

// Does this squad fit the league it is being scored in? Returns only FACTS —
// the ceiling, the cap, the gap — and never a verdict the numbers do not carry.
// ⚠ THIS FUNCTION GAVE CONFIDENTLY WRONG, EXPENSIVE ADVICE AND OBITO CAUGHT IT
// BEFORE IT REACHED HIS PHONE. Old rule: suggest the highest capped league every
// member can FILL. But `home` only means "ceiling >= 1500", which is true of
// nearly every viable Pokémon in the game — so the branch degenerated and **the
// suggestion was set entirely by the weakest member, dragging the strongest down
// with it.** Measured: [Morpeko, Mewtwo] in Ultra rendered *"this squad fills out
// in Great League"* — telling him to take a Mewtwo to a 1500 cap, where it sits
// at about level 13. Reachable today; Analyze unlocks at two Pokémon and every
// squad passes through that state while it is being built.
//
// A ceiling under a cap is evidence. Being OVER a cap is not evidence you belong
// there. So a league is only suggested when every member both FILLS it and is
// not CRUSHED by it, and crushed is measured against that league's own ranked
// pool rather than a number anybody chose.
function homes0(rows){
  if(!rows.length) return null;          // ⚠ [].every() is true — an empty squad
                                         // used to get a confident suggestion.
                                         // A fail-open that answers instead of
                                         // declining is the shape this house
                                         // keeps paying for.
  for(const [lg, cap] of [['Ultra League',2500], ['Great League',1500]]){
    const med = capLevelMedian(lg, cap);
    const ok = rows.every(r => {
      if(r.ceiling === null || r.ceiling < cap) return false;     // cannot fill it
      if(med === null) return true;                               // no pool, no claim
      const lv = r.baseStats ? levelAtCap(r.baseStats, cap) : null;
      return lv === null || lv >= med * 0.55;                     // not crushed by it
    });
    if(ok) return lg;
  }
  return null;
}

function leagueFit(members, league){
  const cap = league === 'Great League' ? 1500 : league === 'Ultra League' ? 2500 : null;
  const med = cap ? capLevelMedian(league, cap) : null;
  const rows = members.map(m => {
    const bs = (m.mon && m.mon.baseStats) || m.baseStats || null;
    const ceiling = bs ? ceilingCP(bs) : null;
    const atCap = (bs && cap) ? levelAtCap(bs, cap) : null;
    return { name: (m.mon && m.mon.speciesName) || m.speciesName,
             ceiling, baseStats: bs, home: bs ? homeLeague(bs) : null, atCap,
             short: (cap && ceiling !== null && ceiling < cap) ? cap - ceiling : 0,
             /* ⭐ THE OTHER DIRECTION, which the first version could not see at
                all: a squad far too BIG for the league it is parked in. He asked
                "am I in the wrong league?", not "am I undersized?" — and a
                Master-tier team sitting in Great was silent. */
             crushed: (atCap !== null && med !== null && atCap < med * 0.55) ? { atCap, med } : null };
  });
  /* ⚠ MASTER LEAGUE HAS NO CAP TO MISS, AND SILENCE THERE IS THE SAME DEFECT.
     A 2,200-CP squad in Master is the worst case in the game and the check above
     cannot see it, because there is no cap to fall short of.
     So the comparison is against MASTER'S OWN META, taken from the ranking table
     this app already ships — never against a number I picked. If the squad's
     best ceiling is under the median ceiling of the mons Master is actually
     played with, that is a fact with a source, and it is reported as one. */
  if(cap === null && typeof META_SCORES !== 'undefined' && META_SCORES['10000']){
    const pool = Object.keys(META_SCORES['10000'])
      .map(id => (POKEMON.find(p => p.speciesId === id) || {}).baseStats)
      .filter(Boolean).map(bs => ceilingCP(bs)).filter(Boolean).sort((a,b)=>a-b);
    if(pool.length >= 20){
      const median = pool[Math.floor(pool.length/2)];
      const mine = rows.map(r => r.ceiling).filter(c => c !== null);
      const best = mine.length ? Math.max(...mine) : null;
      if(best !== null && best < median){
        rows.forEach(r => { if(r.ceiling !== null && r.ceiling < median) r.underMeta = median - r.ceiling; });
        return { cap, rows, shortOnes: [], suggested: homes0(rows), uncapped: true,
                 masterGap: { median, best, poolSize: pool.length,
                              under: rows.filter(r => r.underMeta) } };
      }
    }
  }

  const shortOnes = rows.filter(r => r.short > 0);
  const crushedOnes = rows.filter(r => r.crushed);
  return { cap, rows, shortOnes, crushedOnes, suggested: homes0(rows), uncapped: cap === null };
}

// Max-out cost is a VERIFIED constant: 296 XL candy to go L40->L50 for any
// standard Pokémon (Niantic upgrade table: xlCandyCost summed x upgradesPerLevel
// = 148 x 2 = 296). Confirmed against in-game screens for Azumarill/Sableye/
// Carbink. Shadows cost more; this is the standard figure.
const MAX_XL_CANDY = 296;

function rankOnePanel(mon){
  const league = LEAGUE_SELECT ? LEAGUE_SELECT.value : 'Great League';
  const r = rankOneSpread(mon.baseStats||{}, league);
  if(r.uncapped){
    return `<div class="rank1-panel">
      <div class="rank1-head">${mark('target')} Best spread for ${league}</div>
      <div class="rank1-body">No CP cap here — <b>15/15/15</b> is genuinely best. Max Attack isn't wasted in Master League.</div>
    </div>`;
  }
  if(r.unreachable) return '';
  const b = r.best;
  const pct = (r.hundoGap * 100).toFixed(1);
  let verdict;
  if(r.hundoGap >= 0.03)      verdict = `<b class="r1-strong">Low Attack matters a lot here</b> — a 15/15/15 is <b>${pct}% weaker</b> than this spread under the cap.`;
  else if(r.hundoGap >= 0.008) verdict = `Low Attack gives a small edge (~${pct}% more bulk than a 15/15/15).`;
  else                         verdict = `IVs barely matter for this one — any spread is within ${pct}% of ideal.`;
  return `<div class="rank1-panel">
    <div class="rank1-head">${mark('target')} Best ${league} spread (max bulk under ${r.cap})</div>
    <div class="rank1-spread"><b>${b.a}/${b.d}/${b.h}</b> at level <b>${b.lvl}</b> → CP <b>${b.cp}</b></div>
    <div class="rank1-body">${verdict}</div>
    <div class="rank1-cost">Maxing any standard Pokémon to L50 costs <b>${MAX_XL_CANDY} XL candy</b> (+ stardust). Same for legendaries, capped-league picks, everything.</div>
  </div>`;
}

function ivStrategyTip(){
  const league = LEAGUE_SELECT ? LEAGUE_SELECT.value : 'Great League';
  const cpHint = ` Don't know your exact IVs? Tap <b>I only know my CP</b> above and enter your Pokémon's CP + level instead — it'll estimate the spread for you.`;
  if(league === 'Master League'){
    return `<b style="color:var(--signal)">Master League has no CP cap</b> — here, max IVs (15/15/15) is actually correct. The low-Attack trick below only applies to capped leagues.${cpHint}`;
  }
  return `<b style="color:var(--amber)">Skip the near-perfect IVs for ${league}.</b> A low Attack IV (0–5) with high Defense/HP usually <i>outperforms</i> 15/15/15 — it lets the Pokémon level up further before hitting the CP cap, meaning more real bulk. This does <b>not</b> apply to Master League — see below.${cpHint}`;
}

function bulkProfile(mon, ivs){
  const s = mon.baseStats || {};
  const ivAtk = ivs ? (ivs.atk ?? 15) : 15;
  const ivDef = ivs ? (ivs.def ?? 15) : 15;
  const ivHp = ivs ? (ivs.hp ?? 15) : 15;
  const effAtk = (s.atk||1) + ivAtk;
  const effDef = (s.def||0) + ivDef;
  const effHp = (s.hp||0) + ivHp;
  // Real PvP bulk is CP-cap-relative: high-Attack mons sit at LOWER levels
  // under a cap, so raw Def*HP lies (it called Greninja "Tanky"). At a fixed
  // cap, effective bulk scales with sqrt(Def*HP)/Atk — a 1800 Altaria
  // genuinely out-bulks a 2500 Greninja, and now the math knows it.
  const score = Math.sqrt(effDef * effHp) / effAtk;
  let label = 'Fragile';
  if(score >= 1.30) label = 'Tanky';
  else if(score >= 1.00) label = 'Bulky';
  else if(score >= 0.78) label = 'Moderate';

  // Raw stats don't care about matchups — a mon can look tanky on paper and
  // still fold to a single move if its typing gives it a 4x (or several 2x)
  // weaknesses. Downgrade the label to reflect real survivability, not just stats.
  const defTypes = (mon.types||[]).filter(t=>t && t!=='none');
  const weaknesses = weaknessesFor(defTypes);
  const has4x = weaknesses.some(w=>w.mult>=4);
  const twoXCount = weaknesses.filter(w=>w.mult===2).length;

  const tiers = ['Fragile','Moderate','Bulky','Tanky'];
  let idx = tiers.indexOf(label);
  if(has4x) idx = Math.min(idx, tiers.indexOf('Bulky')); // a 4x weakness means it's never truly "Tanky"
  // (the old 2x-stack knockdown was tuned for the broken raw-stat scale;
  //  with CP-cap-relative bulk it double-punished — retired.)
  label = tiers[idx];

  return {score, label, weaknesses, usedRealIVs: !!ivs};
}

function renderSuggestions(matches){
  if(!matches.length){ SUGG.classList.remove('show'); return; }
  SUGG.innerHTML = matches.map((m,i)=>
    `<div class="sugg-item${i===0?' active':''}" data-id="${m.ref.speciesId}">
       <span class="sugg-name">${spriteImg(m.ref, 24, 'sprite-sugg')}${m.ref.speciesName}</span>
       <span class="sugg-dex">#${String(m.ref.dex).padStart(4,'0')}</span>
     </div>`
  ).join('');
  SUGG.classList.add('show');
  [...SUGG.querySelectorAll('.sugg-item')].forEach(el=>{
    el.addEventListener('click', ()=> selectPokemon(el.dataset.id));
  });
}

let cupFilterActive = false;

function search(query){
  const q = query.trim().toLowerCase();
  const quickBar = document.getElementById('quickAddBar');
  // keep the command deck alive during auto-erase, stray input events,
  // or prefix-typing of the same mon; hide only for genuinely new queries
  const selName = window.__bnLastQuickMon ? String(window.__bnLastQuickMon.speciesName||'').toLowerCase() : null;
  const keepBar = selName !== null && (q === '' || selName.startsWith(q));
  if(quickBar && !keepBar) quickBar.classList.remove('show');

  if(!q){ SUGG.classList.remove('show'); return; }

  const pool = cupFilterActive
    ? searchIndex.filter(e => (e.ref.types||[]).some(t => CUPS[selectedCupIndex].types.includes((t||'').toLowerCase())))
    : searchIndex;

  // Rank matches: names STARTING with the query come first, then matches at a
  // word boundary (e.g. "Mr. Mime" for "mim"), then anywhere-in-name matches.
  // Ties break by match position, then shorter name. So "gre" → Greninja
  // before Kyogre, every time.
  let direct = pool
    .map(e => {
      const idx = e.lower.indexOf(q);
      if(idx === -1) return null;
      let rank = 2;
      if(idx === 0) rank = 0;
      else if(/[\s(\-.]/.test(e.lower[idx-1])) rank = 1;
      return {...e, rank, idx};
    })
    .filter(Boolean)
    .sort((a,b)=> a.rank - b.rank || a.idx - b.idx || a.lower.length - b.lower.length)
    .slice(0,8);

  // 2) fuzzy fallback for typos if few/no direct matches
  if(direct.length < 5){
    const fuzzy = pool
      .map(e => ({...e, dist: levenshtein(q, e.lower.slice(0, q.length+2))}))
      .filter(e => e.dist <= Math.max(1, Math.floor(q.length*0.34)))
      .sort((a,b)=>a.dist-b.dist)
      .slice(0, 8 - direct.length);
    const seen = new Set(direct.map(d=>d.ref.speciesId));
    fuzzy.forEach(f => { if(!seen.has(f.ref.speciesId)){ direct.push(f); seen.add(f.ref.speciesId);} });
  }

  renderSuggestions(direct.slice(0,8));
}

const SCAN_MESSAGES = [
  'Cross-referencing movepool…',
  'Checking damage and energy…',
  'Checking archetype tags…',
  'Compiling cycle combos…'
];
const TAUNT_MESSAGES = [
  'Relax. Still faster than the game itself.',
  'Big query. Very demanding of you.',
  "Look at you, back again. We noticed.",
  'Patience, trainer — greatness loads.',
  "Fine, we'll pretend this took effort."
];

let searchCount = 0;
let lastSearchAt = 0;

function nudgeResultIntoView(){
  const r = RESULT.getBoundingClientRect();
  if(r.top < 0 || r.top > window.innerHeight * 0.55){
    RESULT.scrollIntoView({behavior:smooth(), block:'start'});
  }
}

function selectPokemon(speciesId){
  const mon = POKEMON.find(p => p.speciesId === speciesId);
  if(!mon) return;
  SUGG.classList.remove('show');
  SEARCH.value = mon.speciesName;
  rerollSearchPlaceholder();

  const now = Date.now();
  const idleGap = now - lastSearchAt;
  searchCount++;
  lastSearchAt = now;

  const dueForShow = (searchCount % 4 === 0) || (idleGap > 20000);

  if(!dueForShow){
    renderResult(mon);
    nudgeResultIntoView();
    return;
  }

  const useTaunt = idleGap > 20000 || Math.random() < 0.3;
  const msg = useTaunt
    ? TAUNT_MESSAGES[Math.floor(Math.random()*TAUNT_MESSAGES.length)]
    : SCAN_MESSAGES[Math.floor(Math.random()*SCAN_MESSAGES.length)];

  RESULT.classList.remove('compact-ivs');
  RESULT.classList.add('show');
  resultGen++;   // U3 S3: the scan line is a newer result too
  RESULT.innerHTML = `<div class="scan-loading"><span class="scan-dot"></span>${msg}</div>`;
  const quickBar = document.getElementById('quickAddBar');
  if(quickBar) quickBar.classList.remove('show');

  setTimeout(()=>{ renderResult(mon); nudgeResultIntoView(); }, 220 + Math.random()*120);
}

function pickDefaultLoadout(mon, fastList, chargedList){
  if(!chargedList.length) return {fast: fastList[0], bait: null, nuke: null};

  // STAB: 1.2x when the move's type matches the mon — the single biggest
  // reason a "weaker on paper" move can be the real pick.
  const stab = m => (mon.types||[]).map(t=>(t||'').toLowerCase()).includes((m.type||'').toLowerCase()) ? 1.2 : 1;

  // Real buff value, in "effective free power" terms. A guaranteed -1 to the
  // opponent's defense makes THIS and every future hit land harder; a self-atk
  // buff compounds your whole cycle. We now read the ACTUAL magnitude + chance
  // from Niantic data instead of guessing from an archetype string. Scaled by
  // activation chance, so Muddy Water (30%) is valued at ~a third of a
  // guaranteed version — honest, not binary.
  const buffValue = m => {
    const b = m.buff;
    if(!b || !b.effects) return 0;
    let v = 0;
    for(const e of b.effects){
      // opponent debuff and self buff are both "good for you"; ~8 eff-power per stage
      const mag = Math.abs(e.stages) * 8;
      v += mag;
    }
    return v * (b.chance || 0);
  };

  const arch = m => {
    const a = (m.archetype||'').toLowerCase();
    if(a.includes('self-debuff')) return 0.9;
    if(a.includes('boost'))       return 1.1;
    if(a.includes('debuff'))      return 1.05;
    return 1;
  };

  // NUKE — effective power (STAB + archetype), nudged by damage-per-energy AND
  // real buff value, so Nature's Madness (80/50, guaranteed -1 foe def) can beat
  // a bigger raw nuke it used to lose to.
  const nukeScore = c => {
    const eff = c.power * stab(c) * arch(c);
    const dpe = eff / Math.max(1, c.energy || 1);
    return eff + dpe * 12 + buffValue(c);
  };
  const nukeSorted = [...chargedList].sort((a,b)=>nukeScore(b)-nukeScore(a));
  const nuke = nukeSorted[0];

  // BAIT — cheap energy still leads, but STAB, real buff value, damage-per-energy,
  // and type coverage vs the nuke all break ties. A cheap move that ALSO shaves
  // the opponent (Acid Spray: 45e, guaranteed -2 def) is an elite bait even if
  // its damage is low — exactly the founder's thesis, now scored on real data.
  const baitScore = c => {
    const eff = c.power * stab(c);
    const dpe = eff / Math.max(1, c.energy || 1);
    let s = -1.6 * (c.energy || 99);
    if(stab(c) > 1) s += 6;
    s += buffValue(c) * 1.3;          // buffs matter MORE on a bait — it fires often
    s += dpe * 10;
    if((c.type||'') !== (nuke.type||'')) s += 5;
    return s;
  };
  const bait = chargedList
    .filter(c => c.moveId !== nuke.moveId)
    .sort((a,b)=>baitScore(b)-baitScore(a))[0] || null;

  // FAST — STAB-adjusted cycle DPS against the actual chosen kit, plus a
  // mild energy-per-second bonus so chargers aren't undervalued.
  let bestFast = fastList[0], bestScore = -1;
  fastList.forEach(f=>{
    [nuke, bait].filter(Boolean).forEach(c=>{
      const s = cycleStats(f, c);
      const dmg = s.casts * f.power * stab(f) + c.power * stab(c) * arch(c);
      const dps = s.totalTimeS > 0 ? dmg / s.totalTimeS : 0;
      const eps = (f.energyGain||0) / Math.max(0.5, (f.cooldown||500)/1000);
      const score = dps + eps * 0.35;
      if(score > bestScore){ bestScore = score; bestFast = f; }
    });
  });

  // Confidence signal: how clear is the top nuke over the runner-up? A real
  // margin, not a vibe — so voiceMoveset can say "high read" only when earned.
  let conf = 'high';
  if(nukeSorted.length >= 2){
    const s1 = nukeScore(nukeSorted[0]), s2 = nukeScore(nukeSorted[1]);
    conf = (s1 > 0 && (s1 - s2) / s1 < 0.12) ? 'leaning' : 'high';   // <12% apart = close call
  }
  return {fast: bestFast, bait, nuke, conf};
}

function buildLoadoutEntry(mon, fast, bait, nuke, ivs){
  const nukeStats = cycleStats(fast, nuke);
  const baitStats = bait ? cycleStats(fast, bait) : null;
  const bulk = bulkProfile(mon, ivs);
  return {
    speciesId: mon.speciesId, speciesName: mon.speciesName, types: mon.types,
    baseStats: mon.baseStats, ivs: ivs || null,
    fast, charged: nuke, bait,
    /* granted by the form, not chosen — so it is not a parameter of this
       function the way fast/bait/nuke are. It is read off the mon. */
    bonus: bonusMovesOf(mon),
    cycleDps: nukeStats.cycleDps, casts: nukeStats.casts,
    totalDamage: nukeStats.totalDamage, totalTimeS: nukeStats.totalTimeS,
    castsBait: baitStats ? baitStats.casts : null,
    dpsBait: baitStats ? baitStats.cycleDps : null,
    role: moveRole(nuke), bulk
  };
}

function getSelectedLoadout(mon, fastList, chargedList){
  const fastSel = document.getElementById('fastSelect');
  const baitSel = document.getElementById('baitSelect');
  const nukeSel = document.getElementById('nukeSelect');
  const fast = MOVES[fastSel.value] || fastList[0];
  const nuke = MOVES[nukeSel.value] || chargedList[0];
  const bait = baitSel.value ? (MOVES[baitSel.value] || null) : null;

  let ivs = null;
  const ivDefEl = document.getElementById('ivDef');
  const ivHpEl = document.getElementById('ivHp');
  const ivAtkEl = document.getElementById('ivAtk');
  if(ivDefEl && ivHpEl){
    ivs = {
      def: Math.max(0, Math.min(15, Number(ivDefEl.value) || 0)),
      hp: Math.max(0, Math.min(15, Number(ivHpEl.value) || 0)),
      atk: ivAtkEl ? Math.max(0, Math.min(15, Number(ivAtkEl.value) || 0)) : 15
    };
  }

  return buildLoadoutEntry(mon, fast, (bait && bait.moveId!==nuke.moveId) ? bait : null, nuke, ivs);
}

// ---- Worst nightmares ---------------------------------------------------
// A true nightmare isn't just "hits you super-effectively" — it's a threat
// that hits you hard AND shrugs off your best reply. Sylveon isn't scary to
// Umbreon only because fairy beats dark; it's that Umbreon's dark bounces
// off her too. Score = their best hit on you ÷ your best hit on them,
// weighted by how meta-viable their stats are.
// ---- THREAT ENGINE (v25) --------------------------------------------------
// This used to be a TYPE-MATCHUP engine: it asked "who resists me and hits me
// super-effectively?" and hard-gated on a 1.7x type multiplier. That gate made
// one whole class of threat structurally invisible — a GRINDER beats you with
// bulk and damage-per-energy WITHOUT any type advantage, so it was filtered out
// before scoring ever ran.
//
// Now it's a THREAT engine. Three real inputs, all derived from actual move data:
//   • SHIELD PRESSURE — fast-move energy-per-second ÷ cheapest charged move.
//     How fast can they force a shield decision? (Fast cooldowns are REAL in
//     this dataset; charged cooldowns are a 500ms placeholder — never divide by
//     those, DPE only. That's why pressure is measured off the fast move.)
//   • DPE — damage per energy of their nuke, STAB-adjusted.
//   • BULK EDGE — do they simply outlast you under this league's CP cap?
//
// Tiers are KINDS of threat, not ranks:
//   1 HARD COUNTER — type advantage + real shield pressure. Forces shields
//                    early, then closes. (Greninja, Furret w/ cheap bait.)
//   2 GRINDER      — outlasts you and converts it. Type advantage irrelevant.
//   3 COINCIDENTAL — super-effective on paper, but no engine behind it.
//                    Beatable if you shield correctly.
function defMult(atkType, defTypes){
  let m = 1;
  const row = TYPE_CHART[atkType];
  if(!row) return 1;
  defTypes.forEach(t=>{ if(row[t] !== undefined) m *= row[t]; });
  return m;
}
const PRESSURE_REF = 0.160;  // ~median charges/sec across the real roster,
                             // recomputed v37 under the turn-parity model below
function nmEps(fast){ return (fast.energyGain||0) / Math.max(0.5,(fast.cooldown||500)/1000); }
function nmTurns(fast){ return Math.max(1, Math.round((fast.cooldown||500)/500)); }
function nmDpe(c, stabTypes){
  const s = stabTypes.includes((c.type||'').toLowerCase()) ? 1.2 : 1;
  return (c.power*s)/Math.max(1, c.energy||1);
}
// TURN PARITY — "the Rouge rule" (v37). Her catch, in one line: a 1-turn fast
// move and a 4-turn fast move with identical energy-per-second are NOT the
// same weapon. Bug Bite (1T, 3e) and Splash (4T, 12e) are both 6 e/s, and the
// old continuous math (energy ÷ cheapest) scored them identically. Two real
// mechanics say otherwise:
//   • QUANTIZED energy — you only bank energy when a fast move FINISHES.
//     Reaching a 40e move takes Bug Bite 14 turns but Splash 16.
//   • COMMITMENT — mid-move you cannot throw a charged attack. An n-turn
//     move costs on average (n-1)/2 turns of alignment every time you want
//     to act. A 1-turn move is a scalpel; a 4-turn move is a promise.
// So ttc is now the REAL turn-quantized time to the cheapest charged move,
// and idx is charges/sec against the recalibrated roster median.
function nmPressure(lo, chargedList){
  const f = lo.fast;
  const turns = nmTurns(f);
  const gain = Math.max(1, f.energyGain||0);
  const E = nmEps(f);
  const cheapest = Math.min(...chargedList.map(c=>c.energy||99));
  const uses = Math.ceil(cheapest / gain);
  const ttcTurns = uses * turns + (turns - 1) / 2;
  const ttc = ttcTurns * 0.5;   // seconds — quantized, commitment-adjusted
  return { idx: (1/Math.max(0.1,ttc))/PRESSURE_REF, eps:E, cheapest, ttc, turns };
}

function findNightmares(mon, limit){
  const myTypes = (mon.types||[]).filter(t=>t && t!=='none').map(t=>t.toLowerCase());
  if(!myTypes.length) return [];

  const lgSel = document.getElementById('leagueSelect');
  const lg = lgSel ? lgSel.value : 'Great League';
  const CAP = lg === 'Great League' ? 1500 : lg === 'Ultra League' ? 2500 : null;
  const MAX_CPM = 0.8453;
  function cappedProduct(bs){
    const A=(bs.atk||1)+15, D=(bs.def||0)+15, H=(bs.hp||0)+15;
    let cpm = MAX_CPM;
    if(CAP){ cpm = Math.min(MAX_CPM, Math.sqrt((CAP*10) / (A*Math.sqrt(D*H)))); }
    return A*D*H*cpm*cpm*cpm/1000;
  }
  const P_REF = CAP === 1500 ? 2600 : CAP === 2500 ? 5200 : 7800;
  // v61: real meta relevance (Rouge's second catch — "who's ACTUALLY running
  // these?"). PvPoke's overall rankings for this exact league. A mon absent
  // from the list is one PvPoke doesn't consider viable here at all.
  const META_KEY = CAP === 1500 ? '1500' : CAP === 2500 ? '2500' : '10000';
  const META = META_SCORES[META_KEY] || null;

  function loadoutOf(m){
    if(NM_LOADOUTS.has(m.speciesId)) return NM_LOADOUTS.get(m.speciesId);
    let res = null;
    const fl = (m.fastMoves||[]).map(id=>MOVES[id]).filter(Boolean);
    const cl = (m.chargedMoves||[]).map(id=>MOVES[id]).filter(Boolean);
    if(fl.length && cl.length){
      try{
        const d = pickDefaultLoadout(m, fl, cl);
        /* the bonus move joins `moves` — the list bestHit() scans for type
           coverage — but NOT `charged`, which is the pickable list. A mega's
           extra move is real damage it can actually throw, so leaving it out
           understated every mega's coverage on every board. */
        const bl = bonusMovesOf(m);
        res = { fast:d.fast, bait:d.bait, nuke:d.nuke, charged:cl, bonus:bl,
                moves:[d.fast,d.bait,d.nuke].concat(bl).filter(Boolean) };
      }catch(e){ res = null; }
    }
    NM_LOADOUTS.set(m.speciesId, res);
    return res;
  }
  function bestHit(moves, attTypes, defTypes){
    let best = 0, via = '', cov = false;
    moves.forEach(mv=>{
      if(!mv || !mv.type) return;
      const t = mv.type.toLowerCase();
      const isStab = attTypes.includes(t);
      const m = defMult(t, defTypes) * (isStab ? 1 : 0.85);
      if(m > best){ best = m; via = t; cov = !isStab; }
    });
    return {best, via, cov};
  }

  const myLo = loadoutOf(mon);
  if(!myLo) return [];
  const myBulk = cappedProduct(mon.baseStats||{});
  const cup = cupFilterActive ? CUPS[selectedCupIndex] : null;
  /* ⚠ TWO DIFFERENT QUESTIONS, DELIBERATELY NOT THE SAME VARIABLE.
     `cup` above answers "am I narrowing search to this cup's types" — opt-in,
     null until he clicks, and that stays exactly as it was.
     `megaCup` answers "which cup is being played" — the one the banner already
     names without a click. Collapsing them would either make mega legality
     require a click he never mentioned using, or make the type filter apply
     when he never asked for it. Both are wrong; they are separate questions. */
  const megaCup = cupContext();
  const scored = [];
  /* the unrated group is NOT part of `scored` and never enters a tier. It is
     attached to the returned array as a property, so every existing consumer
     - findSleepers above all - iterates elements and never sees one. */
  const unrated = [];

  POKEMON.forEach(c=>{
    if(c.speciesId === mon.speciesId) return;
    if(/_shadow$/.test(c.speciesId)) return;
    if(offTheBoards(c, megaCup)) return;   // one definition, asked — see offTheBoards()
    const cTypes = (c.types||[]).filter(t=>t && t!=='none').map(t=>t.toLowerCase());
    if(!cTypes.length) return;
    const bs = c.baseStats || {};
    const statSum = (bs.atk||0)+(bs.def||0)+(bs.hp||0);
    if(statSum < 400) return;
    if(cup && !cTypes.some(t => cup.types.includes(t))) return;

    const cLo = loadoutOf(c);
    if(!cLo) return;

    const their = bestHit(cLo.moves, cTypes, myTypes);
    const mine  = bestHit(myLo.moves, myTypes, cTypes);
    const typeRatio = their.best / Math.max(0.4, mine.best);

    /* ⚠ THE BONUS MOVE COUNTS FOR PRESSURE, AND IT DID NOT UNTIL NOW. The
       board predicted this exact trap when megas were still excluded: "a mega's
       bonus move is sometimes cheaper than both its picks (Skarmory Mega's
       Drill Peck+ is 35e) - so if megas go on the boards, shield pressure must
       count the bonus move or it will understate them. Harmless today only
       because megas are excluded."
       They are not excluded any more. offTheBoards reads cupCtx.megasAllowed,
       and a Mega Edition week ran live from 2026-09-08 with five more encoded
       through December. MEASURED against the shipped bonusMovesOf rather than a
       re-implementation: 61 megas and primals, 13 carry a bonus move, and THREE
       carry one cheaper than every move in their normal pool - skarmory_mega
       (50e vs 35e), falinks_mega (40e vs 35e), raichu_mega_x (40e vs 35e).
       Each of those had its shield pressure understated on a live board.
       ⚠ THE BONUS MOVE IS STILL NOT PICKABLE. `charged` is untouched; only the
       list handed to nmPressure widens. A granted move is real damage the mon
       can throw, which is what pressure measures, and it is not a move anyone
       chooses, which is what `charged` means. */
    const sp       = nmPressure(cLo, cLo.charged.concat(cLo.bonus || []));
    const theirDPE = nmDpe(cLo.nuke, cTypes);
    const bulk     = cappedProduct(bs);
    const bulkW    = 0.5 + bulk / P_REF;
    const bulkEdge = bulk / Math.max(1, myBulk);

    // v60: LEAGUE VIABILITY (Rouge's catch). A Pokemon that must be crushed
    // far below its natural level to fit a CP cap is not a real threat there.
    // Mewtwo CAN be built to 1500 CP, but at cpm 0.47 its stat product is
    // 1503 against Azumarill's 2302 — 35% weaker — and nobody runs it. The
    // engine previously scored only type matchup and bulk-at-cap, so raw
    // legendaries ranked Tier 1 in Great League. viability compares each
    // candidate's capped stat product to the league's meta baseline and
    // damps anything that lands far below it. Uncapped (Master) = no damping.
    // v61: viability now comes from PvPoke's actual rankings instead of my
    // stat-product proxy. Their scores run ~11-96; a score of 80 is a solid
    // meta pick, 70 is fringe, below 60 is rarely seen. Unranked means they
    // don't list it in this league at all -> heavily damped, never Tier 1.
    // The v60 stat-product curve is kept ONLY as a fallback for mons missing
    // from the rankings file (e.g. brand-new releases not yet rated).
    /* ⭐⭐ MASTER MEGAS LEAVE HERE, BEFORE ANY SCORE IS COMPUTED - Marth,
       Sept 9 2026: "show megas in master as a seperate group."

       ⚠ THE INTERCEPT IS ONE STEP EARLIER THAN IT LOOKS LIKE IT SHOULD BE, and
       Itachi is the reason. The obvious place is the tier gate below, but for
       an uncapped league the only viability branch that can fire for a mega is
       the flat 0.20 - the exact shape already measured at 0% visibility. There
       is no value to put in that gate, because the gate has no honest input.
       So a mega in an uncapped league never enters the scoring at all.

       ⚠ IT CARRIES NO TIER, AND THAT IS LOAD-BEARING. findSleepers weights
       every entry by (4 - cand.tier). Handing one of these a placeholder tier
       to make it "just work" with existing consumers would put the invented
       number back one layer downstream, silently, in a feature nobody watching
       the mega board would ever check. It is kept off the array entirely.

       ⚠ AND THE ORDER IS typeRatio, THEN SHIELD PRESSURE, AND NOTHING ELSE.
       Not viability, not threat, not cappedProduct: all three are calibrated
       against a rated baseline that does not exist for a mega here, and using
       one relabelled is the same invented number in a different font, which is
       how two of the three failed attempts were built. typeRatio is a type-
       chart fact about THIS matchup and pressure is measured against a fixed
       kit constant, so neither claims a place in the Master metagame.

       ⚠ GATED ON CAP === null, so Great and Ultra cannot be reached from here.
       There a mega is scaled to the cap like everything else and is ranked
       normally, which was already honest and is untouched. */
    if(CAP === null && isMegaOrPrimal(c)){
      unrated.push({c, offMult: their.best, viaType: their.via, viaCoverage: their.cov,
                    myBest: mine.best, statSum, pressure: sp, dpe: theirDPE,
                    theirFast: cLo.fast, theirBait: cLo.bait, theirNuke: cLo.nuke,
                    typeRatio});
      return;
    }

    let viability = 1;
    if(CAP || META){
      if(META){
        const score = META[c.speciesId];
        if(score === undefined){
          /* ⚠⚠ UNRANKED IS TWO DIFFERENT FACTS WEARING ONE VALUE, and this is
             why the mega fix did nothing until it was measured. Letting megas
             past `offTheBoards` was correct and changed NOTHING on the board:
             every mega then landed here, scored 0.20, and never surfaced.

             For a normal mon, absent from PvPoke's list is a JUDGEMENT — they
             rated the league and did not consider it viable. 0.20 is right.
             For a MEGA it is not a judgement at all. PvPoke does not rank megas
             in these leagues because megas are normally illegal in them; the
             list was never asked the question. Scoring that silence as 0.20 is
             this house's own law broken again — VALUE / ABSENT / REFUSED, and
             an empty answer is not a negative answer.

             So a mega in a cup that allows megas falls through to the v60
             stat-product proxy, which is exactly what the comment above already
             promises the fallback is for ("mons missing from the rankings
             file") — that branch just never fired per-mon, only when the whole
             file was absent. Everything else keeps the flat 0.20 untouched. */
          const megaHere = megaCup && megaCup.megasAllowed && isMegaOrPrimal(c);
          /* ⚠⚠ AND WITH NO CAP THERE IS NO BASIS — WHICH IS NOT THE SAME AS NO
             PENALTY. I first wrote `: 1` here, reasoning that the damping exists
             for mons "crushed below their natural level to fit a cap", so with
             no cap the reason evaporates. That reasoning was wrong in a way I
             could not see from the code: in an uncapped league `viability` is no
             longer measuring crushing at all, it is measuring META RELEVANCE —
             ranked mons get (score-50)/45, and PvPoke's #1 Master pick only just
             reaches 1.0. Handing every unranked mega a flat 1.0 placed all of
             them above the best mon anybody has actually rated. Obito measured
             the result: 40 of 300 Master boards with 7+ of 9 slots taken by
             megas and primals.

             The cap-shaped proxy is only defensible where there IS a cap. With
             no cap there is no instrument, so this makes no claim — and the cup
             data now keeps Master out of mega weeks entirely, which is the
             honest place to say "we cannot measure this" rather than inventing a
             number here and letting a board repeat it confidently. */
          viability = (megaHere && CAP)
            ? Math.min(1, Math.max(0.15, Math.pow((bulk / P_REF) / 0.85, 2.5)))
            : 0.20;                               // PvPoke doesn't rank it here
        } else {
          // 60 -> 0.35, 75 -> 0.66, 85 -> 0.87, 95+ -> 1.00
          viability = Math.min(1, Math.max(0.20, (score - 50) / 45));
        }
      } else if(CAP){
        viability = Math.min(1, Math.max(0.15, Math.pow((bulk / P_REF) / 0.85, 2.5)));
      }
    }

    const threat = typeRatio
                 * (0.55 + 0.45 * Math.min(2.2, sp.idx))
                 * (0.70 + 0.30 * Math.min(2.0, theirDPE / 1.35))
                 * bulkW
                 * viability;

    const hasTypeAdv  = their.best >= 1.7;
    const hasPressure = sp.idx >= 1.0;
    // A grinder outlasts you AND converts it. Type advantage is not REQUIRED —
    // but it can't be IGNORED either (v38): attrition is bulk × damage-ratio,
    // not raw bulk. Lanturn doesn't out-bulk Azumarill on paper, but taking
    // neutral hits while dealing 2× back, it absolutely outlasts her. Raw
    // bulkEdge >= 1.0 made every grinder vs a mega-bulk mon invisible.
    // Validated: Toxapex-vs-Azu stays T2 (the v25 known-good), Lanturn &
    // Rotom-W join it, Skarmory/Lickitung/Umbreon correctly stay out.
    const attrition = bulkEdge * Math.min(2.4, typeRatio);
    const grinds = attrition >= 1.35 && theirDPE >= 1.15 && typeRatio >= 1.10;

    // v61: a hard counter must be something you would actually FACE. With real
    // rankings this means roughly PvPoke score >= 73 for Tier 1 consideration.
    const leagueViable = viability >= 0.50;

    let tier;
    if(hasTypeAdv && hasPressure && leagueViable) tier = 1;
    else if(grinds)               tier = 2;
    else if(hasTypeAdv)           tier = 3;
    else                          return;

    scored.push({c, tier, threat, offMult: their.best, viaType: their.via,
                 viaCoverage: their.cov, myBest: mine.best, statSum,
                 pressure: sp, dpe: theirDPE, bulkEdge,
                 theirFast: cLo.fast, theirBait: cLo.bait, theirNuke: cLo.nuke,
                 score: threat});
  });

  scored.sort((a,b)=> a.tier - b.tier || b.threat - a.threat);

  const out = [], seen = new Set();

  /* ⚠⚠ THE ACTUAL REASON MEGAS NEVER APPEARED — and neither of the two fixes
     before it did a thing, which is the lesson. Letting them past
     `offTheBoards` changed nothing; un-damping their viability changed nothing.
     Both were real defects and neither was THIS one, and only measuring the
     board showed that: 1 mega in 247 entries.

     The board de-duplicates by BASE NAME — "Mewtwo (Mega Y)" collapses to
     "Mewtwo". The base form is ranked by PvPoke and therefore sorts higher, so
     it claims the slot every time and the mega is discarded as a duplicate of
     itself. Only chesnaught_mega survived, because plain Chesnaught happened
     not to make the board at all.

     That rule is RIGHT in ordinary play: Shadow, Armored and Alolan variants of
     one mon would otherwise flood a nine-slot board with the same face. It is
     WRONG in a cup where megas are legal, because there the mega and its base
     are two different combatants — different stats, different typing in several
     cases, and an extra charged move the base does not have. Collapsing them
     hides precisely the thing Marth asked to see.

     ⚠ Narrow on purpose: ONLY a mega, ONLY in a cup that allows megas. Shadow
     and Alolan forms still collapse exactly as before. */
  const megaOK = !!(megaCup && megaCup.megasAllowed);
  const dedupKey = k => (megaOK && isMegaOrPrimal(k.c))
    ? k.c.speciesName                                   // its own combatant here
    : k.c.speciesName.replace(/\s*\(.*\)$/,'');

  if(!limit){
    /* ⭐ v81 — RANK BY DANGER, THEN SPLIT (Marth's pick, Nov 27). The board no longer files counters by HOW they beat
       you; it orders them by HOW MUCH. Every counter is ranked by its threat number (the same product the tiers were
       always sorted by inside themselves); the top five make section 1, the next five section 2, the next five
       section 3. The how survives as a tag on each card, read from `tier`, which is untouched: findSleepers and the
       coach (limit 6 / 9 / 22 / 60) never reach this branch, so their calls do not move.
       ⚠ De-duplicated in DANGER order, so the variant that claims a name is the most dangerous one (Zacian's crowned
       sword, not the hero), where the tier-first order let a weaker Tier 1 cousin claim it. */
    const byDanger = scored.slice().sort((a,b)=> (b.threat || 0) - (a.threat || 0));
    for(const k of byDanger){
      const base = dedupKey(k);
      if(seen.has(base)) continue;
      seen.add(base);
      out.push(k);
      if(out.length >= NM_SECTION_SIZE * 3) break;
    }
  } else if(limit <= 9){
    // DISPLAY MODE (v38): pick the top 3 of EACH tier. The old top-9-overall
    // fill meant a mon with 9+ hard counters showed a Tier-1-only board —
    // grinders and coincidentals existed in the data but never rendered.
    // The board promises three tiers; now it delivers them when they exist.
    /* v80 (Marth, Nov 27, on Kyurem (Black)): "I think we should revise how many poke we include for each section. Maybe do 4-5". The board now shows FIVE per tier: Kingambit is Kyurem (Black)'s #5 hard counter in Master and Ultra and was cut by the old three. The coach's own calls (limit 9) keep three, so its answers do not change shape. */
    /* v81: the board itself left this path (rank by danger, above). Only the coach's and findSleepers' own calls
       (limit 6 or 9) come here now, and they keep three per tier exactly as before. */
    const PER_TIER = 3, TOTAL = PER_TIER * 3;
    const perTier = {1:0, 2:0, 3:0};
    for(const k of scored){
      const base = dedupKey(k);
      if(seen.has(base)) continue;
      if(perTier[k.tier] >= PER_TIER) continue;
      seen.add(base);
      perTier[k.tier]++;
      out.push(k);
      if(out.length >= TOTAL) break;
    }
  } else {
    // DEEP MODE (scorer asks for 60): unchanged — raw threat order matters here.
    for(const k of scored){
      const base = dedupKey(k);
      if(seen.has(base)) continue;
      seen.add(base);
      out.push(k);
      if(out.length >= limit) break;
    }
  }
  /* ⚠ A PROPERTY ON THE ARRAY, NOT AN EXTRA ELEMENT AND NOT A NEW RETURN
     SHAPE. Changing what findNightmares returns would touch every consumer;
     appending these as elements would put them in front of the sleeper scorer,
     which weights by tier and would read undefined. This way they reach the
     renderer and nothing else. */
  unrated.sort((a,b)=> b.typeRatio - a.typeRatio || b.pressure.idx - a.pressure.idx);
  /* ⚠ SIX, AND THE REASON I FIRST GAVE FOR IT WAS FALSE. I said it matched
     the board's own scale of three per tier across three tiers - which comes
     to nine, or to three, and never to six. Obito caught that the number was
     undefended rather than wrong. The honest reason: the tiers above already
     cost nine cards, and this block carries a paragraph of explanation before
     its first card. Six fills two rows at his phone's width and keeps the
     whole aside shorter than the thing it is an aside to, which is the shape
     an unrated group should have next to a rated one. */
  out.unratedMegas = unrated.slice(0, 6);
  return out;
}
const NM_LOADOUTS = new Map();

const NM_MULT = m => m >= 2.4 ? '4×' : m >= 1.7 ? '2×' : m >= 0.9 ? '1×' : m >= 0.45 ? '½×' : '¼×';

const NM_TIERS = {
  1: { name:'Hard Counters', how:'Hard counter', icon:'skull', cls:'t1',
       blurb:'Type advantage <b>plus</b> real shield pressure — cheap bait, fast energy. They force your shields early, then close.',
       why:'Hard counter: type advantage plus real shield pressure (cheap bait, fast energy). They force your shields early, then close.' },
  2: { name:'Grinders', how:'Grinder', icon:'rock', cls:'t2',
       blurb:'They outlast you and convert it. No type advantage needed — slow, and inevitable.',
       why:'Grinder: they outlast you and convert it. No type advantage needed. Slow, and inevitable.' },
  3: { name:'Coincidental', how:'Coincidental', icon:'dice', cls:'t3',
       blurb:'Super-effective on paper, but no engine behind it. Beatable if you shield correctly.',
       why:'Coincidental: super-effective on paper, but no engine behind it. Beatable if you shield correctly.' }
};
/* v81 — the board's three sections are cut by DANGER RANK, five apiece (Marth, Nov 27: "Rank by danger, then split";
   five from v80's "Maybe do 4-5"). The severity colours that once marked a tier now mark the rank band. */
const NM_SECTION_SIZE = 5;
const NM_SECTIONS = [
  { name:'Deadliest',      cls:'t1' },
  { name:'Dangerous',      cls:'t2' },
  { name:'Still a threat', cls:'t3' }
];

// Shared tiered board — one renderer, used by both the main result view and the
// stacked mon-tabs, so the two can never drift apart.
function nightmareBoardHTML(nightmares, monName, hintText){
  /* ⚠ THIS USED TO READ `if(!nightmares || !nightmares.length) return ''` AND
     IT FIRES BEFORE THE UNRATED BLOCK IS REACHED. A board with no ranked
     entries but a non-empty unrated group would have rendered NOTHING - the
     megas vanishing along with the empty board, silently. Obito swept all
     1742 roster mons in Master during a mega week and it does not happen
     today; nothing in the code guaranteed it could not. An obscure mon with
     no real Master counters is not impossible, and a guard that returns
     early on a condition it was written before is exactly the ordering trap
     this house keeps a rule about. */
  const unratedEarly = (nightmares && nightmares.unratedMegas) || [];
  if((!nightmares || !nightmares.length) && !unratedEarly.length) return '';
  let html = `<div class="section-label" style="margin-top:16px;">😱 Worst nightmares — who preys on ${monName}</div>`;
  /* v81 — RANK BY DANGER, THEN SPLIT (Marth's pick, Nov 27): sections are cut from ONE danger order, five at a time.
     Sorted here as well as in findNightmares, so the board keeps its promise whoever hands it a list. The how (Hard
     counter / Grinder / Coincidental) rides on each card as a tag; tap it and it explains itself. */
  const ranked = (nightmares || []).filter(n => NM_TIERS[n.tier]).slice()
    .sort((a,b)=> (b.threat || 0) - (a.threat || 0)).slice(0, NM_SECTION_SIZE * NM_SECTIONS.length);
  if(ranked.length) html += `<div class="nm-board-note">Ranked by danger: type edge, shield pressure, damage, and how strong they are in this league. Each card's tag says <b>how</b> it beats you.</div>`;
  NM_SECTIONS.forEach((sec, si)=>{
    const group = ranked.slice(si * NM_SECTION_SIZE, (si + 1) * NM_SECTION_SIZE);
    if(!group.length) return;
    const first = si * NM_SECTION_SIZE + 1, last = si * NM_SECTION_SIZE + group.length;
    html += `
      <div class="nm-tier nm-sec ${sec.cls}">
        <div class="nm-tier-head"><span class="nm-tier-badge ${sec.cls}">#${first}${last > first ? '–' + last : ''}</span> <b>${sec.name}</b></div>
        <div class="nightmare-row">
          ${group.map((n, gi)=>{ const how = NM_TIERS[n.tier]; return `
            <button class="nightmare-card ${sec.cls}" data-id="${n.c.speciesId}">
              <div class="nm-top"><span class="nm-rank">#${first + gi}</span><span class="nm-how ${how.cls}" title="${how.why}">${mark(how.icon)} ${how.how}</span></div>
              <div class="nm-name">${spriteImg(n.c, 32, 'sprite-nm')}<span class="nm-name-text">${n.c.speciesName}</span></div>
              <div class="nm-types">${(n.c.types||[]).filter(x=>x&&x!=='none').map(x=>typeBadgeHtml(x)).join('')}</div>
              <div class="nm-why">
                hits <b>${NM_MULT(n.offMult)}</b> ${n.viaType}${n.viaCoverage?' <span class="nm-cov">(cov)</span>':''}
                · your reply <b>${NM_MULT(n.myBest)}</b>
              </div>
              <div class="nm-stats">
                <span title="Shield pressure — how fast they force a shield (turn-aware)">${mark('bolt')} ${n.pressure.idx.toFixed(2)}</span>
                <span title="Damage per energy of their nuke">${mark('blast')} ${n.dpe.toFixed(2)}</span>
                <span title="Real seconds to their cheapest move — turn-quantized, because energy only lands when a fast move finishes">${mark('clock')} ${n.pressure.ttc.toFixed(1)}s</span>
              </div>
              <div class="nm-kit">${n.theirFast.name} <span class="nm-turns" title="Fast-move length — a 1-turn move is a scalpel, a 4-turn move is a commitment">(${n.pressure.turns}T)</span>${n.theirBait?` › ${n.theirBait.name}`:''} › ${n.theirNuke.name}${
                /* ⚠ THE 4TH MOVE BELONGS HERE TOO. Rendered at 390px, a mega
                   and its base sat side by side on the same board showing the
                   IDENTICAL kit line — same moves, same numbers — because both
                   read only fast/bait/nuke. The numbers really are the same
                   (pressure and DPE are move-derived, and a mega learns the same
                   moves), so the one honest difference on that card was the two
                   words "(Mega)" in the name. The extra move is the thing that
                   is actually different about it, and the picker already shows
                   it; a board that hides it makes a real threat look like a
                   duplicate row. */
                (bonusMovesOf(n.c).map(m => ` <span class="nm-bonus" title="Mega Evolution bonus — granted, not chosen">+ ${m.name}</span>`).join(''))
              }</div>
            </button>`; }).join('')}
        </div>
      </div>`;
  });
  /* ⭐ THE UNRATED GROUP - Marth, Sept 9 2026: "show megas in master as a
     seperate group." It renders only when findNightmares put something there,
     which happens only in an uncapped league during a week that allows megas.

     ⚠ NO TIER WORD, NO SEVERITY COLOUR, NO POSITION NUMBERS. The three tiers
     above are red, amber and dim and badged by rank, and reusing any of that
     here would rebuild rank-by-colour after going to the trouble of removing
     rank-by-score. The heading states the absence in plain words, because the
     checking belongs on the surface a reader actually looks at.

     ⚠ AND IT SAYS WHAT THE ORDER IS, so the order cannot be mistaken for a
     verdict. These are sorted by how hard they hit YOUR mon and how fast they
     charge - facts about this one matchup - not by any claim about where a
     mega stands in Master League, which nobody has measured. */
  const unrated = (nightmares && nightmares.unratedMegas) || [];
  if(unrated.length){
    html += `
      <div class="nm-unrated">
        <div class="nm-unrated-head">${mark('ring')} Megas in Master — <b>no rating exists</b></div>
        <div class="nm-unrated-blurb">
          Mega Edition week runs in Master League too, but Master has no CP cap and
          nobody publishes mega rankings for it — so this app will not invent a score
          for them. These are <b>not ranked against the tiers above</b> and are
          <b>not ordered by strength</b>: they are sorted by how hard they hit this
          Pokémon and how quickly they charge, which is all that can honestly be said.
        </div>
        <div class="nightmare-row">
          ${unrated.map(n=>`
            <button class="nightmare-card nm-unrated-card" data-nm="${n.c.speciesId}">
              <div class="nm-name">${spriteImg(n.c, 32, 'sprite-nm')}<span class="nm-name-text">${n.c.speciesName}</span></div>
              <div class="nm-types">${(n.c.types||[]).filter(x=>x&&x!=='none').map(x=>typeBadgeHtml(x)).join('')}</div>
              <div class="nm-why">Hits ${n.offMult.toFixed(2)}× with ${n.viaType}</div>
              <div class="nm-kit">${n.theirFast.name} <span class="nm-turns">(${n.pressure.turns}T)</span>${n.theirBait?` › ${n.theirBait.name}`:''} › ${n.theirNuke.name}${
                (bonusMovesOf(n.c).map(m => ` <span class="nm-bonus" title="Mega Evolution bonus — granted, not chosen">+ ${m.name}</span>`).join(''))
              }</div>
            </button>`).join('')}
        </div>
      </div>`;
  }

  html += `<div class="nm-hint">${hintText}</div>`;
  return html;
}

// ---- Mon tabs: overlay "browser tabs" for Worst Nightmares drill-down -----
// Clicking a nightmare used to call selectPokemon() and blow away whatever
// squad you were mid-build on, with no way back. This stacks a lightweight
// overlay instead — same underlying data/scoring helpers as the main view,
// just a plainer read-mostly card — so the main squad builder underneath
// never gets touched. Tabs stack card-deck style; minimizing (←) keeps a
// tab alive and restorable, closing (×) removes it for good.
window.__bnTabs = [];        // visible stack, top = last item
window.__bnMinimizedTabs = []; // minimized, restorable
let __bnTabSeq = 0;

// v43: the tab system holds EXACTLY ONE lock reference no matter how many
// tabs are stacked. The old code acquired per-open and released once-on-empty,
// which under the v39 refcount left the count > 0 forever after multi-tab use
// — a frozen, unscrollable page with nothing on screen. The founder found it.
window.__bnTabsLockHeld = false;
function tabsLockSync(){
  const need = window.__bnTabs.length > 0;
  if(need && !window.__bnTabsLockHeld){ lockBodyScroll(true); window.__bnTabsLockHeld = true; }
  else if(!need && window.__bnTabsLockHeld){ lockBodyScroll(false); window.__bnTabsLockHeld = false; }
}

function openMonTab(speciesId){
  const mon = POKEMON.find(p => p.speciesId === speciesId);
  if(!mon) return;
  const tabId = 'tab' + (++__bnTabSeq);
  window.__bnTabs.push({ id: tabId, speciesId });
  renderTabStack({ animateInId: tabId });
  tabsLockSync();
}

function closeTab(tabId){
  window.__bnTabs = window.__bnTabs.filter(t => t.id !== tabId);
  window.__bnMinimizedTabs = window.__bnMinimizedTabs.filter(t => t.id !== tabId);
  renderTabStack({});
  tabsLockSync();
}

function minimizeTab(tabId){
  const idx = window.__bnTabs.findIndex(t => t.id === tabId);
  if(idx === -1) return;
  const [tab] = window.__bnTabs.splice(idx, 1);
  window.__bnMinimizedTabs.push(tab);
  renderTabStack({});
  tabsLockSync();
}

function restoreMinimized(){
  const tab = window.__bnMinimizedTabs.pop();
  if(!tab) return;
  window.__bnTabs.push(tab);
  renderTabStack({ animateInId: tab.id });
  tabsLockSync();
}

let __bnScrollY = 0, __bnLockCount = 0;
// v39: reference-counted — the help panel now uses this lock too. If a mon
// tab and the help panel are ever open together, the page stays locked until
// BOTH release; without the count, closing one would unlock under the other.
function lockBodyScroll(on){
  if(on){
    __bnLockCount++;
    if(__bnLockCount > 1) return;
    __bnScrollY = window.scrollY;
    document.body.style.top = (-__bnScrollY) + 'px';
    document.body.classList.add('tabs-open');
  } else {
    __bnLockCount = Math.max(0, __bnLockCount - 1);
    if(__bnLockCount > 0) return;
    document.body.classList.remove('tabs-open');
    document.body.style.top = '';
    window.scrollTo(0, __bnScrollY);
  }
}

// v43: SELF-HEALING WATCHDOG. If the body is ever locked while NOTHING that
// should hold the lock is actually open (no tabs, no help panel), force-release.
// Runs on tab-return and window focus — the exact moments the founder hit the
// frozen page. Defense in depth: even if a future leak slips past review, the
// page heals itself instead of demanding a refresh that eats your squad.
function healBodyLock(){
  const tabsOpen = window.__bnTabs && window.__bnTabs.length > 0;
  const helpOpen = !!document.querySelector('#helpPanel.show');
  const dexOpen = !!document.querySelector('#secretDex.show');
  if(!tabsOpen && !helpOpen && !dexOpen && document.body.classList.contains('tabs-open')){
    __bnLockCount = 0;
    window.__bnTabsLockHeld = false;
    document.body.classList.remove('tabs-open');
    document.body.style.top = '';
    window.scrollTo(0, __bnScrollY);
  }
}
window.addEventListener('focus', healBodyLock);
document.addEventListener('visibilitychange', ()=>{ if(!document.hidden) healBodyLock(); });

// Press-and-hold (150ms) or hover-then-click confirms back/close — guards
// against an accidental tap nuking a tab you meant to keep.
// Tab controls. NOTE (bug, v27 → fixed v28): this used to gate the action
// behind `holding` — a flag that only flipped true after a 150ms press. A
// normal tap is FASTER than that, so a normal tap did nothing at all. Worse,
// any finger jitter fired pointercancel and killed even a deliberate hold. I
// built a guard against accidental taps that guarded against intentional ones.
//
// Now: `click` fires the action — reliable, native, and it's what iOS actually
// wants for a button. The press-and-hold glow is kept purely as feedback, not
// as a gate on anything.
function wireHoldConfirm(el, action){
  let holdTimer = null;
  const glowOn  = ()=> el.classList.add('bn-illum');
  const glowOff = ()=> { clearTimeout(holdTimer); el.classList.remove('bn-illum'); };

  el.addEventListener('mouseenter', glowOn);
  el.addEventListener('mouseleave', glowOff);
  el.addEventListener('pointerdown', (e)=>{
    e.stopPropagation();
    holdTimer = setTimeout(glowOn, 150);
  });
  el.addEventListener('pointerup', glowOff);
  el.addEventListener('pointercancel', glowOff);

  // The action itself. Tap, hold, click — all of them work.
  el.addEventListener('click', (e)=>{
    e.stopPropagation();
    e.preventDefault();
    glowOff();
    action();
  });
}

function renderTabContentHTML(mon, tabId, depth){
  const fastList = (mon.fastMoves||[]).map(id => MOVES[id]).filter(Boolean);
  const chargedList = (mon.chargedMoves||[]).map(id => MOVES[id]).filter(Boolean);
  if(!fastList.length || !chargedList.length){
    return `<div class="empty-state">No complete moveset data found for ${mon.speciesName}.</div>`;
  }
  const def = pickDefaultLoadout(mon, fastList, chargedList);
  // v51: THE TAB REROLL, dead. If this mon is in YOUR squad, the tab shows
  // YOUR kit — fast, bait, nuke, exactly as you set them — not the auto-pick.
  // Founder's report verbatim: "redundant + annoying to manually re-change."
  const squadEntry = squad.find(s => s.speciesId === mon.speciesId);
  const loadout = squadEntry || buildLoadoutEntry(mon, def.fast, def.bait, def.nuke);
  const nightmares = findNightmares(mon);
  const typeBadges = (mon.types||[]).filter(t=>t && t!=='none').map(t=>typeBadgeHtml(t)).join('');
  const archetype = archetypeLabel(loadout.role, loadout.bulk.label);
  const canAdd = squad.length < 3 && !squad.some(s => s.speciesId === mon.speciesId);

  return `
    <div class="mon-tab-head">
      <button class="mon-tab-back" id="${tabId}_back" aria-label="Minimize tab">←</button>
      <div class="mon-tab-title">${mon.speciesName}</div>
      <button class="mon-tab-close" id="${tabId}_close" aria-label="Close tab">×</button>
    </div>
    <div class="mon-tab-body">
      <div class="mon-tags">${typeBadges}${roleBadgeHtml(loadout.role)}${bulkBadgeHtml(loadout.bulk, loadout.role)}</div>
      <div class="mon-tab-archetype">${archetype}</div>
      <div class="mon-tab-loadout">
        ${loadout.bait ? `${loadout.castsBait} taps with <b>${loadout.fast.name}</b> charges <b>${loadout.bait.name}</b> (bait)<br>` : ''}
        ${loadout.casts} taps with <b>${loadout.fast.name}</b> charges <b>${loadout.charged.name}</b> (nuke)<br>
        Dmg/sec: ${loadout.cycleDps.toFixed(2)}
      </div>
      <button class="mon-tab-add" id="${tabId}_add" ${canAdd ? '' : 'disabled'}>${squad.some(s=>s.speciesId===mon.speciesId) ? '✓ In squad' : (squad.length>=3 ? 'Squad full' : '+ Add to squad')}</button>
      ${(function(){
        // v52: MEGA variants — if this mon has megas in the roster, offer
        // them right here; if this IS a mega, offer the way back to base.
        const isMega = /_mega|_primal/.test(mon.speciesId);
        const baseId = mon.speciesId.replace(/_mega.*$|_primal$/, '');
        const kin = isMega
          ? POKEMON.filter(p => p.speciesId === baseId)
          : POKEMON.filter(p => p.speciesId.startsWith(mon.speciesId + '_mega') || p.speciesId === mon.speciesId + '_primal');
        if(!kin.length) return '';
        const chips = kin.map(p => {
          const label = isMega ? ('↩ ' + p.speciesName) : (mark('bolt') + ' ' + (p.speciesName.match(/\(([^)]+)\)/) ? p.speciesName.match(/\(([^)]+)\)/)[1] : 'Mega'));
          return `<button class="mega-chip" data-sid="${p.speciesId}">${label}</button>`;
        }).join('');
        return `<div class="mega-row">${chips}</div>`;
      })()}

      ${nightmareBoardHTML(nightmares, mon.speciesName, 'tap a nightmare to stack another tab — this one stays put')}
    </div>
  `;
}

function renderTabStack(opts){
  let stack = document.getElementById('monTabStack');
  if(!stack){
    stack = document.createElement('div');
    stack.id = 'monTabStack';
    document.body.appendChild(stack);
  }
  const visible = window.__bnTabs;
  // Backdrop: without this, #monTabStack is pointer-events:none and every tap
  // outside a card fell straight through to the app underneath — which, with
  // the body scroll-locked, felt like a total freeze.
  const backdrop = visible.length ? `<div class="mon-tab-backdrop" id="monTabBackdrop"></div>` : '';
  stack.innerHTML = backdrop + visible.map((t, i)=>{
    const mon = POKEMON.find(p => p.speciesId === t.speciesId);
    if(!mon) return '';
    const depth = visible.length - 1 - i; // 0 = top/active
    return `<div class="mon-tab-card" id="${t.id}" data-depth="${depth}" style="--depth:${depth};z-index:${920+i};">
      ${renderTabContentHTML(mon, t.id, depth)}
    </div>`;
  }).join('');

  visible.forEach(t=>{
    const card = document.getElementById(t.id);
    if(!card) return;
    const back = document.getElementById(t.id + '_back');
    const close = document.getElementById(t.id + '_close');
    const add = document.getElementById(t.id + '_add');
    if(back) wireHoldConfirm(back, ()=> minimizeTab(t.id));
    if(close) wireHoldConfirm(close, ()=> closeTab(t.id));
    if(add) add.addEventListener('click', ()=>{
      const mon = POKEMON.find(p => p.speciesId === t.speciesId);
      if(!mon || squad.length >= 3 || squad.some(s=>s.speciesId===mon.speciesId)) return;
      const fastList = (mon.fastMoves||[]).map(id => MOVES[id]).filter(Boolean);
      const chargedList = (mon.chargedMoves||[]).map(id => MOVES[id]).filter(Boolean);
      const def = pickDefaultLoadout(mon, fastList, chargedList);
      squad.push(buildLoadoutEntry(mon, def.fast, def.bait, def.nuke));
      renderSquad();
      renderTabStack({});
    });
    card.querySelectorAll('.nightmare-card').forEach(el=>{
      el.addEventListener('click', ()=> openMonTab(el.dataset.id));
    });
    card.querySelectorAll('.mega-chip').forEach(el=>{
      el.addEventListener('click', ()=> openMonTab(el.dataset.sid));
    });
  });

  const bd = document.getElementById('monTabBackdrop');
  if(bd){
    // eat every background gesture; tapping the dimmed area minimizes the
    // top tab (standard modal behavior, and a safe way out if anything sticks)
    bd.addEventListener('click', ()=>{
      const top = window.__bnTabs[window.__bnTabs.length-1];
      if(top) minimizeTab(top.id);
    });
    bd.addEventListener('touchmove', (e)=> e.preventDefault(), {passive:false});
  }

  if(opts && opts.animateInId){
    const el = document.getElementById(opts.animateInId);
    if(el){
      el.classList.add('tab-drop-in');
      setTimeout(()=> el.classList.remove('tab-drop-in'), 480);
    }
  }
}

// Escape always backs out of the top tab — a guaranteed exit hatch so a stuck
// overlay can never force a progress-destroying refresh again.
document.addEventListener('keydown', (e)=>{
  if(e.key !== 'Escape' || !window.__bnTabs.length) return;
  const top = window.__bnTabs[window.__bnTabs.length-1];
  if(top) minimizeTab(top.id);
});

// Small restore pill for minimized tabs, bottom-right, only shows when there's
// something to restore.
function renderMinimizedPill(){
  let pill = document.getElementById('minimizedTabsPill');
  const n = window.__bnMinimizedTabs.length;
  if(!n){ if(pill) pill.remove(); return; }
  if(!pill){
    pill = document.createElement('button');
    pill.id = 'minimizedTabsPill';
    document.body.appendChild(pill);
    pill.addEventListener('click', restoreMinimized);
  }
  // v43: name WHO is minimized. Shows the tab you'd get back (restore pops
  // the most recent), with a +N for the rest behind it.
  const last = window.__bnMinimizedTabs[n-1];
  const lastMon = last && POKEMON.find(p=>p.speciesId===last.speciesId);
  const who = lastMon ? lastMon.speciesName : 'tab';
  pill.innerHTML = mark('hook') + ' ' + escName(n === 1 ? who : `${who} +${n-1}`);   /* U2: a drawn hook, so HTML, so the name is escaped */
  pill.title = window.__bnMinimizedTabs.map(t=>{const m=POKEMON.find(p=>p.speciesId===t.speciesId);return m?m.speciesName:t.speciesId;}).join(', ');
}
const __origRenderTabStack = renderTabStack;
renderTabStack = function(opts){ __origRenderTabStack(opts); renderMinimizedPill(); };

// v47: SPRITES — faces for the mons. PokeAPI's sprite CDN, keyed by dex.
// Rules: lazy-loaded, pixel-crisp, and GRACEFUL — if offline or missing
// (rare forms), the img removes itself and the text stands alone. No broken
// icons, ever. Sprites are decoration, not load-bearing.
function monDex(x){
  if(!x) return 0;
  if(x.dex) return x.dex;
  const p = POKEMON.find(p => p.speciesId === x.speciesId);
  return p ? (p.dex || 0) : 0;
}
/* ⭐ v81 — A FORM IS ITS OWN PICTURE (the Nov 24 play audit: "Hisuian Goodra shows the wrong picture"). Every form
   shares its base species' dex number, and every sprite path below keyed off the dex or off the name with its
   "(...)" cut away, so all 74 regional entries drew their BASE form: Hisuian Goodra as Kalos Goodra, Alolan Raichu
   as Kanto Raichu. A confident, valid picture of a different Pokémon, the mega bug's twin. Kyurem (Black) on his
   own Nov 27 board drew plain Kyurem the same way.
   ONE RULE, NOT A LIST OF FIXES: a form maps to Pokémon Showdown's own slug, `base-form`. Regional suffixes become
   Showdown's region words (alolan → alola, galarian → galar, hisuian → hisui, paldean → paldea), the Paldean Tauros
   breeds read `tauros-paldea<breed>`, and every other "Base (Form)" reads toID(base)-toID(form), with Showdown's few
   renames (female → f, crowned sword/shield → crowned, ice/shadow rider → ice/shadow). A DEFAULT form (Altered,
   Incarnate, Plant, Hero ...) IS the base picture, so it keeps the base path.
   Checked against the live source on Nov 28 2026 (HEAD only): 169 form slugs in the roster, 161 animated, 2 static
   only (Origin Dialga and Palkia), 0 missing; all 77 regional and Paldean entries resolve animated. Six GO-only
   looks (five costume Pikachu, Armored Mewtwo) are drawn nowhere else, so they keep their base picture, which is
   the same Pokémon in a costume and not a different one. */
const SPRITE_REGION = { alolan:'alola', galarian:'galar', hisuian:'hisui', paldean:'paldea' };
const SPRITE_FORM_DEFAULT = new Set(['plant','overcast','altered','land','standard','incarnate','ordinary','aria','male','shield','average','50','confined','baile','midday','solo','core','amped','ice','fullbelly','hero','singlestrike','curly','normal']);
const SPRITE_FORM_ALIAS = { female:'f', crownedsword:'crowned', crownedshield:'crowned', icerider:'ice', shadowrider:'shadow' };
const SPRITE_GO_ONLY = /^(pikachu_(5th_anniversary|flying|horizons|kariyushi|shaymin)|mewtwo_armored)/;
const SPRITE_PAREN_NAME = /^(Type \(Null\)|Mime \(Jr\))$/;   // PvPoke writes these two SPECIES with brackets; they are not forms
function spriteFormSlug(x){
  const toID = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
  const id = String((x && x.speciesId) || '').replace(/_shadow$/, '');
  if(!id || SPRITE_GO_ONLY.test(id)) return null;
  let m = id.match(/^(.+?)_(alolan|galarian|hisuian|paldean)(?:_(standard|zen))?$/);
  if(m) return toID(m[1]) + '-' + SPRITE_REGION[m[2]] + (m[3] === 'zen' ? 'zen' : '');
  m = id.match(/^tauros_(combat|blaze|aqua)$/);
  if(m) return 'tauros-paldea' + m[1];
  const name = String((x && x.speciesName) || '').replace(/\s*\(Shadow\)$/, '');
  if(SPRITE_PAREN_NAME.test(name)) return null;
  m = name.match(/^(.*?)\s*\((.+)\)$/);
  if(!m || /Mega|Primal/.test(m[2])) return null;
  const f = toID(m[2].replace(/\s*Forme?$/i, ''));
  if(!f || SPRITE_FORM_DEFAULT.has(f)) return null;
  return toID(m[1]) + '-' + (SPRITE_FORM_ALIAS[f] || f);
}
function spriteImg(x, size, cls){
  const dex = monDex(x);
  if(!dex) return '';
  // v52: ANIMATED sprites (the founder found Smogon and fell in love). Gen 5
  // animated GIFs exist for dex <= 649; try those first, fall back to the
  // static PNG, and if even that fails, vanish gracefully. Same CDN, same
  // offline manners.
  const staticSrc = `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/${dex}.png`;
  // v55: modern mons (dex > 649) get Pokémon Showdown's animated set — the
  // archive PokeAPI never had. Slug from the base species name; any miss
  // (regional forms, outages, offline) falls to the static PNG, then vanishes.
  const nm = String((x && x.speciesName) || '');
  const slug = (SPRITE_PAREN_NAME.test(nm) ? nm : nm.replace(/\s*\(.*\)$/,'')).toLowerCase().replace(/[^a-z0-9]/g,'');   // v81: "Type (Null)" is typenull, not "type"

  /* ⚠ A MEGA WAS SHOWING THE WRONG POKÉMON'S ARTWORK — Shisui's catch, and the
     nastiest kind of wrong because nothing looked broken. Every mega shares its
     base form's dex number (mewtwo_mega_y is dex 150, same as Mewtwo), and the
     animated path keys off dex alone. So a "Mewtwo (Mega Y)" card returned
     HTTP 200 and rendered plain Mewtwo's animation beside the correct label.
     Not a missing image — a confident, valid picture of a different Pokémon.
     It never mattered before because megas could not reach a board at all.

     Showdown does carry the real mega art, under a hyphenated slug. Checked
     against the live source, all 61 megas and primals in the roster: 61 of 61
     resolve. The `onerror` chain below still falls to the static PNG and then
     vanishes, so a future rename degrades instead of breaking. */
  const megaSlug = /_mega|_primal/.test((x && x.speciesId) || '')
    ? x.speciesId.replace(/_mega_([xy])$/, '-mega$1').replace(/_mega$/, '-mega').replace(/_primal$/, '-primal')
    : null;
  const formSlug = megaSlug ? null : spriteFormSlug(x);   // v81: a form draws itself, never its base species
  const animSrc = megaSlug
    ? `https://play.pokemonshowdown.com/sprites/ani/${megaSlug}.gif`
    : formSlug
      ? `https://play.pokemonshowdown.com/sprites/ani/${formSlug}.gif`
    : dex <= 649
      ? `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/versions/generation-v/black-white/animated/${dex}.gif`
      : (slug ? `https://play.pokemonshowdown.com/sprites/ani/${slug}.gif` : staticSrc);
  /* ⚠ AND THE FALLBACK MUST NOT REINTRODUCE THE BUG. The static PNG is also
     keyed by dex, so falling back to it for a mega lands on the base form's
     picture — the exact wrong-Pokémon failure, one step later. A mega therefore
     has NO static fallback: if the real art cannot load it vanishes. Safe in
     which direction matters here, and the answer is not close — an empty space
     tells him nothing, a confident picture of the wrong Pokémon tells him
     something false. */
  /* v81: a FORM falls back to its own static picture (Showdown's gen5 set carries every one of the 169), never to the
     dex PNG, which is its base species: the same rule the megas follow, one step kinder because the form's own still
     picture exists. */
  const fallback = megaSlug ? '' : formSlug ? `https://play.pokemonshowdown.com/sprites/gen5/${formSlug}.png` : staticSrc;
  /* v81 · THE FRAME (refresh piece D: crisp, right form, one size and framing on every card). Two sources draw these
     faces differently: PokeAPI's Black/White set paints a small mon in the middle of a fixed 96px canvas, Showdown's
     animated set crops each one tight. So every face sits in one frame of the size asked for, and a canvas-style
     picture is drawn a third larger inside it (only its empty margin is cut), so a Gen 1 face and a Gen 9 face fill a
     card alike. A failed picture takes its frame with it: no empty ring, no broken icon. */
  const canvas96 = !megaSlug && !formSlug && dex <= 649;
  return `<span class="sprite-frame${canvas96 ? ' sf-canvas' : ''}" style="--sf:${size}px"><img class="sprite ${cls||''}" src="${animSrc}" width="${size}" height="${size}" loading="lazy" alt="" data-static="${fallback}" onerror="if(this.dataset.static&amp;&amp;this.src!==this.dataset.static){this.src=this.dataset.static;this.parentNode.classList.add('sf-canvas');}else{(this.parentNode&amp;&amp;this.parentNode.classList.contains('sprite-frame')?this.parentNode:this).remove();}"></span>`;
}

// v45: THE SQUAD SWITCHER — the founder's ask, verbatim: "once a mon is
// selected, there's no way to select another mon in your squad and see the
// worst nightmares or other stuff." Now there is: tap a squad chip in the
// Command Deck and the full detail view (nightmares, moveset, IVs, rank-1)
// re-renders for that member — restoring the SAVED loadout from your squad,
// not the default kit, because the board should reflect what you built.
function switchToSquadMon(speciesId){
  const entry = squad.find(s => s.speciesId === speciesId);
  const mon = POKEMON.find(p => p.speciesId === speciesId);
  if(!mon) return;
  if(typeof SEARCH !== 'undefined' && SEARCH) SEARCH.value = mon.speciesName;
  renderResult(mon);
  if(entry){
    const fastSel = document.getElementById('fastSelect');
    const baitSel = document.getElementById('baitSelect');
    const nukeSel = document.getElementById('nukeSelect');
    if(fastSel && entry.fast) fastSel.value = entry.fast.moveId;
    if(baitSel) baitSel.value = entry.bait ? entry.bait.moveId : '';
    /* ⚠ TWO SHAPES, ONE NAME — and this line was reading the wrong one since it
       was written. `pickDefaultLoadout` returns {fast, bait, NUKE}; a squad
       entry from `buildLoadoutEntry` returns {fast, bait, CHARGED}. This is a
       squad entry, so `entry.nuke` was always undefined and the guard silently
       skipped the restore. Fast and bait came back; the nuke did not.
       Measured Sept 3 2026: choose Ice Beam on Azumarill, seat it, navigate
       away, come back — the dropdown reads HYDRO_PUMP while the squad still
       holds ICE_BEAM. The board was right and the control lied about it, which
       is the worse half. The comment below says this block exists to stop a
       reroll Marth reported; it fixed two of the three dropdowns. */
    const entryNuke = entry.nuke || entry.charged;
    if(nukeSel && entryNuke) nukeSel.value = entryNuke.moveId;
    [fastSel, baitSel, nukeSel].forEach(s => s && s.dispatchEvent(new Event('change')));
  }
  // v48: squad arrivals get COMPACT mode — the IV classroom collapses to one
  // button ("the jargon", per the founder). And belt-and-suspenders against
  // the reroll he reported: after the dropdown restore settles, the saved
  // entry object is reasserted into the squad so no init-order race can
  // replace an edited kit with the auto-pick.
  RESULT.classList.add('compact-ivs');
  if(entry){
    const i2 = squad.findIndex(s => s.speciesId === speciesId);
    if(i2 > -1 && squad[i2] !== entry){ squad[i2] = entry; renderSquad(); }
  }
  nudgeResultIntoView();
}

function renderResult(mon){
  resultGen++;   // U3 S3: a newer result — a fade already in flight must not wipe it
  const fastList = (mon.fastMoves||[]).map(id => MOVES[id]).filter(Boolean);
  const chargedList = (mon.chargedMoves||[]).map(id => MOVES[id]).filter(Boolean);

  if(!fastList.length || !chargedList.length){
    RESULT.innerHTML = `<div class="empty-state">No complete moveset data found for ${mon.speciesName}.</div>`;
    RESULT.classList.add('show');
    return;
  }

  const fastRows = fastList.map(m=>{
    const s = fastMoveStats(m);
    const maxDps = Math.max(...fastList.map(x=>fastMoveStats(x).dps));
    return {m, s, pct: maxDps? (s.dps/maxDps*100):0};
  }).sort((a,b)=>b.s.dps-a.s.dps);

  const chargedRows = chargedList.map(m=>{
    const s = chargedMoveStats(m);
    return {m, s};
  }).sort((a,b)=>b.s.dpe-a.s.dpe || b.m.power-a.m.power);

  const def = pickDefaultLoadout(mon, fastList, chargedList);
  currentMonBest = buildLoadoutEntry(mon, def.fast, def.bait, def.nuke);
  const nightmares = findNightmares(mon);

  const typeBadges = (mon.types||[]).filter(t=>t && t!=='none')
    .map(t=>typeBadgeHtml(t)).join('');

  const isInSquad = squad.some(s => s.speciesId === mon.speciesId);
  // v62: Elite TM / legacy flagging (PvPoke gamemaster eliteMoves+legacyMoves).
  // The app previously showed a blanket "some moves may need an Elite TM"
  // warning without saying WHICH, so you could spend candy on an unobtainable
  // combo. Options can't hold HTML, so the marker is a plain glyph.
  const monFlags = (typeof MOVE_FLAGS !== 'undefined' && MOVE_FLAGS[mon.speciesId]) || null;
  const moveFlag = mv => {
    if(!monFlags || !mv) return '';
    if((monFlags.l||[]).includes(mv.moveId)) return '  ·  legacy';
    if((monFlags.e||[]).includes(mv.moveId)) return '  ·  Elite TM';
    return '';
  };
  const fastOpts = fastList.map(f=>`<option value="${f.moveId}"${f.moveId===def.fast.moveId?' selected':''}>${f.name}${moveFlag(f)}</option>`).join('');
  // compact buff suffix for <option> text (options can't hold HTML, so plain glyphs)
  const optBuff = c => {
    const b = c.buff;
    if(!b || !b.effects) return '';
    const g = b.effects.map(e=>{
      const ar = e.stages>0 ? '↑'.repeat(Math.min(2,Math.abs(e.stages))) : '↓'.repeat(Math.min(2,Math.abs(e.stages)));
      return `${ar}${e.stat.toUpperCase()}${e.who==='self'?'':'✕'}`;
    }).join('');
    return `  ·  ${g}${b.chance<1?` (${Math.round(b.chance*100)}%)`:''}`;
  };
  const nukeOpts = chargedList.map(c=>`<option value="${c.moveId}"${c.moveId===def.nuke.moveId?' selected':''}>${c.name}${moveFlag(c)}${optBuff(c)}</option>`).join('');
  const baitOpts = `<option value="">None — single charged move</option>` + chargedList.map(c=>`<option value="${c.moveId}"${def.bait && c.moveId===def.bait.moveId?' selected':''}>${c.name}${moveFlag(c)}${optBuff(c)}</option>`).join('');

  const researchTables = `
    <div id="researchTables" style="${isInSquad ? 'display:none;' : ''}">
    <div class="section-label">Fast moves — damage &amp; energy</div>
    <table>
      <thead><tr><th>Move</th><th class="num" title="Base damage before type matchups">Power</th><th class="num" title="How many turns the move takes to finish - shorter = more flexible (the Rouge rule)">Turns</th><th class="num" title="Damage dealt per second of real battle time">Dmg/sec</th><th class="num" title="Energy banked per second - fuels your charged moves">Energy/sec</th><th class="bar-cell"></th></tr></thead>
      <tbody>
        ${fastRows.map(r=>`
          <tr>
            <td>${r.m.name}</td>
            <td class="num">${r.m.power}</td>
            <td class="num">${r.s.turns}</td>
            <td class="num">${r.s.dps.toFixed(2)}</td>
            <td class="num amber">${r.s.eps.toFixed(2)}</td>
            <td class="bar-cell"><div class="bar-track"><div class="bar-fill" style="width:${r.pct}%"></div></div></td>
          </tr>`).join('')}
      </tbody>
    </table>

    <div class="section-label">Charged moves — payload</div>
    <table>
      <thead><tr><th>Move</th><th class="num" title="Base damage before type matchups">Power</th><th class="num" title="Energy cost to fire this move">Energy</th><th class="num" title="Damage per energy spent - the efficiency currency of PvP. Higher = more damage from the same taps">Dmg/Energy (DPE)</th></tr></thead>
      <tbody>
        ${chargedRows.map(r=>`
          <tr>
            <td>${r.m.name}</td>
            <td class="num">${r.m.power}</td>
            <td class="num">${r.m.energy}</td>
            <td class="num">${r.s.dpe.toFixed(2)}</td>
          </tr>`).join('')}
      </tbody>
    </table>
    </div>
  `;

  const monCupWarn = cupEligibilityWarning(mon.types);

  RESULT.innerHTML = `
    <div class="mon-head">
      ${spriteImg(mon, 72, 'sprite-hero')}
      <div>
        <div class="mon-name">${mon.speciesName}</div>
        <div class="mon-tags">${typeBadges}</div>
        ${monCupWarn ? `<div class="cup-warn">${mark('warning')} ${monCupWarn}</div>` : ''}
      </div>
    </div>

    <div class="section-label">Your PvP moveset</div>
    <div class="moveset-picker ms-flash">
      <label>Fast move<select id="fastSelect">${fastOpts}</select></label>
      <label>Bait (cheap, 2nd charged move)<select id="baitSelect">${baitOpts}</select></label>
      <label>Nuke (main charged move)<select id="nukeSelect">${nukeOpts}</select></label>
      ${bonusMovesOf(mon).map(b => `
      <label><span class="bonus-head">Mega bonus <span class="bonus-tag" title="Granted by Mega Evolution — you don't pick this one and you can't TM it off">granted</span></span>
        <div class="bonus-slot" data-move="${b.moveId || ''}">
          <b>${b.name}</b>
          <span class="bonus-num">${b.power} pwr · ${b.energy} e</span>
        </div>
      </label>`).join('')}
    </div>

    <div id="ivZone">
    <div class="section-label">Your actual IVs <em style="font-style:normal;text-transform:none;letter-spacing:0;">(optional — changes real bulk below)</em></div>
    <div class="iv-preset-row">
      <button class="iv-preset-btn" id="ivRealisticBtn">${mark('dice')} Use realistic IVs (8/11/11)</button>
      <button class="iv-preset-btn ghost" id="ivMaxBtn">Reset to 15/15/15</button>
      <button class="iv-preset-btn ghost" id="cpModeToggle">I only know my CP</button>
    </div>
    <div class="iv-picker" id="ivPickerRow">
      <label>Attack IV<input type="number" id="ivAtk" min="0" max="15" value="8"></label>
      <label>Defense IV<input type="number" id="ivDef" min="0" max="15" value="11"></label>
      <label>HP IV<input type="number" id="ivHp" min="0" max="15" value="11"></label>
    </div>
    <div class="iv-picker" id="cpPickerRow" style="display:none;">
      <label>Current CP<input type="number" id="cpInput" min="10" max="9000" placeholder="e.g. 2494"></label>
      <label>HP <span class="opt-tag">both are on your Pokémon's screen</span><input type="number" id="hpInput" min="10" max="500" placeholder="e.g. 148"></label>
    </div>
    <div class="appraisal-row" id="appraisalRow" style="display:none;">
      <div class="appr-title">Appraisal <span class="opt-tag">optional — but this is what makes it exact</span></div>
      <div class="appr-grid">
        <label>Star rating
          <select id="apprStars">
            <option value="">Don't know</option>
            <option value="4">★★★★ (hundo)</option>
            <option value="3">★★★ (81–97%)</option>
            <option value="2">★★ (67–80%)</option>
            <option value="1">★ (51–64%)</option>
            <option value="0">no stars (&lt;50%)</option>
          </select>
        </label>
        <div class="appr-red">
          <span class="appr-red-label">Any bars <b style="color:#e0484d">red</b>? (red = that stat is 15)</span>
          <label class="appr-chk"><input type="checkbox" id="apprMaxAtk"> Attack</label>
          <label class="appr-chk"><input type="checkbox" id="apprMaxDef"> Defense</label>
          <label class="appr-chk"><input type="checkbox" id="apprMaxHp"> HP</label>
        </div>
      </div>
    </div>
    <div class="cp-solve-note" id="cpSolveNote" style="font-size:0.85em;opacity:0.8;margin-top:4px;"></div>
    <div class="iv-tip tip-dismiss" data-tip="ivTip" id="ivTip"></div>
    <div id="rank1Panel"></div>
    </div>
    <button id="ivZoneToggle" class="ivzone-toggle">${mark('target')} Show IV tools &amp; best spread</button>
    <div id="loadoutStats"></div>

    ${nightmareBoardHTML(nightmares, mon.speciesName, 'tap a nightmare to scout it — know thy enemy')}

    ${researchTables}

    <div class="note tip-dismiss" data-tip="pvpNote"><button class="tip-x" aria-label="Dismiss tip">×</button>
      <b>Real PvP builds usually run two charged moves</b> — a cheap "bait" to force a shield, and a bigger "nuke" to close it out. Pick both here; the squad builder uses this exact combo. Your IVs above shift the bulk rating to reflect <i>your</i> actual Pokémon instead of a generic one — lower Attack IV can mean a <i>tankier</i> Pokémon in practice, since it lets you level up further before hitting a league's CP cap. The <b>${mark('target')} Best spread</b> panel above shows the exact rank-1 spread and level for the current league. <b>Heads up:</b> moves marked <b>Elite TM</b> can only be taught with an Elite TM, and <b>legacy</b> moves are no longer obtainable at all. Everything unmarked is available normally. Flags come from PvPoke's move data — still worth a glance in-game before spending candy. Full current roster (${POKEMON.length} Pokémon, ${Object.keys(MOVES).length} moves), synced from PvPoke's data.
    </div>
  `;
  RESULT.classList.add('show');

  RESULT.querySelectorAll('.nightmare-card').forEach(el=>{
    el.addEventListener('click', ()=> openMonTab(el.dataset.id));
  });

  function refreshLoadout(){
    const loadout = getSelectedLoadout(mon, fastList, chargedList);
    currentMonBest = loadout;
    document.getElementById('loadoutStats').innerHTML = renderLoadoutStats(loadout);
    const tipEl = document.getElementById('ivTip');
    if(tipEl) tipEl.innerHTML = '<button class="tip-x" aria-label="Dismiss tip">×</button>' + ivStrategyTip();
    const r1El = document.getElementById('rank1Panel');
    if(r1El) r1El.innerHTML = rankOnePanel(mon);
    applyTipDismissals();
    if(isInSquadNow(mon.speciesId)){
      const idx = squad.findIndex(s => s.speciesId === mon.speciesId);
      if(idx > -1){ squad[idx] = loadout; renderSquad(); }
    }
    renderQuickAddBar(mon);
  }

  document.getElementById('fastSelect').addEventListener('change', refreshLoadout);
  document.getElementById('baitSelect').addEventListener('change', refreshLoadout);
  document.getElementById('nukeSelect').addEventListener('change', refreshLoadout);
  document.getElementById('ivAtk').addEventListener('input', refreshLoadout);
  document.getElementById('ivDef').addEventListener('input', refreshLoadout);
  document.getElementById('ivHp').addEventListener('input', refreshLoadout);
  document.getElementById('ivRealisticBtn').addEventListener('click', ()=>{
    document.getElementById('ivAtk').value = 8;
    document.getElementById('ivDef').value = 11;
    document.getElementById('ivHp').value = 11;
    refreshLoadout();
  });
  document.getElementById('ivMaxBtn').addEventListener('click', ()=>{
    document.getElementById('ivAtk').value = 15;
    document.getElementById('ivDef').value = 15;
    document.getElementById('ivHp').value = 15;
    refreshLoadout();
  });

  function applyCPSolve(){
    const note = document.getElementById('cpSolveNote');
    const cp = Number(document.getElementById('cpInput').value);
    const hp = Number(document.getElementById('hpInput').value);
    const {minCP, maxCP} = cpBounds(mon.baseStats||{});
    const range = `<div class="cp-range-line">Valid CP for ${mon.speciesName}: ${minCP}–${maxCP}</div>`;

    if(!cp){ note.innerHTML = range; return; }
    if(cp < minCP || cp > maxCP){
      note.innerHTML = `${mark('warning')} CP ${cp} is impossible for ${mon.speciesName} at any level or IV spread.` + range;
      return;
    }
    if(!hp){
      note.innerHTML = `<b>Enter HP too</b> — it's right under your Pokémon's name in-game (e.g. "148 / 148 HP").
        CP on its own can't identify a Pokémon: dozens of level+IV combos share the same CP.` + range;
      return;
    }

    const opt = {
      stars:  document.getElementById('apprStars').value || undefined,
      maxAtk: document.getElementById('apprMaxAtk').checked,
      maxDef: document.getElementById('apprMaxDef').checked,
      maxHp:  document.getElementById('apprMaxHp').checked
    };
    const sols = solveIVs(mon.baseStats||{}, cp, hp, opt);

    if(!sols.length){
      note.innerHTML = `${mark('warning')} Nothing matches CP ${cp} with ${hp} HP for ${mon.speciesName}.
        Double-check both numbers${opt.stars!==undefined||opt.maxAtk||opt.maxDef||opt.maxHp ? ', or loosen the appraisal filters' : ''}.` + range;
      return;
    }

    const apply = s => {
      document.getElementById('ivAtk').value = s.atk;
      document.getElementById('ivDef').value = s.def;
      document.getElementById('ivHp').value  = s.hp;
      refreshLoadout();
    };
    apply(sols[0]);

    // ONE answer = we genuinely know. Say so, and only then.
    if(sols.length === 1){
      const s = sols[0];
      note.innerHTML = `✓ <b>Pinned exactly: ${s.atk}/${s.def}/${s.hp}</b> at <b>level ${s.level}</b>
        <span class="cp-sub">(${Math.round(s.total/45*100)}% — only one level + IV spread in the game produces CP ${cp} with ${hp} HP)</span>` + range;
      return;
    }

    // MORE THAN ONE = we do NOT know. Show them all. Never fake certainty.
    const shown = sols.slice(0, 8);
    note.innerHTML = `
      <b>${sols.length} possible answers</b> — CP + HP alone can't separate them, because Pokémon GO
      never tells you your level.
      <b>Set the appraisal below</b> (star rating, and any <span style="color:#e0484d">red</span> bars) and this
      usually collapses to one.
      <div class="cand-list">
        ${shown.map((s,i)=>`
          <button class="cand" data-i="${i}">
            <span class="cand-iv">${s.atk}/${s.def}/${s.hp}</span>
            <span class="cand-lv">lvl ${s.level}</span>
            <span class="cand-pct">${Math.round(s.total/45*100)}%</span>
          </button>`).join('')}
      </div>
      ${sols.length > shown.length ? `<div class="cp-sub">…and ${sols.length - shown.length} more.</div>` : ''}
      <div class="cp-sub">Showing the most typical. Tap one to use it.</div>` + range;

    note.querySelectorAll('.cand').forEach(btn=>{
      btn.addEventListener('click', ()=>{
        note.querySelectorAll('.cand').forEach(b=>b.classList.remove('sel'));
        btn.classList.add('sel');
        apply(shown[Number(btn.dataset.i)]);
      });
    });
  }

  let cpDebounce = null;
  const reSolve = ()=>{ clearTimeout(cpDebounce); cpDebounce = setTimeout(applyCPSolve, 220); };
  ['cpInput','hpInput'].forEach(id=>
    document.getElementById(id).addEventListener('input', reSolve));
  ['apprStars','apprMaxAtk','apprMaxDef','apprMaxHp'].forEach(id=>
    document.getElementById(id).addEventListener('change', applyCPSolve));

  document.getElementById('cpModeToggle').addEventListener('click', function(){
    const ivRow = document.getElementById('ivPickerRow');
    const cpRow = document.getElementById('cpPickerRow');
    const apRow = document.getElementById('appraisalRow');
    const usingCP = cpRow.style.display === 'none';
    ivRow.style.display = usingCP ? 'none' : '';
    cpRow.style.display = usingCP ? '' : 'none';
    apRow.style.display = usingCP ? '' : 'none';
    this.textContent = usingCP ? 'Enter exact IVs instead' : 'I only know my CP';
    document.getElementById('cpSolveNote').innerHTML = '';
  });


  refreshLoadout();
}

function isInSquadNow(speciesId){
  return squad.some(s => s.speciesId === speciesId);
}

function renderLoadoutStats(l){
  const nukeBuff = moveBuffBadge(l.charged);
  const baitBuff = l.bait ? moveBuffBadge(l.bait) : '';
  const nukeLine = `<div class="loadout-line"><b>${l.casts}</b> taps of <span class="fm">${l.fast.name}</span> charges <span class="cm">${l.charged.name}</span> (nuke) — <b class="amber">${l.cycleDps.toFixed(2)}</b> dmg/sec${nukeBuff}</div>`;
  const baitLine = l.bait
    ? `<div class="loadout-line"><b>${l.castsBait}</b> taps of <span class="fm">${l.fast.name}</span> charges <span class="cm">${l.bait.name}</span> (bait) — <b class="amber">${l.dpsBait.toFixed(2)}</b> dmg/sec${baitBuff}</div>`
    : `<div class="loadout-line dim">No bait move selected — running nuke only.</div>`;
  const synergy = renderSynergyLine(l);
  const autoNote = `<div class="loadout-auto">${mark('bolt')} Auto-selected for best PvP value — STAB, energy efficiency, coverage, and guaranteed stat effects all weighed. Change any move above to override.</div>`;
  return `<div class="loadout-stats">${baitLine}${nukeLine}${synergy}${autoNote}</div>`;
}

// ---- #2: energy-synergy read -------------------------------------------------
// Turns the raw energy math into the plain-English "why this kit works" the
// founder described: fast-move energy-per-turn, taps-to-fire the cheapest
// charged move, and a call-out when a move is an elite utility bait (cheap AND
// carries a guaranteed stat swing). Everything here is derived from real move
// data — energyGain, cooldown, energy cost, and the verified buff field.
function renderSynergyLine(l){
  const f = l.fast;
  const eGain = f.energyGain || 0;
  const turns = Math.max(1, Math.round((f.cooldown || 500) / 500));
  const ept = (eGain / turns);                       // energy per turn
  const cheapest = l.bait ? l.bait : l.charged;
  const tapsToFire = Math.ceil((cheapest.energy || 1) / Math.max(1, eGain));
  const secsToFire = (tapsToFire * (f.cooldown || 500) / 1000);

  // Is the bait an "elite utility bait"? cheap (<=50e) AND a guaranteed swing.
  const eliteBait = l.bait && l.bait.buff && l.bait.buff.chance >= 1 && (l.bait.energy || 99) <= 50;

  let verdict;
  if(ept >= 4.0)      verdict = `<b class="syn-good">fast-charging</b> — builds energy quickly`;
  else if(ept >= 3.0) verdict = `steady energy`;
  else                verdict = `<b class="syn-slow">slow to charge</b> — leans on its fast move for damage`;

  const eliteNote = eliteBait
    ? ` <span class="syn-elite">${mark('star')} elite bait: even a shielded ${l.bait.name} still ${buffPhrase(l.bait.buff)}</span>`
    : '';

  return `<div class="loadout-line syn">
    <span class="syn-icon">${mark('bolt')}</span>
    ${f.name} feeds <b>${ept.toFixed(1)}</b> energy/turn (${verdict}).
    First charge in <b>${tapsToFire}</b> taps (~${secsToFire.toFixed(1)}s).${eliteNote}
  </div>`;
}

function buffPhrase(b){
  if(!b || !b.effects || !b.effects.length) return 'applies its effect';
  const e = b.effects[0];
  const dir = e.stages > 0 ? 'raises your' : 'drops the foe\'s';
  const stat = e.stat === 'atk' ? 'Attack' : 'Defense';
  const mag = Math.abs(e.stages) > 1 ? ` by ${Math.abs(e.stages)}` : '';
  return `${dir} ${stat}${mag}`;
}

function renderQuickAddBar(mon){
  const bar = document.getElementById('quickAddBar');
  if(!bar) return;
  window.__bnLastQuickMon = mon;
  const inSquad = squad.some(s => s.speciesId === mon.speciesId);
  const squadFull = squad.length >= 3;
  // v39: the founder's nudge — the moment the THIRD mon lands, the ⚡ button
  // pulses a few times. Fires on the 2→3 transition only (not on every
  // re-render of a full squad), and re-arms when the squad drops below 3,
  // so every freshly-completed squad gets its own nudge.
  const becameFull = squad.length === 3 && (window.__bnPrevSquadLen ?? 0) < 3;
  window.__bnPrevSquadLen = squad.length;
  const btnLabel = inSquad ? '✓ In squad — remove' : (squadFull ? `⇄ Swap in ${mon.speciesName}` : `+ Add ${mon.speciesName} to squad`);

  const mainLeague = document.getElementById('leagueSelect');
  const currentLeague = mainLeague ? mainLeague.value : 'Great League';
  bar.innerHTML = `
    <button class="add-squad-btn${inSquad?' in-squad':''}" id="addSquadBtn">${btnLabel}</button>
    <button class="qa-analyze${becameFull?' qa-nudge':''}" id="qaAnalyzeBtn" title="Analyze squad synergy" aria-label="Analyze squad synergy" ${squad.length < 2 ? 'disabled' : ''}>${mark('bolt')}</button>
    ${squad.length ? `<span class="qa-chip-rail" role="group" aria-label="View a squad member">${squad.map(s =>
      `<button class="qa-mon-chip${s.speciesId === mon.speciesId ? ' current' : ''}" data-sid="${s.speciesId}" title="View ${s.speciesName}">${s.speciesName}</button>`
    ).join('')}</span>` : ''}
    <select class="league-select league-select-mini" id="qaLeagueSelect" aria-label="League">
      ${['Great League','Ultra League','Master League'].map(l=>`<option ${l===currentLeague?'selected':''}>${l}</option>`).join('')}
    </select>
    ${squad.length ? `<button class="qa-clear" id="qaClearBtn" title="Clear squad">Clear squad</button>` : ''}`;
  bar.classList.add('show');

  // v65: THE ROCKET LEAGUE RULE — the next action must be ON SCREEN, not just
  // present. The deck scrolls sideways, so a glowing button can glow off the
  // edge where nobody sees it. After each state change we slide the deck to
  // whatever you should press next: the Add button when a mon is picked, the
  // ⚡ when the squad hits three. Only scrolls if the target is actually out
  // of view, and never fights a scroll you are performing yourself.
  if(becameFull){
    // (Cannot re-trigger the yank: v68 gates yanking on real user gestures.)
    const shellEl = document.querySelector('.search-shell');
    if(shellEl) setTimeout(()=> shellEl.scrollIntoView({behavior:smooth(), block:'start'}), 150);
  }
  requestAnimationFrame(()=>{
    if(bar.__bnUserScrolling) return;
    const target = becameFull
      ? bar.querySelector('#qaAnalyzeBtn')
      : (!inSquad && !squadFull ? bar.querySelector('#addSquadBtn') : null);
    if(!target) return;
    const barBox = bar.getBoundingClientRect();
    const tBox = target.getBoundingClientRect();
    const hiddenLeft  = tBox.left  < barBox.left  + 4;
    const hiddenRight = tBox.right > barBox.right - 4;
    if(!hiddenLeft && !hiddenRight) return;          // already visible, leave it
    const delta = hiddenRight ? (tBox.right - barBox.right + 16)
                              : (tBox.left - barBox.left - 16);
    bar.scrollTo({ left: bar.scrollLeft + delta, behavior:smooth() });
  });

  // Show the chevron only when content ACTUALLY overflows, and retract it once
  // you've reached the right edge — an affordance that lies is worse than none.
  // v65: user intent wins. If you are swiping the deck yourself, the
  // auto-reveal stands down for a moment rather than yanking it away.
  if(!bar.__bnScrollGuard){
    bar.__bnScrollGuard = true;
    const hold = ()=>{
      bar.__bnUserScrolling = true;
      clearTimeout(bar.__bnScrollTimer);
      bar.__bnScrollTimer = setTimeout(()=>{ bar.__bnUserScrolling = false; }, 900);
    };
    bar.addEventListener('touchstart', hold, {passive:true});
    bar.addEventListener('wheel', hold, {passive:true});
    bar.addEventListener('pointerdown', hold, {passive:true});
  }

  const deckWrap = document.getElementById('deckWrap');
  function syncDeckAffordance(){
    if(!deckWrap) return;
    const more = bar.scrollWidth - bar.clientWidth - bar.scrollLeft > 8;
    deckWrap.classList.toggle('has-more', more);
  }
  bar.addEventListener('scroll', syncDeckAffordance, {passive:true});
  window.addEventListener('resize', syncDeckAffordance);
  requestAnimationFrame(syncDeckAffordance);  // after layout settles

  // Desktop wheel -> horizontal scroll. A mouse wheel only scrolls vertically,
  // so without this the deck's off-edge items (⚡ analyze, league) are
  // unreachable with a mouse — which is exactly the bug the founder hit.
  bar.addEventListener('wheel', (e)=>{
    if(bar.scrollWidth <= bar.clientWidth) return;      // nothing to scroll
    if(Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return; // already a horizontal gesture
    e.preventDefault();
    bar.scrollLeft += e.deltaY;
  }, {passive:false});

  // Clear squad, right here in the deck — proxies the bottom Clear button so
  // there's one source of truth for what "clear" actually does.
  const qaClear = document.getElementById('qaClearBtn');
  if(qaClear){
    qaClear.addEventListener('click', ()=>{
      const cb = document.getElementById('clearBtn');
      if(cb) cb.click();
    });
  }

  // keep the two league selectors in lockstep
  document.getElementById('qaLeagueSelect').addEventListener('change', (e)=>{
    if(mainLeague && mainLeague.value !== e.target.value){
      mainLeague.value = e.target.value;
      mainLeague.dispatchEvent(new Event('change', {bubbles:true}));
    }
  });

  const qaA = document.getElementById('qaAnalyzeBtn');
  if(qaA){
    qaA.addEventListener('click', ()=>{
      const ab = document.getElementById('analyzeBtn');
      // Just fire the real button. analyzeSquad() now owns the scroll-to-result
      // for ALL entry points — doing it here too meant two scrollIntoView calls
      // (one to 'start', one to 'center') racing each other.
      if(ab && !ab.disabled) ab.click();
    });
  }
  [...bar.querySelectorAll('.qa-mon-chip')].forEach(chip=>{
    chip.addEventListener('click', ()=> switchToSquadMon(chip.dataset.sid));
  });
  document.getElementById('addSquadBtn').addEventListener('click', ()=>{
    if(!squad.some(s => s.speciesId === mon.speciesId) && squad.length >= 3){
      // v68: full squad = swap flow, right here in the deck. Ask who leaves.
      const btn = document.getElementById('addSquadBtn');
      if(!btn.classList.contains('swap-arm')){
        btn.classList.add('swap-arm');
        btn.__bnOldLabel = btn.textContent;
        btn.textContent = 'Who leaves? Tap their chip →';
        // arm the chips: next chip tap replaces that mon
        [...bar.querySelectorAll('.qa-mon-chip')].forEach(chip=>{
          chip.classList.add('swap-target');
          chip.__bnSwap = (e)=>{
            e.stopPropagation();
            const i = squad.findIndex(x=>x.speciesId===chip.dataset.sid);
            if(i>-1){
              squad.splice(i, 1, currentMonBest);
              renderSquad();
              renderQuickAddBar(mon);
              const rt = document.getElementById('researchTables');
              if(rt) rt.style.display = 'none';
            }
          };
          chip.addEventListener('click', chip.__bnSwap, {capture:true, once:true});
        });
        // disarm on a second press of the main button
        setTimeout(()=>{ btn.addEventListener('click', function disarm(){
          btn.classList.remove('swap-arm');
          btn.textContent = btn.__bnOldLabel;
          [...bar.querySelectorAll('.qa-mon-chip')].forEach(c=>{
            c.classList.remove('swap-target');
            if(c.__bnSwap) c.removeEventListener('click', c.__bnSwap, {capture:true});
          });
        }, {once:true}); }, 0);
      }
      return;
    }
    if(squad.some(s => s.speciesId === mon.speciesId)){
      removeFromSquad(mon.speciesId);
    } else if(squad.length < 3){
      squad.push(currentMonBest);
      renderSquad();
      // iOS only raises the keyboard if focus() happens SYNCHRONOUSLY inside
      // the tap handler — deferring it until after the calm backspace would
      // lose the gesture context and the keyboard would never come up. So we
      // focus first (cursor starts blinking immediately), then let the calm
      // auto-erase play out in front of an already-live caret.
      if(SEARCH) SEARCH.focus();
      backspaceSearch(); // calm auto-erase, like someone unhurried holding backspace
    }
    renderQuickAddBar(mon);
    const rt = document.getElementById('researchTables');
    if(rt) rt.style.display = isInSquadNow(mon.speciesId) ? 'none' : '';
  });

  applyStickyMorph();
}

function backspaceSearch(){
  if(!SEARCH || !SEARCH.value) return;
  SUGG.classList.remove('show');
  const step = ()=>{
    if(!SEARCH.value) return;
    SEARCH.value = SEARCH.value.slice(0, -1);
    setTimeout(step, 36 + Math.random() * 34);
  };
  setTimeout(step, 420); // a breath first, then the unhurried backspacing
}

document.addEventListener('click', (e)=>{
  if(!e.target.closest('.search-shell')) SUGG.classList.remove('show');
});
SEARCH.addEventListener('input', e => {
  const w = e.target.value.trim().toLowerCase();
  if(w === 'pokedex' || w === 'dex'){ e.target.value = ''; SUGG.classList.remove('show'); openSecretDex(); return; }
  search(e.target.value);
});
SEARCH.addEventListener('focus', e => e.target.select());
SEARCH.addEventListener('keydown', e=>{
  if(e.key === 'Enter'){
    const first = SUGG.querySelector('.sugg-item');
    if(first) selectPokemon(first.dataset.id);
  }
});

// ---- Bundled dataset ---------------------------------------------------
// The artifact sandbox only allows fetch() to Anthropic's own API endpoint,
// not arbitrary external domains like raw.githubusercontent.com. So instead
// of fetching PvPoke's gamemaster.json live, this is a full snapshot of it —
// downloaded directly from PvPoke's source and converted to this format.
// 1595 released Pokémon, 333 moves. Not live-updating; re-run the fetch
// script and paste in a fresh copy whenever Niantic changes something.

// Auto-generated from PvPoke's gamemaster.json — full current roster.


// ---- Game data now lives in gamemaster.json (v28) -------------------------
// It used to be ~44,000 lines inlined right here: 74% of the file, byte-identical
// since June 7, re-downloaded on every cache miss and re-uploaded on every deploy
// where we'd changed one CSS colour. It also made this file 48,505 lines, which is
// why editing it was risky and "never brace-walk the HTML" had to be a standing rule.
//
// Now it's fetched once and cached hard by the browser (see _headers). No build
// step — the app is still plain files you drag into Netlify, just more than one.
let POKEMON_DATA = [], MOVES_DATA = {}, TYPE_CHART = {}, META_SCORES = {}, MOVE_FLAGS = {};

/* ⚠⚠ DATA_VERSION — Marth's field test, Sept 4 2026, and it cost him a real
   confusion before it cost anyone an hour.

   He opened the app on his phone after the mega work shipped and reported:
   *"Don't see the 3rd slot tho"* — with a screenshot whose own status line read
   **"Loaded 1740 Pokémon · 347 moves"**. The shipped file is 1742 · 349. His
   phone was serving a week-old `gamemaster.json`, because `_headers` caches it
   `max-age=604800` and the fetch below asked for the same URL every time.

   ⭐ AND HE DIAGNOSED IT WITHOUT KNOWING: *"the updated sprites are a good touch
   tho"* — new sprites and old counts in the same breath. Sprites live in
   `app.js`, which Netlify revalidates; the roster lives in a file cached for a
   week. Two files, two caches, one of them a week behind. His two sentences
   were the measurement.

   The long cache is deliberate and stays — this app promises to work offline
   and a cold fetch of 550KB on mobile data is not free. What changes is that a
   NEW roster gets a NEW URL, so the stale copy is simply never asked for again.

   ⚠ AND THE STAMP IS WRITTEN BY THE SYNC, NOT BY HAND. `refresh_roster.js`
   rewrites this constant whenever it applies a roster. A version somebody has
   to remember to bump is a version that is silently wrong the first busy day —
   which is the same shape as the bug it is fixing. `megatest.js` fails if this
   constant and the roster's own `syncedAt` ever disagree. */
const DATA_VERSION = '2026-11-24';   // written by tests/refresh_roster.js --apply

/* ⚠ THE STATUS LINE WAS CLAIMING SOMETHING IT COULD NOT CHECK. It read
   "Loaded 1740 Pokémon · 347 moves — **full current roster**, synced from
   PvPoke's source" — while serving a file a week old. Marth's exact words:
   *"the version didnt tell me tho idk why"*. It did not tell him because it was
   not reporting a version at all, it was asserting one, and the assertion was
   hard-coded prose that could never be wrong on screen and was wrong in fact.

   Now it says WHEN the roster is from, read off the roster itself, and says so
   out loud when the copy in the browser is older than the app expects — which
   is exactly the state he was in. A date he can compare beats an adjective he
   has to trust. */
let ROSTER_SYNCED_AT = null;
function rosterLine(){
  /* U1 (Oct 2 2026): the help panel read "1,595 Pokémon and 333 moves" while this line printed 1742 / 349 — a typed
     figure goes stale; the panel now reads the same numbers this line does, every time the line is written */
  document.querySelectorAll("[data-count=pokemon]").forEach((e) => { e.textContent = POKEMON.length.toLocaleString(); });
  document.querySelectorAll("[data-count=moves]").forEach((e) => { e.textContent = Object.keys(MOVES).length.toLocaleString(); });
  const n = `Loaded ${POKEMON.length} Pokémon · ${Object.keys(MOVES).length} moves`;
  if(!ROSTER_SYNCED_AT) return `${n} — roster date unknown; this build expects ${DATA_VERSION}.`;
  if(ROSTER_SYNCED_AT !== DATA_VERSION){
    return `${n} — this roster is from ${ROSTER_SYNCED_AT}, but this build ships ${DATA_VERSION}. `
         + `You are seeing a cached copy — hard-refresh to get the current one.`;
  }
  return `${n} — roster synced ${ROSTER_SYNCED_AT} from PvPoke's source.`;
}

async function loadGameData(){
  const res = await fetch('gamemaster.json?v=' + DATA_VERSION);
  if(!res.ok) throw new Error('gamemaster.json failed to load (' + res.status + ')');
  const gm = await res.json();
  POKEMON_DATA = gm.pokemon;
  MOVES_DATA   = gm.moves;
  TYPE_CHART   = gm.typeChart;
  // v61: PvPoke overall rankings, merged into gamemaster.json. Maps
  // speciesId -> meta score (0-100) per CP cap. Absent = PvPoke does not
  // rank it in that league, which is itself the strongest signal.
  META_SCORES  = gm.metaScores || {};
  // v62: speciesId -> {e:[eliteMoveIds], l:[legacyMoveIds]}
  MOVE_FLAGS   = gm.moveFlags || {};
  /* read off the file itself, never assumed — a roster that cannot say when it
     is from reports that, rather than borrowing the build's date and looking
     current. VALUE / ABSENT, not a confident guess. */
  ROSTER_SYNCED_AT = (gm.rosterSource && gm.rosterSource.syncedAt) || null;
}


function loadData(){
  Object.entries(MOVES_DATA).forEach(([id, m]) => { MOVES[id] = {moveId:id, ...m}; });
  POKEMON = POKEMON_DATA;
  searchIndex = POKEMON.map(p => ({name:p.speciesName, lower:p.speciesName.toLowerCase(), ref:p}));

  STATUS.textContent = rosterLine();
  SEARCH.disabled = false;
}
// ---- Guided tour for first-time users ----
(function(){
  const TOUR_STEPS = [
    { selector:'.search-box', title:'Search any Pokémon',
      text:'Type a name — even a misspelled one — and it auto-corrects. This is where everything starts.' },
    { selector:'#cupBanner', title:'Now in GBL',
      text:'Shows whichever cup is live right now in Pokémon GO. Click the cup name to filter search down to only the Pokémon that qualify for it.' },
    { selector:'.squad-slot:not(.filled), .squad-slots', title:'Build your squad',
      text:'Up to 3 Pokémon per team. We\'ve seated a <b>demo squad</b> — Azumarill, Medicham, Skarmory — so you can see everything alive during the tour. It clears itself when the tour ends; your real squad is untouched.' },
    { selector:'#quickAddBar, .search-shell', title:'The Command Deck', act: actGlideDeck,
      text:'Your always-on toolbar — add to squad, ' + mark('bolt') + ' analyze, league picker, and chips for each squadmate. It <b>slides sideways</b> — watch it glide right now. On a phone, swipe it; on desktop, scroll it.',
      act(){ const bar=document.getElementById('quickAddBar'); if(!bar) return;
        setTimeout(()=>bar.scrollTo({left:160,behavior:smooth()}), 350);
        setTimeout(()=>bar.scrollTo({left:0,behavior:smooth()}), 1350); },
      },
    { selector:'#quickAddBar, .search-shell', title: mark('bolt') + ' Analyze synergy', act: actGlideDeck,
      text:'Unlocks at 2+ Pokémon. It reads your squad against <b>this league\'s</b> own power scale — Master League never gets judged by Great League\'s rules.' },
    { selector:'.nightmare-card, #result', title:'Tap any number', act: actTapTipDemo,
      text:'Every stat explains itself — tap <b>' + mark('bolt') + '</b>, <b>' + mark('blast') + '</b>, <b>' + mark('clock') + '</b>, or any table header and a plain-English bubble tells you exactly what it means. No jargon left behind.' },
    { selector:'.squad-slot.filled, .squad-slots', title: mark('refresh') + ' Jump between your mons', act: ()=>actPulse('.squad-slot.filled'),
      text:'Once your squad has members, tap <b>any squad card</b> (or its chip in the Command Deck) to switch the whole view to that Pokémon — <b>your</b> moves, <b>your</b> kit, never rerolled. The IV tools tuck away behind one ' + mark('target') + ' button.' },
    { selector:'.nightmare-card, #result', title:'😱 Worst Nightmares — ranked by danger', act: ()=>actPulse('.nightmare-card'),
      text:'Search a mon and scroll to its threat board: the <b>15 most dangerous</b>, deadliest first, five to a row. Each card\'s tag says <b>how</b> it beats you: <b>' + mark('skull') + ' Hard counter</b> (type advantage + fast shield pressure), <b>' + mark('rock') + ' Grinder</b> (outlasts you, <i>no type advantage needed</i>), or <b>' + mark('dice') + ' Coincidental</b> (looks scary, no engine behind it).' ,
      act(){ const c=document.querySelector('.nightmare-card'); if(!c) return;
        c.classList.remove('tour-pulse'); void c.offsetWidth; c.classList.add('tour-pulse');
        setTimeout(()=>c.classList.remove('tour-pulse'), 2200); },
      },
    { selector:'.nightmare-card, #result', title:'Tap a nightmare — it stacks',
      text:'Opening a threat gives it its own <b>tab over your work</b> — your squad stays exactly where it was. <b>←</b> minimizes, <b>×</b> closes, and <b>Esc</b> always backs you out. No more losing progress to curiosity.' },
    { selector:'#result, .main-content', title:'IVs are optional',
      text:'It starts you on realistic <b>8/11/11</b>, so you can ignore this entirely. Or tap <b>"I only know my CP"</b> and enter CP + level — it reverse-solves your IVs, fixes a wrong level, and catches impossible numbers.' },
    { selector:'#tabTeams', title:'Teams',
      text:'Save your progress here — your built squads live in your own vault, ready whenever you come back.' },
    { selector:'#tabProfile', title:'Profile',
      text:'Themes, membership tier, and privacy info all live here. All five themes are tuned for long sessions — no harsh white, even on the light ones.' },
    { selector:'#helpFab', title:'That\'s the tour',
      text:'This <b>?</b> button keeps the tutorial, the full feature guide, and the FAQ. And somewhere in here, a few things are hidden — <i>an old code from the arcade days still works, and the right word typed in the wrong box opens an archive</i>. That\'s all you get. 🕵️‍♀️' }
  ];

  let stepIndex = 0;
  let curTourEl = null;
  const TRIGGER = document.getElementById('tourTrigger');
  const SPOTLIGHT = document.getElementById('tourSpotlight');
  const CAPTION = document.getElementById('tourCaption');
  // .wrap creates a z-index:1 stacking context that traps these fixed layers
  // beneath the help fab / pinned search shell — adopt them out to <body>
  // so their z-index (899/900/901) actually outranks the app chrome.
  const BLOCKER = document.getElementById('tourBlocker');
  [BLOCKER, SPOTLIGHT, CAPTION].forEach(el => { if(el) document.body.appendChild(el); });

  // Engines disagree on whether getBoundingClientRect returns zoomed or
  // unzoomed coordinates under CSS zoom (Chromium scales, iOS WebKit doesn't).
  // So we measure instead of assume: a 100px fixed probe tells us the truth.
  // v58: With `zoom:1.05` deleted from body, getBoundingClientRect returns
  // identical coordinates on every engine. The spotlight and caption are
  // position:fixed, so target rects need no translation at all — read the
  // rect, subtract the padding, done. The v53-v57 machinery (zoom probe,
  // visualViewport offsets, unzoomed anchor element) existed only to work
  // around the zoom and is gone with it.
  function positionOn(el){
    const r = el.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    const pad = 8;
    SPOTLIGHT.style.top = (r.top - pad) + 'px';
    SPOTLIGHT.style.left = (r.left - pad) + 'px';
    SPOTLIGHT.style.width = (r.width + pad*2) + 'px';
    SPOTLIGHT.style.height = (r.height + pad*2) + 'px';

    const captionTop = r.bottom + 16 < vh - 160 ? r.bottom + 16 : Math.max(16, r.top - 190);
    if(vw < 480){
      CAPTION.style.left = '16px';
      CAPTION.style.width = (vw - 32) + 'px';
      CAPTION.style.maxWidth = (vw - 32) + 'px';
    } else {
      CAPTION.style.width = '';
      CAPTION.style.maxWidth = '';
      let captionLeft = r.left;
      if(captionLeft + 320 > vw - 16) captionLeft = vw - 336;
      if(captionLeft < 16) captionLeft = 16;
      CAPTION.style.left = captionLeft + 'px';
    }
    CAPTION.style.top = captionTop + 'px';
  }

  // v41: ONE settle timer, shared and cancelable. Two real bugs lived here:
  // each renderStep spawned its own anonymous interval, so (1) tapping Next
  // during the ~0.3–1.8s smooth-scroll settle left the OLD step's timer alive
  // to fire later and repaint a stale step over the new one, and (2) the old
  // button stayed live through the glide, so an impatient double-tap silently
  // skipped a step. Canceling the pending settle at the top of every render
  // means: last tap wins, exactly one step per tap, no ghost repaints.
  let __settleT = null;
  function renderStep(){
    const step = TOUR_STEPS[stepIndex];
    const el = document.querySelector(step.selector);
    if(!el){ tourDir < 0 ? prevStep() : nextStep(); return; }
    if(__settleT){ clearInterval(__settleT); __settleT = null; }
    const isFixed = getComputedStyle(el).position === 'fixed';
    if(isFixed){ place(); return; }
    el.scrollIntoView({behavior:smooth(), block:'center'});
    // wait until the smooth scroll actually lands: two stable rect reads in a row
    let lastTop = null, stable = 0, tries = 0;
    __settleT = setInterval(()=>{
      const t = el.getBoundingClientRect().top;
      if(lastTop !== null && Math.abs(t - lastTop) < 1.5) stable++; else stable = 0;
      lastTop = t; tries++;
      if(stable >= 2 || tries > 16){ clearInterval(__settleT); __settleT = null; place(); }
    }, 110);
    function place(){
      curTourEl = el;
      positionOn(el);
      CAPTION.innerHTML = `
        <div class="tour-caption-title">${step.title}</div>
        <div class="tour-caption-text">${step.text}</div>
        <div class="tour-caption-actions">
          <span class="tour-step-count">${stepIndex+1} / ${TOUR_STEPS.length}</span>
          <div class="tour-nav-btns">
            <button class="tour-btn" id="tourSkip">Skip</button>
            <button class="tour-btn" id="tourBack" ${stepIndex === 0 ? 'disabled' : ''}>← Back</button>
            <button class="tour-btn primary" id="tourNext">${stepIndex === TOUR_STEPS.length-1 ? 'Done' : 'Next'}</button>
          </div>
        </div>
      `;
      document.getElementById('tourSkip').addEventListener('click', endTour);
      /*settled*/
      document.getElementById('tourNext').addEventListener('click', nextStep);
      const backBtn = document.getElementById('tourBack');
      if(backBtn && stepIndex > 0) backBtn.addEventListener('click', prevStep);
      // v54: liveliness — steps may carry an act() that performs a little
      // demonstration once the spotlight has settled (deck glide, card pulse).
      if(step.act){ try{ step.act(); }catch(e){} }
    }
  }

  // iOS Safari's collapsing toolbar resizes the viewport mid-tour and any
  // scroll that slips through shifts targets — re-pin the spotlight live.
  let repoT = null;
  function repositionLive(){
    if(!touring || !curTourEl) return;
    clearTimeout(repoT);
    repoT = setTimeout(()=>{ if(touring && curTourEl) positionOn(curTourEl); }, 80);
  }
  window.addEventListener('scroll', repositionLive, {passive:true});
  window.addEventListener('resize', repositionLive);
  if(window.visualViewport) window.visualViewport.addEventListener('resize', repositionLive);

  // Which way the user is travelling. renderStep() skips any step whose target
  // isn't on the page (e.g. #result before a search) — it must skip in the
  // DIRECTION OF TRAVEL, or Back would bounce you forward again and the button
  // would be useless on exactly the steps that need it.
  let tourDir = 1;

  function nextStep(){
    tourDir = 1;
    stepIndex++;
    if(stepIndex >= TOUR_STEPS.length){ endTour(); return; }
    renderStep();
  }

  function prevStep(){
    tourDir = -1;
    if(stepIndex <= 0){ tourDir = 1; renderStep(); return; }  // already at the start
    stepIndex--;
    renderStep();
  }

  // ---- Scroll lock while touring: the tour drives the scrolling, not you.
  // User swipes/wheel/keys get blocked and answered with a rubber-band nudge.
  let touring = false;
  let lastNudge = 0;
  function bounceNudge(){
    const now = Date.now();
    if(now - lastNudge < 350) return;
    lastNudge = now;
    CAPTION.classList.remove('nudge');
    void CAPTION.offsetWidth;
    CAPTION.classList.add('nudge');
  }
  function blockScroll(e){
    if(!touring) return;
    // Block ALL scroll gestures — even ones starting on the caption card.
    // Its buttons work via taps, which don't need touchmove.
    e.preventDefault();
    bounceNudge();
  }
  function blockKeys(e){
    if(!touring) return;
    if(['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' '].includes(e.key)){
      e.preventDefault();
      bounceNudge();
    }
  }
  document.addEventListener('touchmove', blockScroll, {passive:false});
  document.addEventListener('wheel', blockScroll, {passive:false});
  document.addEventListener('keydown', blockKeys);

  // v54: STEAK FOR THE STUDENTS 🥩 — the founder's spec. A tour that points
  // at empty shelves teaches nothing, so if the user has no squad and no
  // result open, we seat a DEMO squad (Azumarill / Medicham / Skarmory — GL
  // royalty) and open Azumarill's page, so every step shows live content:
  // real nightmares, real chips, a real deck. The demo NEVER touches the
  // user's saved squad (persistence is gated off for its whole life) and it
  // vanishes when the tour ends, restoring exactly what was there before.
  // v54 acts: tiny performances after the spotlight settles. Each is safe to
  // fail silently and never mutates state — pure motion, pure pedagogy.
  function actGlideDeck(){
    const bar = document.getElementById('quickAddBar');
    if(!bar || bar.scrollWidth <= bar.clientWidth + 8) return;
    const max = Math.min(160, bar.scrollWidth - bar.clientWidth);
    bar.scrollTo({left: max, behavior:smooth()});
    setTimeout(()=> bar.scrollTo({left: 0, behavior:smooth()}), 750);
  }
  function actPulse(sel){
    const el = document.querySelector(sel);
    if(!el) return;
    el.classList.add('tour-pulse');
    setTimeout(()=> el.classList.remove('tour-pulse'), 1900);
  }
  function actTapTipDemo(){
    const stat = document.querySelector('.nightmare-card .nm-stats [title]') || document.querySelector('.nightmare-card [title]');   // v81: a STAT, as the caption promises (the how tag now comes first)
    if(!stat) return;
    const tip = document.createElement('div');
    tip.className = 'tap-tip';
    tip.textContent = stat.getAttribute('title');
    document.body.appendChild(tip);
    const r = stat.getBoundingClientRect();
    tip.style.maxWidth = Math.min(280, window.innerWidth - 24) + 'px';
    let top = r.top - tip.offsetHeight - 10; if(top < 8) top = r.bottom + 10;
    tip.style.top = (top + window.scrollY) + 'px';
    tip.style.left = Math.max(12, Math.min(r.left, window.innerWidth - tip.offsetWidth - 12)) + 'px';
    setTimeout(()=> tip.remove(), 2600);
  }
  let __demoActive = false, __demoPrevSquad = null, __demoPrevHyd = null;
  function tourDemoOn(){
    if(squad.length || currentMonBest) return;   // user brought their own steak
    try{
      const mk = id => { const m = POKEMON.find(p=>p.speciesId===id); if(!m) return null;
        const fl=m.fastMoves.map(i=>MOVES[i]).filter(Boolean), cl=m.chargedMoves.map(i=>MOVES[i]).filter(Boolean);
        const d=pickDefaultLoadout(m,fl,cl); return buildLoadoutEntry(m,d.fast,d.bait,d.nuke,null); };
      const demo = ['azumarill','medicham','skarmory'].map(mk).filter(Boolean);
      if(demo.length < 3) return;
      __demoPrevSquad = squad; __demoPrevHyd = window.__bnSquadHydrated;
      window.__bnSquadHydrated = false;          // demo must NEVER hit storage
      squad = demo; __demoActive = true;
      renderSquad();
      SEARCH.value = 'Azumarill';
      renderResult(POKEMON.find(p=>p.speciesId==='azumarill'));
    }catch(e){}
  }
  function tourDemoOff(){
    if(!__demoActive) return;
    __demoActive = false;
    squad = __demoPrevSquad || [];
    window.__bnSquadHydrated = __demoPrevHyd;
    renderSquad();                                // restores + persists the ORIGINAL
    if(window.__bnLastQuickMon) renderQuickAddBar(window.__bnLastQuickMon);
  }

  function startTour(){
    stepIndex = 0; tourDir = 1;
    touring = true;
    tourDemoOn();
    document.body.classList.add('touring');
    const blk = document.getElementById('tourBlocker');
    if(blk) blk.classList.add('show');
    SPOTLIGHT.classList.add('show');
    CAPTION.classList.add('show');
    renderStep();
  }

  function endTour(){
    if(__settleT){ clearInterval(__settleT); __settleT = null; }  // no ghost repaint after Done
    tourDemoOff();
    touring = false;
    curTourEl = null;
    document.body.classList.remove('touring');
    const blk = document.getElementById('tourBlocker');
    if(blk) blk.classList.remove('show');
    SPOTLIGHT.classList.remove('show');
    CAPTION.classList.remove('show');
    // Pill disappears once the tour has been used; it stays reachable via the (?) panel.
    TRIGGER.style.display = 'none';
    window.storage?.set('recon-tour-done', '1', false).catch(()=>{});
  }

  // If the tour was already taken on a previous visit, hide the pill from the start.
  // Otherwise: let it be read for ~1.5s, then tuck it into a small badge (the drawn cap).
  window.storage?.get('recon-tour-done', false)
    .then(res => { if(res && res.value === '1') TRIGGER.style.display = 'none'; })
    .catch(()=>{});
  setTimeout(()=>{
    if(TRIGGER.style.display !== 'none' && !TRIGGER.classList.contains('shrunk')){
      TRIGGER.classList.add('shrunk');
      TRIGGER.innerHTML = mark('cap');   /* U2 S2 (Obito): the tucked badge is the drawn cap, not the stock one */
      TRIGGER.setAttribute('aria-label','Take the 30-second tour');
    }
  }, 1500);

  window.__bnStartTour = startTour;

  TRIGGER.addEventListener('click', startTour);
  window.addEventListener('resize', ()=>{
    if(CAPTION.classList.contains('show')){
      const step = TOUR_STEPS[stepIndex];
      const el = document.querySelector(step.selector);
      if(el) positionOn(el);
    }
  });
})();

// ---- Help (?) panel ----
(function(){
  const fab = document.getElementById('helpFab');
  const panel = document.getElementById('helpPanel');
  const tourBtn = document.getElementById('helpTourBtn');
  if(!fab || !panel) return;
  const backdrop = document.getElementById('helpBackdrop');
  function syncBackdrop(){ if(backdrop) backdrop.classList.toggle('show', panel.classList.contains('show')); }
  // v39: lock the page behind the panel. One observer on the `show` class
  // covers EVERY open/close path (fab, outside tap, tour button, future ones)
  // instead of chasing each call site. Same pattern the help-glints use.
  let __helpLocked = false;
  function syncScrollLock(){
    const open = panel.classList.contains('show');
    if(open && !__helpLocked){ lockBodyScroll(true); __helpLocked = true; }
    else if(!open && __helpLocked){ lockBodyScroll(false); __helpLocked = false; }
  }
  new MutationObserver(syncScrollLock).observe(panel, {attributes:true, attributeFilter:['class']});
  // Backup: a swipe that starts on the dimmed backdrop must go nowhere.
  if(backdrop) backdrop.addEventListener('touchmove', e => e.preventDefault(), {passive:false});
  fab.addEventListener('click', (e)=>{
    e.stopPropagation();
    panel.classList.toggle('show');
    syncBackdrop();
  });
  document.addEventListener('click', (e)=>{
    if(panel.classList.contains('show') && !e.target.closest('#helpPanel')){ panel.classList.remove('show'); syncBackdrop(); }
  });
  tourBtn.addEventListener('click', ()=>{
    panel.classList.remove('show');
    syncBackdrop();
    if(window.__bnStartTour) window.__bnStartTour();
  });
})();

// ---- Scroll handoff: brand bar drops in, search bar pins beneath it ----
(function(){
  const brand = document.querySelector('.main-content .brand-wordmark');
  const shell = document.querySelector('.search-shell');
  const bar = document.getElementById('floatBrand');
  if(!brand || !shell || !bar) return;
  let ticking = false;
  let lastY = window.scrollY, lastT = performance.now();
  // v68: the yank must only answer a human flick. Track the last real scroll
  // gesture; programmatic glides (add-to-squad, analyze) have none.
  let lastGesture = 0;
  const noteGesture = ()=>{ lastGesture = performance.now(); };
  window.addEventListener('wheel', noteGesture, {passive:true});
  window.addEventListener('touchmove', noteGesture, {passive:true});
  function update(){
    ticking = false;
    const brandGone = brand.getBoundingClientRect().bottom <= 0;
    // v58: no body zoom anymore, so no scale factor is needed here either.
    const stickyTop = parseFloat(getComputedStyle(shell).top) || 0;
    const stuck = shell.getBoundingClientRect().top <= stickyTop + 2;
    bar.classList.toggle('show', brandGone);
    shell.classList.toggle('stuck', stuck);

    // Fast scroll-down yanks the search box away like a tablecloth trick;
    // any scroll-up (or landing back near the top) snaps it right back.
    const y = window.scrollY, t = performance.now();
    const dy = y - lastY, dt = Math.max(t - lastT, 1);
    const velocity = dy / dt; // px/ms, positive = scrolling down
    if(y <= 4){
      shell.classList.remove('yanked');
    } else if(velocity > 1.15 && dy > 4 && (performance.now() - lastGesture) < 250){
      shell.classList.add('yanked');
    } else if(dy < -3){
      shell.classList.remove('yanked');
    }
    lastY = y; lastT = t;

    const qab = document.getElementById('quickAddBar');
    const si = document.getElementById('search');
    if(qab && window.__bnLastQuickMon && !qab.classList.contains('show')
       && !SUGG.classList.contains('show') && document.activeElement !== si){
      qab.classList.add('show');
      applyStickyMorph();
    }
  }
  window.addEventListener('scroll', ()=>{
    if(!ticking){ ticking = true; requestAnimationFrame(update); }
  }, {passive:true});
  window.addEventListener('resize', update);
  // v68: a tap on the (ghosted) search area un-yanks and focuses — the box
  // wakes up under your finger instead of silently eating the tap.
  shell.addEventListener('pointerdown', ()=>{
    if(shell.classList.contains('yanked')){
      shell.classList.remove('yanked');
      const si = document.getElementById('search');
      if(si) si.focus();
    }
  });
  update();
})();

// ---- Easter eggs: wordmark swivel (rare color flash) + emoji rain ----
(function(){
  const wm = document.querySelector('.main-content .brand-wordmark');
  if(!wm) return;
  const PALETTE = ['#4de8c9','#ff8a3d','#d69a00','#d6217a','#31586e'];
  /* U2: the rain is our own marks — [mark, colour]. The bait side falls in the teals, the nuke side in the fire. */
  const BAIT_RAIN = [['hook','#4de8c9'],['hook','#31586e'],['hook','#7ff0da']];
  const NUKE_RAIN = [['bomb','#ff8a3d'],['blast','#ff8a3d'],['blast','#d6217a'],['bomb','#d69a00']];

  function emojiRain(set){
    const n = 14 + Math.floor(Math.random()*8);
    for(let i = 0; i < n; i++){
      setTimeout(()=>{
        const d = document.createElement('span');
        d.className = 'emoji-drop';
        const [mk, col] = set[Math.floor(Math.random()*set.length)];
        d.innerHTML = mark(mk); d.style.color = col;
        d.style.left = (Math.random()*94 + 2) + 'vw';
        d.style.fontSize = (16 + Math.random()*16) + 'px';
        d.style.setProperty('--spin', (Math.random()*720 - 360) + 'deg');
        d.style.animationDuration = (1.4 + Math.random()) + 's';
        document.body.appendChild(d);
        d.addEventListener('animationend', ()=> d.remove());
      }, i * 36);
    }
  }

  // Tap the 🎣 or 💣 in the logo → themed emoji rain.
  wm.querySelectorAll('.bw-emoji').forEach((em, idx)=>{
    em.style.cursor = 'pointer';
    em.addEventListener('click', (e)=>{
      e.stopPropagation();
      emojiRain(idx === 0 ? BAIT_RAIN : NUKE_RAIN);
    });
  });

  // Tap the wordmark text → it swivels… then baits you with a refresh,
  // just like the OG emblem egg. 1-in-28 you get the real prize instead:
  // a rare color flash, and no bait.
  wm.addEventListener('click', ()=>{
    wm.classList.remove('swivel');
    void wm.offsetWidth;
    wm.classList.add('swivel');

    if(Math.random() < (1/28)){
      const bait = wm.querySelector('.bw-bait');
      const nuke = wm.querySelector('.bw-nuke');
      const shuffled = [...PALETTE].sort(()=> Math.random()-0.5);
      if(bait) bait.style.color = shuffled[0];
      if(nuke) nuke.style.color = shuffled[1];
      setTimeout(()=>{
        if(bait) bait.style.color = shuffled[2];
        if(nuke) nuke.style.color = shuffled[3];
      }, 400);
      setTimeout(()=>{
        if(bait) bait.style.color = '';
        if(nuke) nuke.style.color = '';
      }, 1100);
      return;
    }
    // gotcha. 🎣
    setTimeout(()=> location.reload(), 760);
  });
})();

// ---- 💌 Long-hold the footer → the dedication ----
// ---- Command deck ⚡ Analyze: always beside the mon, enabled when actionable ----
function applyStickyMorph(){
  const qaA = document.getElementById('qaAnalyzeBtn');
  if(qaA) qaA.disabled = squad.length < 2;
}

// ---- Dismissable tip boxes: X hides, choice persists, FAQ keeps the knowledge.
let dismissedTips = new Set();
function applyTipDismissals(){
  document.querySelectorAll('[data-tip]').forEach(el=>{
    el.classList.toggle('tip-hidden', dismissedTips.has(el.dataset.tip));
  });
}
async function saveDismissedTips(){
  try{ await window.storage.set('recon-dismissed-tips', JSON.stringify([...dismissedTips])); }catch(e){}
}
(async function(){
  try{
    const r = await window.storage.get('recon-dismissed-tips');
    if(r && r.value) dismissedTips = new Set(JSON.parse(r.value));
  }catch(e){}
  applyTipDismissals();
})();
document.addEventListener('click', function(e){
  const x = e.target.closest('.tip-x');
  if(!x) return;
  const box = x.closest('[data-tip]');
  if(!box) return;
  dismissedTips.add(box.dataset.tip);
  box.classList.add('tip-hidden');
  saveDismissedTips();
});
(function(){
  const rb = document.getElementById('restoreTipsBtn');
  if(!rb) return;
  rb.addEventListener('click', async function(){
    dismissedTips.clear();
    await saveDismissedTips();
    applyTipDismissals();
    rb.textContent = '✓ Tips restored';
    setTimeout(()=>{ rb.innerHTML = mark('refresh') + ' Restore hidden tips'; }, 1500);
  });
})();

(function(){
  const footer = document.querySelector('.site-footer');
  const overlay = document.getElementById('dedicationOverlay');
  if(!footer || !overlay) return;
  let timer = null;
  let lockTimer = null;
  let sx = 0, sy = 0;
  let holding = false; // true once a press has sat still past 300ms — freezes scroll
  window.__bnLongPress = false;

  function start(e){
    window.__bnLongPress = false;
    clearTimeout(timer);
    clearTimeout(lockTimer);
    holding = false;
    sx = e.clientX; sy = e.clientY;
    // 300ms grace: a quick scroll-through never gets its scroll eaten. Only a
    // press that's still sitting there past 300ms locks the page in place, so
    // it doesn't get scrolled out from under a deliberate long-hold attempt.
    lockTimer = setTimeout(()=>{ holding = true; }, 300);
    timer = setTimeout(()=>{
      window.__bnLongPress = true; // tells the tap-egg to stand down this once
      overlay.classList.add('show');
      if(navigator.vibrate) navigator.vibrate(30);
      setTimeout(()=>{ window.__bnLongPress = false; }, 800); // only shields the release-tap
    }, 1700);
  }
  function cancel(){ clearTimeout(timer); clearTimeout(lockTimer); holding = false; }

  footer.addEventListener('pointerdown', start);
  footer.addEventListener('pointerup', cancel);
  footer.addEventListener('pointercancel', cancel);
  footer.addEventListener('pointerleave', cancel);
  footer.addEventListener('pointermove', (e)=>{
    // absolute drift from press origin — movementY is unreliable on iOS,
    // and thumbs tremble: allow 14px of wobble over the 1.7s hold
    if(Math.hypot(e.clientX - sx, e.clientY - sy) > 14) cancel();
  });
  // Scroll-lock: only preventDefault once `holding` flips true (past 300ms).
  // Before that, native scroll passes through untouched.
  footer.addEventListener('touchmove', (e)=>{ if(holding) e.preventDefault(); }, {passive:false});
  footer.addEventListener('contextmenu', (e)=>{ if(overlay.classList.contains('show')) e.preventDefault(); });

  document.getElementById('dediClose').addEventListener('click', ()=>{
    overlay.classList.remove('show');
  });
  overlay.addEventListener('click', (e)=>{
    if(e.target === overlay) overlay.classList.remove('show');
  });
})();

// ---- Footer logo egg: the honest one. Scroll to the bottom, tap the logo —
// gold shimmer, the radar emblem rings out, golden shapes fall. No bait here.
(function(){
  const fw = document.querySelector('.site-footer .brand-wordmark');
  if(!fw) return;
  const GOLD_RAIN = ['star','star','heart','cup'];   /* U2: our own marks, all in gold */
  fw.addEventListener('click', ()=>{
    if(window.__bnLongPress){ window.__bnLongPress = false; return; } // dedication took this one
    // shimmer sweep
    fw.classList.remove('gold-shimmer');
    void fw.offsetWidth;
    fw.classList.add('gold-shimmer');
    setTimeout(()=> fw.classList.remove('gold-shimmer'), 2400);

    // ring the radar emblem (visible peeking behind the footer)
    const ring = document.getElementById('outerRing');
    const ripple = document.getElementById('pingRipple');
    const emblem = document.getElementById('themeMark');
    if(ring && ripple){
      ring.classList.remove('flex-ping');
      ripple.classList.remove('pinging');
      void ring.offsetWidth;
      ring.classList.add('flex-ping');
      ripple.classList.add('pinging');
    }
    if(emblem){
      emblem.style.color = '#d69a00';
      setTimeout(()=>{ emblem.style.color = ''; }, 1400);
    }

    // golden rain
    const n = 16 + Math.floor(Math.random()*8);
    for(let i = 0; i < n; i++){
      setTimeout(()=>{
        const d = document.createElement('span');
        d.className = 'emoji-drop';
        d.innerHTML = mark(GOLD_RAIN[Math.floor(Math.random()*GOLD_RAIN.length)]); d.style.color = '#d69a00';
        d.style.left = (Math.random()*94 + 2) + 'vw';
        d.style.fontSize = (14 + Math.random()*18) + 'px';
        d.style.setProperty('--spin', (Math.random()*720 - 360) + 'deg');
        d.style.animationDuration = (1.4 + Math.random()) + 's';
        document.body.appendChild(d);
        d.addEventListener('animationend', ()=> d.remove());
      }, i * 34);
    }
  });
})();

// ---- 🎰 JACKPOT: spam the footer logo hard enough and the machine might pay out.
// Mobile: 15 taps in 2.5s. Desktop: 12 in 3s. Hitting the threshold gives a
// CHANCE (not a guarantee) of a jackpot: an auto-generated meta squad graded
// B- to A+, 72–96% (2% roll = 97% CRACKED). Rules: 2 jackpots per theme per
// day (fairy/pink = 3, all 80%+; normal/grey leans budget-normal squads;
// electric/yellow favors stat-boost move users, 70/30 atk/def). Premium
// tiers get better odds. Muahahahaha indeed.
(function(){
  const fw = document.querySelector('.site-footer .brand-wordmark');
  if(!fw) return;

  /* ⭐ THE POOLS DERIVE THEMSELVES NOW — Marth, Sept 4 2026:
       "we may need to update the randomized pokemon in the secret clicker"

     He was right, and it was worse than "may". These were hand-typed lists of
     species ids frozen in the source, and measured against PvPoke's own current
     rankings — which have been sitting in gamemaster.json all along, feeding
     the viability math on every board — the Great League pool shared exactly
     ONE name with today's real top twelve. Mimikyu, Tinkaton, Lickilicky,
     Empoleon, Quagsire, Jellicent, Forretress: none of them were in it. The
     jackpot was handing him squads from a meta that no longer exists.

     ⚠ RE-TYPING BETTER NAMES WOULD HAVE BEEN THE WRONG FIX — it buys one
     correct day and goes stale again in silence, which is exactly how it got
     here. The rankings refresh with every `npm run refresh-meta`, so the pools
     now read the property instead of repeating a remembered mention.

     ⚠ SHADOWS ARE EXCLUDED ON PURPOSE, not by oversight: they rank beside their
     own base forms (altaria and altaria_shadow are both top-12 in Great), and a
     pool half-full of the same face twice makes a worse random squad. Megas and
     primals too — the jackpot builds standard GBL teams.
     ⚠ AND THE HAND-CURATED LISTS STAY AS A FALLBACK. If metaScores is ever
     missing the jackpot still works off the old staples rather than generating
     an empty squad — ABSENT is handled, not assumed away. */
  const CAP_OF = { 'Great League': '1500', 'Ultra League': '2500', 'Master League': '10000' };
  function metaPool(league, n){
    const scores = META_SCORES && META_SCORES[CAP_OF[league]];
    if(!scores) return null;                       // ABSENT — caller falls back
    const ids = Object.keys(scores)
      .filter(id => !/_shadow$|_mega|_primal/.test(id))
      .filter(id => POKEMON.some(p => p.speciesId === id))   // must really exist
      .sort((a, b) => scores[b] - scores[a])
      .slice(0, n);
    return ids.length >= Math.min(8, n) ? ids : null;        // too thin to trust
  }

  // Fallback only — the long-standing GBL staples, kept for when rankings are
  // unreadable. Invalid ids silently drop out at runtime, so the pools self-heal.
  const CURATED_POOLS = {
    'Great League': ['azumarill','registeel','medicham','stunfisk_galarian','swampert','altaria','sableye','trevenant','lickitung','bastiodon','lanturn','carbink','clodsire','annihilape','skarmory','umbreon','mandibuzz','gligar','morpeko_full_belly','jumpluff'],
    'Ultra League': ['giratina_altered','cresselia','talonflame','registeel','swampert','tapu_fini','virizion','cobalion','steelix','dragonite','gyarados','jellicent','poliwrath','drifblim','guzzlord','greedent','scizor','ampharos'],
    'Master League': ['dialga','zacian','mewtwo','kyogre','groudon','lugia','rhyperior','metagross','dragonite','landorus_therian','ho_oh','melmetal','garchomp','togekiss','excadrill','palkia','yveltal','zekrom','reshiram','gyarados']
  };
  const CURATED_TOP = {
    'Great League': ['azumarill','registeel','medicham','stunfisk_galarian','lickitung','bastiodon','clodsire','annihilape','carbink','gligar'],
    'Ultra League': ['giratina_altered','cresselia','talonflame','registeel','tapu_fini','virizion','cobalion','steelix','swampert'],
    'Master League': ['dialga','zacian','mewtwo','kyogre','groudon','lugia','landorus_therian','ho_oh','melmetal','metagross']
  };
  /* Live rankings first, the frozen staples only if they cannot be read.
     Computed on each draw rather than at load, so a mid-session meta refresh
     is picked up and the fallback is re-tested rather than latched. */
  const POOLS = { get 'Great League'(){ return metaPool('Great League', 20) || CURATED_POOLS['Great League']; },
                  get 'Ultra League'(){ return metaPool('Ultra League', 20) || CURATED_POOLS['Ultra League']; },
                  get 'Master League'(){ return metaPool('Master League', 20) || CURATED_POOLS['Master League']; } };
  const TOP   = { get 'Great League'(){ return metaPool('Great League', 10) || CURATED_TOP['Great League']; },
                  get 'Ultra League'(){ return metaPool('Ultra League', 10) || CURATED_TOP['Ultra League']; },
                  get 'Master League'(){ return metaPool('Master League', 10) || CURATED_TOP['Master League']; } };
  const BUDGET_NORMAL = ['lickitung','greedent','snorlax','ursaluna','dubwool','bibarel'];

  const byId = id => POKEMON.find(p => p.speciesId === id);
  const isPremium = () => account && account.tier && account.tier !== 'free';
  const todayKey = theme => 'recon-jackpot-' + theme + '-' + new Date().toISOString().slice(0,10);
  const dailyCap = theme => theme === 'pink' ? 3 : 2;

  function hasBoostMove(mon){
    return (mon.chargedMoves||[]).some(id => {
      const mv = MOVES[id];
      return mv && /boost/i.test(mv.archetype || '');
    });
  }

  function rollPct(theme){
    if(Math.random() < 0.02) return 97; // the cracked one
    let floor = theme === 'pink' ? 80 : 72;
    if(isPremium()) floor += 4;
    const span = 96 - floor;
    return floor + Math.floor(Math.pow(Math.random(), 1.6) * (span + 1));
  }
  function grade(pct){
    if(pct >= 97) return 'A+ · CRACKED';
    if(pct >= 94) return 'A+';
    if(pct >= 90) return 'A';
    if(pct >= 86) return 'A-';
    if(pct >= 82) return 'B+';
    if(pct >= 77) return 'B';
    return 'B-';
  }

  function buildTeam(theme, pct){
    let league = (typeof LEAGUE_SELECT !== 'undefined' && LEAGUE_SELECT) ? LEAGUE_SELECT.value : 'Great League';
    if(!POOLS[league]) league = 'Great League';
    let ids;
    let flavor = '';
    if(theme === 'grey' && Math.random() < 0.6){
      ids = BUDGET_NORMAL.slice(); league = 'Great League';
      flavor = 'Budget-normal special — no legendaries, all heart.';
    } else {
      ids = (pct >= 90 ? TOP[league] : POOLS[league]).slice();
    }
    let mons = ids.map(byId).filter(Boolean);
    if(theme === 'yellow'){
      // electric: stat-boost users float to the front (70/30 atk/def energy)
      mons.sort((a,b)=> (hasBoostMove(b)?1:0) - (hasBoostMove(a)?1:0) || Math.random()-0.5);
      flavor = mark('bolt') + ' Boost-wired: charged moves here fish for stat boosts — ~70/30 attack/defense lean.';
      const boosted = mons.filter(hasBoostMove);
      const rest = mons.filter(m=>!hasBoostMove(m)).sort(()=>Math.random()-0.5);
      mons = boosted.slice(0,2).concat(rest);
    } else if(theme !== 'grey' || flavor === ''){
      mons.sort(()=> Math.random()-0.5);
    }
    // pick 3 with decent type spread
    let team = [];
    for(let attempt = 0; attempt < 24 && team.length < 3; attempt++){
      team = [];
      const shuffled = theme === 'yellow' ? mons : mons.slice().sort(()=> Math.random()-0.5);
      const types = new Set();
      for(const m of shuffled){
        if(team.length === 3) break;
        if(team.some(t => t.speciesId === m.speciesId)) continue;
        team.push(m);
        (m.types||[]).forEach(t=>{ if(t && t!=='none') types.add(t); });
      }
      if(types.size < 4 && attempt < 23) team = [];
    }
    return {league, team, flavor};
  }

  function loadoutFor(mon){
    const f = (mon.fastMoves||[]).map(id=>MOVES[id]).filter(Boolean);
    const c = (mon.chargedMoves||[]).map(id=>MOVES[id]).filter(Boolean);
    const d = pickDefaultLoadout(mon, f, c);
    return {entry: buildLoadoutEntry(mon, d.fast, d.bait, d.nuke), d};
  }

  // ---- modal ----
  const overlay = document.createElement('div');
  overlay.className = 'jackpot-overlay';
  overlay.id = 'jackpotOverlay';
  document.body.appendChild(overlay);
  let pendingTeam = null;

  function showJackpot(theme){
    const pct = rollPct(theme);
    const built = buildTeam(theme, pct);
    if(built.team.length < 3) return toast('the machine jammed — spin again');
    pendingTeam = built;
    const rows = built.team.map(m=>{
      const {d} = loadoutFor(m);
      return `<div class="jp-mon">
        <div class="jp-mon-name">${m.speciesName}</div>
        <div class="jp-mon-moves">${d.fast.name} · ${d.bait ? d.bait.name + ' / ' : ''}${d.nuke.name}</div>
      </div>`;
    }).join('');
    overlay.innerHTML = `
      <div class="jackpot-panel">
        <div class="jp-head">${mark('star')} JACKPOT</div>
        <div class="jp-grade">${built.league} · <b>${pct}%</b> · grade <b>${grade(pct)}</b>${pct>=97?' ' + mark('star'):''}</div>
        ${built.flavor ? `<div class="jp-flavor">${built.flavor}</div>` : ''}
        ${rows}
        <div class="jp-note">graded vs long-standing GBL meta cores — if you don't have these mons… sucks to suck 😌</div>
        <div class="jp-actions">
          <button class="jp-btn ghost" id="jpClose">Walk away</button>
          <button class="jp-btn gold" id="jpLoad">Load into squad</button>
        </div>
      </div>`;
    overlay.classList.add('show');
    document.getElementById('jpClose').addEventListener('click', ()=> overlay.classList.remove('show'));
    document.getElementById('jpLoad').addEventListener('click', ()=>{
      if(!pendingTeam) return;
      if(LEAGUE_SELECT){ LEAGUE_SELECT.value = pendingTeam.league; LEAGUE_SELECT.dispatchEvent(new Event('change', {bubbles:true})); }
      squad = pendingTeam.team.map(m => loadoutFor(m).entry);
      renderSquad();
      overlay.classList.remove('show');
      document.getElementById('squadPanel')?.scrollIntoView({behavior:smooth(), block:'start'});
    });
  }

  // small toast, reusing the drop style area
  let toastEl = null;
  function toast(msg){
    if(!toastEl){
      toastEl = document.createElement('div');
      toastEl.className = 'jp-toast';
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.classList.remove('show');
    void toastEl.offsetWidth;
    toastEl.classList.add('show');
    setTimeout(()=> toastEl.classList.remove('show'), 2600);
  }

  // ---- spam detection ----
  let taps = [];
  let cooldownUntil = 0;
  fw.addEventListener('click', async ()=>{
    const now = Date.now();
    if(now < cooldownUntil) return;
    const coarse = window.matchMedia && matchMedia('(pointer:coarse)').matches;
    const need = coarse ? 15 : 12;
    const windowMs = coarse ? 2500 : 3000;
    taps.push(now);
    taps = taps.filter(t => now - t <= windowMs);
    if(taps.length < need) return;

    taps = [];
    cooldownUntil = now + 4000;
    const theme = currentTheme || 'dark';
    const key = todayKey(theme);
    let used = 0;
    try{
      const r = await window.storage.get(key);
      used = Number(r.value) || 0;
    }catch(e){ used = 0; }
    if(used >= dailyCap(theme)){
      toast('vault empty on this theme today — switch themes or come back tomorrow');
      return;
    }
    const fireChance = isPremium() ? 0.7 : 0.45;
    if(Math.random() > fireChance){
      toast('SO close… the reels almost lined up');
      return;
    }
    window.storage.set(key, String(used + 1)).catch(()=>{});
    showJackpot(theme);
  });
})();

// ---- 📌 Session persistence: close the app, reopen it, everything's still there.
(function(){
  const KEY = 'recon-session';
  let restoring = false;

  function save(){
    if(restoring) return;
    try{
      const data = {
        league: (typeof LEAGUE_SELECT !== 'undefined' && LEAGUE_SELECT) ? LEAGUE_SELECT.value : 'Great League',
        sel: window.__bnLastSel || null,
        squad: squad.map(e => ({
          id: e.speciesId,
          f: e.fast && e.fast.moveId,
          b: e.bait ? e.bait.moveId : null,
          n: e.charged && e.charged.moveId
        }))
      };
      window.storage?.set(KEY, JSON.stringify(data), false).catch(()=>{});
    }catch(err){}
  }

  // wrap the mutation points instead of chasing every call site
  const _renderSquad = renderSquad;
  renderSquad = function(){ _renderSquad.apply(this, arguments); save(); };
  const _selectPokemon = selectPokemon;
  selectPokemon = function(id){ window.__bnLastSel = id; _selectPokemon.apply(this, arguments); save(); };

  // restore on boot
  window.storage?.get(KEY, false).then(r => {
    if(!r || !r.value) return;
    const d = JSON.parse(r.value);
    restoring = true;
    try{
      if(d.league && typeof LEAGUE_SELECT !== 'undefined' && LEAGUE_SELECT && LEAGUE_SELECT.value !== d.league){
        LEAGUE_SELECT.value = d.league;
        LEAGUE_SELECT.dispatchEvent(new Event('change', {bubbles:true}));
      }
      if(Array.isArray(d.squad) && d.squad.length){
        const rebuilt = d.squad.map(x => {
          const mon = POKEMON.find(p => p.speciesId === x.id);
          if(!mon) return null;
          const f = MOVES[x.f], b = x.b ? MOVES[x.b] : null, n = MOVES[x.n];
          if(!f || !n) return null;
          return buildLoadoutEntry(mon, f, b, n);
        }).filter(Boolean);
        if(rebuilt.length){ squad = rebuilt; _renderSquad(); }
      }
    }finally{ restoring = false; }
    if(d.sel) selectPokemon(d.sel);
  }).catch(()=>{});
})();

document.querySelectorAll('.help-label').forEach(el=>{
  el.addEventListener('click', ()=>{
    el.classList.remove('flash-click');
    void el.offsetWidth; // restart animation on repeated clicks
    el.classList.add('flash-click');
    setTimeout(()=> el.classList.remove('flash-click'), 600);
  });
});

const footerYearEl = document.getElementById('footerYear');
if(footerYearEl) footerYearEl.textContent = new Date().getFullYear();

renderThemeRow();
// Safety: never let a slow storage roundtrip keep the page invisible.
// The theme swap can arrive a beat later; visibility can't wait for it.
setTimeout(()=>{ document.body.classList.add('theme-ready'); }, 250);
(async ()=>{
  let savedTheme = 'dark';
  try{
    const res = await window.storage?.get('recon-theme', false);
    if(res && res.value && THEMES[res.value]) savedTheme = res.value;
  }catch(err){ /* no saved theme yet — default stands */ }
  applyTheme(savedTheme);
  document.body.classList.add('theme-ready');
})();
// Boot is now async: the app cannot render anything real until gamemaster.json
// has landed. Search stays disabled until then, and a failure says so loudly
// instead of leaving a silently dead page.
(async function boot(){
  try{
    STATUS.textContent = 'Loading Pokémon data…';
    SEARCH.disabled = true;
    await loadGameData();
    loadData();
    // v43: the working squad survives a refresh. The founder lost a whole
    // session's build to a frozen page + forced reload; never again. Entries
    // are self-contained loadout objects, so restore is a straight parse —
    // we just drop any species that no longer exists after a data update.
    try{
      const saved = await window.storage.get('workingSquad', false);
      if(saved && saved.value){
        const parsed = JSON.parse(saved.value);
        if(Array.isArray(parsed) && parsed.length){
          squad = parsed.filter(m => m && POKEMON.some(p => p.speciesId === m.speciesId)).slice(0,3);
          if(squad.length) renderSquad();
        }
      }
    }catch(e){ /* no saved squad, or storage unavailable — fresh start */ }
    window.__bnSquadHydrated = true;
  }catch(err){
    console.error(err);
    STATUS.textContent = 'Could not load gamemaster.json. If you opened this file directly, it needs to be served over http (Netlify does this) — a file:// page can\'t fetch its neighbours.';
    STATUS.style.color = 'var(--amber)';
  }
})();

const SQUAD_SLOTS = document.getElementById('squadSlots');
const ANALYZE_BTN = document.getElementById('analyzeBtn');
const CLEAR_BTN = document.getElementById('clearBtn');
const ANALYSIS = document.getElementById('analysis');
const SAVE_BTN = document.getElementById('saveBtn');
const SHARE_BTN = document.getElementById('shareBtn');
const IMPORT_BTN = document.getElementById('importBtn');
const SHARE_BOX = document.getElementById('shareBox');
const COVERAGE_GRID = document.getElementById('coverageGrid');
const SAVE_MSG = document.getElementById('saveMsg');
const LEAGUE_SELECT = document.getElementById('leagueSelect');
LEAGUE_SELECT.addEventListener('change', ()=>{
  const mini = document.getElementById('qaLeagueSelect');
  if(mini && mini.value !== LEAGUE_SELECT.value) mini.value = LEAGUE_SELECT.value;
  renderSquad();
});
const TIER_CARDS_EL = document.getElementById('tierCards');
const TSB_ICON = document.getElementById('tsbIcon');
const TSB_NAME = document.getElementById('tsbName');
const TIER_FEATURE_LIST = document.getElementById('tierFeatureList');
const TIER_CTA = document.getElementById('tierCta');
const SAVED_TEAMS_EL = document.getElementById('savedTeams');
const LEAGUES = ['Great League', 'Ultra League', 'Master League'];

// Snapshot of known GO Battle League cups this season — verified against
// LeekDuck at build time. The artifact sandbox can't live-fetch pogocalendar.com
// (same reason it can't live-fetch PvPoke — only Anthropic's own API is
// reachable from inside here), so this needs a manual refresh each rotation
// instead of updating itself. "Open live calendar" always links to the real source.
// index 0 is the genuinely-live-right-now cup; the rest are recent/known
// rotations you can still preview and filter by.
//
// Deliberately NOT included, and why — same honesty rule as everywhere else here:
// - Little Cup: restricts by evolution stage, not type. Doesn't fit this model at all.
// - Master League: Mega Edition: requires the Pokémon to actually BE Mega Evolved —
//   an ownership/mechanic requirement, not a type filter.
// - NAIC 2026 Cup: Great League Edition: has a type restriction, but ALSO bans ~20
//   specific individual Pokémon by name on top of it. We can't safely represent
//   "eligible by type but individually banned anyway" — showing this as filterable
//   would risk telling someone they qualify when they actually don't.
// - Kanto Cup, Electric Cup, Catch Cup: mentioned in recent season recaps, but no
//   verified type-restriction details found — left out rather than guessed.
// v46: DATE-AWARE ROTATION. Niantic published the whole Forever Forward
// schedule, so the remaining season is encoded with real UTC boundaries
// (rotations flip at 1:00 p.m. PDT = 20:00 UTC). The live cup now picks
// ITSELF at load time — no more stale-Tuesday problem within a season.
// Season ends Sep 8; re-encode when the next season's schedule drops.
const ALL_TYPES = ['normal','fire','water','electric','grass','ice','fighting','poison','ground','flying','psychic','bug','rock','ghost','dragon','dark','steel','fairy'];
const CUPS = [
  /* ═══ SEASON 28 · GO BATTLE LEAGUE "TWILIGHT TRAILS" · Sep 8 – Dec 1 2026 ═══
     Re-encoded Sept 7 2026, the day before Season 27's schedule expired, at
     Marth's word: "bait and nuke needs to be refreshed / updated cuz the cup
     ends tmrw" and "bait and nuke can get a clock".

     SOURCED, not remembered: the twelve-week rotation from pokemongo.com's
     Twilight Trails post, cross-read on Leek Duck's per-cup pages and Pokémon
     GO Hub; the per-cup eligibility rules from the same three. PvPoke was 403
     to both readers and is NOT a witness here.

     ⚠ THE UTC OFFSET CHANGES MID-SEASON AND NO SOURCE SAYS SO. Every source
     gives the boundary as "1:00 p.m. PT" and nothing more. US daylight saving
     ends Nov 1 2026, so 1pm PT is 20:00Z through Nov 1 and 21:00Z after it.
     That conversion is ARITHMETIC DONE HERE, agreed independently by two
     readers, and is not attributable to any of the sources — which is why it
     is written down rather than quietly applied.

     ⚠ AND THE NOVEMBER BOUNDARY IS BROKEN AT THE SOURCE. Niantic's own page
     lists "Nov 10-17", then "Nov 18-25", then "Nov 24-Dec 1" — a one-day gap
     and then a one-day overlap, around the in-person LAIC tournament. Leek
     Duck and GO Hub reproduce the same anomaly, so it is not one outlet's
     typo. It is encoded AS PUBLISHED and flagged; nobody here picked a
     boundary the sources do not give. */
  { name: 'Mega Edition week (GL · UL · ML, Megas allowed)', league: 'Great League', cpCap: 1500,
    types: ALL_TYPES, window: 'Sep 8 – Sep 15, 2026',
    startISO: '2026-09-08T20:00:00Z', endISO: '2026-09-15T20:00:00Z', noTypeCup: true,
    megasAllowed: true, leagues: ['Great League', 'Ultra League', 'Master League'],
    /* the ownership/energy half of this note moved into renderCupBanner(), derived
       from megasAllowed so all six mega cups carry it. What is left is the part that
       is true of THIS cup and no other: which leagues it governs, and why Master is
       deliberately absent. */
    /* ⚠ THIS NOTE USED TO SAY MASTER WAS LEFT OUT ON PURPOSE, and that was true
       and is now false. The week itself always ran in Master - this cup's own
       name says GL · UL · ML - and we omitted the league because the engine had
       no honest way to rank a mega without a CP cap. Marth ruled on Sept 9 2026:
       show them, apart, unrated. So the omission is gone and the reason it
       existed is now stated on the board itself instead of hidden in a cup note.
       A banner that contradicts the board is a thing this feature has already
       done once. */
    note: 'This week runs in Great, Ultra and Master League. In Great and Ultra a mega '
        + 'is scaled to the cap like every other pick, so it is ranked normally. Master '
        + 'has no cap and nobody rates megas there, so they are listed separately and '
        + 'unrated rather than given a made-up score.' },
  { name: 'Willpower Cup: Great League Edition', league: 'Great League', cpCap: 1500,
    types: ['fighting','psychic','dark'], window: 'Sep 15 – Sep 22, 2026',
    startISO: '2026-09-15T20:00:00Z', endISO: '2026-09-22T20:00:00Z',
    banned: ['Gardevoir', 'Zorua', 'Zoroark'], megasUnstated: true },
  { name: 'Retro Cup: Great League Edition', league: 'Great League', cpCap: 1500,
    types: ['normal','fire','water','electric','grass','ice','fighting','poison','ground','flying','psychic','bug','rock','ghost','dragon'],
    window: 'Sep 22 – Sep 29, 2026',
    startISO: '2026-09-22T20:00:00Z', endISO: '2026-09-29T20:00:00Z', megasUnstated: true },
  { name: 'Mega Color Cup: Great League Edition', league: 'Great League', cpCap: 1500,
    types: ['grass','fire','water','electric'], window: 'Sep 29 – Oct 6, 2026',
    startISO: '2026-09-29T20:00:00Z', endISO: '2026-10-06T20:00:00Z', megasAllowed: true },
  { name: 'Mega Edition week (GL · UL · ML, Megas allowed)', league: 'Great League', cpCap: 1500,
    types: ALL_TYPES, window: 'Oct 6 – Oct 13, 2026',
    startISO: '2026-10-06T20:00:00Z', endISO: '2026-10-13T20:00:00Z', noTypeCup: true,
    megasAllowed: true, leagues: ['Great League', 'Ultra League', 'Master League'],
    /* the same week, and the same sentence. It said nothing here before, so a
       reader arriving in October or November would have met an unrated group
       with no explanation anywhere on the page. */
    note: 'This week runs in Great, Ultra and Master League. In Great and Ultra a mega '
        + 'is scaled to the cap like every other pick, so it is ranked normally. Master '
        + 'has no cap and nobody rates megas there, so they are listed separately and '
        + 'unrated rather than given a made-up score.' },
  { name: 'Little Cup', league: 'Great League', cpCap: 500,
    types: ALL_TYPES, window: 'Oct 13 – Oct 20, 2026',
    startISO: '2026-10-13T20:00:00Z', endISO: '2026-10-20T20:00:00Z', noTypeCup: true,
    cannotFilter: 'Little Cup restricts by EVOLUTION STAGE, not type — only Pokemon that can '
        + 'still evolve and never have. This tool filters by type, so it has no way to tell '
        + 'you who qualifies. The board below is not a Little Cup board.' },
  { name: 'Fantasy Cup: Great League Edition', league: 'Great League', cpCap: 1500,
    types: ['dragon','steel','fairy'], window: 'Oct 20 – Oct 27, 2026',
    startISO: '2026-10-20T20:00:00Z', endISO: '2026-10-27T20:00:00Z', megasUnstated: true },
  { name: 'Mega Halloween Cup: Great League Edition', league: 'Great League', cpCap: 1500,
    types: ['bug','poison','ghost','dark','fairy'], window: 'Oct 27 – Nov 3, 2026',
    startISO: '2026-10-27T20:00:00Z', endISO: '2026-11-03T21:00:00Z', megasAllowed: true },
  { name: 'Mega Edition week (GL · UL · ML, Megas allowed)', league: 'Great League', cpCap: 1500,
    types: ALL_TYPES, window: 'Nov 3 – Nov 10, 2026',
    startISO: '2026-11-03T21:00:00Z', endISO: '2026-11-10T21:00:00Z', noTypeCup: true,
    megasAllowed: true, leagues: ['Great League', 'Ultra League', 'Master League'],
    /* the same week, and the same sentence. It said nothing here before, so a
       reader arriving in October or November would have met an unrated group
       with no explanation anywhere on the page. */
    note: 'This week runs in Great, Ultra and Master League. In Great and Ultra a mega '
        + 'is scaled to the cap like every other pick, so it is ranked normally. Master '
        + 'has no cap and nobody rates megas there, so they are listed separately and '
        + 'unrated rather than given a made-up score.' },
  { name: '2026 GO LAIC Cup', league: 'Great League', cpCap: 1500,
    types: ['normal','water','electric','grass','ice','fighting','poison','ground','flying','psychic','bug','rock','ghost','dragon'],
    window: 'Nov 10 – Nov 17, 2026',
    startISO: '2026-11-10T21:00:00Z', endISO: '2026-11-17T21:00:00Z',
    banned: ['Chansey','Snorlax','Furret','Wobbuffet','Galarian Corsola','Kingdra','Medicham',
             'Altaria','Dusclops','Jellicent','Araquanid','Oranguru','Annihilape','Clodsire'],
    cannotFilter: 'The LAIC Cup bans fourteen Pokemon BY NAME on top of its type rule, and also '
        + 'excludes every Legendary, Mythical and Ultra Beast, and Megas are not eligible in the '
        + 'GBL version. This tool filters by type alone, so a type-eligible Pokemon here may still '
        + 'be banned. Read the live calendar before you build.' },
  { name: '2026 GO LAIC Cup (second week, as published)', league: 'Great League', cpCap: 1500,
    types: ['normal','water','electric','grass','ice','fighting','poison','ground','flying','psychic','bug','rock','ghost','dragon'],
    window: 'Nov 18 – Nov 25, 2026',
    startISO: '2026-11-18T21:00:00Z', endISO: '2026-11-25T21:00:00Z',
    banned: ['Chansey','Snorlax','Furret','Wobbuffet','Galarian Corsola','Kingdra','Medicham',
             'Altaria','Dusclops','Jellicent','Araquanid','Oranguru','Annihilape','Clodsire'],
    scheduleAnomaly: 'Niantic\'s own schedule leaves Nov 17-18 with no cup listed, and lists '
        + 'Nov 24-25 twice. Encoded exactly as published; nobody here picked a boundary. '
        + 'Check the live calendar around those two days.',
    cannotFilter: 'Same fourteen banned Pokemon, Legendaries, Mythicals and Ultra Beasts as the '
        + 'first LAIC week, and Megas are not eligible. Type filtering cannot see any of it.' },
  { name: 'Mega Catch Cup: Great League Edition', league: 'Great League', cpCap: 1500,
    types: ALL_TYPES, window: 'Nov 24 – Dec 1, 2026',
    startISO: '2026-11-24T21:00:00Z', endISO: '2026-12-01T21:00:00Z', noTypeCup: true,
    megasAllowed: true,
    scheduleAnomaly: 'Overlaps the published LAIC week on Nov 24-25 — Niantic lists both. '
        + 'Encoded as published.',
    cannotFilter: 'Only Pokemon CAUGHT during Twilight Trails (Sep 8 - Dec 1) are eligible, and '
        + 'Mythicals are excluded. This tool cannot see when you caught anything, so it cannot '
        + 'tell you who qualifies.' },
  /* ═══ GO BATTLE LEAGUE "DAYDREAM DESTINATIONS" · Dec 1 2026 – Mar 2 2027 (v80, Nov 24 2026) ═══
     Source: pokemongo.com/news/go-battle-league-daydream-destinations, fetched by the researcher and
     again by Izumi; all 13 weeks and every cup rule confirmed there. Every boundary is Tuesday 1:00 p.m.
     PST = 21:00Z (US daylight saving starts Mar 14 2027, after the season; the Z is arithmetic, not the
     page's). The page states the START; the Mar 2 end is read off its last week and the Mega Catch Cup
     footnote. It says NOTHING about megas in Mountain/Holiday/Fighting/Jungle/Love, so those carry
     megasUnstated, never "no megas". The picker shows the LAST matching entry, so where two cups share a
     week the EUIC entries sit after the cup they overlap. */
  { name: 'Mega Edition week (GL · UL · ML, Megas allowed)', league: 'Great League', cpCap: 1500,
    types: ALL_TYPES, window: 'Dec 1 – Dec 8, 2026',
    startISO: '2026-12-01T21:00:00Z', endISO: '2026-12-08T21:00:00Z', noTypeCup: true,
    megasAllowed: true, leagues: ['Great League', 'Ultra League', 'Master League'],
    note: 'This week runs in Great, Ultra and Master League. In Great and Ultra a mega '
        + 'is scaled to the cap like every other pick, so it is ranked normally. Master '
        + 'has no cap and nobody rates megas there, so they are listed separately and '
        + 'unrated rather than given a made-up score.' },
  { name: 'Mountain Cup: Great League Edition', league: 'Great League', cpCap: 1500,
    types: ['rock','ground','ice','steel'], window: 'Dec 8 – Dec 15, 2026',
    startISO: '2026-12-08T21:00:00Z', endISO: '2026-12-15T21:00:00Z', megasUnstated: true },
  { name: 'Holiday Cup: Great League Edition', league: 'Great League', cpCap: 1500,
    types: ['normal','grass','electric','flying','ice','ghost'], window: 'Dec 15 – Dec 29, 2026',
    startISO: '2026-12-15T21:00:00Z', endISO: '2026-12-29T21:00:00Z', megasUnstated: true },
  { name: 'Mega Edition week (GL · UL · ML, Megas allowed)', league: 'Great League', cpCap: 1500,
    types: ALL_TYPES, window: 'Dec 29, 2026 – Jan 5, 2027',
    startISO: '2026-12-29T21:00:00Z', endISO: '2027-01-05T21:00:00Z', noTypeCup: true,
    megasAllowed: true, leagues: ['Great League', 'Ultra League', 'Master League'],
    note: 'This week runs in Great, Ultra and Master League. In Great and Ultra a mega '
        + 'is scaled to the cap like every other pick, so it is ranked normally. Master '
        + 'has no cap and nobody rates megas there, so they are listed separately and '
        + 'unrated rather than given a made-up score.' },
  { name: 'Fighting Cup: Great League Edition', league: 'Great League', cpCap: 1500,
    types: ['fighting'], window: 'Jan 5 – Jan 12, 2027',
    startISO: '2027-01-05T21:00:00Z', endISO: '2027-01-12T21:00:00Z', megasUnstated: true,
    cannotFilter: 'Fighting-type only, and Niantic says Flying-, Psychic- and Ghost-type Pokemon are '
        + 'not eligible, so a Fighting Pokemon that is also one of those is out. Type filtering alone '
        + 'may show some of them.' },
  { name: 'Jungle Cup: Great League Edition', league: 'Great League', cpCap: 1500,
    types: ['normal','grass','electric','bug','flying','poison','ground','dark'], window: 'Jan 12 – Jan 19, 2027',
    startISO: '2027-01-12T21:00:00Z', endISO: '2027-01-19T21:00:00Z', megasUnstated: true },
  { name: 'Master League week (Master League · Master League: Mega Edition)', league: 'Master League', cpCap: 10000,
    types: ALL_TYPES, window: 'Jan 19 – Jan 26, 2027',
    startISO: '2027-01-19T21:00:00Z', endISO: '2027-01-26T21:00:00Z', noTypeCup: true,
    megasAllowed: true, leagues: ['Master League'] },
  { name: 'Mega Edition week (GL · UL · ML, Megas allowed)', league: 'Great League', cpCap: 1500,
    types: ALL_TYPES, window: 'Jan 26 – Feb 2, 2027',
    startISO: '2027-01-26T21:00:00Z', endISO: '2027-02-02T21:00:00Z', noTypeCup: true,
    megasAllowed: true, leagues: ['Great League', 'Ultra League', 'Master League'],
    note: 'This week runs in Great, Ultra and Master League. In Great and Ultra a mega '
        + 'is scaled to the cap like every other pick, so it is ranked normally. Master '
        + 'has no cap and nobody rates megas there, so they are listed separately and '
        + 'unrated rather than given a made-up score.' },
  { name: 'Great League: Mega Edition + Master League', league: 'Great League', cpCap: 1500,
    types: ALL_TYPES, window: 'Feb 2 – Feb 9, 2027',
    startISO: '2027-02-02T21:00:00Z', endISO: '2027-02-09T21:00:00Z', noTypeCup: true,
    megasAllowed: true, leagues: ['Great League'] },   // v81, Obito Nov 28: the Master League running this week is the PLAIN one; cupContext applies megasAllowed to every listed league, so Master stays off this list
  { name: 'Love Cup: Great League Edition', league: 'Great League', cpCap: 1500,
    types: ALL_TYPES, window: 'Feb 9 – Feb 16, 2027',
    startISO: '2027-02-09T21:00:00Z', endISO: '2027-02-16T21:00:00Z', noTypeCup: true, megasUnstated: true,
    cannotFilter: 'Love Cup is decided by COLOUR: only red- or pink-coloured Pokemon. No source '
        + 'lists them by name, and this tool filters by type, so it cannot tell you who qualifies.' },
  { name: '2027 GO EUIC Cup', league: 'Great League', cpCap: 1500,
    types: ['electric','rock','poison','ice','dark'], window: 'Feb 9 – Feb 23, 2027',
    startISO: '2027-02-09T21:00:00Z', endISO: '2027-02-16T21:00:00Z', megasAllowed: true,
    banned: ['Nidorina','Grimer','Lanturn','Magcargo','Sableye','Mega Sableye','Pachirisu','Drapion',
             'Crustle','Malamar','Mega Malamar','Dragalge','Charjabug','Minior','Carkol','Coalossal'],
    cannotFilter: 'Sixteen Pokemon are banned BY NAME, and any Pokemon that is also Grass, Ground, '
        + 'Fighting, Steel or Fairy type is not eligible. Type filtering cannot see either rule. '
        + 'Niantic lists its rules as the 2027 GO Championship Series Cup: Great League Edition.' },
  { name: 'Mega Catch Cup: Great League Edition', league: 'Great League', cpCap: 1500,
    types: ALL_TYPES, window: 'Feb 16 – Mar 2, 2027',
    startISO: '2027-02-16T21:00:00Z', endISO: '2027-03-02T21:00:00Z', noTypeCup: true,
    megasAllowed: true,
    cannotFilter: 'Only Pokemon CAUGHT during Daydream Destinations (Dec 1 2026 - Mar 2 2027) are '
        + 'eligible, and Mythicals are excluded. This tool cannot see when you caught anything, '
        + 'so it cannot tell you who qualifies.' },
  { name: '2027 GO EUIC Cup (second week)', league: 'Great League', cpCap: 1500,
    types: ['electric','rock','poison','ice','dark'], window: 'Feb 9 – Feb 23, 2027',
    startISO: '2027-02-16T21:00:00Z', endISO: '2027-02-23T21:00:00Z', megasAllowed: true,
    banned: ['Nidorina','Grimer','Lanturn','Magcargo','Sableye','Mega Sableye','Pachirisu','Drapion',
             'Crustle','Malamar','Mega Malamar','Dragalge','Charjabug','Minior','Carkol','Coalossal'],
    cannotFilter: 'Sixteen Pokemon are banned BY NAME, and any Pokemon that is also Grass, Ground, '
        + 'Fighting, Steel or Fairy type is not eligible. Type filtering cannot see either rule. '
        + 'Niantic lists its rules as the 2027 GO Championship Series Cup: Great League Edition.' },
  { name: 'Fantasy Cup: Ultra League Edition', league: 'Ultra League', cpCap: 2500,
    types: ['dragon','steel','fairy'], window: 'recent rotation' },
  { name: 'Fantasy Cup: Great League Edition', league: 'Great League', cpCap: 1500,
    types: ['dragon','steel','fairy'], window: 'recent rotation' },
  { name: 'Sunshine Cup: Great League Edition', league: 'Great League', cpCap: 1500,
    types: ['normal','fire','grass','ground'], window: 'recent rotation' },
  { name: 'Summer Cup: Great League Edition', league: 'Great League', cpCap: 1500,
    types: ['normal','fire','water','grass','electric','bug'], window: 'recent rotation' },
  { name: 'Scroll Cup: Great League Edition', league: 'Great League', cpCap: 1500,
    types: ['water','fighting','dark'], window: 'recent rotation' }
];
// Pick the live cup by the clock; fall back to the most recently ended one.
// v63: the encoded schedule has an end date. Once the clock passes it we are
// guessing, so the app says so instead of quietly showing a dead cup. Extend
// CUPS with the next season's startISO/endISO values to clear the warning.
const CUP_SCHEDULE_END = '2027-03-02T21:00:00Z';  // end of Daydream Destinations (read off its last week); 1pm PST = 21:00Z
(function(){
  const now = Date.now();
  let liveIdx = -1, lastEnded = -1, lastEndT = -Infinity;
  CUPS.forEach((c,i)=>{
    if(!c.startISO) return;
    const s = Date.parse(c.startISO), e = Date.parse(c.endISO);
    if(now >= s && now < e) liveIdx = i;
    if(now >= e && e > lastEndT){ lastEndT = e; lastEnded = i; }
  });
  const pick = liveIdx >= 0 ? liveIdx : (lastEnded >= 0 ? lastEnded : 0);
  CUPS.forEach((c,i)=> c.live = (i === pick && liveIdx >= 0));
  window.__bnCupDefault = pick;
  // Past the end of what we encoded, no cup is genuinely live.
  window.__bnCupScheduleStale = now >= Date.parse(CUP_SCHEDULE_END);
  /* ⚠ THIS RAN ONCE, AT LOAD, AND NEVER AGAIN. A page left open across a
     Tuesday rotation kept showing the previous cup as live, and a page left
     open past the whole season's end never noticed. The boolean is kept for
     the first paint; bnCupRecheck() below is what makes it a clock. */
})();
let selectedCupIndex = window.__bnCupDefault ?? 0;

/* ═══ THE CLOCK — Marth, Sept 7 2026: "bait and nuke can get a clock" ═══
   The schedule was a snapshot with an expiry date and no way to see the date
   coming: it said nothing at all until the morning it was already wrong. Now
   the banner carries the time left in the live cup, and the time left in the
   whole encoded season, and it keeps counting while the page is open.
   ⚠ IT RE-PICKS THE LIVE CUP, not just the words. The old staleness flag was
     computed once at load; a page open across a Tuesday 1pm rotation kept
     naming the old cup as live. */
function bnCupLeft(ms){
  if(!(ms > 0)) return null;
  const d = Math.floor(ms/86400000), h = Math.floor(ms/3600000)%24, m = Math.floor(ms/60000)%60;
  if(d >= 1) return d + (d===1?' day ':' days ') + h + (h===1?' hour':' hours');
  if(h >= 1) return h + (h===1?' hour ':' hours ') + m + (m===1?' minute':' minutes');
  return m + (m===1?' minute':' minutes');
}
function bnCupRecheck(){
  const now = Date.now();
  let liveIdx = -1;
  CUPS.forEach((c,i)=>{ if(!c.startISO) return;
    if(now >= Date.parse(c.startISO) && now < Date.parse(c.endISO)) liveIdx = i; });
  const wasLive = CUPS.findIndex(c=>c.live);
  CUPS.forEach((c,i)=> c.live = (i === liveIdx));
  const wasStale = window.__bnCupScheduleStale;
  window.__bnCupScheduleStale = now >= Date.parse(CUP_SCHEDULE_END);
  return (wasLive !== liveIdx) || (wasStale !== window.__bnCupScheduleStale);
}
/* one interval for the page, started after the first render; a minute is fine
   for a schedule whose smallest unit is a week, and costs nothing measurable */
let bnClockTimer = null;
function bnStartClock(){
  if(bnClockTimer) return;
  bnClockTimer = setInterval(()=>{
    const moved = bnCupRecheck();
    const el = document.getElementById('cupClock');
    if(moved){ if(typeof renderCupBanner === 'function') renderCupBanner(); return; }
    if(el) el.textContent = bnCupClockText();
  }, 60000);
}
function bnCupClockText(){
  const cup = CUPS[selectedCupIndex];
  const now = Date.now();
  const seasonLeft = bnCupLeft(Date.parse(CUP_SCHEDULE_END) - now);
  if(!seasonLeft) return 'the encoded schedule ran out — nothing below is live';
  if(cup && cup.live && cup.endISO){
    const l = bnCupLeft(Date.parse(cup.endISO) - now);
    if(l) return l + ' left in this cup · ' + seasonLeft + ' left in the encoded season';
  }
  return seasonLeft + ' left in the encoded season';
}

function updateStatusForCup(){
  if(!POKEMON.length) return; // roster not loaded yet
  if(cupFilterActive){
    const cup = CUPS[selectedCupIndex];
    const matchCount = POKEMON.filter(p => (p.types||[]).some(t => cup.types.includes((t||'').toLowerCase()))).length;
    STATUS.textContent = `${matchCount} Pokémon eligible for ${cup.name} — search filtered to these only.`;
  } else {
    STATUS.textContent = rosterLine();
  }
}

let cupCollapsed = false;
window.storage?.get('recon-cup-collapsed', false)
  .then(r => { if(r && r.value === '1'){ cupCollapsed = true; renderCupBanner(); } })
  .catch(()=>{});

// Auto-tuck the banner after 5.5s so it introduces itself, then gets out of
// the way. Any interaction with it cancels the timer — user intent wins.
let cupAutoTimer = setTimeout(()=>{
  if(!cupCollapsed){ cupCollapsed = true; renderCupBanner(); }
}, 5500);
function cancelCupAutoCollapse(){
  if(cupAutoTimer){ clearTimeout(cupAutoTimer); cupAutoTimer = null; }
}

function renderCupBanner(){
  const el = document.getElementById('cupBanner');
  if(!el) return;
  const cup = CUPS[selectedCupIndex];
  el.classList.toggle('filtering', cupFilterActive);
  el.classList.toggle('collapsed', cupCollapsed);

  if(cupCollapsed){
    el.innerHTML = `
      <button class="cup-thin" id="cupExpandBtn">
        <span class="cup-thin-text">${mark('cup')} ${cup.live ? 'Now in GBL' : 'Previewing'}: <b>${cup.name}</b>${cupFilterActive ? ' · <span style="color:var(--signal)">filtering ✓</span>' : ''}</span>
        <span class="cup-chev">▾</span>
      </button>`;
    document.getElementById('cupExpandBtn').addEventListener('click', ()=>{
      cancelCupAutoCollapse();
      cupCollapsed = false;
      window.storage?.set('recon-cup-collapsed', '0', false).catch(()=>{});
      renderCupBanner();
    });
    return;
  }

  const allTypes = Object.keys(TYPE_CHART);
  const cap = t => t[0].toUpperCase()+t.slice(1);
  let typesDisplay;
  if(cup.types.length > 9){
    const excluded = allTypes.filter(t => !cup.types.includes(t));
    /* ⚠ "all except " WITH NOTHING AFTER IT — what the banner has been printing
       for every open-type week, including the one live on Marth's phone today.
       Five cups carry `noTypeCup: true` and allow all 18 types, so `excluded`
       comes back EMPTY and the sentence just stops. An empty list was rendered
       as though it were a list. Same shape as the law this house already knows:
       absence is a state of its own, not a value to interpolate. */
    typesDisplay = excluded.length
      ? `all except ${excluded.map(cap).join('/')}`
      : 'all types';
  } else {
    typesDisplay = cup.types.map(cap).join('/') + ' only';
  }

  el.innerHTML = `
    <button class="cup-min-btn" id="cupMinBtn" aria-label="Minimize banner">▴</button>
    <div>
      <div class="cup-banner-text">${window.__bnCupScheduleStale ? mark('warning') : mark('cup')} ${window.__bnCupScheduleStale ? 'Schedule out of date — check the live calendar' : (cup.live ? 'Now in GBL' : 'Previewing')}: <button class="cup-name-btn" id="cupNameBtn">${cup.name}</button></div>
      <div class="cup-banner-sub">${cup.league} · ${cup.cpCap >= 10000 ? 'no CP cap' : '≤' + cup.cpCap + ' CP'} · ${typesDisplay} · ${cup.window}${cup.cannotFilter ? ' · <b>this cup cannot be filtered here</b>' : (cupFilterActive ? ' · <b style="color:var(--signal)">search filtered to this cup ✓</b>' : ' · click the cup name to filter search')}</div>
      <div class="cup-banner-sub" id="cupClock">${bnCupClockText()}</div>
      ${cup.note ? `<div class="cup-banner-note">${mark('warning')} ${cup.note}</div>` : ''}
      ${cup.scheduleAnomaly ? `<div class="cup-banner-note">${mark('warning')} ${cup.scheduleAnomaly}</div>` : ''}
      ${cup.megasUnstated ? `<div class="cup-banner-note">${mark('warning')} Whether Mega Evolved Pokemon are legal in this cup is <b>not stated</b> by any source we read — not stated is not the same as no. Check the live calendar.</div>` : ''}
      ${cup.cannotFilter ? `<div class="cup-banner-note">${mark('ban')} ${cup.cannotFilter}</div>` : ''}
      ${/* ⚠ A BANLIST THIS FILTER CANNOT ENFORCE MUST BE NAMED — Obito's seventh
            sitting, and he proved it in a browser rather than arguing it. Willpower
            Cup bans Gardevoir, Zorua and Zoroark BY NAME, and all three pass its
            fighting/psychic/dark type rule — so clicking the cup name filtered the
            search, counted them among the eligible, and said nothing. That is not
            a missing warning, it is a specific checkable FALSE CLAIM of eligibility.
            The LAIC weeks escaped it only because they also carry `cannotFilter`.
            ⚠ DERIVED FROM `banned`, NOT HAND-COPIED INTO EACH CUP'S NOTE. The bug
            below this one is what a hand-copied caveat does on the sixth cup. */''}
      ${Array.isArray(cup.banned) && cup.banned.length
        ? `<div class="cup-banner-note">${mark('warning')} <b>${cup.banned.length} Pokémon are banned from this cup by name</b>, on top of its type rule:
             ${cup.banned.join(', ')}. The search filter here matches on TYPE only and cannot see a banlist,
             so a Pokémon can pass the filter and still be ineligible.</div>`
        : ''}
      ${/* ⚠ AND THE MEGA OWNERSHIP CAVEAT IS DERIVED TOO. It was written into ONE
            cup's `note` by hand and six cups now carry `megasAllowed` — so five of
            them said nothing, and megatest's own 'cup with no caveat' CONTROL
            happily selected a MEGA-LEGAL cup as its example of nothing-to-warn-about.
            Correct on the one item reached, silent on the other five: the shape this
            house treats as disqualifying. Read from the flag, so the next mega cup
            carries it without anybody remembering. */''}
      ${cup.megasAllowed
        ? `<div class="cup-banner-note">${mark('warning')} Megas are legal in this cup, so these boards show them. Eligibility needs the
             Pokémon to actually BE Mega Evolved — an ownership and energy requirement this tool cannot check —
             so read every mega as "if you have it".</div>`
        : ''}
      ${/* ⚠ STALENESS NOW HAS TEETH IT DID NOT HAVE — Obito's second catch.
            Past CUP_SCHEDULE_END the live-cup picker falls back to the last
            cup that ENDED, and if that was a mega week the boards keep
            repopulating with megas on a date when they may not be legal. The
            existing "⚠️ Schedule out of date" line was written when the only
            thing a stale cup could get wrong was a type filter — low stakes,
            visible, easily ignored. It now silently covers whole boards
            changing composition, so it has to say that specifically. */''}
      ${window.__bnCupScheduleStale && cup.megasAllowed
        ? `<div class="cup-banner-note">${mark('warning')} This mega week has <b>ended</b> and no newer schedule is
             encoded, so these boards are still showing megas on a date when they may no longer be
             legal. Check the live calendar before trusting a mega on a board.</div>`
        : ''}
      <select class="cup-picker" id="cupPicker">
        ${CUPS.map((c,i)=>`<option value="${i}" ${i===selectedCupIndex?'selected':''}>${c.live ? 'live · ' : ''}${c.name}</option>`).join('')}
      </select>
    </div>
    <a class="cup-banner-link" href="https://www.pogocalendar.com/" target="_blank" rel="noopener">Open live calendar ↗</a>
  `;
  document.getElementById('cupMinBtn').addEventListener('click', ()=>{
    cancelCupAutoCollapse();
    cupCollapsed = true;
    window.storage?.set('recon-cup-collapsed', '1', false).catch(()=>{});
    renderCupBanner();
  });
  document.getElementById('cupNameBtn').addEventListener('click', ()=>{
    cancelCupAutoCollapse();
    /* ⚠ A CUP THIS TOOL CANNOT REPRESENT MUST NOT BE FILTERABLE. Little Cup
       restricts by evolution stage, the LAIC cups ban fourteen Pokemon by name,
       Mega Catch restricts by WHEN you caught it — none of which a type filter
       can see. Filtering by type there would tell somebody they qualify when
       they do not, which is worse than not filtering at all. The banner says
       so and the button refuses, so the words and the behaviour agree. */
    if(CUPS[selectedCupIndex] && CUPS[selectedCupIndex].cannotFilter){ cupFilterActive = false; renderCupBanner(); return; }
    cupFilterActive = !cupFilterActive;
    renderCupBanner();
    updateStatusForCup();
    renderSquad();
    bnStartClock();
  });
  document.getElementById('cupPicker').addEventListener('change', (e)=>{
    cancelCupAutoCollapse();
    selectedCupIndex = Number(e.target.value);
    if(CUPS[selectedCupIndex] && CUPS[selectedCupIndex].cannotFilter) cupFilterActive = false;
    bnStartClock();
    renderCupBanner();
    updateStatusForCup();
    renderSquad();
  });
}

// Does this squad member's typing qualify for the selected cup, if the chosen
// league matches it? Returns null when the cup doesn't apply to this league.
//
// Note: we don't check the CP cap itself (yet). Turns out that's not the simple
// yes/no question it looks like — literally any species can be leveled down low
// enough to fit under any CP cap, so there's no "too bulky to ever qualify"
// case to catch. The real, useful question is "what's the *highest* level this
// species can sit at while staying under the cap" (so you're not wasting stat
// potential) — but that needs the full, accurate CP-multiplier table across
// all levels, and different sources currently disagree on those values above
// level 28 or so. Rather than guess, this is left out until that's verified.
// Does this member's typing qualify for the cup you're currently filtering by?
// Ties directly to the cup filter toggle in the banner — if you've turned that
// on, that's the signal you care about this cup right now, so the check fires
// regardless of whatever the squad builder's separate league dropdown says.
function cupEligibilityWarning(memberTypes){
  if(!cupFilterActive) return null;
  const cup = CUPS[selectedCupIndex];
  const types = (memberTypes||[]).filter(t=>t && t!=='none').map(t=>t.toLowerCase());
  const eligible = types.some(t => cup.types.includes(t));
  return eligible ? null : `Unqualified for ${cup.name}`;
}
renderCupBanner();
/* ⚠ AND THE CLOCK STARTS HERE, WHICH IS THE WHOLE POINT OF IT — Gohan, Sept 7
   2026, measured on the real page rather than read: bnStartClock() was called
   from the cup-name click and the picker change and NOWHERE ELSE, so #cupClock
   painted one true value at load and then froze for ever. Anybody who simply
   LOOKED at the banner — which is most people — still had the exact defect the
   clock was built to fix, and the countdown sat there looking current while it
   was not. A feature reachable only by an unrelated interaction is not shipped.
   ⚠ The click path also toggles the cup filter, so the only way to start the
      clock was to change something else about the page. That is the tell. */
bnStartClock();

const ACCOUNT_KEY = 'recon-account';
const TIER_CAPS = {free: 0, scout: 1, vanguard: 3};
const TIER_LABELS = {free: 'Free', scout: 'Scout', vanguard: 'Vanguard'};
const TIER_ICONS = {free: '♟', scout: '♜', vanguard: '♛'};
let account = {tier: 'free', teams: {}}; // teams: { "Great League": [ {id, squad}, ... ] }

function removeFromSquad(speciesId){
  squad = squad.filter(s => s.speciesId !== speciesId);
  renderSquad();
  if(currentMonBest && currentMonBest.speciesId === speciesId){
    renderQuickAddBar(currentMonBest);
  }
}

function renderSquad(){
  // v43: fire-and-forget persistence — every squad change survives refresh.
  // Gated on hydration: early boot calls renderSquad() with an empty squad
  // BEFORE the restore runs, and without the gate that first render would
  // overwrite the saved squad with []. (Found by the test, not the users.)
  if(window.__bnSquadHydrated){
    try{ window.storage.set('workingSquad', JSON.stringify(squad), false).catch(()=>{}); }catch(e){}
  }
  const slots = [];
  for(let i=0;i<3;i++){
    const m = squad[i];
    if(!m){
      slots.push(`<div class="squad-slot" data-index="${i}"><div class="slot-empty">Empty slot<br>search &amp; add a Pokémon</div></div>`);
    } else {
      const typeBadges = (m.types||[]).filter(t=>t && t!=='none').map(t=>typeBadgeHtml(t)).join('');
      const archetype = archetypeLabel(m.role, m.bulk.label);
      const cupWarn = cupEligibilityWarning(m.types);
      slots.push(`
        <div class="squad-slot filled" draggable="true" data-index="${i}">
          <div class="drag-handle" role="button" tabindex="0" title="Tap to move up · drag to reorder" aria-label="Move this Pokémon up in the order">⠿</div>
          <div class="slot-name">${spriteImg(m, 36, 'sprite-slot')}${m.speciesName}</div>
          <div class="slot-archetype">${archetype}</div>
          <div class="mon-tags" style="margin-bottom:8px;">${typeBadges}${roleBadgeHtml(m.role)}${bulkBadgeHtml(m.bulk, m.role)}</div>
          <div class="slot-move">${m.bait ? `${m.castsBait} taps with <b>${m.fast.name}</b> charges <b>${m.bait.name}</b> (bait)<br>` : ''}${m.casts} taps with <b>${m.fast.name}</b> charges <b>${m.charged.name}</b> (nuke)<br>Dmg/sec: ${m.cycleDps.toFixed(2)}</div>
          ${cupWarn ? `<div class="cup-warn">${mark('warning')} ${cupWarn}</div>` : ''}
          <div class="slot-actions">
            <button class="slot-edit" draggable="false" data-id="${m.speciesId}">edit moveset</button>
            <button class="slot-remove" draggable="false" data-id="${m.speciesId}">remove</button>
          </div>
        </div>`);
    }
  }
  SQUAD_SLOTS.innerHTML = slots.join('');
  // v51: tap ANYWHERE on a squad card (not just the name) to smart-switch —
  // the founder's ask, iOS included. Controls keep their own jobs: the ⠿
  // handle reorders, edit/remove links do their thing, selects select.
  [...SQUAD_SLOTS.querySelectorAll('.squad-slot.filled')].forEach(card=>{
    card.addEventListener('click', (e)=>{
      if(e.target.closest('a, button, select, input, textarea, label, [role="button"], .drag-handle, .slot-remove')) return;
      const m = squad[+card.dataset.index];
      if(m) switchToSquadMon(m.speciesId);
    });
  });
  [...SQUAD_SLOTS.querySelectorAll('.slot-remove')].forEach(btn=>{
    btn.addEventListener('click', (e)=>{ e.stopPropagation(); removeFromSquad(btn.dataset.id); });
  });
  [...SQUAD_SLOTS.querySelectorAll('.slot-edit')].forEach(btn=>{
    btn.addEventListener('click', (e)=>{
      e.stopPropagation();
      // v52: THE LAST REROLL. This button called the raw search path, which
      // rendered DEFAULT moves — the founder's "still doesn't retain" report.
      // The edit button, of all things, was the one door left unfixed.
      switchToSquadMon(btn.dataset.id);
    });
  });
  [...SQUAD_SLOTS.querySelectorAll('.squad-slot:not(.filled)')].forEach(slot=>{
    slot.addEventListener('click', ()=>{
      SEARCH.scrollIntoView({behavior:smooth(), block:'center'});
      SEARCH.focus();
    });
  });
  wireSquadDragAndDrop();
  ANALYZE_BTN.disabled = squad.length < 2;
  syncAnalyze2();
  SAVE_BTN.disabled = squad.length < 1;
  SHARE_BTN.disabled = squad.length < 1;
  ANALYSIS.innerHTML = '';
  SAVE_MSG.textContent = '';
  renderCoverageGrid();
}

let dragFromIndex = null;

function wireSquadDragAndDrop(){
  const slotEls = [...SQUAD_SLOTS.querySelectorAll('.squad-slot')];
  // iOS hooks long-press drag on draggable elements and eats child button taps
  // (remove/edit). Touch devices use tap-to-reorder anyway, so strip draggable.
  const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  if(coarse) slotEls.forEach(s => { s.draggable = false; });
  slotEls.forEach(el=>{
    el.addEventListener('dragstart', (e)=>{
      if(e.target.closest('.slot-remove, .slot-edit')){ e.preventDefault(); return; }
      if(!el.classList.contains('filled')){ e.preventDefault(); return; }
      dragFromIndex = Number(el.dataset.index);
      el.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
    });
    el.addEventListener('dragend', ()=>{
      el.classList.remove('dragging');
      slotEls.forEach(s=>s.classList.remove('drag-over'));
      dragFromIndex = null;
    });
    el.addEventListener('dragover', (e)=>{
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      el.classList.add('drag-over');
    });
    el.addEventListener('dragleave', ()=> el.classList.remove('drag-over'));
    el.addEventListener('drop', (e)=>{
      e.preventDefault();
      el.classList.remove('drag-over');
      const toIndex = Number(el.dataset.index);
      if(dragFromIndex === null || dragFromIndex === toIndex) return;
      const moved = squad[dragFromIndex];
      squad.splice(dragFromIndex, 1);
      squad.splice(toIndex, 0, moved);
      renderSquad();
    });

    // iOS Safari has no touch support for HTML5 drag & drop — the handle
    // doubles as a tap target: tap = move this slot up one (top wraps to bottom).
    const grip = el.querySelector('.drag-handle');
    if(grip){
      grip.addEventListener('click', (e)=>{
        e.stopPropagation();
        e.preventDefault();
        if(!el.classList.contains('filled') || squad.length < 2) return;
        const from = Number(el.dataset.index);
        const moved = squad.splice(from, 1)[0];
        const to = from === 0 ? squad.length : from - 1;
        squad.splice(to, 0, moved);
        renderSquad();
      });
    }
  });
}

let clearFadeTimer = null;
/* U3 S3 (Oct 3): every render bumps this; a fade's wipe only lands if no newer result arrived while it faded
   (Itachi: a result rendered inside the fade window was erased by the old timer) */
let resultGen = 0;

function fadeOutResult(fast){
  clearTimeout(clearFadeTimer);
  clearFadeTimer = null;
  RESULT.style.transition = fast ? 'opacity .3s ease' : 'opacity .8s ease';
  RESULT.style.opacity = '0';
  const gen = resultGen;
  setTimeout(()=>{
    if(gen !== resultGen) return;   // a newer result is showing — leave it
    RESULT.innerHTML = '';
    RESULT.classList.remove('show');
    RESULT.style.opacity = '';
    RESULT.style.transition = '';
  }, fast ? 300 : 800);
}

CLEAR_BTN.addEventListener('click', ()=>{
  squad = [];
  renderSquad();
  if(RESULT.innerHTML.trim()){
    clearFadeTimer = setTimeout(()=> fadeOutResult(false), 1500);
  }
});

SEARCH.addEventListener('focus', ()=>{
  if(clearFadeTimer) fadeOutResult(true);
});

// ---- Share / Import team: a compact paste-able code, no backend needed ----
function encodeSquadCode(){
  const minimal = squad.map(m => ({
    s: m.speciesId,
    f: m.fast.moveId,
    n: m.charged.moveId,
    b: m.bait ? m.bait.moveId : null,
    iv: m.ivs || null
  }));
  return btoa(JSON.stringify(minimal));
}

function loadSquadFromCode(code){
  let minimal;
  try{
    minimal = JSON.parse(atob(code.trim()));
  }catch(err){
    return {ok:false, error:'That code looks corrupted or incomplete — check you copied the whole thing.'};
  }
  if(!Array.isArray(minimal) || !minimal.length){
    return {ok:false, error:'No team found in that code.'};
  }
  const loaded = [];
  for(const entry of minimal.slice(0,3)){
    const mon = POKEMON.find(p => p.speciesId === entry.s);
    const fast = MOVES[entry.f];
    const nuke = MOVES[entry.n];
    const bait = entry.b ? MOVES[entry.b] : null;
    if(!mon || !fast || !nuke) continue;
    // v46: coerce imported IVs to plain numbers. Everything else in a share
    // code is a lookup key (fails safe), but IVs flow toward display — a
    // crafted code could smuggle markup through them. Numbers only, always.
    const iv = entry.iv ? { atk: Math.max(0, Math.min(15, +entry.iv.atk || 0)),
                            def: Math.max(0, Math.min(15, +entry.iv.def || 0)),
                            hp:  Math.max(0, Math.min(15, +entry.iv.hp  || 0)) } : null;
    loaded.push(buildLoadoutEntry(mon, fast, bait, nuke, iv));
  }
  if(!loaded.length) return {ok:false, error:"Couldn't match that code to Pokémon in this roster."};
  squad = loaded;
  renderSquad();
  return {ok:true, count: loaded.length};
}

SHARE_BTN.addEventListener('click', ()=>{
  const code = encodeSquadCode();
  SHARE_BOX.classList.add('show');
  SHARE_BOX.innerHTML = `
    <textarea id="shareCodeArea" readonly>${code}</textarea>
    <div class="share-box-actions">
      <button class="share-copy-btn" id="shareCopyBtn">Copy code</button>
      <span class="share-hint">Send this to anyone — they paste it into "Import a team" to load your exact squad.</span>
    </div>
  `;
  document.getElementById('shareCopyBtn').addEventListener('click', ()=>{
    const area = document.getElementById('shareCodeArea');
    area.select();
    navigator.clipboard?.writeText(code).catch(()=>{});
    document.getElementById('shareCopyBtn').textContent = 'Copied ✓';
    setTimeout(()=>{ const b = document.getElementById('shareCopyBtn'); if(b) b.textContent = 'Copy code'; }, 1500);
  });
});

IMPORT_BTN.addEventListener('click', ()=>{
  SHARE_BOX.classList.add('show');
  SHARE_BOX.innerHTML = `
    <textarea id="importCodeArea" placeholder="Paste a team code here…"></textarea>
    <div class="share-box-actions">
      <button class="share-copy-btn" id="importLoadBtn">Load team</button>
      <span class="share-hint" id="importHint">This replaces your current squad.</span>
    </div>
  `;
  document.getElementById('importLoadBtn').addEventListener('click', ()=>{
    const code = document.getElementById('importCodeArea').value;
    const result = loadSquadFromCode(code);
    const hint = document.getElementById('importHint');
    if(result.ok){
      hint.textContent = `Loaded ${result.count} Pokémon ✓`;
      hint.style.color = 'var(--signal)';
      setTimeout(()=> SHARE_BOX.classList.remove('show'), 900);
    } else {
      hint.textContent = result.error;
      hint.style.color = 'var(--danger)';
    }
  });
});

// ---- Type coverage grid: at-a-glance squad-wide weaknesses ----
function renderCoverageGrid(){
  if(!squad.length){ COVERAGE_GRID.innerHTML = ''; return; }
  const allTypes = Object.keys(TYPE_CHART);
  const tally = {};
  allTypes.forEach(t => tally[t] = {count:0, has4x:false});

  squad.forEach(m=>{
    const defTypes = (m.types||[]).filter(t=>t && t!=='none');
    const weaknesses = weaknessesFor(defTypes);
    weaknesses.forEach(w=>{
      tally[w.type].count++;
      if(w.mult >= 4) tally[w.type].has4x = true;
    });
  });

  const relevant = allTypes
    .map(t => ({type:t, ...tally[t]}))
    .filter(t => t.count > 0)
    .sort((a,b)=> b.count - a.count || (b.has4x - a.has4x));

  if(!relevant.length){
    COVERAGE_GRID.innerHTML = `<div class="coverage-grid-title">Type coverage</div><div class="share-hint">No shared weaknesses across your squad — solid spread.</div>`;
    return;
  }

  COVERAGE_GRID.innerHTML = `
    <div class="coverage-grid-title">Type coverage — what your squad is collectively weak to</div>
    <div class="coverage-cells">
      ${relevant.map(t=>{
        const weakClass = t.count >= 3 ? 'weak-3' : t.count === 2 ? 'weak-2' : 'weak-1';
        return `
        <div class="coverage-cell ${weakClass}">
          ${typeBadgeHtml(t.type)}
          <span class="coverage-count">${t.count}/${squad.length} weak${t.has4x ? ' (4x!)' : ''}</span>
        </div>`;
      }).join('')}
    </div>
  `;
}

// ---- SQUAD ANALYSIS (v29 — rewritten) ---------------------------------------
//
// ⚠ WHAT WAS BROKEN, AND FOR HOW LONG:
// This used to call the Claude API for the write-up, with a "local heuristic"
// as a silent fallback. But the call carried NO API KEY — it only worked inside
// Claude's sandbox, which proxies it. On the real Netlify site it failed EVERY
// SINGLE TIME, silently, and fell back to the heuristic. The founder had never
// once seen the AI path in production.
//
// And the fallback was this:
//     score = 55 + strengths*10 - risks*10
// A hardcoded 55 that cancels itself out. THAT was the infamous "Dialga/Mewtwo/
// Groudon = 55/100" bug on the roadmap since handoff v4. It was never a subtle
// scoring issue. It was a constant. And it had no concept of league at all.
//
// Worse: in v13 I "fixed" the league problem by adding league context to the AI
// PROMPT — a code path production never reaches — then wrote it up as solved in
// two handoffs without ever clicking Analyze on the live site.
//
// So: no API, no fallback, no silent failure. The local scorer is now the real
// one, built on the v25 threat engine, and it knows what league it's in.
function analyzeSquad(){
  ANALYZE_BTN.disabled = true;
  syncAnalyze2();

  // The radar spinner is NOT theatre. The scorer genuinely runs in ~20-60ms, so
  // on a normal squad this never appears — and it shouldn't, because the result
  // really is instant. It only shows if the work actually exceeds 180ms (a slow
  // phone, a cold cache, a heavier sweep). A spinner that fires when nothing is
  // slow is a lie told with an animation.
  ANALYSIS.innerHTML = `
    <div class="analysis-loading" id="analysisLoading">
      <div class="radar-spin" aria-hidden="true">
        <span class="rs-ring"></span>
        <span class="rs-ring"></span>
        <span class="rs-ring"></span>
        <span class="rs-sweep"></span>
        <span class="rs-dot"></span>
      </div>
      <div class="rs-text">Sweeping the meta…</div>
    </div>`;
  const loader = document.getElementById('analysisLoading');
  const revealTimer = setTimeout(()=>{ if(loader) loader.classList.add('show'); }, 180);

  setTimeout(()=>{
    try{
      renderAnalysis(scoreSquadReal());
      // Take them to the result. Nothing is more annoying than an app that
      // computes something and leaves you scrolled somewhere else.
      requestAnimationFrame(()=>{
        const card = ANALYSIS.querySelector('.analysis-card') || ANALYSIS;
        card.scrollIntoView({behavior:smooth(), block:'center'});
      });
    }catch(err){
      console.error(err);
      ANALYSIS.innerHTML = `<div class="analysis-loading show">${mark('warning')} Analysis failed: ${err.message}</div>`;
    }finally{
      clearTimeout(revealTimer);
      ANALYZE_BTN.disabled = squad.length < 2;
      syncAnalyze2();
    }
  }, 20);
}
ANALYZE_BTN.addEventListener('click', analyzeSquad);
function syncAnalyze2(){
  const b = document.getElementById('analyzeBtn2');
  if(b) b.disabled = ANALYZE_BTN.disabled;
  applyStickyMorph();
}
(function(){
  const b = document.getElementById('analyzeBtn2');
  if(b) b.addEventListener('click', ()=>{ if(!ANALYZE_BTN.disabled) ANALYZE_BTN.click(); });
})();

function tierLine(s){
  if(s < 35) return 'This squad has a hole you can drive a truck through.';
  if(s < 50) return 'Below viable. Fixable — but not as it stands.';
  if(s < 62) return 'Playable, with a real weakness you need to know about.';
  if(s < 74) return 'Solid. Nothing here embarrasses you.';
  if(s < 85) return 'Strong. Covers itself and applies pressure.';
  if(s < 93) return 'Meta-caliber. This squad has teeth.';
  return 'Frightening. Run it.';
}

function scoreSquadReal(){
  const league = LEAGUE_SELECT ? LEAGUE_SELECT.value : 'Great League';
  const CAP = league === 'Great League' ? 1500 : league === 'Ultra League' ? 2500 : null;
  const strengths = [], risks = [];
  let score = 0;

  const members = squad.map(e=>{
    const mon = POKEMON.find(p=>p.speciesId === e.speciesId) || e;
    return {
      e, mon,
      types: (e.types||[]).filter(t=>t && t!=='none').map(t=>t.toLowerCase()),
      /* a mega on the squad brings its bonus move to the fight, so squad
         scoring counts it. Old saved squads and old share codes have no
         `bonus` field at all — `||[]` is doing real work here, not defensive
         padding, because a v1 share code decoded today lands with it missing. */
      moves: [e.fast, e.bait, e.charged].concat(e.bonus || []).filter(Boolean)
    };
  });

  // ---- 1. SHARED NIGHTMARES (0-30) — the hole a real opponent drives through.
  // No previous version could see this: it asks which single Pokémon Tier-1s
  // MORE THAN ONE of your squad.
  // ⚠ BUG FOUND IN TESTING (v29): this originally used the display list, and an
  // earlier harness used the FULL list. Neither works. Dialga alone has 121
  // Tier-1 threats — compare full lists across 3 mons and an overlap is a
  // mathematical certainty, so EVERY squad got flagged as "swept" and scored an
  // identical 34/100. I had replaced "everything is 55" with "everything is 34".
  // The honest window is the top N threats BY THREAT SCORE: the ones that would
  // actually show up against you, not every legal counter in the game.
  const T1_WINDOW = 12;
  /* ⚠⚠ THE UNRATED GROUP IS READ OFF THE ORIGINAL RETURN, BEFORE .filter.
     `.filter` builds a NEW plain array and does not carry properties across,
     and the unrated megas ride on the returned array as a property. So this
     line used to drop every Master mega threatening the squad, silently, and
     Shared Nightmares - the largest bucket in the score - could not see one.
     Itachi found it. Semiu had named this exact shape as a future risk the day
     before; it was already live by then. */
  const unratedThreats = new Map();
  const t1sets = members.map(m=>{
    let list = [];
    try{
      const full = findNightmares(m.mon, 60);
      for(const u of (full.unratedMegas || [])){
        const e = unratedThreats.get(u.c.speciesName) || { n: 0 };
        e.n++; unratedThreats.set(u.c.speciesName, e);
      }
      list = full.filter(n=>n.tier===1)
                 .slice(0, T1_WINDOW);   // already sorted by threat desc
    }catch(e){}
    return new Set(list.map(n=>n.c.speciesName));
  });
  const counts = {};
  t1sets.forEach(set=> set.forEach(n=> counts[n]=(counts[n]||0)+1));
  const shared = Object.entries(counts).filter(([,c])=>c>=2).sort((a,b)=>b[1]-a[1]);
  const swept  = shared.filter(([,c])=>c===squad.length);

  if(swept.length){
    score += 2;
    risks.push(`${mark('warning')} <b>${swept.slice(0,3).map(s=>s[0]).join(', ')}</b> hard-counter${swept.length===1?'s':''} your <b>entire squad</b> — one switch and you have no answer.`);
  } else if(shared.length >= 3){
    score += 12;
    risks.push(`<b>${shared.slice(0,3).map(s=>s[0]).join(', ')}</b> each hard-counter 2 of your 3 — a shared soft spot.`);
  } else if(shared.length){
    score += 22;
    risks.push(`<b>${shared[0][0]}</b> hard-counters 2 of your 3.`);
  } else {
    score += 30;
    strengths.push('No single Pokémon hard-counters more than one member — nothing sweeps you.');
  }

  /* ⭐ THE UNRATED MEGAS, SAID BESIDE THE SCORE AND NEVER INSIDE IT. Master has
     no rating for a Mega, so there is no honest weight to add to a number -
     the board refuses to give them a tier for exactly that reason, and folding
     them in here would invent the weight it refused. So this is a risk line
     the reader can act on, and the score is untouched. It also means the
     sentence above ("nothing sweeps you") is no longer allowed to stand alone
     while an unrated Mega threatens two of three. */
  if(unratedThreats.size){
    const many = [...unratedThreats.entries()].filter(([,e]) => e.n >= 2)
                   .sort((x,y) => y[1].n - x[1].n);
    const top = (many.length ? many : [...unratedThreats.entries()]).slice(0,3).map(([n]) => n);
    risks.push(`${mark('ring')} <b>${top.join(', ')}</b> also threaten${top.length===1?'s':''} this squad, and ` +
      `${many.length ? `${many.length} of them hit two or more members` : 'they are Megas'} — but Master has no ` +
      `rating for a Mega, so <b>they are not counted in the score above</b>. Check their board directly.`);
  }

  // ---- 2. SHIELD PRESSURE (0-22)
  const baiters = members.filter(m => m.e.bait && (m.e.bait.energy||99) <= 45);
  const closers = members.filter(m => (m.e.charged && m.e.charged.power||0) >= 90);
  if(baiters.length >= 2 && closers.length >= 1){
    score += 22; strengths.push(`${baiters.length} cheap baits and a real closer — you can force shields, then punish.`);
  } else if(baiters.length >= 1 && closers.length >= 1){
    score += 16; strengths.push('Has a bait mover and a closer.');
  } else if(baiters.length >= 1){
    score += 10; risks.push('You can bait shields but lack a genuine closer to punish them.');
  } else {
    score += 3;  risks.push('No cheap bait move — shields will be almost impossible to draw out.');
  }

  // ---- 3. DEFENSIVE OVERLAP (0-22) — a shared weakness is how squads die.
  const allTypes = Object.keys(TYPE_CHART);
  const weakN = {};
  allTypes.forEach(atk=>{
    let n = 0;
    members.forEach(m=>{ if(defMult(atk, m.types) >= 1.6) n++; });
    if(n) weakN[atk] = n;
  });
  const universal = Object.entries(weakN).filter(([,n])=>n===squad.length).map(([t])=>t);
  const double    = Object.entries(weakN).filter(([,n])=>n===2).map(([t])=>t);
  if(universal.length){
    score += 3;
    risks.push(`${mark('warning')} <b>Every member</b> is weak to <b>${universal.join(', ')}</b> — a stacked ${universal[0]} lead beats your whole team.`);
  } else if(double.length >= 3){
    score += 10; risks.push(`Two of three are weak to ${double.slice(0,3).join(', ')}.`);
  } else if(double.length){
    score += 16; risks.push(`Two of three share a <b>${double[0]}</b> weakness.`);
  } else {
    score += 22; strengths.push('No shared weakness — the squad covers itself defensively.');
  }

  // ---- 4. OFFENSIVE COVERAGE (0-14)
  const wallsYou = allTypes.filter(dt =>
    members.every(m => m.moves.reduce((b,mv)=>
      Math.max(b, defMult((mv.type||'').toLowerCase(), [dt])), 0) < 1.0)
  );
  if(!wallsYou.length){
    score += 14; strengths.push('Nothing resists your entire squad — you always have an answer.');
  } else if(wallsYou.length <= 2){
    score += 8;  risks.push(`<b>${wallsYou.join(' and ')}</b> types resist everything you carry.`);
  } else {
    score += 3;  risks.push(`${wallsYou.length} types resist your whole squad — you'll get walled.`);
  }

  // ---- 5. BULK SPREAD (0-12)
  const bulks = members.map(m=>m.e.bulk.label);
  const uniq = new Set(bulks);
  if(uniq.size >= 2 && !bulks.every(b=>b==='Fragile')){
    score += 12; strengths.push(`Mixed bulk (${[...uniq].join(' / ')}) — you have both a wall and a hitter.`);
  } else if(bulks.every(b=>b==='Fragile')){
    score += 2;  risks.push('All members are Fragile — one wrong read and the team folds.');
  } else {
    score += 7;  risks.push(`All members are ${bulks[0]} — one bad matchup hits everyone the same way.`);
  }

  // ---- FATAL FLAWS CAP THE SCORE ----
  // Additive scoring alone lets a squad paper over a run-ending hole with good
  // bait and nice bulk. Validation caught this: three Fire types all weak to
  // Water scored 73 — higher than a genuinely good core. A hole a truck fits
  // through is not a deduction. It is a ceiling.
  let cap = 99;
  if(swept.length)         cap = Math.min(cap, 34);
  if(universal.length)     cap = Math.min(cap, 42);
  if(baiters.length === 0) cap = Math.min(cap, 62);
  score = Math.max(5, Math.min(cap, Math.round(score)));

  const leagueNote = league === 'Master League'
    ? 'Master League — no CP cap, so big stats and legendaries are the baseline here, not a flex. Scored on ML\'s own scale.'
    : `${league} — ${CAP} CP cap. Bulk and cost-efficiency matter more than raw power.`;

  // battle order
  let order = null;
  if(squad.length === 3){
    const byBulk = [...squad].sort((a,b)=>{
      const r = {Tanky:3, Bulky:2, Moderate:1, Fragile:0};
      return (r[b.bulk.label]||0) - (r[a.bulk.label]||0);
    });
    const lead = byBulk[0];
    const closer = [...squad].filter(m=>m!==lead).sort((a,b)=>b.cycleDps-a.cycleDps)[0];
    const switcher = squad.find(m=>m!==lead && m!==closer);
    order = [
      {role:'Lead',   name:lead.speciesName,   why:`${lead.bulk.label} bulk — can absorb an unknown opener`},
      {role:'Switch', name:switcher.speciesName, why:`Reactive answer, ${switcher.role.toLowerCase()}`},
      {role:'Closer', name:closer.speciesName, why:`Hits hardest (${closer.cycleDps.toFixed(1)} dmg/sec)`}
    ];
  }

  return {
    synergy_score: score,
    tagline: tierLine(score),
    verdict: leagueNote,
    strengths: strengths.length ? strengths : ['Nothing is carrying this build.'],
    risks: risks.length ? risks : ['No structural weaknesses found.'],
    order,
    fit: leagueFit(members, league),
    league,
    // ⚠ WHAT ACTUALLY DROVE THE NUMBER, CARRIED OUT WITH IT. The founder ran his
    // squad, switched league, ran again and got the SAME percentage — and told
    // me, because it read like the analysis had not re-run. It had: the threat
    // underneath went Togedemaru -> Tinkaton -> Melmetal/Raikou/Hippowdon. Both
    // capped leagues simply landed in the same scoring bucket.
    // A SCORE THAT STAYS THE SAME WHILE ITS REASON CHANGES COMPLETELY READS AS
    // A SCORE THAT DID NOT RUN. So the reason ships beside the score.
    topThreat: shared.length ? shared[0][0] : null
  };
}


function renderAnalysis(r){
  const orderHtml = r.order ? `
      <div class="order-row">
        <div class="ac-label good" style="margin-bottom:10px;font-style:italic;">Suggested order</div>
        <div class="order-grid">
          ${r.order.map(o=>`
            <div class="order-card">
              <div class="order-role">${o.role}</div>
              <div class="order-name">${o.name}</div>
              <div class="order-why">${o.why}</div>
            </div>`).join('')}
        </div>
      </div>` : '';

  /* ---- SMART LEAGUE SWITCHER ------------------------------------------------
     Only speaks when it has a fact. A species whose ceiling is under the cap can
     never be built to the cap — that is not an opinion about the pick, it is the
     size of the box it is allowed to grow into. Silent when everything fits. */
  const f = r.fit || {};
  let fitHtml = '';
  if(f.masterGap){
    const g = f.masterGap;
    fitHtml = `
      <div class="fit-note fit-all">
        <div class="fit-head">${mark('warning')} Undersized for Master League</div>
        <ul class="fit-list">
          <li>Master has <b>no CP cap</b>, so nothing here is "short of the cap" — but your biggest ceiling is <b>${g.best}</b> CP against a meta whose median ceiling is <b>${g.median}</b>, measured across the <b>${g.poolSize}</b> ranked Master picks this app ships.</li>
          ${g.under.map(u=>`<li><b>${u.name}</b> tops out at <b>${u.ceiling}</b> — <b>${u.underMeta}</b> below that median.</li>`).join('')}
        </ul>
        ${f.suggested ? `<div class="fit-move">You may be in the wrong league — this squad fills out in <b>${f.suggested}</b>.</div>` : ''}
      </div>`;
  } else if(f.crushedOnes && f.crushedOnes.length){
    /* TOO BIG for this league — the other half of "am I in the wrong league?" */
    const all = f.crushedOnes.length === (f.rows||[]).length;
    fitHtml = `
      <div class="fit-note ${all ? 'fit-all' : ''}">
        <div class="fit-head">${mark('warning')} ${all ? 'This squad is too big for this league' : `${f.crushedOnes.length} of these are too big for this league`}</div>
        <ul class="fit-list">
          ${f.crushedOnes.map(c=>`<li><b>${c.name}</b> hits the ${f.cap} cap at <b>level ${c.crushed.atCap}</b> — the mons this app ranks for ${r.league} sit around <b>level ${c.crushed.med}</b> there. It is being squeezed into a fraction of itself.</li>`).join('')}
        </ul>
        ${f.suggested && f.suggested !== r.league ? `<div class="fit-move">You may be in the wrong league — this squad fills out in <b>${f.suggested}</b>.</div>` : ''}
      </div>`;
  } else if(f.shortOnes && f.shortOnes.length){
    const all = f.shortOnes.length === (f.rows||[]).length;
    const list = f.shortOnes.map(s =>
      `<li><b>${s.name}</b> tops out at <b>${s.ceiling}</b> CP — <b>${s.short}</b> under the ${f.cap} cap, at 15/15/15 and level 50. It can never arrive full size here.</li>`
    ).join('');
    const move = f.suggested && f.suggested !== r.league
      ? `<div class="fit-move">You may be in the wrong league — this squad fills out in <b>${f.suggested}</b>.</div>` : '';
    fitHtml = `
      <div class="fit-note ${all ? 'fit-all' : ''}">
        <div class="fit-head">${mark('warning')} ${f.shortOnes.length === 1 ? 'One of these' : `${f.shortOnes.length} of these`} can't reach the cap</div>
        <ul class="fit-list">${list}</ul>
        ${move}
      </div>`;
  }
  /* And what actually drove the number, so switching leagues never again looks
     like nothing happened. */
  const threatHtml = r.topThreat
    ? `<div class="fit-driver">Scored against <b>${r.league}</b>'s meta — the threat setting this score is <b>${r.topThreat}</b>.</div>`
    : '';

  ANALYSIS.innerHTML = `
    <div class="analysis-card">
      <div class="analysis-head">
        <div class="analysis-eyebrow">threat engine // squad analysis</div>
        <div class="score-badge">${r.synergy_score}<span>/100</span></div>
      </div>
      <div class="analysis-verdict">"${r.tagline}" ${r.verdict}</div>
      ${fitHtml}${threatHtml}
      <div class="analysis-cols">
        <div>
          <div class="ac-label good">Strengths</div>
          <ul>${(r.strengths||[]).map(s=>`<li>${s}</li>`).join('')}</ul>
        </div>
        <div>
          <div class="ac-label risk">Risks</div>
          <ul>${(r.risks||[]).map(s=>`<li>${s}</li>`).join('')}</ul>
        </div>
      </div>
      ${orderHtml}
    </div>
  `;

  if(r.synergy_score >= 95) launchConfetti(ANALYSIS.querySelector('.analysis-card'));
}

function launchConfetti(container){
  if(!container) return;
  const pieces = [['star','#d69a00'],['blast','#ff8a3d'],['cup','#d69a00'],['star','#4de8c9'],['blast','#d6217a']];   /* U2: our own marks */
  for(let i=0; i<24; i++){
    const span = document.createElement('span');
    span.className = 'confetti-piece';
    const [mk, col] = pieces[Math.floor(Math.random()*pieces.length)];
    span.innerHTML = mark(mk); span.style.color = col;
    span.style.left = (Math.random()*100) + '%';
    span.style.animationDelay = (Math.random()*0.4) + 's';
    span.style.animationDuration = (1.6 + Math.random()*0.8) + 's';
    span.style.fontSize = (14 + Math.random()*12) + 'px';
    container.appendChild(span);
    setTimeout(()=> span.remove(), 2800);
  }
}
renderSquad();

// ---- Save Team / Saved Teams (persistent, per-account) ------------------

const TIER_FEATURES = {
  free: [
    {icon:'search', title:'Full calculator access', desc:'Damage/energy numbers, squad builder, and synergy analysis — always free.'},
    {icon:'ban', title:'No saved teams', desc:'Builds reset when you close the tool.'}
  ],
  scout: [
    {icon:'save', title:'1 saved team per league', desc:'Lock in your best Great, Ultra, and Master League build.'},
    {icon:'refresh', title:'Swap anytime', desc:'Overwrite your save whenever you want to try something new.'}
  ],
  vanguard: [
    {icon:'save', title:'3 saved teams per league', desc:'Keep multiple builds ready per league — no overwriting required.'},
    {icon:'♛', title:'Full vault access', desc:'The most save slots, the most flexibility.'}
  ]
};

function renderTierUI(){
  const tier = account.tier || 'free';
  [...TIER_CARDS_EL.querySelectorAll('.tier-card')].forEach(c=>{
    c.classList.toggle('selected', c.dataset.tier === tier);
  });
  TSB_ICON.textContent = TIER_ICONS[tier] || '♟';
  TSB_NAME.textContent = TIER_LABELS[tier] || 'Free';

  const banner = document.getElementById('tierStatusBanner');
  if(banner){
    banner.classList.remove('tier-free','tier-scout','tier-vanguard');
    banner.classList.add('tier-' + tier);
    let sparkles = banner.querySelector('.tsb-sparkles');
    if(sparkles) sparkles.remove();
    if(tier === 'scout' || tier === 'vanguard'){
      const count = tier === 'vanguard' ? (2 + Math.floor(Math.random()*3)) : (1 + Math.floor(Math.random()*3));
      // Scout's stars lean toward the right side; Vanguard spreads across the whole banner.
      const leftRange = tier === 'vanguard' ? [6, 92] : [52, 94];
      const dots = Array.from({length:count}, (_,i)=>{
        const left = leftRange[0] + Math.random()*(leftRange[1]-leftRange[0]);
        return `<span class="sparkle" style="left:${left.toFixed(1)}%; top:${10+Math.random()*70}%; animation-delay:${(i*0.35).toFixed(2)}s;">✦</span>`;
      }).join('');
      const shootingStar = tier === 'vanguard' ? `<span class="shooting-star"></span>` : '';
      banner.insertAdjacentHTML('beforeend', `<div class="tsb-sparkles">${dots}${shootingStar}</div>`);
    }
  }

  const feats = TIER_FEATURES[tier] || [];
  TIER_FEATURE_LIST.innerHTML = feats.map(f => `
    <div class="tf-row">
      <div class="tf-icon">${/^[a-z-]+$/.test(f.icon) ? mark(f.icon) : f.icon}</div>
      <div><div class="tf-title">${f.title}</div><div class="tf-desc">${f.desc}</div></div>
    </div>`).join('');

  if(tier === 'vanguard'){
    TIER_CTA.textContent = "You're at the top tier ✓";
    TIER_CTA.disabled = true;
  } else if(tier === 'scout'){
    TIER_CTA.textContent = 'Want more room? Go Vanguard';
    TIER_CTA.disabled = false;
  } else {
    TIER_CTA.textContent = "Don't lose your progress — join here";
    TIER_CTA.disabled = false;
  }
}

[...TIER_CARDS_EL.querySelectorAll('.tier-card')].forEach(card => {
  card.addEventListener('click', ()=>{
    account.tier = card.dataset.tier;
    persistAccount();
    renderTierUI();
    renderSavedTeams();
    updateVipTierStatus();
  });
});

TIER_CTA.addEventListener('click', ()=>{
  if(TIER_CTA.disabled) return;
  TIER_CARDS_EL.scrollIntoView({behavior:smooth(), block:'center'});
  TIER_CARDS_EL.style.transition = 'box-shadow .3s ease';
  TIER_CARDS_EL.style.boxShadow = '0 0 0 3px rgba(var(--glow-rgb),0.3)';
  setTimeout(()=>{ TIER_CARDS_EL.style.boxShadow = 'none'; }, 900);
});

async function loadAccount(){
  try{
    const res = await window.storage.get(ACCOUNT_KEY, false);
    if(res && res.value){
      account = JSON.parse(res.value);
      account.teams = account.teams || {};
      account.tier = account.tier || 'free';
    }
  }catch(err){
    // no saved account yet — defaults stand
  }
  renderTierUI();
  renderSavedTeams();
}

async function persistAccount(){
  try{
    await window.storage.set(ACCOUNT_KEY, JSON.stringify(account), false);
  }catch(err){
    SAVE_MSG.textContent = 'Could not save — storage unavailable right now.';
  }
}

SAVE_BTN.addEventListener('click', async ()=>{
  const league = LEAGUE_SELECT.value;
  const cap = TIER_CAPS[account.tier] ?? 0;
  const existing = account.teams[league] || [];

  if(cap === 0){
    SAVE_MSG.innerHTML = `Saving teams needs a <b style="color:var(--amber)">Scout</b> or <b style="color:var(--amber)">Vanguard</b> membership. Try a tier in the demo dropdown below.`;
    return;
  }

  if(existing.length >= cap){
    SAVE_MSG.innerHTML = `You've used all ${cap} ${TIER_LABELS[account.tier]} slot${cap>1?'s':''} for ${league}. ${account.tier==='scout' ? 'Upgrade to Vanguard for 3 per league, or delete' : 'Delete'} one below to save a new one.`;
    return;
  }

  const entry = {id: Date.now(), name: null, squad: JSON.parse(JSON.stringify(squad))};
  account.teams[league] = [...existing, entry];
  await persistAccount();
  SAVE_MSG.textContent = `Saved to ${league} (${account.teams[league].length}/${cap} slots used). Tap the pencil in the vault to name it.`;
  renderSavedTeams();
});

function loadSavedTeam(league, id){
  const entry = (account.teams[league]||[]).find(t => t.id === id);
  if(!entry) return;
  squad = JSON.parse(JSON.stringify(entry.squad));
  LEAGUE_SELECT.value = league;
  renderSquad();
  window.scrollTo({top: SQUAD_SLOTS.getBoundingClientRect().top + window.scrollY - 100, behavior:smooth()});
}

async function deleteSavedTeam(league, id){
  account.teams[league] = (account.teams[league]||[]).filter(t => t.id !== id);
  await persistAccount();
  renderSavedTeams();
}

// Team names are user-typed text rendered into HTML — escape, always.
/* U2 · OUR OWN MARKS (Oct 3 2026; Marth: "use our own logo/emojis"). mark('hook') returns one drawn mark from the
   sheet at the top of index.html, sized to the text around it and coloured by it. An unknown name throws, so a typo
   can never ship as an empty box. Only for HTML sinks: an <option>, a title or a toast's textContent cannot hold one.
   (A function declaration with the lookup inside, so it works from code that runs before this line does.) */
function mark(name, cls){
  const s = document.getElementById('bn-' + name);
  if(!s || s.tagName.toLowerCase() !== 'symbol') throw new Error('no drawn mark "' + name + '"');
  return '<svg class="bn-mark' + (cls ? ' ' + cls : '') + '" aria-hidden="true" focusable="false"><use href="#bn-' + name + '"/></svg>';
}
/* U3 S4 (Oct 3): every smooth scroll asks this, so a phone set to "reduce motion" jumps instead of gliding. A
   function, not a constant: the setting can change while the page is open. */
function smooth(){ return (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches) ? "auto" : "smooth"; }
function escName(s){ return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

function renderSavedTeams(){
  const cap = TIER_CAPS[account.tier] ?? 0;
  SAVED_TEAMS_EL.innerHTML = LEAGUES.map(league => {
    const teams = account.teams[league] || [];
    const cards = teams.map(t => {
      const names = t.squad.map(m=>m.speciesName).join(' · ');
      // v40: nameable teams. Saving is already premium-gated, so anyone with
      // a card here has earned the pen. Unnamed teams read as before.
      const title = t.name
        ? `<div class="saved-card-title">${escName(t.name)}</div><div class="saved-card-names sub">${names}</div>`
        : `<div class="saved-card-names">${names}</div>`;
      return `
        <div class="saved-card">
          ${title}
          <div class="saved-card-actions">
            <button class="load-btn" data-league="${league}" data-id="${t.id}">load</button>
            <button class="rename-btn" data-league="${league}" data-id="${t.id}" title="Name this team" aria-label="Name this team">${mark('pencil')}</button>
            <button class="del" data-league="${league}" data-id="${t.id}">delete</button>
          </div>
        </div>`;
    });
    const emptySlots = Math.max(0, cap - teams.length);
    for(let i=0;i<emptySlots;i++){
      cards.push(`<div class="saved-empty-slot">Empty ${league} slot</div>`);
    }
    return `
      <div class="league-block">
        <div class="league-block-head"><b>${league}</b><span>${teams.length}/${cap} used</span></div>
        <div class="saved-grid">${cards.join('')}</div>
      </div>`;
  }).join('');

  [...SAVED_TEAMS_EL.querySelectorAll('.load-btn')].forEach(btn=>{
    btn.addEventListener('click', ()=> loadSavedTeam(btn.dataset.league, Number(btn.dataset.id)));
  });
  [...SAVED_TEAMS_EL.querySelectorAll('.del')].forEach(btn=>{
    btn.addEventListener('click', ()=> deleteSavedTeam(btn.dataset.league, Number(btn.dataset.id)));
  });
  [...SAVED_TEAMS_EL.querySelectorAll('.rename-btn')].forEach(btn=>{
    btn.addEventListener('click', ()=> startRenameTeam(btn));
  });
}

// Inline rename: the card's title swaps to an input right where it sits —
// no prompt() (ugly on iOS), no modal. Enter or tap-away commits; empty
// clears the name and the card falls back to its species list.
function startRenameTeam(btn){
  const league = btn.dataset.league, id = Number(btn.dataset.id);
  const entry = (account.teams[league]||[]).find(t => t.id === id);
  if(!entry) return;
  const card = btn.closest('.saved-card');
  const titleEl = card.querySelector('.saved-card-title') || card.querySelector('.saved-card-names');
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'saved-name-input';
  input.maxLength = 24;
  input.placeholder = 'Team name…';
  input.value = entry.name || '';
  titleEl.replaceWith(input);
  input.focus(); input.select();
  let done = false;
  async function commit(){
    if(done) return; done = true;
    const v = input.value.trim().slice(0,24);
    entry.name = v || null;
    await persistAccount();
    renderSavedTeams();
  }
  input.addEventListener('keydown', e => { if(e.key === 'Enter'){ e.preventDefault(); input.blur(); } });
  input.addEventListener('blur', commit);
}

loadAccount();

// v49: THE SECRET DEX 🥚 — type "pokedex" (or "dex") into search. No mon
// matches those words, nothing in the UI hints at it. The ones who know, know.
// Built lazily on first summon; holds the body lock politely (the watchdog
// above was taught to respect it); tap a face for the big official artwork.
function openSecretDex(){
  let dex = document.getElementById('secretDex');
  if(!dex){
    dex = document.createElement('div');
    dex.id = 'secretDex';
    const seen = new Map();
    /* v81: two species carry brackets in PvPoke's names and were cut to "Type" and "Mime"; they are Type: Null and Mime Jr. */
    const dexName = s => SPRITE_PAREN_NAME.test(s) ? s.replace(' (Null)', ': Null').replace(' (Jr)', ' Jr.') : s.replace(/\s*\(.*\)$/,'');
    POKEMON.forEach(p => { if(p.dex && !seen.has(p.dex)) seen.set(p.dex, dexName(p.speciesName)); });
    const cells = [...seen.entries()].sort((a,b)=>a[0]-b[0]).map(([d,n]) => {
      // v72: the Secret Dex used to go STATIC after #649 (Genesect) — it never got the
      // main app's v55 animated fix. Now post-Genesect mons use Pokémon Showdown's
      // animated set (slug from the base name), matching spriteImg(); any miss falls
      // to the static PNG, then vanishes. No broken icons, ever.
      const slug = n.toLowerCase().replace(/[^a-z0-9]/g,'');
      const staticSrc = 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/'+d+'.png';
      const src = d<=649
        ? 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/versions/generation-v/black-white/animated/'+d+'.gif'
        : (slug ? 'https://play.pokemonshowdown.com/sprites/ani/'+slug+'.gif' : staticSrc);
      return `<div class="sdex-cell" data-d="${d}" data-n="${escName(n)}"><img loading="lazy" src="${src}" alt="" data-static="${staticSrc}" onerror="if(this.src!==this.dataset.static){this.src=this.dataset.static;}else{this.remove();}"><div>#${d} ${escName(n)}</div></div>`;
    }).join('');
    dex.innerHTML = `<div class="sdex-head"><span class="sdex-title">THE SECRET DEX</span><button class="sdex-close" aria-label="Close">×</button></div>
      <div class="sdex-sub">${seen.size} mons · tap a face for the big artwork · you found this. — for Marth &amp; Rouge</div>
      <div class="sdex-grid">${cells}</div><div id="sdexBig"><img id="sdexBigImg" alt=""><span id="sdexBigName"></span></div>`;
    document.body.appendChild(dex);
    dex.querySelector('.sdex-close').addEventListener('click', closeSecretDex);
    dex.querySelector('.sdex-grid').addEventListener('click', (e)=>{
      const c = e.target.closest('.sdex-cell'); if(!c) return;
      const img = document.getElementById('sdexBigImg');
      img.src = 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/' + c.dataset.d + '.png';
      img.onerror = ()=>{ img.onerror = null; img.src = 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/' + c.dataset.d + '.png'; };
      document.getElementById('sdexBigName').textContent = '#' + c.dataset.d + ' ' + c.dataset.n;
      document.getElementById('sdexBig').classList.add('show');
    });
    dex.querySelector('#sdexBig').addEventListener('click', (e)=>{ e.currentTarget.classList.remove('show'); });
  }
  dex.classList.add('show');
  dex.scrollTop = 0;
  lockBodyScroll(true);
}
// v50: THE KONAMI CODE 🕹️ — up up down down left right left right B A.
// The founder grew up on GameCube and Atari; this one is for him. Works
// anywhere on a keyboard (ignored while typing in a field — the search bar
// has its own summoning word). Thirty lives, one Dex.
(function(){
  const CODE = ['ArrowUp','ArrowUp','ArrowDown','ArrowDown','ArrowLeft','ArrowRight','ArrowLeft','ArrowRight','KeyB','KeyA'];
  let pos = 0;
  document.addEventListener('keydown', (e)=>{
    const tag = (e.target && e.target.tagName) || '';
    if(tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if(e.code === CODE[pos]){
      pos++;
      if(pos === CODE.length){ pos = 0; console.log('%c30 LIVES. WELCOME, PLAYER ONE.', 'color:#f80;font-weight:bold'); openSecretDex(); }
    } else {
      pos = (e.code === CODE[0]) ? 1 : 0;
    }
  });
})();

function closeSecretDex(){
  const dex = document.getElementById('secretDex');
  if(dex && dex.classList.contains('show')){ dex.classList.remove('show'); lockBodyScroll(false); }
}

// v48: compact-mode toggle — one tap brings the IV tools back.
document.addEventListener('click', (e)=>{
  if(e.target && e.target.id === 'ivZoneToggle') RESULT.classList.remove('compact-ivs');
});

// ---- v46: TAP TOOLTIPS — the review's sharpest rookie finding. Every stat
// explanation in this app lived in title attributes, which REQUIRE A MOUSE.
// On the device most users hold, our own explanations were unreachable.
// Now: on touch devices, tapping any non-interactive element that carries a
// title shows its text in a bubble. Interactive elements (buttons, selects,
// links) keep their normal behavior. Tap anywhere else to dismiss.
(function(){
  const isTouch = (window.matchMedia && (matchMedia('(hover: none)').matches || matchMedia('(pointer: coarse)').matches)) || ('ontouchstart' in window);
  if(!isTouch) return; // touch only — hover devices already have tooltips
  let bubble = null;
  function dismiss(){ if(bubble){ bubble.remove(); bubble = null; } }
  document.addEventListener('click', (e)=>{
    const el = e.target.closest('[title]');
    // v46 fix: nightmare cards are <button>s for accessibility, so "any
    // interactive ancestor" disqualified every stat inside them. The right
    // rule: only skip when the TITLED ELEMENT ITSELF is a control (the ⚡
    // analyze button keeps analyzing) or the tap landed on a form field.
    const interactive = el && (el.matches('button, select, input, textarea, a, option, label, [role="button"]')
                        || e.target.closest('select, input, textarea, option'));
    if(!el || interactive || !el.getAttribute('title')){ dismiss(); return; }
    e.stopPropagation();           // a stat tap explains the stat — it doesn't
    e.preventDefault();            // trigger the card underneath it
    dismiss();
    bubble = document.createElement('div');
    bubble.className = 'tap-tip';
    bubble.textContent = el.getAttribute('title');
    document.body.appendChild(bubble);
    const r = el.getBoundingClientRect(), bw = Math.min(280, window.innerWidth - 24);
    bubble.style.maxWidth = bw + 'px';
    const bh = bubble.offsetHeight, bwActual = bubble.offsetWidth;
    let top = r.top - bh - 10; if(top < 8) top = r.bottom + 10;
    let left = r.left + r.width/2 - bwActual/2;
    left = Math.max(12, Math.min(left, window.innerWidth - bwActual - 12));
    bubble.style.top = (top + window.scrollY) + 'px';
    bubble.style.left = left + 'px';
    setTimeout(dismiss, 4200);     // self-clears; next tap also clears
  }, true);
  window.addEventListener('scroll', dismiss, {passive:true});
})();

// ---- v40: dwell glow — the founder's read of the moment of hesitation. ----
// Someone scrolls to the squad panel, sits there 10–15s, unsure what's next.
// After 12s of the panel actually being on screen (with a squad started),
// Analyze / Save team / Clear squad breathe softly. Clicking any of them —
// or analyzing — retires the glow for the session; it's a hint, not a nag.
(function(){
  const panel = document.getElementById('squadPanel');
  if(!panel || !('IntersectionObserver' in window)) return;
  const targets = ['analyzeBtn','saveBtn','clearBtn'].map(id=>document.getElementById(id)).filter(Boolean);
  let timer = null, fired = false, retired = false;
  function glow(on){ targets.forEach(b=>b.classList.toggle('dwell-glow', on)); }
  const obs = new IntersectionObserver((entries)=>{
    const vis = entries[0].isIntersecting;
    if(retired) return;
    if(vis && !fired && !timer && squad.length >= 1){
      timer = setTimeout(()=>{ timer = null; if(!retired && squad.length >= 1){ fired = true; glow(true); } }, 12000);
    } else if(!vis && timer){
      clearTimeout(timer); timer = null;   // left before the moment ripened
    }
  }, {threshold: 0.4});
  obs.observe(panel);
  targets.forEach(b=>b.addEventListener('click', ()=>{ retired = true; glow(false); if(timer){ clearTimeout(timer); timer = null; } obs.disconnect(); }));
})();

// ---- Bottom tab bar: Teams / Profile ----
const TAB_TEAMS = document.getElementById('tabTeams');
const TAB_PROFILE = document.getElementById('tabProfile');
const PROFILE_OVERLAY = document.getElementById('profileOverlay');
const PROFILE_CLOSE = document.getElementById('profileClose');
const ACCT_ICON = document.getElementById('acctIcon');
const ACCT_TIER_NAME = document.getElementById('acctTierName');
const ACCT_TIER_SUB = document.getElementById('acctTierSub');
const ACCT_MANAGE_BTN = document.getElementById('acctManageBtn');
const ACCT_RESET_BTN = document.getElementById('acctResetBtn');

function renderAccountPanel(){
  ACCT_ICON.textContent = TIER_ICONS[account.tier] || '♟';
  ACCT_TIER_NAME.textContent = `${TIER_LABELS[account.tier] || 'Free'} member`;
  const total = LEAGUES.reduce((sum, l) => sum + (account.teams[l]||[]).length, 0);
  ACCT_TIER_SUB.textContent = `${total} saved team${total===1?'':'s'} across all leagues`;
}

function openProfile(){
  if(PROFILE_OVERLAY.classList.contains('show')) return;   // v71: idempotent
  /* U3 S3 (Oct 3): the accordion resets HERE, as the sheet opens — it used to reset 250 ms after a close, so a
     close-then-reopen inside that window collapsed the section that had just been opened */
  document.querySelectorAll('.profile-row').forEach(r=>r.classList.remove('open'));
  document.querySelectorAll('.profile-section').forEach(s=>s.classList.remove('show'));
  renderAccountPanel();
  PROFILE_OVERLAY.classList.add('show');
  TAB_PROFILE.classList.add('open');
  // v71: body overflow:hidden is ignored by iOS touch scrolling — the
  // founder could still scroll the page behind this sheet. Use the app's
  // refcounted, position:fixed lock (same one the mon tabs trust).
  lockBodyScroll(true);
}
function closeProfile(){
  if(!PROFILE_OVERLAY.classList.contains('show')) return;  // v71: guard — a
  // blind close must never decrement a lock some OTHER panel is holding
  PROFILE_OVERLAY.classList.remove('show');
  TAB_PROFILE.classList.remove('open');
  lockBodyScroll(false);
  // (U3 S3: the accordion now resets in openProfile, so Profile still always opens fresh — with no timer to race)
}

TAB_PROFILE.addEventListener('click', openProfile);
PROFILE_CLOSE.addEventListener('click', closeProfile);
PROFILE_OVERLAY.addEventListener('click', (e)=>{
  if(e.target === PROFILE_OVERLAY) closeProfile();
});
document.addEventListener('keydown', (e)=>{
  if(e.key === 'Escape' && PROFILE_OVERLAY.classList.contains('show')) closeProfile();
});

// Accordion rows inside the Profile sheet
[...document.querySelectorAll('.profile-row')].forEach(row=>{
  row.addEventListener('click', ()=>{
    const section = document.getElementById('profile' + row.dataset.section[0].toUpperCase() + row.dataset.section.slice(1) + 'Section');
    const wasOpen = row.classList.contains('open');
    // close all rows/sections first
    document.querySelectorAll('.profile-row').forEach(r=>r.classList.remove('open'));
    document.querySelectorAll('.profile-section').forEach(s=>s.classList.remove('show'));
    if(!wasOpen && section){
      row.classList.add('open');
      section.classList.add('show');
    }
  });
});

ACCT_MANAGE_BTN.addEventListener('click', ()=>{
  closeProfile();
  openVip();
});

ACCT_RESET_BTN.addEventListener('click', async ()=>{
  if(!confirm('Reset demo account? This clears your tier and all saved teams (local demo data only).')) return;
  account = {tier:'free', teams:{}};
  await persistAccount();
  renderAccountPanel();
  renderTierUI();
  renderSavedTeams();
});

// ---- Saved Teams: full-screen VIP overlay ----
const VIP_OVERLAY = document.getElementById('vipOverlay');
const VIP_CLOSE = document.getElementById('vipClose');
const VIP_LOADING = document.getElementById('vipLoading');
const VIP_CLOSE_BOTTOM = document.getElementById('vipCloseBottom');
const VIP_TIER_STATUS = document.getElementById('vipTierStatus');

const VAULT_MESSAGES = [
  'Unlocking your vault…',
  'Retrieving saved builds…',
  'Verifying membership tier…',
  'Loading your teams…'
];

function updateVipTierStatus(){
  VIP_TIER_STATUS.textContent = `${TIER_LABELS[account.tier] || 'Free'} member`;
}

function openVip(){
  if(VIP_OVERLAY.classList.contains('show')) return;       // v71: idempotent
  closeProfile();   // safe now: guarded no-op when profile isn't open
  VIP_OVERLAY.classList.add('show');
  lockBodyScroll(true);
  const msg = VAULT_MESSAGES[Math.floor(Math.random()*VAULT_MESSAGES.length)];
  VIP_LOADING.innerHTML = `<span class="scan-dot" style="display:inline-block;"></span><br>${msg}`;
  VIP_LOADING.style.display = 'block';
  SAVED_TEAMS_EL.style.display = 'none';
  updateVipTierStatus();
  setTimeout(()=>{
    VIP_LOADING.style.display = 'none';
    SAVED_TEAMS_EL.style.display = '';
    renderSavedTeams();
  }, 300 + Math.random()*150);
}

function closeVip(){
  if(!VIP_OVERLAY.classList.contains('show')) return;      // v71: guard
  VIP_OVERLAY.classList.remove('show');
  lockBodyScroll(false);
}

TAB_TEAMS.addEventListener('click', openVip);
VIP_CLOSE.addEventListener('click', closeVip);
VIP_CLOSE_BOTTOM.addEventListener('click', closeVip);
VIP_OVERLAY.addEventListener('click', (e)=>{
  if(e.target === VIP_OVERLAY) closeVip();
});
document.addEventListener('keydown', (e)=>{
  if(e.key === 'Escape' && VIP_OVERLAY.classList.contains('show')) closeVip();
});

// ---- Idle spin: background emblem does a slow rotation after 25s of no input ----
(function(){
  const inner = document.getElementById('markInner');
  if(!inner) return;

  function stopSpinGracefully(){
    if(!inner.classList.contains('spinning')) return;
    const m = getComputedStyle(inner).transform;
    let angle = 0;
    if(m && m !== 'none'){
      const match = m.match(/matrix\(([^)]+)\)/);
      if(match){
        const [a,b] = match[1].split(',').map(Number);
        angle = Math.atan2(b, a) * (180/Math.PI);
      }
    }
    // Find the shortest-path delta to the nearest clean N/E/S/W angle (0/90/180/270)
    const norm = ((angle % 360) + 360) % 360;
    let delta = Math.round(norm / 90) * 90 - norm;
    if(delta > 180) delta -= 360;
    if(delta < -180) delta += 360;
    const restAngle = angle + delta;

    inner.classList.remove('spinning');
    inner.style.setProperty('--from', angle + 'deg');
    inner.style.setProperty('--delta', delta + 'deg');
    inner.classList.add('decel-stop');
    setTimeout(()=>{
      inner.classList.remove('decel-stop');
      inner.style.setProperty('--rest', restAngle + 'deg'); // next spin resumes from exactly here
      inner.style.transform = `rotate(${restAngle}deg)`; // freeze precisely where the swivel ended — no jump
    }, 1850);
  }

  let lastActivity = Date.now();
  const markActivity = () => {
    lastActivity = Date.now();
    stopSpinGracefully();
  };
  ['mousemove','keydown','click','touchstart','scroll','wheel'].forEach(evt=>{
    window.addEventListener(evt, markActivity, {passive:true});
  });
  setInterval(()=>{
    if(Date.now() - lastActivity >= 25000 && !inner.classList.contains('decel-stop')){
      inner.classList.add('spinning');
    }
  }, 1000);
})();

// ---- Secret code: type NUKE or BAIT anywhere (not while typing in a field) ----
(function(){
  let buffer = '';
  window.addEventListener('keydown', (e)=>{
    const tag = (document.activeElement && document.activeElement.tagName) || '';
    if(tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if(e.key.length !== 1) return;
    buffer = (buffer + e.key).slice(-4).toUpperCase();
    if(buffer === 'NUKE') emojiShower('bomb', '#ff8a3d');
    if(buffer === 'BAIT') emojiShower('hook', '#4de8c9');
  });

  function emojiShower(mk, col){   /* U2: a shower of one drawn mark */
    for(let i=0; i<28; i++){
      const span = document.createElement('span');
      span.className = 'shower-piece';
      span.innerHTML = mark(mk); span.style.color = col;
      span.style.left = (Math.random()*100) + 'vw';
      span.style.animationDelay = (Math.random()*0.5) + 's';
      span.style.animationDuration = (1.8 + Math.random()*1.2) + 's';
      span.style.fontSize = (18 + Math.random()*16) + 'px';
      document.body.appendChild(span);
      setTimeout(()=> span.remove(), 3200);
    }
  }
})();

// ---- Long-idle wink: a small check-in if you truly walk away for a while ----
(function(){
  const hintEl = document.createElement('div');
  hintEl.className = 'idle-wink';
  hintEl.textContent = 'still there? 👀';
  document.body.appendChild(hintEl);

  let lastActivity = Date.now();
  let shown = false;
  const markActivity = () => {
    lastActivity = Date.now();
    if(shown){ hintEl.classList.remove('show'); shown = false; }
  };
  ['mousemove','keydown','click','touchstart','scroll'].forEach(evt=>{
    window.addEventListener(evt, markActivity, {passive:true});
  });
  setInterval(()=>{
    if(!shown && Date.now() - lastActivity >= 300000){ // 5 minutes
      hintEl.classList.add('show');
      shown = true;
    }
  }, 5000);
})();

// ---- Emblem tap: flexes, pings like a radar sweep. ----
// REFRESH REMOVED (Jul 12 '26, founder's call — too jarring). 27/28 of the time
// it's just the flex+ping, nothing else. Rare exception (1/28): it slowly cycles
// through 2-3 colors and a caption tumbles off it like it lost its grip on a carousel.
(function(){
  const ring = document.getElementById('outerRing');
  const ripple = document.getElementById('pingRipple');
  const hitArea = document.getElementById('tapHitArea');
  const emblem = document.getElementById('themeMark');
  const caption = document.getElementById('easterCaption');
  if(!ring || !ripple || !hitArea || !emblem || !caption) return;

  const EASTER_PALETTE = ['#4de8c9','#ff8a3d','#d69a00','#d6217a','#31586e'];

  hitArea.addEventListener('click', ()=>{
    ring.classList.remove('flex-ping');
    ripple.classList.remove('pinging');
    void ring.offsetWidth; // restart animation even on rapid re-taps
    ring.classList.add('flex-ping');
    ripple.classList.add('pinging');

    const isRare = Math.random() < (1/28);
    if(!isRare){
      return; // just the flex+ping — no more page reload
    }

    // Quick one-two color flash — not a sustained cycle. Flash A, change to B, back to normal.
    const shuffled = [...EASTER_PALETTE].sort(()=> Math.random()-0.5);
    const useThree = Math.random() < 0.5;
    const [colorA, colorB] = shuffled;
    const originalColor = ''; // empty string = revert to the CSS var, i.e. back to normal theme color

    emblem.style.color = colorA;
    setTimeout(()=>{ emblem.style.color = colorB; }, 400);
    if(useThree){
      setTimeout(()=>{ emblem.style.color = shuffled[2]; }, 800);
      setTimeout(()=>{ emblem.style.color = originalColor; }, 1200);
    } else {
      setTimeout(()=>{ emblem.style.color = originalColor; }, 800);
    }

    const rect = emblem.getBoundingClientRect();
    caption.textContent = 'oh! well i think that may have worked!';
    caption.style.top = Math.max(16, rect.top + rect.height/2 - 30) + 'px';
    caption.style.left = Math.max(16, rect.left + rect.width/2 - 110) + 'px';
    caption.classList.remove('falling');
    void caption.offsetWidth;
    caption.classList.add('show');

    setTimeout(()=> caption.classList.add('falling'), 1900); // starts tumbling off

    setTimeout(()=>{
      emblem.style.color = '';
      caption.classList.remove('show','falling');
    }, 3100); // whole moment lands inside the 2–3.5s window
  });
})();


;/* ---- split block boundary ---- */;


// ---- Pull-to-refresh (hook & bait themed) ---------------------------------
// Custom gesture, not relying on any browser-native pull-to-refresh (Safari
// doesn't have one anyway for standalone/home-screen web apps). Only engages
// when scrollY is at 0 — a real drag down from the very top, mirroring
// Instagram/Twitter-style patterns, but themed as casting a line.
(function(){
  // Tuned for DELIBERATE intent (founder: "it works too well with minimal
  // effort"). Two changes from the first cut:
  //   1. Resistance is now PROGRESSIVE, not linear — an exponential ease means
  //      the line fights back harder the further you haul it. Early travel
  //      moves a lot, late travel barely moves. Feels like tension on a reel.
  //   2. Threshold raised. Arming now takes ~270px of finger travel (was ~160).
  // Net: a lazy thumb-flick can't trip it; a real pull obviously can.
  const PULL_THRESHOLD = 95;
  const MAX_PULL = 150;
  const RESIST_K = 260;   // higher = stiffer line
  const el = document.getElementById('pullRefresh');
  const hook = el.querySelector('.pr-hook');
  const text = document.getElementById('prText');
  // Transform target is .main-content, NOT .wrap — .wrap contains the
  // position:fixed .tab-bar, and a transformed ancestor turns fixed children
  // into absolutely-positioned ones (the nav would scroll away).
  const page = document.querySelector('.main-content');
  let startY = 0, pulling = false, currentPull = 0, armed = false;

  const resist = dy => MAX_PULL * (1 - Math.exp(-dy / RESIST_K));

  function setPage(y, animate){
    if(!page) return;
    page.style.transition = animate ? 'transform .34s cubic-bezier(.2,.9,.3,1)' : 'none';
    page.style.transform = y ? `translateY(${y}px)` : '';
  }

  document.addEventListener('touchstart', (e)=>{
    // v42: no casting while an overlay (help panel / mon tab) holds the body
    // lock. The lock pins scrollY at 0 — which ARMED this gesture on every
    // touch and let a drag reel the whole page in behind the help panel.
    if(document.body.classList.contains('tabs-open')){ pulling = false; return; }
    if(window.scrollY <= 0){
      startY = e.touches[0].clientY;
      pulling = true;
    } else {
      pulling = false;
    }
  }, {passive:true});

  document.addEventListener('touchmove', (e)=>{
    if(!pulling) return;
    if(document.body.classList.contains('tabs-open')){ pulling = false; setPage(0, true); return; }
    if(window.scrollY > 0){ pulling = false; setPage(0, true); return; }
    const dy = e.touches[0].clientY - startY;
    if(dy <= 0) return;
    e.preventDefault();
    currentPull = resist(dy);
    el.style.opacity = Math.min(currentPull / PULL_THRESHOLD, 1);
    el.style.transform = `translateY(${currentPull}px)`;
    setPage(currentPull, false);
    armed = currentPull >= PULL_THRESHOLD;
    hook.style.transform = armed ? 'rotate(25deg) scale(1.15)' : `rotate(${(currentPull/PULL_THRESHOLD)*25}deg)`;
    text.textContent = armed ? 'Release to cast!' : 'Pull to refresh';
  }, {passive:false});

  document.addEventListener('touchend', ()=>{
    if(!pulling) return;
    pulling = false;
    if(armed){
      text.textContent = 'Casting…';
      el.classList.add('pr-launch');
      el.style.transform = `translateY(${MAX_PULL + 40}px)`;
      setPage(MAX_PULL * 0.6, true);
      setTimeout(()=> location.reload(), 340);
    } else {
      el.classList.add('pr-launch');
      el.style.transform = 'translateY(0)';
      el.style.opacity = 0;
      setPage(0, true);              // snap back — the bounce
      setTimeout(()=> el.classList.remove('pr-launch'), 340);
    }
    currentPull = 0; armed = false;
  }, {passive:true});
})();

// ---- Update-available banner ----------------------------------------------
// This is a single static HTML file with no build/version pipeline, so "new
// version" just means "the file at this URL changed since we loaded it."
// We periodically re-fetch our own URL (cache-busted) and compare a version
// marker embedded in <head>. Works the same for desktop tabs and an iOS
// home-screen shortcut — there's no App Store listing for this (it's a
// Netlify-hosted page, not a native app), so "update" here just means
// reloading to pick up the newly deployed file, which is all that's needed.
(function(){
  const banner = document.getElementById('updateBanner');
  const CURRENT_VERSION = document.querySelector('meta[name="app-version"]')?.content || '';
  if(!CURRENT_VERSION) return;

  async function checkForUpdate(){
    try{
      const res = await fetch(location.pathname + '?_v=' + Date.now(), {cache:'no-store'});
      const html = await res.text();
      const m = html.match(/<meta name="app-version" content="([^"]+)">/);
      if(m && m[1] && m[1] !== CURRENT_VERSION){
        banner.classList.add('show');
      }
    }catch(e){ /* offline or fetch blocked — just skip this check */ }
  }
  banner.addEventListener('click', ()=> location.reload());
  setInterval(checkForUpdate, 5 * 60 * 1000); // re-check every 5 min while open
  document.addEventListener('visibilitychange', ()=>{ if(!document.hidden) checkForUpdate(); });
})();


;/* ---- split block boundary ---- */;


// ---- Keyboard dismissal ---------------------------------------------------
// iOS gives a plain text input no "Done" affordance, so the keyboard can feel
// like a trap. Two ways out, both cheap:
//   1. a ⌄ chevron inside the search box (visible only while focused)
//   2. a deliberate downward thumb-swipe starting on the lower half of the
//      screen — the gesture people already expect from every social app
(function(){
  const input = document.getElementById('search');
  const chev = document.getElementById('kbDismiss');
  if(!input) return;

  // pointerdown (not click): blur before the tap completes, so the keyboard
  // starts closing immediately instead of waiting out a 300ms click delay.
  if(chev){
    chev.addEventListener('pointerdown', (e)=>{
      e.preventDefault();   // don't steal focus first, just drop it
      input.blur();
    });
  }

  let startY = null;
  document.addEventListener('touchstart', (e)=>{
    if(document.activeElement !== input){ startY = null; return; }
    const t = e.touches[0];
    // only arm on the mid-to-lower screen — a swipe up top is probably the
    // user scrolling the results, not reaching to dismiss
    startY = (t.clientY > window.innerHeight * 0.45) ? t.clientY : null;
  }, {passive:true});

  document.addEventListener('touchmove', (e)=>{
    if(startY === null || document.activeElement !== input) return;
    const dy = e.touches[0].clientY - startY;
    if(dy > 55){          // decisive downward pull, not a stray wobble
      input.blur();
      startY = null;
    }
  }, {passive:true});

  document.addEventListener('touchend', ()=>{ startY = null; }, {passive:true});
})();


;/* ---- split block boundary ---- */;


// ---- Easter-egg teaser (help panel) ---------------------------------------
// Small emojis drift up out of the button and fade — a wink, not a billboard.
// Tapping reveals a hint that points WITHOUT spoiling: the whole point of an
// egg is finding it yourself, so no locations, no gestures, no answers.
(function(){
  const btn = document.getElementById('hpEggTease');
  const reveal = document.getElementById('hpEggReveal');
  const glints = btn ? btn.querySelector('.egg-glints') : null;
  if(!btn || !reveal || !glints) return;

  const GLYPHS = ['hook','bomb','star','heart'];   /* U2: our own marks (faces, people and fish are never drawn) */
  let timer = null;

  function pop(){
    const s = document.createElement('span');
    s.className = 'egg-glint';
    s.innerHTML = mark(GLYPHS[Math.floor(Math.random()*GLYPHS.length)]);
    s.style.left = (8 + Math.random()*84) + '%';
    s.style.animationDelay = (Math.random()*0.4) + 's';
    glints.appendChild(s);
    setTimeout(()=> s.remove(), 3000);   // clean up; don't leak nodes
  }

  // Only animate while the help panel is actually open — no work offscreen.
  // NB: the panel's open class is `show`, not `open`. Checked the CSS and the
  // toggle code rather than guessing; guessing here would have meant the
  // glints silently never fired, with nothing in the console to explain why.
  function start(){ if(!timer){ pop(); timer = setInterval(pop, 900); } }
  function stop(){ clearInterval(timer); timer = null; glints.innerHTML = ''; }

  const panel = document.getElementById('helpPanel');
  if(panel){
    const obs = new MutationObserver(()=>{
      panel.classList.contains('show') ? start() : stop();
    });
    obs.observe(panel, {attributes:true, attributeFilter:['class']});
    if(panel.classList.contains('show')) start();
  }

  btn.addEventListener('click', ()=>{
    reveal.classList.toggle('show');
    for(let i=0;i<5;i++) setTimeout(pop, i*90);   // a little flourish on tap
  });
})();

/* ============================================================================
   SLEEPER FINDER (v69) — the mission feature: "who does the meta forget?"
   Born from a field loss: a 66.8-rated BB Vanilluxe built to execute the
   grounds/flyers that kill Tinkaton. This inverts findNightmares to find
   such picks systematically: given a core mon X, surface OFF-META mons that
   beat the things that beat X. No new combat math — every judgment below is
   the existing engine asked a new question.
   ============================================================================ */
function findSleepers(X, opts){
  opts = opts || {};
  const cap = (document.getElementById('leagueSelect') &&
               {'Great League':1500,'Ultra League':2500,'Master League':10000}[document.getElementById('leagueSelect').value]) || 1500;
  const META = (typeof META_SCORES !== 'undefined' && (META_SCORES[cap] || META_SCORES[String(cap)])) || {};
  const SLEEPER_CEILING = opts.ceiling || 80;   // meta score below this = "nobody expects it"
  const killers = findNightmares(X, opts.killers || 6);
  const tally = new Map();
  for(const K of killers){
    const kWeight = K.tier===1 ? 3 : K.tier===2 ? 2 : 1;
    // Mine DEEP: the engine's meta-damping pushes off-meta mons down each
    // board, which is exactly where sleepers live. Top-10 misses them.
    const board = findNightmares(K.c, 22);
    for(const cand of board){
      const id = cand.c.speciesId;
      if(id === X.speciesId) continue;
      if(offTheBoards(id, cupContext())) continue;         // banned from GBL, unless the cup says otherwise
      const w = (4 - cand.tier) * kWeight;
      const e = tally.get(id) || {mon: cand.c, score: 0, eats: []};
      e.score += w;
      if(!e.eats.some(x=>x.name===K.c.speciesName))
        e.eats.push({name: K.c.speciesName, tier: cand.tier});
      tally.set(id, e);
    }
  }
  const out = [];
  for(const e of tally.values()){
    const m = META[e.mon.speciesId];
    const offMeta = (m === undefined) || (m < SLEEPER_CEILING);
    if(!offMeta) continue;                                 // the whole point
    if(e.eats.length < 2) continue;                        // must execute 2+ of X's killers
    out.push({mon: e.mon, weight: e.score, metaScore: (m===undefined? null : m), eats: e.eats});
  }
  out.sort((a,b)=>b.weight - a.weight);
  return out.slice(0, opts.top || 5);
}

/* ============================================================================
   THE COACH (v66) — offline, engine-backed chat.
   Requested six times across five handoffs. This is it.

   Architecture: PARSER (sentence → intent) → ROUTER (calls the REAL engine:
   findNightmares / scoreSquadReal — never a copy) → VOICE (objects → sentences).
   No API. No network. If it can't answer, the sprite SHRUGS — honesty is a
   visible state, not a buried sentence (Rule 16 wearing a hat).

   UI safety: corner-docked via CSS bottom/right only — zero JS positioning,
   zero getBoundingClientRect, zero coordinate math (the spotlight scar, Rule
   14/15). Panel is a small fixed card, background stays scrollable — no
   lockBodyScroll, so the refcount locktest guards is untouched. All animation
   is transform/opacity. No CSS zoom exists and none may ever return.
   ============================================================================ */
(function(){
  'use strict';

  /* ---------- sprite (inline SVG, colors are theme vars → recolors free) --- */
  function coachSVG(){return `
<svg viewBox="0 0 44 56" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <ellipse class="c-shadow" cx="22" cy="53" rx="13" ry="2.6" fill="#000" opacity=".3"/>
  <g class="c-body">
    <g class="c-antenna">
      <rect x="21" y="6" width="2" height="7" fill="var(--text-dim,#94a4b2)"/>
      <g class="c-bulb">
        <rect x="19" y="2" width="6" height="5" fill="var(--signal,#4de8c9)"/>
        <rect x="20" y="1" width="4" height="1" fill="var(--signal,#4de8c9)"/>
        <rect x="20" y="7" width="4" height="1" fill="var(--signal,#4de8c9)"/>
        <rect x="20" y="3" width="2" height="2" fill="#fff" opacity=".85"/>
      </g>
    </g>
    <rect x="8" y="13" width="28" height="2" fill="var(--line,#1f2a35)"/>
    <rect x="7" y="15" width="30" height="16" fill="var(--panel,#121820)"/>
    <rect x="6" y="17" width="1" height="12" fill="var(--panel,#121820)"/>
    <rect x="37" y="17" width="1" height="12" fill="var(--panel,#121820)"/>
    <rect x="8" y="31" width="28" height="2" fill="var(--line,#1f2a35)"/>
    <rect x="10" y="15" width="24" height="1" fill="var(--text-dim,#94a4b2)" opacity=".45"/>
    <rect x="9" y="18" width="26" height="9" fill="var(--bg,#0f151c)"/>
    <rect x="9" y="18" width="26" height="1" fill="#000" opacity=".35"/>
    <g class="c-eyes">
      <rect x="13" y="20" width="5" height="5" fill="var(--signal,#4de8c9)"/>
      <rect x="26" y="20" width="5" height="5" fill="var(--signal,#4de8c9)"/>
      <rect x="14" y="21" width="2" height="2" fill="#fff" opacity=".9"/>
      <rect x="27" y="21" width="2" height="2" fill="#fff" opacity=".9"/>
    </g>
    <g class="c-brow">
      <rect x="12" y="19" width="6" height="1" fill="var(--amber,#ffb454)"/>
      <rect x="26" y="19" width="6" height="1" fill="var(--amber,#ffb454)"/>
    </g>
    <rect x="4" y="20" width="2" height="5" fill="var(--line,#1f2a35)"/>
    <rect x="38" y="20" width="2" height="5" fill="var(--line,#1f2a35)"/>
    <rect x="19" y="33" width="6" height="2" fill="var(--line,#1f2a35)"/>
    <rect x="12" y="35" width="20" height="13" fill="var(--panel,#121820)"/>
    <rect x="12" y="35" width="20" height="1" fill="var(--text-dim,#94a4b2)" opacity=".4"/>
    <rect x="12" y="47" width="20" height="1" fill="#000" opacity=".3"/>
    <rect x="19" y="38" width="6" height="6" fill="var(--bg,#0f151c)"/>
    <rect x="20" y="39" width="4" height="4" fill="var(--signal,#4de8c9)" opacity=".8"/>
    <rect x="21" y="40" width="2" height="2" fill="#fff" opacity=".55"/>
    <g class="c-arm-l"><rect x="8" y="36" width="4" height="10" fill="var(--panel,#121820)"/>
      <rect x="8" y="45" width="4" height="2" fill="var(--line,#1f2a35)"/></g>
    <g class="c-arm-r"><rect x="32" y="36" width="4" height="10" fill="var(--panel,#121820)"/>
      <rect x="32" y="45" width="4" height="2" fill="var(--line,#1f2a35)"/></g>
    <rect x="15" y="48" width="5" height="4" fill="var(--line,#1f2a35)"/>
    <rect x="24" y="48" width="5" height="4" fill="var(--line,#1f2a35)"/>
    <rect x="14" y="51" width="7" height="2" fill="var(--panel,#121820)"/>
    <rect x="23" y="51" width="7" height="2" fill="var(--panel,#121820)"/>
    <g class="c-dots">
      <rect class="c-dot1" x="38" y="10" width="2" height="2" fill="var(--signal,#4de8c9)"/>
      <rect class="c-dot2" x="41" y="7" width="2" height="2" fill="var(--signal,#4de8c9)"/>
      <rect class="c-dot3" x="44" y="4" width="2" height="2" fill="var(--signal,#4de8c9)"/>
    </g>
    <g class="c-spark">
      <rect x="2" y="10" width="2" height="2" fill="var(--amber,#ffb454)"/>
      <rect x="40" y="12" width="2" height="2" fill="var(--amber,#ffb454)"/>
      <rect x="6" y="6" width="2" height="2" fill="var(--signal,#4de8c9)"/>
      <rect x="36" y="5" width="2" height="2" fill="var(--signal,#4de8c9)"/>
    </g>
  </g>
</svg>`;}

  /* ---------- mount ------------------------------------------------------- */
  const dock = document.createElement('button');
  dock.id = 'coachDock';
  dock.setAttribute('aria-label', 'Open Sprocket');
  dock.innerHTML = `<span class="coach" data-state="idle">${coachSVG()}</span>`;

  const panel = document.createElement('div');
  panel.id = 'coachPanel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Sprocket');
  panel.innerHTML = `
    <div class="coach-head">
      <span class="coach coach-head-sprite" data-state="idle">${coachSVG()}</span>
      <div class="coach-head-text">
        <div class="coach-title">Sprocket</div>
        <div class="coach-sub">offline · runs the real engine</div>
      </div>
      <button class="coach-close" id="coachClose" aria-label="Close">×</button>
    </div>
    <div class="coach-log" id="coachLog"></div>
    <div class="coach-chips" id="coachChips">
      <button class="coach-chip" data-q="is my squad good?">Rate my squad</button>
      <button class="coach-chip" data-q="who beats azumarill?">Who beats Azumarill?</button>
      <button class="coach-chip" data-q="sleepers for azumarill?">${mark('search')} Find a sleeper</button>
    </div>
    <form class="coach-inputrow" id="coachForm">
      <input id="coachInput" type="text" autocomplete="off" enterkeyhint="send"
             placeholder="who beats azumarill? · sleepers for azumarill?">
      <button type="submit" class="coach-send" aria-label="Ask">➤</button>
    </form>`;

  /* v81 (e): his scrim — the page dims and goes still behind his card, and a tap on it closes him */
  const scrim = document.createElement('div');
  scrim.id = 'coachScrim';
  scrim.setAttribute('aria-hidden', 'true');

  document.body.appendChild(dock);
  document.body.appendChild(scrim);
  document.body.appendChild(panel);

  const log = panel.querySelector('#coachLog');
  const input = panel.querySelector('#coachInput');
  const sprites = [dock.querySelector('.coach'), panel.querySelector('.coach')];

  /* ---------- sprite state machine --------------------------------------- */
  let revertT = null;
  function setState(s){
    clearTimeout(revertT);
    sprites.forEach(el=>{ el.dataset.state='idle'; void el.offsetWidth; el.dataset.state=s; });
    if(s==='answer') revertT = setTimeout(()=>setState('idle'), 640);
    if(s==='shrug')  revertT = setTimeout(()=>setState('idle'), 1520);
  }

  /* ---------- chat plumbing ----------------------------------------------- */
  function say(html, who){
    const b = document.createElement('div');
    b.className = 'coach-msg ' + (who==='you' ? 'from-you' : 'from-coach');
    b.innerHTML = html;
    log.appendChild(b);
    log.scrollTop = log.scrollHeight;
  }
  const esc = t => t.replace(/[&<>"]/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));

  /* ---------- mon name resolution (reuses the app's levenshtein) ---------- */
  function resolveMon(raw){
    const q = raw.trim().toLowerCase().replace(/\s+/g,' ');
    if(q.length < 3 || !POKEMON.length) return null;

    /* ⚠ THE PUNCTUATION WALL — Sept 3 2026, and this is very likely the thing
       Marth actually hit when he said *"I don't think he account for mega
       evolutions"*. Asked "moves for mewtwo mega y", Sprocket answered:
       *"I don't know a mon called 'mewtwo mega y'."*

       Nobody types brackets. The roster spells it **Mewtwo (Mega Y)**, and all
       three lookups below missed for the same reason: exact and startsWith
       compared a bracketed name against an unbracketed query, and the fuzzy
       pass stripped the brackets off the ROSTER side only — leaving base
       "mewtwo" (6 chars) against "mewtwo mega y" (13), which its own
       length-difference guard then skipped. Punctuation was normalised on one
       side of a comparison. That is the whole bug.

       ⚠ AND IT WAS NEVER ABOUT MEGAS. Every parenthesised form was unreachable
       by its form name the same way — Armored, Shadow, Alolan, Galarian. Fixing
       this only for /_mega/ would have left the rest broken and looked done.

       `flat` strips the punctuation on BOTH sides. Shortest-name-wins is kept
       exactly as it was, so "azumarill" still gets base Azumarill, not a
       variant — that rule was right and this must not weaken it. */
    const flat = s => String(s||'').toLowerCase()
      .replace(/[()\[\]\-.,'’]/g,' ').replace(/\s+/g,' ').trim();
    const fq = flat(q);
    const byShortest = list => list.length
      ? list.slice().sort((a,b)=>a.speciesName.length - b.speciesName.length)[0] : null;

    let hit = POKEMON.find(p=>p.speciesName.toLowerCase() === q)
           || POKEMON.find(p=>flat(p.speciesName) === fq);
    if(hit) return hit;
    const starts = POKEMON.filter(p=>p.speciesName.toLowerCase().startsWith(q)
                                  || flat(p.speciesName).startsWith(fq));
    if(starts.length) return byShortest(starts);

    /* every word he typed appears in the name, in any order — catches
       "mega mewtwo y". Two words minimum, or a single common word would drag
       in half the roster.

       ⚠ SINGLE LETTERS ARE KEPT, and dropping them was this function's second
       bug — caught by megatest.js on its first run. Filtering tokens shorter
       than 2 chars threw away the **X** and the **Y**, which is the only thing
       separating Mega X from Mega Y. "mega mewtwo y" silently resolved to
       Mewtwo (Mega X): a wrong mon, confidently, with no way for him to tell.
       Marth carries energy for both. The over-matching this filter was guarding
       against is already handled by the two-token minimum below. */
    const words = fq.split(' ').filter(Boolean);
    if(words.length >= 2){
      const all = POKEMON.filter(p=>{
        const n = flat(p.speciesName);
        return words.every(w => n.split(' ').some(t => t === w || t.startsWith(w)));
      });
      if(all.length) return byShortest(all);
    }
    // fuzzy: base names only, distance ≤ 2 (same tolerance as search)
    let best = null, bestD = 3;
    for(const p of POKEMON){
      const base = p.speciesName.toLowerCase().replace(/\s*\(.*\)$/,'');
      if(Math.abs(base.length - q.length) > 2) continue;
      const d = levenshtein(q, base);
      if(d < bestD){ bestD = d; best = p; }
    }
    return best;
  }

  /* ---------- parser ------------------------------------------------------ */
  function parse(text){
    const t = text.trim().toLowerCase().replace(/[?!.]+$/,'');
    if(!t) return {intent:'none'};

    if(/(^|\b)(is my (squad|team)|rate my|how('s| is| good is) my (squad|team)|squad check|team check|my (squad|team) (good|any good|ok|okay))\b/.test(t))
      return {intent:'squad'};

    // v69: sleeper finder. v70: hears every dialect the founder actually types —
    // "sleepers for X", "sleepers 4 X", "sleeper X", "X sleepers", "X sleep",
    // "find me sleepers X". Leading and trailing forms both resolve.
    let m = t.match(/^(?:find\s+)?(?:me\s+)?(?:some\s+)?sleepers?(?:\s+(?:picks?|partners?|tech))?(?:\s+(?:4|for|with|around|vs|on))?\s+(.+)$/)
         || t.match(/^(.+?)\s+sleep(?:ers?)?$/);
    if(m){
      if(/^(?:my\s+)?(?:squad|team)$/.test(m[1].trim()))
        return {intent:'sleepers-squad'};
      const sm = resolveMon(m[1]);
      return sm ? {intent:'sleepers', mon: sm} : {intent:'unknown-mon', raw:m[1]};
    }

    /* v67 precedence fix: the two-mon matchup pattern must run BEFORE the
       loose one-mon counters patterns, or "does X beat Y" gets eaten by
       `beat (.+)` and answered as counters-for-Y. Root cause = order. */
    m = t.match(/(?:does|can|will|would)\s+(.+?)\s+(?:beat|counter|kill|handle|check|win against)\s+(.+)/)
     || t.match(/(.+?)\s+(?:vs\.?|versus)\s+(.+)/);
    if(m){
      const a = resolveMon(m[1]), b = resolveMon(m[2]);
      if(a && b) return {intent:'matchup', a, b};
      if(a || b) return {intent:'unknown-mon', raw: a ? m[2] : m[1]};
      // neither side is a mon ("does rain beat sun") → fall through
    }

    m = t.match(/(?:who|what)\s+(?:beats?|counters?|kills?|handles?|checks?|destroys?)\s+(.+)/)
         || t.match(/(?:beat|counter|kill|handle|check|answer)\s+(?:a\s+|an\s+)?(.+)/)
         || t.match(/(.+?)\s+(?:counters?|nightmares?|threats?|checks?)$/)
         || t.match(/nightmares?\s+(?:for|of)\s+(.+)/);
    if(m){
      const mon = resolveMon(m[1]);
      return mon ? {intent:'counters', mon} : {intent:'unknown-mon', raw:m[1]};
    }

    // v67: opinion — "do you like my squad" / "do you like azumarill"
    m = t.match(/(?:do (?:you|u) like|thoughts on|rate|what do (?:you|u) think (?:of|about))\s+(?:my\s+)?(.+)/);
    if(m){
      if(/^(squad|team|build|mons)$/.test(m[1].trim())) return {intent:'opinion-squad'};
      const om = resolveMon(m[1]);
      if(om) return {intent:'opinion-mon', mon: om};
      return {intent:'unknown-mon', raw: m[1]};
    }

    // v67: moveset — "moves for X", "best kit for X", "X moveset"
    m = t.match(/(?:(?:what|which|best)\s+)?(?:moves?|moveset|kit|loadout)\s+(?:for|on)\s+(.+)/)
     || t.match(/(.+?)\s+(?:moveset|moves|kit|loadout)$/);
    if(m){
      const mm = resolveMon(m[1]);
      return mm ? {intent:'moveset', mon: mm} : {intent:'unknown-mon', raw: m[1]};
    }

    // bare mon name → counters is the natural read
    const mon = resolveMon(t);
    if(mon) return {intent:'counters', mon};

    return {intent:'unknown'};
  }

  /* ---------- voice ------------------------------------------------------- */
  const TIER_WORD = {1:'hard counter', 2:'grinder', 3:'coincidental check'};

  /* ⭐ ONE SENTENCE, THREE CALLERS. Every Sprocket answer built on a board can
     be false by omission in Master: the tiered list is real and complete for
     what it rates, and says nothing about the Megas beside it. This states the
     gap and points at the group. It never ranks them, never counts them into a
     verdict, and returns EMPTY when there is nothing to say - so it cannot
     become a disclaimer that is always there and therefore read by nobody. */
  function unratedNote(board){
    const u = (board && board.unratedMegas) || [];
    if(!u.length) return '';
    const names = u.slice(0,2).map(n => `<b>${esc(n.c.speciesName)}</b>`).join(' and ');
    return ` ${mark('warning')} There ${u.length===1?'is':'are'} also ${u.length} <b>Mega</b>${u.length===1?'':'s'} on this board ` +
      `that I cannot rate — Master has no CP cap and nobody ranks Megas for it. ${names} among them. ` +
      `They are shown unrated at the bottom of the board; I am not going to pretend they are not there.`;
  }
  function voiceCounters(mon){
    const board = findNightmares(mon, 9);
    if(!board.length)
      return {state:'shrug', html:`I ran the board and got nothing back for <b>${esc(mon.speciesName)}</b> — that usually means a data gap, not an unbeatable mon. Tap it in the deck and check its full board.`};

    const t1 = board.filter(k=>k.tier===1);
    const worst = board[0];
    const wName = esc(worst.c.speciesName);
    const via = worst.viaType ? esc(String(worst.viaType)) : null;

    let out = '';
    if(t1.length){
      out += `<b>${wName}</b> is the biggest problem for ${esc(mon.speciesName)}` +
             (via ? ` — it pressures through <b>${via}</b> and ${esc(mon.speciesName)} can't answer back efficiently.` : '.');
      const rest = t1.slice(1).map(k=>esc(k.c.speciesName));
      if(rest.length) out += ` Same story from <b>${rest.join('</b> and <b>')}</b>.`;
    } else {
      out += `Nothing hard-counters ${esc(mon.speciesName)} — the worst it faces is <b>${wName}</b>, a ${TIER_WORD[worst.tier]}. That's a strong sign for it.`;
    }
    const t2 = board.filter(k=>k.tier===2).slice(0,2).map(k=>esc(k.c.speciesName));
    if(t2.length) out += ` Watch for <b>${t2.join('</b> and <b>')}</b> grinding it down in longer exchanges.`;

    // the clever bit: cross-reference the user's live squad
    if(typeof squad !== 'undefined' && squad.some(e=>e.speciesId === mon.speciesId)){
      out += ` It's on <b>your squad</b> right now — if you see ${wName} in the lead, don't feed it your ${esc(mon.speciesName)}.`;
    }
    // confidence from the real board: a Tier-1 hard counter (or a clearly clean
    // board) is a decisive read; a grind-only board hinges on shields = leaning.
    /* ⚠ "Nothing hard-counters X" is a CLAIM, and in Master it was being made
       over a board that had quietly set the Megas aside. */
    out += unratedNote(board);
    const conf = t1.length ? 'high' : (board.some(k=>k.tier===2) ? 'leaning' : 'high');
    /* and a claim of no hard counters cannot be a HIGH read while something on
       the same board is unrated - the confidence has to know what it did not see */
    const conf2 = (!t1.length && ((board.unratedMegas||[]).length)) ? 'leaning' : conf;
    return {state:'answer', html:out, conf:conf2};
  }

  function voiceSquad(){
    if(typeof squad === 'undefined' || !squad.length)
      return {state:'shrug', html:`Your squad is empty — seat up to three mons in the deck and ask me again. I score what's real, not hypotheticals.`};
    const r = scoreSquadReal();
    let out = `<b>${r.synergy_score}/99 — ${esc(r.tagline||'')}</b><br>`;
    const s0 = (r.strengths||[])[0], k0 = (r.risks||[])[0];
    if(s0) out += `<span class="coach-good">✓</span> ${s0}<br>`;
    if(k0) out += `<span class="coach-bad">✗</span> ${k0}<br>`;
    if(squad.length < 3){
      out += `That's with <b>${squad.length}/3</b> seats filled — the score is honest about the gap.`;
    } else if(r.order){
      out += `Order I'd run: <b>${r.order.map(o=>esc(o.name)).join(' → ')}</b>.`;
    }
    // full 3/3 read = high; a partial bench is an honest leaning (the score says so).
    const conf = (typeof squad!=='undefined' && squad.length===3) ? 'high' : 'leaning';
    return {state:'answer', html:out, conf};
  }

  /* v67: matchup — answered by cross-referencing the REAL nightmare boards
     both directions. No new math exists here, so nothing can drift. */
  function voiceMatchup(a, b){
    const bBoard = findNightmares(b, 9);
    const aBoard = findNightmares(a, 9);
    const aOnB = bBoard.find(k=>k.c.speciesId===a.speciesId);
    const bOnA = aBoard.find(k=>k.c.speciesId===b.speciesId);
    const A = esc(a.speciesName), B = esc(b.speciesName);
    let out, conf = 'leaning';

    /* ⚠ ASYMMETRIC BLINDNESS — and getting this wrong in the safe-looking
       direction would be its own defect. A mon that is off the boards can never
       appear as a candidate, so the question "does IT beat the other one" has no
       answer here. But the reverse question is still perfectly answerable: a
       normal mon can still show up on a mega's board. So this refuses the half
       it cannot see and keeps the half it can, rather than throwing away a
       sound verdict for tidiness. Blanket-refusing both directions would be
       failing safe in the wrong direction — silence where a real answer existed. */
    /* ⭐ THE REFUSAL LIFTS ITSELF when the cup allows megas. Sprocket refuses
       because the engine genuinely cannot see a mega on a board — not because
       "mega" is a word it dislikes. The moment a mega cup makes them real
       candidates, the blindness is gone and so is the refusal: he gets a
       straight verdict, from the same boards as everyone else. A refusal that
       outlived its cause would be the twin of the bug it replaced. */
    const aBlind = offTheBoards(a, cupContext()), bBlind = offTheBoards(b, cupContext());
    if(aBlind && bBlind){
      return {state:'shrug', conf:'low', html:
        `I can't rule on <b>${A}</b> vs <b>${B}</b> — <b>both</b> are Mega or Primal, and this ` +
        `engine keeps those off every board because they can't be brought to GO Battle League. ` +
        `That's <b>no reading</b>, not an even fight. I'd rather say nothing than invent a winner.`};
    }
    /* ⭐⭐ UNRATED IS A THIRD STATE, AND LEAVING IT OUT REOPENED THE BUG THIS
       FUNCTION ALREADY FIXED ONCE. Since Sept 9 a mega in an uncapped league
       is neither blind nor ranked: the cup allows it, so offTheBoards returns
       false, but it sits in the unrated group rather than on the board. So the
       board lookup comes back empty for a reason that has nothing to do with
       the matchup, every verdict branch misses, and the final else printed
       "Neither hard-counters the other ... Even fight; play it clean" — a
       confident verdict built on a lookup that could not succeed, which is
       word for word the defect the comment below says was removed.
       MEASURED: Sableye Mega vs Mewtwo in Master took that branch. The same
       pair in Great League returns a real Tier 1 verdict, because there a mega
       is ranked like anything else. */
    const inUnrated = (board, id) => ((board && board.unratedMegas) || []).some(n => n.c.speciesId === id);
    const aUnrated = inUnrated(bBoard, a.speciesId), bUnrated = inUnrated(aBoard, b.speciesId);
    if((aUnrated || bUnrated) && !aOnB && !bOnA){
      const who = aUnrated && bUnrated ? `<b>${A}</b> and <b>${B}</b> are both`
                : aUnrated ? `<b>${A}</b> is` : `<b>${B}</b> is`;
      return {state:'shrug', conf:'low', html:
        `I can't rule on this one. ${who} Mega, and this week Megas are legal here — but ` +
        `Master League has no CP cap and nobody publishes Mega rankings for it, so this engine ` +
        `shows them <b>unrated</b> rather than placing them against ranked picks. They appear on ` +
        `the board in their own group, and I am not going to turn that into a winner. That's ` +
        `<b>no reading</b>, not an even fight.`};
    }

    const blindName = aBlind ? A : bBlind ? B : null;
    const unseen = aBlind ? `whether ${A} beats ${B}` : bBlind ? `whether ${B} beats ${A}` : null;
    if(aOnB && (!bOnA || aOnB.tier < bOnA.tier)){
      out = `<b>${A} wins.</b> It sits at Tier ${aOnB.tier} on ${B}'s own nightmare board` +
            (aOnB.viaType ? ` — the pressure comes through <b>${esc(String(aOnB.viaType))}</b>.` : '.');
      if(aOnB.tier===1){ out += ` That's a hard counter; ${B} shouldn't stay in.`; conf = 'high'; }
    } else if(bOnA && (!aOnB || bOnA.tier < aOnB.tier)){
      out = `<b>${B} wins.</b> It's Tier ${bOnA.tier} on ${A}'s nightmare board` +
            (bOnA.viaType ? ` — through <b>${esc(String(bOnA.viaType))}</b>.` : '.');
      if(bOnA.tier===1){ out += ` ${A} should never take this fight.`; conf = 'high'; }
    } else if(aOnB && bOnA){
      out = `They threaten <b>each other</b> — both appear on each other's boards at Tier ${aOnB.tier}. This one comes down to shields and who charges first.`;
    } else if(blindName){
      /* THE BRANCH THAT WAS LYING. Reaching here with one side off the boards
         used to print "Neither hard-counters the other... even fight, play it
         clean" — a confident verdict built on a lookup that was never allowed
         to succeed. Absence of the mega from the board was read as evidence. */
      return {state:'shrug', conf:'low', html:
        `I can't call this one. <b>${blindName}</b> is a Mega, and this engine keeps Megas off ` +
        `every board because they can't be brought to GO Battle League — so I was never able to ` +
        `check ${unseen}. What I <b>can</b> say is that the other one doesn't hard-counter it. ` +
        `That's half the picture, and I'm not going to pretend it's the whole one.`};
    } else {
      out = `Neither hard-counters the other — the engine doesn't put either on the other's nightmare board. It'll come down to <b>shields, energy, and who baits better</b>. Even fight; play it clean.`;
    }
    /* ⭐⭐ THE HALF THAT WAS NEVER CHECKED IS NOW SAID OUT LOUD. If one side
       could not appear on the other's board at all - blind because the cup bans
       it, or unrated because Master has no rating for a Mega - then a one-sided
       verdict here is real but PARTIAL, and printing it bare invites the reader
       to take it as a checked, two-way reading.
       The verdict is kept, because it is genuinely read off a board and this
       function already argues that blanket-refusing both directions is failing
       safe in the wrong direction. Only the silence is removed.
       MEASURED: 2 of 56 sampled mega-versus-normal pairs on Master took this
       path and printed a bare one-sided verdict. */
    const oneSided = (aOnB && !bOnA) || (bOnA && !aOnB);
    if(oneSided){
      const hidden = !aOnB ? A : B;
      const why = (!aOnB && (aBlind || aUnrated)) || (!bOnA && (bBlind || bUnrated))
        ? ((!aOnB ? aBlind : bBlind) ? 'this cup keeps Megas off the boards'
                                     : 'Master has no rating for a Mega, so it sits in the unrated group instead')
        : null;
      if(why) out += ` ${mark('warning')} Half a picture: I could not check whether <b>${hidden}</b> beats the other, because ${why}.`;
    }
    // a Tier-1 verdict on a real board is decisive; "comes down to shields" / even = leaning.
    return {state:'answer', html:out, conf};
  }

  /* v67: moveset — pickDefaultLoadout, but YOUR kit if the mon is seated
     (the v51 rule: never show auto-picks over the user's own choices). */
  function voiceMoveset(mon){
    const fl = (mon.fastMoves||[]).map(id=>MOVES[id]).filter(Boolean);
    const cl = (mon.chargedMoves||[]).map(id=>MOVES[id]).filter(Boolean);
    if(!fl.length || !cl.length)
      return {state:'shrug', html:`No complete moveset data for <b>${esc(mon.speciesName)}</b> — that's a data gap, not me dodging.`};
    const seated = (typeof squad!=='undefined') && squad.find(e=>e.speciesId===mon.speciesId);
    const kit = seated || pickDefaultLoadout(mon, fl, cl);
    const nm = mv => mv && (mv.name || mv.moveId || '?');
    let out = seated
      ? `That one's on your squad, so this is <b>your kit</b>, exactly as you set it: `
      : `Best kit the engine picks for <b>${esc(mon.speciesName)}</b>: `;
    /* ⚠ SAME TWO-SHAPES TRAP as switchToSquadMon: an engine pick carries .nuke,
       a seated squad entry carries .charged. Reading only .nuke meant that for
       any mon actually ON his squad — the case this branch exists to serve —
       Sprocket named the fast and the bait and then just stopped, never saying
       the nuke. It read as a complete sentence, which is why it survived. */
    const kitNuke = kit.nuke || kit.charged;
    out += `fast <b>${esc(nm(kit.fast))}</b>`;
    if(kit.bait) out += `, bait <b>${esc(nm(kit.bait))}</b>`;
    if(kitNuke) out += `, nuke <b>${esc(nm(kitNuke))}</b>`;
    out += '.';
    /* the 4th move — his actual ask. Named as GRANTED so it never reads as a
       third thing he has to go and pick. */
    const bl = bonusMovesOf(mon);
    if(bl.length){
      out += ` And it Mega Evolves, so it also gets ` +
        bl.map(m=>`<b>${esc(m.name)}</b> (${m.power} power, ${m.energy} energy)`).join(' and ') +
        ` — granted by the Mega, not something you pick or can TM off.`;
    }
    if(!seated && kit.bait && kitNuke) out += ` Bait with the cheap one, close with the big one — that's the whole game.`;
    // seated = your own set (a fact, not a read); engine pick = confidence from the nuke margin.
    const conf = seated ? 'high' : (kit.conf || 'leaning');
    return {state:'answer', html:out, conf};
  }

  /* v67: opinion — personality strictly ON TOP of real numbers. Sprocket
     never flatters: every opinion is the scorer or the board wearing a face. */
  function voiceOpinionSquad(){
    if(typeof squad==='undefined' || !squad.length)
      return {state:'shrug', html:`Can't have an opinion about an empty bench. Seat some mons and ask me again.`};
    const r = scoreSquadReal();
    const sc = r.synergy_score;
    let mood;
    if(sc>=80)      mood = `Honestly? <b>I love it.</b> `;
    else if(sc>=65) mood = `It's <b>solid</b>. I'd queue with it. `;
    else if(sc>=45) mood = `I've seen worse. I've also seen a lot better. `;
    else            mood = `You want honesty? <b>It needs work.</b> `;
    let out = mood + `The math says <b>${sc}/99</b> — ${esc(r.tagline||'')}.`;
    const k0=(r.risks||[])[0];
    if(sc<65 && k0) out += `<br>The thing dragging it down: ${k0}`;
    else { const s0=(r.strengths||[])[0]; if(s0) out += `<br>What's carrying: ${s0}`; }
    return {state:'answer', html:out, conf:'opinion'};   // opinion is a read, never engine-verified truth
  }

  function voiceOpinionMon(mon){
    const board = findNightmares(mon, 9);
    const t1 = board.filter(k=>k.tier===1).length;
    const N = esc(mon.speciesName);
    let out;
    if(t1===0)      out = `<b>${N}? Genuinely scary pick.</b> Nothing hard-counters it — the worst it faces are grinders. I respect it.`;
    else if(t1<=2)  out = `<b>${N} is a real one.</b> ${t1===1?'One':'Two'} hard counter${t1>1?'s':''} to play around — <b>${esc(board[0].c.speciesName)}</b> chief among them — but dodge that and it does work.`;
    else            out = `<b>${N}... look, I won't lie to you.</b> It has ${t1} hard counters, starting with <b>${esc(board[0].c.speciesName)}</b>. It gets deleted a lot. Run it for love, not for wins.`;
    if(typeof squad!=='undefined' && squad.some(e=>e.speciesId===mon.speciesId))
      out += ` And yes, I see it on your squad. My opinion stands.`;
    /* ⚠ "Genuinely scary pick. Nothing hard-counters it" was reachable in
       Master with unrated Megas sitting on the same board. An opinion may be an
       opinion; it may not be built on a list that quietly left something out. */
    out += unratedNote(board);
    return {state:'answer', html:out, conf:'opinion'};
  }

  /* v69: sleepers — off-meta picks that execute the target's executioners.
     Honesty rules: every claim traces to a board; the meta score is shown so
     "sleeper" is a number, not a vibe; and limits get said out loud. */
  function voiceSleepers(mon){
    const picks = findSleepers(mon, {});
    const N = esc(mon.speciesName);
    if(!picks.length)
      return {state:'shrug', html:`I inverted ${N}'s whole board and found no honest sleepers — everything that executes its killers is already meta. Sometimes the meta hasn't forgotten anything.`};
    let out = `Sleepers for a <b>${N}</b> core — off-meta picks that hunt its hunters:<br>`;
    picks.slice(0,3).forEach((p,i)=>{
      const eats = p.eats.slice(0,3).map(e=>esc(e.name)).join(', ');
      const msTxt = p.metaScore===null ? 'unranked by the meta' : 'meta score just '+p.metaScore;
      out += `${i+1}. <b>${esc(p.mon.speciesName)}</b> (${msTxt}) — eats ${eats}<br>`;
    });
    /* ⭐ THE SLEEPER TALLY CANNOT INCLUDE AN UNRATED MEGA, and the reason is
       structural rather than a choice made here: it weights every candidate by
       (4 - tier), and an unrated mega has no tier. Splicing one in would not
       produce a wrong rank, it would produce NaN and corrupt every entry in the
       tally silently. Itachi named that before this was written.
       So the list stays as it is and the gap is stated. */
    let megaSeen = 0;
    try{
      const killers = findNightmares(mon, 6) || [];
      const seen = new Set();
      for(const K of killers)
        for(const u of ((findNightmares(K.c, 22) || {}).unratedMegas || []))
          seen.add(u.c.speciesId);
      megaSeen = seen.size;
    }catch(e){}
    if(megaSeen) out += `<br>${mark('warning')} <b>${megaSeen} Mega${megaSeen===1?'':'s'}</b> also answer ${N}'s hunters, and none of them ` +
      `are in the list above — Master has no rating for a Mega, so they cannot be weighed against these picks. ` +
      `They are on the boards, shown unrated.<br>`;
    out += `<span style="opacity:.75">Boards don't see XL costs, IVs, or your badge grind — field-test before you invest.</span>`;
    // high read only when the top sleeper clears the bar with room: executes 3+ of the
    // target's killers AND sits genuinely off-meta. A 2-killer / near-ceiling pick = leaning.
    const top = picks[0];
    const conf = (top.eats.length >= 3 && (top.metaScore === null || top.metaScore < 60)) ? 'high' : 'leaning';
    return {state:'answer', html:out, conf};
  }

  /* Confidence Gear (Sprocket Upgrade #1): a tag DERIVED from the engine's own
     output — high read / leaning / can't verify. Never decorative: 'high' fires
     only when a handler earned it from a real signal (board tier, squad
     completeness, nuke margin, sleeper kill-count). A shrug is 'can't verify'. */
  function confTag(conf){
    if(conf==='high')    return `<span class="conf conf-high">▮ high read</span> `;
    if(conf==='leaning') return `<span class="conf conf-lean">▮ leaning</span> `;
    if(conf==='opinion') return `<span class="conf conf-lean">▮ leaning · opinion</span> `;
    if(conf==='cant')    return `<span class="conf conf-cant">▮ can’t verify</span> `;
    return '';
  }
  function emit(r){
    setState(r.state);
    const conf = r.conf || (r.state==='shrug' ? 'cant' : null);
    say(confTag(conf) + r.html, 'coach');
  }

  function respond(text){
    say(esc(text), 'you');
    const p = parse(text);
    // v69: sleeper hunting runs ~7 full-dex board scans — the one intent slow
    // enough that the think state stops being decorative. Everything else
    // stays synchronous; a spinner on fast work is a lie told with animation.
    if(p.intent==='sleepers'){
      setState('think');
      setTimeout(()=>{ emit(voiceSleepers(p.mon)); }, 60);
      return;
    }
    let r;
    if(p.intent==='counters')      r = voiceCounters(p.mon);
    else if(p.intent==='squad')    r = voiceSquad();
    else if(p.intent==='matchup')  r = voiceMatchup(p.a, p.b);
    else if(p.intent==='moveset')  r = voiceMoveset(p.mon);
    else if(p.intent==='opinion-squad') r = voiceOpinionSquad();
    else if(p.intent==='opinion-mon')   r = voiceOpinionMon(p.mon);
    else if(p.intent==='sleepers')      r = voiceSleepers(p.mon);
    else if(p.intent==='sleepers-squad')
      r = {state:'shrug', html:`Squad-wide sleeper hunting is coming — v1 works per anchor. Pick your core mon and ask <b>sleepers for [that mon]</b>.`};
    else if(p.intent==='unknown-mon')
      r = {state:'shrug', html:`I don't know a mon called “${esc(p.raw)}” — check the spelling, or tap it in the deck and I'll follow along.`};
    else
      r = {state:'shrug', html:`That one's outside what I can actually verify. I can answer these honestly: <b>who beats [mon]</b>, <b>[mon] vs [mon]</b>, <b>moves for [mon]</b>, <b>sleepers for [mon]</b>, <b>do you like [mon]</b>, and <b>is my squad good</b>. Anything else would be me guessing, and I don't guess.`};
    emit(r);
  }

  /* ---------- wiring ------------------------------------------------------ */
  function openPanel(){
    if(panel.classList.contains('open')) return;           // v71: idempotent
    panel.classList.add('open');
    scrim.classList.add('show');
    dock.classList.add('hidden');
    // v71: founder's call — background stays PUT while talking to Sprocket.
    // Uses the app's refcounted lock; the locktest watchdog covers us.
    lockBodyScroll(true);
    if(!log.children.length){
      say(`I'm <b>Sprocket</b>. I run this app's real engine — same math as the boards, zero guesswork. Ask me <b>who beats [mon]</b>, <b>[mon] vs [mon]</b>, <b>moves for [mon]</b>, <b>sleepers for [mon]</b>, or <b>is my squad good</b>.`, 'coach');
    }
  }
  function closePanel(){
    if(!panel.classList.contains('open')) return;          // v71: guard
    panel.classList.remove('open');
    scrim.classList.remove('show');
    dock.classList.remove('hidden');
    lockBodyScroll(false);
  }
  dock.addEventListener('click', openPanel);
  panel.querySelector('#coachClose').addEventListener('click', closePanel);
  scrim.addEventListener('click', closePanel);   // v81 (e): a tap outside him closes him, like every sheet
  panel.querySelector('#coachForm').addEventListener('submit', e=>{
    e.preventDefault();
    const t = input.value;
    if(!t.trim()) return;
    input.value='';
    respond(t);
  });
  panel.querySelector('#coachChips').addEventListener('click', e=>{
    const c = e.target.closest('.coach-chip');
    if(c) respond(c.dataset.q);
  });
  document.addEventListener('keydown', e=>{
    if(e.key==='Escape' && panel.classList.contains('open')) closePanel();
  });

  /* test hook */
  window.__bnCoach = { parse, resolveMon, open: openPanel, close: closePanel };

  /* ⭐⭐ ONE NAMED DOOR, so these four can be checked by something other than a
     browser. Semiu ruled the bench BLIND without it and proved why: it could
     not reach these functions, so it re-derived their decision and asserted on
     the copy. She then neutered the real branch while leaving every literal
     string in place, and all four assertions stayed green while the shipped app
     went back to lying. A bench that checks its own reimplementation checks
     nothing.

     ⚠ IT IS A TEST SEAM IN SHIPPED CODE, said out loud rather than disguised.
     It is read-only, hands out no state, and computes nothing the page does not
     already compute when the user asks. The alternative was to keep asserting
     against a copy of the logic, which is the thing that just failed. */
  if(typeof globalThis !== 'undefined'){
    /* ⚠ EXTEND, NEVER REPLACE. The first version of this wrote a fresh object
       over window.__bnCoach, which ALREADY existed three lines above carrying
       parse, resolveMon, open and close - so it destroyed resolveMon and
       megatest crashed with "R is not a function". I picked a name that was
       already taken and clobbered a live export. Object.assign onto whatever is
       there, so this cannot happen again in either direction. */
    globalThis.__bnCoach = Object.assign(globalThis.__bnCoach || {},
      { voiceMatchup, voiceCounters, voiceOpinionMon, voiceSleepers, unratedNote });
  }
})();
