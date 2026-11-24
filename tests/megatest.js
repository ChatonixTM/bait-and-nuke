/* ═══════════════════════════════════════════════════════════════════════════
   megatest — THE MEGA EVOLUTION BONUS MOVE, and the three defects found under it.

   Marth, Sept 3 2026, from the field with three screenshots of his Mega Mewtwo Y:

     > "1 I don't think he account for mega evolutions & 2 when I type a mon,
     >  if eligible; there's no slot for a mega pokemons 4th move."

   He named two. There were four, and the one he named first turned out to be
   the smallest of them:

     1. DATA — `extraChargedMoves`, the link from a mega to its bonus move, was
        dropped by refresh_roster.js's field whitelist. All 13 `_PLUS` moves had
        been sitting in gamemaster.json since Aug 19 with nothing pointing at them.
     2. UI — no slot for the 4th move (his ask, exactly).
     3. SPROCKET COULD NOT FIND A MEGA AT ALL. "moves for mewtwo mega y" →
        *"I don't know a mon called 'mewtwo mega y'."* The roster spells it
        **Mewtwo (Mega Y)** and nobody types brackets. This was never mega-only:
        every parenthesised form — Armored, Shadow, Alolan, Galarian — was
        unreachable by its form name.
     4. SPROCKET ANSWERED CONFIDENTLY AND WRONGLY. Megas are excluded from every
        board (they cannot enter GBL — correct, and kept). But "not on the board"
        was read as "not a threat", so a mega matchup returned *"Neither
        hard-counters the other... even fight; play it clean."* The engine had no
        opinion; Sprocket reported its silence as a finding.

   And one bystander, found while reading the picker and PROVEN in a browser
   rather than argued from the shape:
     5. `switchToSquadMon` restored fast and bait but never the nuke, because a
        squad entry carries `.charged` while an engine pick carries `.nuke`.
        Choose Ice Beam, seat it, come back → the dropdown read HYDRO_PUMP while
        the squad still held ICE_BEAM. The control lied about what he built.

   ── WHAT EACH CHECK KNOWS, AND WHAT IT CANNOT SEE ──────────────────────────
   Every assertion below carries a KNOWN ANSWER (a value that must be exactly
   this, so the check cannot pass by accident on an empty result) and, where it
   matters, its WOUND — the thing it is still blind to.

   ⚠ THE CONTROL MATTERS AS MUCH AS THE CASE. A bench that only ever visits the
   broken state always reports health. Azumarill is checked at every step for
   the OPPOSITE outcome: no bonus slot, a normal verdict, an unchanged answer.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';
const path = require('path');
const fs = require('fs');
const ROOT = process.env.BN_DIST || path.resolve(__dirname, '..');
const { chromium } = require(path.join(ROOT, 'node_modules', 'playwright'));

let pass = 0, fail = 0;
const t = (name, ok, detail) => {
  if (ok) { pass++; console.log('  ✅ ' + name + (detail ? '  — ' + detail : '')); }
  else { fail++; console.log('  ❌ ' + name + (detail ? '  — ' + detail : '')); }
};

(async () => {
  /* ---- PART 1: the data, read straight off disk ------------------------- */
  console.log('\n--- the data ---');
  const gm = JSON.parse(fs.readFileSync(path.join(ROOT, 'gamemaster.json'), 'utf8'));
  const linked = gm.pokemon.filter(p => (p.extraChargedMoves || []).length);
  const flagged = Object.entries(gm.moves).filter(([, m]) => m.isMegaMove);

  /* KNOWN ANSWER: 16 — 13 megas plus Cramorant's three forms. Not ">0", which
     would pass on a single surviving link after the other 15 were lost. */
  /* Nov 24 2026 sync (v80): +6 megas with a bonus move (beedrill, houndoom, sableye, clefable, staraptor, chandelure), so 19 megas + Cramorant's 3 forms = 22. Counted off the file, both lists printed in the v80 commit. */
  t('22 species carry a bonus move', linked.length === 22, linked.length + ' found');

  /* KNOWN ANSWER: 13. The authoritative upstream flag, kept as a PROPERTY so
     nothing here has to match on the _PLUS suffix — this house's most-repeated
     defect is matching a mention instead of reading a property. */
  t('19 moves flagged isMegaMove', flagged.length === 19, flagged.length + ' found');

  /* THE AUG 19 BUG ITSELF: every _PLUS definition was present and NONE was
     reachable. A bonus move pointing at a move that does not exist is the same
     failure wearing the other face. */
  const orphans = linked.flatMap(p => p.extraChargedMoves).filter(id => !gm.moves[id]);
  t('no bonus move points at a missing definition', orphans.length === 0, orphans.join(',') || 'none');

  /* CROSS-CHECK between two independently-sourced fields. If refresh_roster
     ever copies one and drops the other, these two counts diverge and this line
     goes red — which is precisely how the original bug would have announced
     itself instead of hiding for two weeks. */
  const distinctBonus = new Set(linked.flatMap(p => p.extraChargedMoves));
  const megaOnly = [...distinctBonus].filter(id => gm.moves[id].isMegaMove);
  t('every isMegaMove move is actually linked to a species',
    flagged.every(([id]) => distinctBonus.has(id)),
    megaOnly.length + ' of ' + distinctBonus.size + ' linked moves are mega moves');

  /* his own screenshot, byte-checked against our table. If Niantic reworks the
     move this goes red and SHOULD — that is a data change worth being told about. */
  const fsp = gm.moves.FUTURE_SIGHT_PLUS;
  const mmy = gm.pokemon.find(p => p.speciesId === 'mewtwo_mega_y');
  t('Mewtwo (Mega Y) -> Future Sight+, 130 power / 80 energy (his screenshot)',
    !!fsp && fsp.power === 130 && fsp.energy === 80 &&
    (mmy.extraChargedMoves || []).indexOf('FUTURE_SIGHT_PLUS') !== -1,
    fsp ? fsp.power + '/' + fsp.energy : 'ABSENT');

  /* ⚠ NOT MEGA-ONLY. Cramorant carries Gulp Missile in this same field, so any
     implementation keyed off /_mega/ works today and breaks on him. This check
     exists to make that shortcut fail loudly if anyone takes it later. */
  const cram = gm.pokemon.find(p => p.speciesId === 'cramorant');
  t('a NON-mega uses the same field (Cramorant) — /_mega/ shortcuts must fail here',
    !!cram && (cram.extraChargedMoves || []).length === 2,
    cram ? (cram.extraChargedMoves || []).join(', ') : 'ABSENT');

  /* ⚠ THE STALE-DATA GUARD — Marth's field test is the reason this exists.
     He opened the shipped app and reported "Don't see the 3rd slot tho", with a
     status line reading 1740 Pokémon · 347 moves against a shipped 1742 · 349.
     Nothing was broken on the server; `_headers` caches gamemaster.json for a
     WEEK and the app asked for the same URL every time, so his phone kept a
     copy from before the mega links existed. Every bench in this file was green
     the whole time, because they all read the file off disk.
     ⭐ HIS OWN SENTENCES WERE THE DIAGNOSIS: "the updated sprites are a good
     touch tho" alongside the old counts — app.js fresh, roster a week behind. */
  const appSrc = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  const stamped = (appSrc.match(/const DATA_VERSION = '([^']*)'/) || [, null])[1];
  t('app.js carries a DATA_VERSION cache-buster', !!stamped, String(stamped));
  t('it matches the roster it ships with — a mismatch means a stale fetch URL',
    stamped === gm.rosterSource.syncedAt,
    'app ' + stamped + ' vs roster ' + gm.rosterSource.syncedAt);
  t('the roster fetch is versioned, not a bare URL',
    /fetch\('gamemaster\.json\?v='\s*\+\s*DATA_VERSION\)/.test(appSrc),
    /fetch\('gamemaster\.json'\)/.test(appSrc) ? 'STILL A BARE URL' : 'versioned');
  /* and the claim that misled him: prose asserting currency it cannot check */
  t('the status line no longer claims "full current roster" as a fact',
    !/full current roster, synced/.test(appSrc), 'claim removed');

  /* ---- PART 2: the app, driven in a real browser ------------------------ */
  const server = await require(path.join(__dirname, 'serve.js'))(ROOT, 8801);
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 390, height: 900 } });   // his phone
  const errs = [];
  p.on('pageerror', e => errs.push(String(e).slice(0, 160)));
  await p.goto('http://localhost:8801/index.html');
  await p.waitForFunction(() => typeof POKEMON !== 'undefined' && POKEMON.length > 1000,
    null, { timeout: 20000 });

  console.log('\n--- the 4th move slot (his ask) ---');
  const slot = await p.evaluate(() => {
    const read = id => {
      renderResult(POKEMON.find(x => x.speciesId === id));
      const picker = document.querySelector('.moveset-picker');
      const slots = [...picker.querySelectorAll('.bonus-slot')];
      return {
        slots: slots.length,
        text: slots.map(s => s.textContent.replace(/\s+/g, ' ').trim()),
        anySelect: slots.some(s => s.tagName === 'SELECT' || s.querySelector('select')),
        selects: picker.querySelectorAll('select').length,
        over: [...picker.querySelectorAll('*')]
          .filter(el => el.getBoundingClientRect().right > innerWidth + 1).length,
      };
    };
    return { mega: read('mewtwo_mega_y'), plain: read('azumarill') };
  });
  t('a mega shows exactly one bonus slot', slot.mega.slots === 1, slot.mega.slots + ' slot(s)');
  t('it names the move and its numbers', /Future Sight\+/.test(slot.mega.text[0] || ''),
    slot.mega.text[0] || 'EMPTY');

  /* ⭐ THE DESIGN, ASSERTED. He cannot pick this move and cannot TM it off, so
     a <select> would be a control offering a choice the game does not have.
     If someone "improves" this into a dropdown later, this line stops them. */
  t('it is NOT a dropdown — the move is granted, not chosen',
    !slot.mega.anySelect && slot.mega.selects === 3, slot.mega.selects + ' selects');

  /* CONTROL — the half that proves the check can say no. */
  t('CONTROL: a non-mega shows no bonus slot at all', slot.plain.slots === 0,
    slot.plain.slots + ' slot(s) on Azumarill');
  t('nothing overflows at 390px (his phone)', slot.mega.over === 0 && slot.plain.over === 0,
    slot.mega.over + ' overflowing');

  console.log('\n--- Sprocket can find a mega at all ---');
  /* ⚠ THE WIDER CLASS. Megas were the symptom; parentheses were the disease.
     Each of these is a form nobody types with brackets. */
  const resolved = await p.evaluate(() => {
    const R = window.__bnCoach.resolveMon;
    const out = {};
    ['mewtwo mega y', 'mewtwo mega x', 'mega mewtwo y', 'mewtwo armored',
     'mewtwo shadow', 'azumarill', 'mewtwo',
     'charizard mega x', 'charizard mega y'].forEach(q => {
      const m = R(q);
      out[q] = m ? m.speciesId : null;
    });
    return out;
  });
  t('"mewtwo mega y" resolves', resolved['mewtwo mega y'] === 'mewtwo_mega_y', String(resolved['mewtwo mega y']));
  t('"mewtwo mega x" resolves', resolved['mewtwo mega x'] === 'mewtwo_mega_x', String(resolved['mewtwo mega x']));
  t('word order does not matter ("mega mewtwo y")', resolved['mega mewtwo y'] === 'mewtwo_mega_y', String(resolved['mega mewtwo y']));
  /* ⚠ THE SINGLE-LETTER DISCRIMINATOR — X and Y are the whole difference, and
     the first version of the resolver dropped tokens shorter than 2 chars,
     silently answering Mega X for a Mega Y question. Both pairs checked, both
     directions, because getting one right by luck is not getting it right. */
  t('X and Y are not interchangeable (charizard)',
    resolved['charizard mega x'] === 'charizard_mega_x' &&
    resolved['charizard mega y'] === 'charizard_mega_y',
    resolved['charizard mega x'] + ' / ' + resolved['charizard mega y']);
  t('the class, not the case: "mewtwo armored" resolves', resolved['mewtwo armored'] === 'mewtwo_armored', String(resolved['mewtwo armored']));
  t('the class, not the case: "mewtwo shadow" resolves', resolved['mewtwo shadow'] === 'mewtwo_shadow', String(resolved['mewtwo shadow']));

  /* CONTROL, AND THE ONE THAT MUST NOT REGRESS. The old resolver deliberately
     preferred the shortest name so a base form is never hijacked by a variant.
     Widening the match must not cost that. */
  t('CONTROL: "azumarill" still gets the base form, not a variant',
    resolved['azumarill'] === 'azumarill', String(resolved['azumarill']));
  t('CONTROL: bare "mewtwo" still gets base Mewtwo, not a Mega',
    resolved['mewtwo'] === 'mewtwo', String(resolved['mewtwo']));

  console.log('\n--- Sprocket refuses instead of guessing ---');
  /* ⚠ THIS SECTION USED TO READ THE CLOCK AND DID NOT KNOW IT. Written before
     the cups were made mega-aware, it asserted that a mega matchup always
     refuses — and passed, because the live cup that day happened to be a mega
     cup... no: it passed because megas were excluded from every board on every
     day. The moment cups gained `megasAllowed`, all three lines went red on a
     live mega cup, and the CODE was right: Sprocket refuses because the engine
     is blind, so when the cup makes megas real candidates the refusal must lift.

     The fix is not to loosen these. It is to say WHICH WORLD each is testing —
     and that makes the section strictly stronger, because it now also proves
     the refusal LIFTS, which nothing checked before. */
  const said = await p.evaluate(async () => {
    /* pin a cup where megas are NOT legal — the world the refusal is for */
    selectedCupIndex = CUPS.findIndex(c => !c.megasAllowed && !c.megasUnstated && c.startISO && !c.noTypeCup);
    const ask = async q => {
      document.getElementById('coachInput').value = q;
      document.querySelector('.coach-send').click();
      await new Promise(r => setTimeout(r, 350));
      const el = document.querySelector('#coachLog .from-coach:last-child');
      return {
        text: el ? el.textContent.replace(/\s+/g, ' ').trim() : '',
        state: document.querySelector('#coachPanel .coach').dataset.state,
      };
    };
    document.getElementById('coachDock').click();
    await new Promise(r => setTimeout(r, 300));
    return {
      moves: await ask('moves for mewtwo mega y'),
      oneSided: await ask('mewtwo mega y vs gyarados'),
      bothMega: await ask('mewtwo mega x vs mewtwo mega y'),
      normal: await ask('azumarill vs medicham'),
    };
  });

  t('"moves for mewtwo mega y" names the bonus move',
    /Future Sight\+/.test(said.moves.text) && said.moves.state === 'answer',
    said.moves.state);

  /* ⭐ THE WRONG-VERDICT CHECK. This is the assertion that would have caught the
     original defect. It is written as "must NOT contain the confident phrase"
     as well as "must be a shrug", because a future rewrite could keep the
     shrug state and still print an even-fight sentence. */
  t('a mega matchup REFUSES rather than calling it even',
    said.oneSided.state === 'shrug' && !/even fight/i.test(said.oneSided.text),
    said.oneSided.state);
  t('it still says the half it CAN see (not a blanket refusal)',
    /half the picture/i.test(said.oneSided.text), 'asymmetric blindness handled');
  t('mega vs mega refuses outright', said.bothMega.state === 'shrug' &&
    /no reading/i.test(said.bothMega.text), said.bothMega.state);

  /* CONTROL: the ordinary path must be untouched. If this goes red, the refusal
     leaked into normal matchups and Sprocket has gone silent on real questions —
     which would be a worse bug than the one being fixed. */
  t('CONTROL: a normal matchup still gets a real verdict',
    said.normal.state === 'answer' && /even fight|wins|threaten/i.test(said.normal.text),
    said.normal.state);

  /* ⭐ THE OTHER HALF, which nothing checked until the cups exposed it: the
     refusal must END when its cause ends. A refusal that outlived the blindness
     that justified it would be the twin of the bug it replaced — Sprocket
     staying silent about a matchup it can now actually see. */
  const lifted = await p.evaluate(async () => {
    selectedCupIndex = CUPS.findIndex(c => c.megasAllowed && c.noTypeCup && /Mega Edition week/.test(c.name));
    document.getElementById('coachInput').value = 'mewtwo mega y vs gyarados';
    document.querySelector('.coach-send').click();
    await new Promise(r => setTimeout(r, 400));
    const el = document.querySelector('#coachLog .from-coach:last-child');
    return { text: el ? el.textContent.replace(/\s+/g, ' ').trim() : '',
             state: document.querySelector('#coachPanel .coach').dataset.state };
  });
  t('the refusal LIFTS in a mega cup — he gets a straight verdict',
    lifted.state === 'answer' && !/can't call this one/i.test(lifted.text),
    lifted.state + ': ' + lifted.text.slice(0, 60));

  console.log('\n--- the bystander: your chosen nuke comes back ---');
  /* PROVEN BROKEN before it was fixed: HYDRO_PUMP shown, ICE_BEAM held. */
  const restore = await p.evaluate(() => {
    const mon = POKEMON.find(x => x.speciesId === 'azumarill');
    renderResult(mon);
    const sel = document.getElementById('nukeSelect');
    const auto = sel.value;
    const other = [...sel.options].map(o => o.value).find(v => v && v !== auto);
    sel.value = other; sel.dispatchEvent(new Event('change'));
    squad.length = 0;
    squad.push(getSelectedLoadout(mon,
      mon.fastMoves.map(i => MOVES[i]).filter(Boolean),
      mon.chargedMoves.map(i => MOVES[i]).filter(Boolean)));
    renderResult(POKEMON.find(x => x.speciesId === 'medicham'));
    switchToSquadMon('azumarill');
    return { auto, chose: other, held: squad[0].charged.moveId,
             shown: document.getElementById('nukeSelect').value };
  });
  t('the dropdown shows the nuke he actually chose',
    restore.shown === restore.chose && restore.held === restore.chose,
    'chose ' + restore.chose + ', shown ' + restore.shown + ', held ' + restore.held);
  /* KNOWN ANSWER guard: if the auto-pick and his pick were ever the same move,
     the check above would pass without testing anything. */
  t('the check is meaningful (his pick differed from the auto-pick)',
    restore.auto !== restore.chose, restore.auto + ' vs ' + restore.chose);

  /* ═══ THE CUPS — Marth's correction, Sept 4 2026 ═════════════════════════
     "nah the cups should be updated because this is now a standing feature,
      hence why i even brought it up in the first place."

     ⚠ EVERY CHECK BELOW SETS THE CUP EXPLICITLY AND NEVER READS THE CLOCK.
     The live cup on the day this was written happened to be a mega cup, so a
     clock-reading test would pass today and go red on Sep 9 for no defect at
     all — a guard that punishes the house for the calendar moving is a guard
     people learn to ignore, and the first real failure after that is the one
     nobody sees. */
  console.log('\n--- megas on the boards, when the cup allows them ---');
  const cups = await p.evaluate(() => {
    const pick = want => want ? CUPS.findIndex(c => c.megasAllowed && c.noTypeCup && /Mega Edition week/.test(c.name))
      : CUPS.findIndex(c => !c.megasAllowed && !c.megasUnstated && c.startISO && !c.noTypeCup);
    const boardFor = (anchor, idx) => {
      selectedCupIndex = idx;
      const big = findNightmares(POKEMON.find(x => x.speciesId === anchor), 500);
      return big.map((k, i) => ({ i: i + 1, id: k.c.speciesId, t: k.tier }));
    };
    const megaIdx = pick(true), plainIdx = pick(false);
    const onMega = boardFor('medicham', megaIdx);
    const onPlain = boardFor('medicham', plainIdx);
    const isM = e => /_mega|_primal/.test(e.id);
    const sab = onMega.find(e => e.id === 'sableye_mega');
    return {
      megaCup: CUPS[megaIdx].name, plainCup: CUPS[plainIdx].name,
      megaCupFlag: !!CUPS[megaIdx].megasAllowed,
      note: CUPS[megaIdx].note || null,
      onMegaCount: onMega.filter(isM).length,
      onPlainCount: onPlain.filter(isM).length,
      anyT1: onMega.filter(e => isM(e) && e.t === 1).length,
      sableye: sab ? { rank: sab.i, tier: sab.t } : null,
      /* the base form must still be there too — a mega must ADD an entry, not
         evict its own base by winning the dedup the other way */
      baseStillThere: onMega.some(e => e.id === 'sableye'),
      total: onMega.length,
    };
  });

  t('a mega cup is identified by a FIELD, not by words in its name',
    cups.megaCupFlag === true, cups.megaCup);

  /* ⚠⚠ THE SUITE WAS GRADING A SUBSTITUTE AND COULD NOT TELL — Obito's second
     catch, and it is this house's oldest defect wearing test clothes. Nearly
     every check in this file finds "the mega cup" with
     `CUPS.findIndex(c => c.megasAllowed)`, which returns THE FIRST MATCH. He
     set `megasAllowed:true` on the type-restricted Weather Cup; findIndex
     silently switched to it by array order, and the suite went on passing —
     grading a cup nobody meant, reporting health about the wrong thing. Only
     two incidental assertions noticed, and neither said why.
     One flag, one cup, asserted. If a second mega cup is ever legitimately
     added, this line goes red on purpose and every findIndex above must be
     changed to name its cup instead of taking whichever comes first. */
  /* ⚠ THIS ASSERTION DID ITS JOB, AND THEN HAD TO CHANGE — Sept 7 2026.
     It said exactly ONE cup may carry `megasAllowed`, and it went red the hour
     Season 28 landed six. That was not a false alarm and it was not widened to
     make it quiet: its own comment above had already written the cure — every
     findIndex must NAME the cup it grades — and all ten lookups in this file now
     do, so the property that protected them has moved.
     ⚠ WHAT ACTUALLY PROTECTS THEM NOW is not 'one mega cup exists'. It is that
     the cup they name is UNAMBIGUOUS. Six mega cups are fine; two all-leagues
     Mega Edition weeks sharing one window would put us straight back to grading
     a substitute while the report stayed green, and that is what this goes red
     for. A guard that changes when the world changes must change to the harder
     question, never to the easier one. */
  const megaFlagged = await p.evaluate(() =>
    CUPS.map((c, i) => ({ i, name: c.name, on: !!c.megasAllowed, all: !!c.noTypeCup,
      win: c.startISO ? c.startISO + '→' + c.endISO : null })).filter(c => c.on));
  const named = megaFlagged.filter(c => c.all && /Mega Edition week/.test(c.name));
  t('the mega cup these checks NAME is findable, among however many carry the flag',
    megaFlagged.length > 0 && named.length > 0,
    megaFlagged.length + ' carry megasAllowed, ' + named.length + ' are all-leagues Mega Edition weeks');
  const windows = new Set(named.map(c => c.win));
  t('and it is unambiguous — no two all-leagues mega weeks share a window',
    windows.size === named.length,
    named.map(c => c.name + ' ' + c.win).join(' | '));
  /* KNOWN ANSWER, not ">0": before this work exactly ONE mega reached a
     247-entry board, and it was an accident — plain Chesnaught happened to miss
     the board so its mega escaped the base-name dedup. */
  t('megas actually reach the board in a mega cup', cups.onMegaCount >= 10,
    cups.onMegaCount + ' megas in ' + cups.total + ' entries');
  /* ⭐ THE EXTERNALLY-VALIDATED ONE. Independent PvP rankings for Great League:
     Mega Edition put Mega Sableye near the top of the whole cup. Our engine,
     which has never seen that ranking, puts it Tier 1 near the top of
     Medicham's board. Two instruments that share no data agreeing is worth more
     than either alone — and if a future change silently re-damps megas, this is
     the line that notices. */
  t('Mega Sableye is a Tier-1 threat to Medicham (independent rankings agree)',
    !!cups.sableye && cups.sableye.tier === 1 && cups.sableye.rank <= 20,
    cups.sableye ? '#' + cups.sableye.rank + ' T' + cups.sableye.tier : 'ABSENT');
  t('megas reach Tier 1 at all — proves viability is not still damped to 0.20',
    cups.anyT1 > 0, cups.anyT1 + ' mega(s) at T1');
  t('a mega does not evict its own base form', cups.baseStillThere, 'sableye present');

  /* CONTROL — the half that proves the check can say no. Without this the
     whole section would pass on an engine that simply always shows megas. */
  t('CONTROL: zero megas in a cup that does NOT allow them',
    cups.onPlainCount === 0, cups.onPlainCount + ' on ' + cups.plainCup);

  console.log('\n--- a cup governs only its own leagues ---');
  /* ⚠ SHISUI'S CATCH, and it was a hole in the first version of `cupContext()`.
     It returned the selected cup no matter which league was being viewed, so
     picking the Great League mega cup and switching the dropdown to Master let
     megas onto Master boards — he measured 45,382 candidate appearances, with
     Mega Rayquaza and Mega Latias at Tier 2 in a league the cup does not
     govern. The CUPS header had claimed Master was "excluded" for a year; it
     was excluded by intention and nothing else. */
  const leagues = await p.evaluate(() => {
    const setL = v => { const s = document.getElementById('leagueSelect');
                        s.value = v; s.dispatchEvent(new Event('change')); };
    const megaIdx = CUPS.findIndex(c => c.megasAllowed && c.noTypeCup && /Mega Edition week/.test(c.name));
    const megasOn = a => findNightmares(POKEMON.find(x => x.speciesId === a), 500)
      .filter(k => /_mega|_primal/.test(k.c.speciesId)).length;
    const out = {};
    selectedCupIndex = megaIdx;
    out.declared = CUPS[megaIdx].leagues || [CUPS[megaIdx].league];
    /* narrow the cup to Great League only, then look at Master — the leak */
    const saved = CUPS[megaIdx].leagues;
    CUPS[megaIdx].leagues = ['Great League'];
    setL('Master League');
    out.narrowedCtx = cupContext() ? 'APPLIES' : 'null';
    out.narrowedMegas = megasOn('dialga');
    setL('Great League');
    out.inItsOwnLeague = cupContext() ? 'APPLIES' : 'null';
    CUPS[megaIdx].leagues = saved;
    /* a plain Great-League cup must not govern Master either */
    selectedCupIndex = CUPS.findIndex(c => !c.megasAllowed && !c.megasUnstated && c.startISO && !c.noTypeCup);
    setL('Master League');
    out.plainAtMaster = cupContext() ? 'APPLIES' : 'null';
    setL('Great League');
    return out;
  });
  t('the mega cup declares its leagues as DATA, not in its name',
    Array.isArray(leagues.declared) && leagues.declared.length >= 1, leagues.declared.join(', '));
  t('a Great-League-only cup does NOT govern Master League',
    leagues.narrowedCtx === 'null' && leagues.narrowedMegas === 0,
    leagues.narrowedCtx + ', ' + leagues.narrowedMegas + ' megas');
  t('CONTROL: it still governs its own league', leagues.inItsOwnLeague === 'APPLIES',
    leagues.inItsOwnLeague);
  t('CONTROL: an ordinary GL cup does not govern Master either',
    leagues.plainAtMaster === 'null', leagues.plainAtMaster);

  console.log('\n--- THE FLOOD GUARD: megas must not take over a board ---');
  /* ⚠⚠ THE INSTRUMENT THAT WOULD HAVE REFUSED ME, and the reason it exists.
     Every other check in this file asks "does a mega APPEAR?" — and each of
     them passed while megas were quietly taking over Master League. Obito found
     it by sweeping ~300 anchors and counting slots: Great and Ultra produced
     zero flooded boards, Master produced 40 of 300 where 7+ of 9 slots were
     megas or primals, because I had given every unranked mega a flat viability
     of 1.0 in the uncapped league — above PvPoke's own #1-rated Master pick.

     ⭐ "DOES IT APPEAR" AND "HAS IT TAKEN OVER" ARE DIFFERENT QUESTIONS, and a
     suite that only ever asks the first will pass its way into the second. This
     asks the second, in every league, and it is the check that must not be
     loosened when it complains — a flooded board is the failure, not the alarm.

     ⚠ Deliberately sampled, not exhaustive: enough anchors to catch a takeover,
     few enough to keep the suite runnable. It cannot see a flood confined to
     mons outside this sample. */
  const flood = await p.evaluate(() => {
    const setL = v => { const s = document.getElementById('leagueSelect');
                        s.value = v; s.dispatchEvent(new Event('change')); };
    selectedCupIndex = CUPS.findIndex(c => c.megasAllowed && c.noTypeCup && /Mega Edition week/.test(c.name));
    const anchors = ['azumarill','medicham','registeel','skarmory','lickitung','swampert',
                     'altaria','bastiodon','umbreon','galvantula','dialga','garchomp',
                     'metagross','melmetal','giratina_altered','gyarados','talonflame','abomasnow'];
    const out = {};
    for (const lg of ['Great League','Ultra League','Master League']) {
      setL(lg);
      let worst = 0, worstOn = '', flooded = 0, boards = 0, topMega = 0;
      for (const a of anchors) {
        const mon = POKEMON.find(x => x.speciesId === a); if (!mon) continue;
        const board = findNightmares(mon, 9);          // the DISPLAY board he sees
        if (!board.length) continue;
        boards++;
        const share = board.filter(k => /_mega|_primal/.test(k.c.speciesId)).length / board.length;
        if (share > worst) { worst = share; worstOn = a; }
        if (share >= 0.7) flooded++;
        /* ⭐ THE SHARPER NEEDLE, and it is Obito's, not mine. He weakened the
           mega proxy exponent 2.5 -> 1.0 and the 70% takeover check stayed GREEN
           across the FULL 1742-anchor roster (worst 56%) — a real mistuning my
           guard could not feel. But the share of boards where a mega is the
           single TOP threat moved cleanly, 0% -> 7% in Great and 14% in Ultra.
           A threshold catches a takeover; this catches a thumb on the scale. */
        if (/_mega|_primal/.test(board[0].c.speciesId)) topMega++;
      }
      out[lg] = { worst: Math.round(worst * 100), worstOn, flooded, boards,
                  topMega: Math.round((topMega / Math.max(1, boards)) * 100) };
    }
    setL('Great League');
    return out;
  });
  for (const lg of Object.keys(flood)) {
    const f = flood[lg];
    /* KNOWN ANSWER: zero flooded boards. Not "fewer than before" — a threshold
       that moves with the bug is a threshold that ratifies it. */
    t('no board is taken over by megas in ' + lg, f.flooded === 0,
      f.flooded + ' of ' + f.boards + ' flooded · worst ' + f.worst + '% (' + (f.worstOn || 'none') + ')');
    /* KNOWN ANSWER: 0%. Measured across the whole 1742-mon roster on the real
       tree — a mega is never the single biggest threat to anybody, in any
       league. Not "rarely": zero. That is the number a thumb on the scale
       moves first, so it is the number worth pinning. */
    t('no mega is the TOP threat to anyone in ' + lg, f.topMega === 0,
      f.topMega + '% of boards led by a mega');
  }
  /* CONTROL: the guard must be capable of seeing a mega at all, or "0 flooded"
     is just the old broken behaviour reported as health — the exact failure this
     house calls a bench that only visits the resting state. */
  t('CONTROL: the flood guard can actually see megas (else 0% is meaningless)',
    flood['Great League'].worst > 0 || flood['Ultra League'].worst > 0,
    'GL worst ' + flood['Great League'].worst + '% · UL worst ' + flood['Ultra League'].worst + '%');
  /* Master is out of mega cups entirely now — its own note says why. */
  t('Master League sees no megas from a mega cup (no cap, no honest baseline)',
    flood['Master League'].worst === 0, flood['Master League'].worst + '%');

  console.log('\n--- a mega shows its OWN artwork ---');
  /* Every mega shares its base form's dex number, and the sprite path keyed off
     dex alone — so a Mega Mewtwo card returned HTTP 200 and rendered plain
     Mewtwo. A confident picture of the wrong Pokémon, which only stopped being
     harmless when megas could finally reach a board. */
  const art = await p.evaluate(() => {
    const read = id => {
      const html = spriteImg(POKEMON.find(x => x.speciesId === id), 48, '');
      return { src: (html.match(/src="([^"]+)"/) || [, ''])[1],
               fb: (html.match(/data-static="([^"]*)"/) || [, ''])[1] };
    };
    return { mega: read('mewtwo_mega_y'), primal: read('groudon_primal'),
             base: read('mewtwo'), plain: read('azumarill') };
  });
  t('a mega does not borrow its base form\'s sprite',
    /mewtwo-megay/.test(art.mega.src) && !/\/150\./.test(art.mega.src),
    art.mega.src.split('/').pop());
  t('a primal too', /groudon-primal/.test(art.primal.src), art.primal.src.split('/').pop());
  /* ⚠ AND THE FALLBACK MUST NOT REINTRODUCE IT — the static PNG is dex-keyed
     as well, so falling back would land on the base form one step later. */
  t('a mega has NO wrong-Pokemon fallback — it vanishes instead',
    art.mega.fb === '' && art.primal.fb === '', 'fallback: "' + art.mega.fb + '"');
  t('CONTROL: an ordinary mon keeps its animated sprite and its PNG fallback',
    /\/184\.gif$/.test(art.plain.src) && /\/184\.png$/.test(art.plain.fb),
    art.plain.src.split('/').pop() + ' / ' + art.plain.fb.split('/').pop());
  t('CONTROL: the BASE form still uses the dex path', /\/150\.gif$/.test(art.base.src),
    art.base.src.split('/').pop());

  console.log('\n--- the board card names the 4th move too ---');
  /* Rendered at 390px, Sableye and Sableye (Mega) landed side by side on the
     same Tier 1 row with the IDENTICAL kit line and identical numbers —
     pressure and DPE are move-derived and a mega learns the same moves, so the
     only honest difference on the card was two words in the name. Where a mega
     HAS a bonus move, that is the thing genuinely different about it, and the
     picker already showed it while the board did not. */
  const kits = await p.evaluate(() => {
    const one = id => {
      const c = POKEMON.find(x => x.speciesId === id);
      const fl = c.fastMoves.map(i => MOVES[i]).filter(Boolean);
      const cl = c.chargedMoves.map(i => MOVES[i]).filter(Boolean);
      const d = pickDefaultLoadout(c, fl, cl);
      const html = nightmareBoardHTML([{ c, tier: 1, offMult: 2, viaType: 'x',
        viaCoverage: false, myBest: 1, pressure: { idx: 1, ttc: 5, turns: 2 },
        dpe: 1.5, theirFast: d.fast, theirBait: d.bait, theirNuke: d.nuke }], 'test', '');
      return (html.match(/<div class="nm-kit">([\s\S]*?)<\/div>/) || [, ''])[1]
        .replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    };
    return { withBonus: one('skarmory_mega'), megaNoBonus: one('gengar_mega'),
             plain: one('skarmory') };
  });
  t('a mega with a bonus move shows it on the board card',
    /\+ Drill Peck\+/.test(kits.withBonus), kits.withBonus);
  /* CONTROL ×2 — only 13 of 61 megas have a bonus move, so "every mega" would
     be wrong, and a non-mega must never grow a fourth entry. */
  t('CONTROL: a mega WITHOUT a bonus move shows no extra move',
    !/\s\+\s/.test(kits.megaNoBonus), kits.megaNoBonus);
  t('CONTROL: an ordinary mon is unchanged', !/\s\+\s/.test(kits.plain), kits.plain);

  /* ═══════════════════════════════════════════════════════════════════════
     THE PRESSURE MATH ITSELF, DRIVEN RATHER THAN MOCKED.

     ⚠ THE THREE CHECKS ABOVE HAND nightmareBoardHTML A FAKE `pressure`
     OBJECT. That is correct for a RENDERING test — it asks what the card
     draws — but it meant the one bench touching megas AND pressure never ran
     the pressure calculation once, and the calculation was wrong.

     The board predicted this while megas were still excluded: a mega's bonus
     move is sometimes cheaper than both its picks, so once megas reach the
     boards, shield pressure must count it or understate them. It named
     Skarmory Mega's Drill Peck+ at 35e. Megas reached the boards on Sept 8
     and nmPressure was still handed `charged`, which by design leaves the
     granted move out.

     KNOWN ANSWERS, measured off gamemaster.json through the shipped
     bonusMovesOf rather than a re-implementation: skarmory_mega picks bottom
     out at 50e against a 35e bonus; falinks_mega and raichu_mega_x are 40e
     against 35e. Only 3 of 61 megas are affected, which is exactly why the
     controls matter more than the finding — a fix that moved every mon would
     be changing something other than what it claims to.
     ═══════════════════════════════════════════════════════════════════════ */
  console.log('\n--- shield pressure counts the granted move ---');
  const press = await p.evaluate(() => {
    const one = id => {
      const c = POKEMON.find(x => x.speciesId === id);
      if (!c) return null;
      const fl = c.fastMoves.map(i => MOVES[i]).filter(Boolean);
      const cl = c.chargedMoves.map(i => MOVES[i]).filter(Boolean);
      const d = pickDefaultLoadout(c, fl, cl);
      const lo = { fast: d.fast, bait: d.bait, nuke: d.nuke, charged: cl, bonus: bonusMovesOf(c) };
      const off = nmPressure(lo, lo.charged);
      const on  = nmPressure(lo, lo.charged.concat(lo.bonus || []));
      return { bonusCount: (lo.bonus || []).length, off: off.cheapest, on: on.cheapest,
               offTurns: off.turns, onTurns: on.turns, offIdx: off.idx, onIdx: on.idx };
    };
    return { skarm: one('skarmory_mega'), falinks: one('falinks_mega'),
             raichu: one('raichu_mega_x'), sableye: one('gengar_mega'), plain: one('skarmory') };
  });
  t('Skarmory Mega: the granted move IS the cheapest, and pressure now sees it',
    press.skarm && press.skarm.off === 40 && press.skarm.on === 35,
    press.skarm ? 'charged-only ' + press.skarm.off + 'e -> with bonus ' + press.skarm.on + 'e' : 'not found');
  /* ⚠ THE FIRST VERSION OF THIS ASSERTED onTurns <= offTurns AND THAT IS
     TRIVIALLY TRUE — turns is a CEILING, and it does not move for any of the
     three: ceil(50/5) and ceil(35/5) are both 2 for Skarmory. A check that
     cannot fail is not a check. What actually moves is the pressure INDEX,
     because time-to-charge reads the energy itself and not the rounded turn
     count. MEASURED: skarmory_mega 0.6098 -> 0.8621, falinks_mega 0.8621 ->
     1.0000, raichu_mega_x 1.1905 -> 1.4706. That is the claim worth holding. */
  t('and the pressure index actually RISES — the understatement was real, not cosmetic',
    press.skarm && press.skarm.onIdx > press.skarm.offIdx,
    press.skarm ? press.skarm.offIdx.toFixed(4) + ' -> ' + press.skarm.onIdx.toFixed(4) : 'not found');
  t('Falinks Mega was understated the same way', press.falinks && press.falinks.off === 40 && press.falinks.on === 35,
    press.falinks ? press.falinks.off + 'e -> ' + press.falinks.on + 'e' : 'not found');
  t('Raichu Mega X was understated the same way', press.raichu && press.raichu.off === 40 && press.raichu.on === 35,
    press.raichu ? press.raichu.off + 'e -> ' + press.raichu.on + 'e' : 'not found');
  /* the control was sableye_mega until the Nov 24 sync gave it Night Shade+; gengar_mega is one of the 43 megas still without a bonus move. Skarmory's picks now bottom out at 40e (it gained Drill Run, 40e), still above Drill Peck+ at 35e, so the finding stands. */
  t('CONTROL: a mega with NO bonus move is unchanged',
    press.sableye && press.sableye.bonusCount === 0 && press.sableye.off === press.sableye.on,
    press.sableye ? press.sableye.off + 'e -> ' + press.sableye.on + 'e' : 'not found');
  t('CONTROL: an ordinary mon is unchanged',
    press.plain && press.plain.off === press.plain.on,
    press.plain ? press.plain.off + 'e -> ' + press.plain.on + 'e' : 'not found');

  /* ═══════════════════════════════════════════════════════════════════════
     THE COACH ANSWERS, CALLED RATHER THAN READ.

     Marth, Sept 10 2026: "Everywhere master appears." Four surfaces were
     fixed and the node bench asserted three of them against SOURCE TEXT,
     because they are nested inside the coach closure and node never runs it.
     Semiu ruled that BLIND and Ino proved it: she disabled the real branch
     while leaving every literal string intact and the bench stayed 36/36
     green; a dead `let megaSeen = 0;` satisfied a check; and gutting a
     confidence downgrade while leaving the identifier satisfied another.

     A named door was opened in app.js so these can be CALLED. Here they are
     called, in a real browser, and asserted on what they return.
     ═══════════════════════════════════════════════════════════════════════ */
  console.log('\n--- the coach answers, driven in the browser ---');
  const coach = await p.evaluate(() => {
    if(!window.__bnCoach) return { missing: true };
    const megaIdx = CUPS.findIndex(c => c.megasAllowed && Array.isArray(c.leagues) &&
                                        c.leagues.indexOf('Master League') !== -1);
    const mon = id => POKEMON.find(x => x.speciesId === id);
    const run = (lg, cupIdx) => {
      selectedCupIndex = cupIdx; LEAGUE_SELECT.value = lg;
      const mega = mon('sableye_mega'), foe = mon('mewtwo');
      const v = __bnCoach.voiceMatchup(mega, foe);
      const c = __bnCoach.voiceCounters(foe);
      const o = __bnCoach.voiceOpinionMon(foe);
      const s = __bnCoach.voiceSleepers(foe);
      const strip = h => String(h || '').replace(/<[^>]+>/g, '');
      return { verdict: v.state, verdictText: strip(v.html),
               counters: strip(c.html), opinion: strip(o.html), sleepers: strip(s.html) };
    };
    return { megaIdx, master: run('Master League', megaIdx), great: run('Great League', megaIdx) };
  });

  t('the coach door exists — these answers can be called, not merely read', !coach.missing);
  t('Master: a Mega versus a ranked mon is REFUSED, not given a verdict',
    !coach.missing && coach.master.verdict === 'shrug',
    coach.missing ? 'no door' : coach.master.verdict);
  t('and the refusal says WHY — no cap, nobody rates Megas there',
    !coach.missing && /no CP cap/i.test(coach.master.verdictText) &&
    /unrated/i.test(coach.master.verdictText),
    coach.missing ? '' : coach.master.verdictText.slice(0, 100));
  t('"who beats it" names the Megas it could not rate',
    !coach.missing && /cannot rate/i.test(coach.master.counters),
    coach.missing ? '' : coach.master.counters.slice(-90));
  t('so does the opinion answer', !coach.missing && /cannot rate/i.test(coach.master.opinion));
  t('and the sleeper answer says how many Megas answer the same hunters',
    !coach.missing && /Mega/.test(coach.master.sleepers) && /also answer/i.test(coach.master.sleepers),
    coach.missing ? '' : coach.master.sleepers.slice(-90));
  /* CONTROLS ×2 — a sentence that appears in every league says nothing, and a
     refusal that fires in a capped league would have broken Great and Ultra to
     buy honesty in Master. */
  t('CONTROL: Great League gives a real verdict for the same pair, not a refusal',
    !coach.missing && coach.great.verdict !== 'shrug',
    coach.missing ? '' : coach.great.verdict);
  t('CONTROL: and no Great League answer carries the cannot-rate sentence',
    !coach.missing && !/cannot rate/i.test(coach.great.counters) &&
    !/cannot rate/i.test(coach.great.opinion),
    coach.missing ? '' : 'clean');

  console.log('\n--- the banner tells the truth ---');
  const banner = await p.evaluate(() => {
    const out = {};
    const megaIdx = CUPS.findIndex(c => c.megasAllowed && c.noTypeCup && /Mega Edition week/.test(c.name));
    selectedCupIndex = megaIdx; renderCupBanner();
    out.sub = document.querySelector('.cup-banner-sub').textContent.replace(/\s+/g, ' ').trim();
    const n = document.querySelector('.cup-banner-note');
    /* ⚠ EVERY BOX, NOT THE FIRST. The ownership caveat used to be the only note a
       mega cup rendered, so reading `querySelector` was the same as reading them
       all. Now the banlist and the ownership caveat are derived and a cup can
       carry several — and this line quietly began grading whichever happened to
       be printed first (Sept 7 2026). */
    out.note = n ? n.textContent.replace(/\s+/g, ' ').trim() : null;
    out.allNotes = [...document.querySelectorAll('.cup-banner-note')]
      .map(x => x.textContent.replace(/\s+/g, ' ').trim());
    /* ⚠ AND IT CANNOT BE A DATED CUP ANY MORE, WHICH IS THE POINT. Once the mega
       ownership caveat became derived from `megasAllowed`, every dated Season-28
       cup carried a caveat of some kind — which is correct, and left this control
       with nothing to stand on. It selects a genuinely caveat-free cup wherever one
       lives (the undated legacy entries), and the assertion below refuses when none
       exists, because a control that silently selects nothing passes forever. */
    const plainIdx = CUPS.findIndex(c => !c.note && !c.megasUnstated && !c.megasAllowed
      && !c.cannotFilter && !c.scheduleAnomaly && !c.banned);
    out.plainCup = plainIdx >= 0 ? CUPS[plainIdx].name : null;
    if (plainIdx >= 0) { selectedCupIndex = plainIdx; renderCupBanner(); }
    out.plainNote = plainIdx >= 0
      ? (document.querySelector('.cup-banner-note') ? 'shown' : null)
      : 'NO CAVEAT-FREE CUP EXISTS';
    return out;
  });
  /* the banner printed "all except " with nothing after it on every open-type
     week — five cups allow all 18 types, so the excluded list came back empty
     and the sentence just stopped. An empty list rendered as if it were a list. */
  t('an all-types cup reads "all types", not "all except "',
    /all types/.test(banner.sub) && !/all except\s*·/.test(banner.sub), banner.sub.slice(0, 60));
  /* `note` sat on the Evolution Cup since it was written and NOTHING read it —
     an honest admission recorded and never shown is not an admission. */
  t('the mega ownership caveat renders on a mega cup, in whichever box carries it',
    Array.isArray(banner.allNotes) && banner.allNotes.some(x => /Mega Evolved/.test(x)),
    banner.note ? banner.note.slice(0, 50) + '…' : 'STILL NOT RENDERED');
  /* ⚠ SELECTED BY THE PROPERTY IT IS ABOUT, not by a proxy that used to agree.
     This control read the FIRST non-mega dated cup, because in Season 27 that
     cup happened to carry no caveat. In Season 28 every dated non-mega cup
     carries one — megasUnstated, a banned list, or a cannotFilter reason — so
     the control went red while the code was right. A control that selects by a
     proxy is testing the proxy (Sept 7 2026). */
  t('CONTROL: a caveat-free cup exists at all to test against',
    banner.plainCup !== undefined && banner.plainCup !== null,
    /* the detail prints on a PASS too, so it must read true in both cases — it
       said 'no cup exists' while the check was green, which is a report lying
       quietly about a healthy run (Sept 7 2026). */
    'chose: ' + String(banner.plainCup));
  t('CONTROL: a cup with no caveat shows no caveat box', banner.plainNote === null,
    String(banner.plainNote));

  /* ⚠ STALENESS WITH TEETH. Past CUP_SCHEDULE_END the live-cup picker falls
     back to the last cup that ENDED — and if that was a mega week the boards
     keep repopulating with megas on a date when they may not be legal. The
     existing "Schedule out of date" line was written when a stale cup could
     only get a type filter wrong; it now silently covers whole boards changing
     composition, so it has to name that. */
  const stale = await p.evaluate(() => {
    selectedCupIndex = CUPS.findIndex(c => c.megasAllowed && c.noTypeCup && /Mega Edition week/.test(c.name));
    window.__bnCupScheduleStale = true; renderCupBanner();
    /* ⚠ NORMALISE THE WHITESPACE BEFORE MATCHING. The banner's text comes from a
       multi-line template literal, so `textContent` carries the newline and the
       source indentation INSIDE the sentence — "may no longer be\n   legal".
       A regex written for single spaces missed it and reported the warning
       absent when it was on screen. My hand-probe normalised and passed; the
       test did not and failed. The instrument disagreed with itself. */
    const on = [...document.querySelectorAll('.cup-banner-note')]
      .map(n => n.textContent.replace(/\s+/g, ' ').trim());
    window.__bnCupScheduleStale = false; renderCupBanner();
    const offText = [...document.querySelectorAll('.cup-banner-note')]
      .map(n => n.textContent.replace(/\s+/g, ' ').trim());
    return { staleCount: on.length, saysMega: on.some(x => /may no longer be legal/i.test(x)),
             staleText: on, freshCount: offText.length, freshText: offText,
             freshSaysMega: offText.some(x => /may no longer be legal/i.test(x)) };
  });
  /* ⚠ THESE COUNTED BOXES AND NOW READ THEM. Both said "there are exactly N
     caveat boxes", which was a true proxy for "the stale warning is present"
     only while a mega cup rendered exactly one caveat. The moment the banlist
     and the ownership caveat became derived, the counts moved and both lines
     went red while the warning they exist for was on screen, correct and
     visible. A count is a proxy; the sentence is the property (Sept 7 2026). */
  t('an expired mega week warns that boards may still be showing megas',
    stale.saysMega, stale.staleCount + ' notes: ' + (stale.staleText || []).join(' // ').slice(0, 160));
  t('CONTROL: no such warning while the schedule is current',
    !stale.freshSaysMega, stale.freshCount + ' notes: ' + (stale.freshText || []).join(' // ').slice(0, 160));

  console.log('\n--- the secret clicker draws from the LIVE meta ---');
  /* Marth spotted this one himself: "we may need to update the randomized
     pokemon in the secret clicker". The jackpot pools were hand-typed species
     ids frozen in the source, and against PvPoke's own current rankings — which
     have been in gamemaster.json the whole time, feeding board viability — the
     Great League pool shared exactly ONE name with the real top twelve.

     ⚠ THIS TEST NAMES NO POKEMON. Asserting "mimikyu is in the pool" would go
     red the week the meta moves, for no defect — a guard that punishes the
     house for the world changing is a guard people rip out. It asserts the
     RELATIONSHIP instead: the pool is what the rankings say, and it is no
     longer what the frozen list said. */
  const pool = await p.evaluate(() => {
    const CAP = { 'Great League': '1500', 'Ultra League': '2500', 'Master League': '10000' };
    const derive = (lg, n) => {
      const s = META_SCORES[CAP[lg]] || {};
      return Object.keys(s).filter(i => !/_shadow$|_mega|_primal/.test(i))
        .filter(i => POKEMON.some(p => p.speciesId === i))
        .sort((a, b) => s[b] - s[a]).slice(0, n);
    };
    const frozenGL = ['azumarill','registeel','medicham','stunfisk_galarian','lickitung',
                      'bastiodon','clodsire','annihilape','carbink','gligar'];
    const live = derive('Great League', 10);
    return { live, overlap: live.filter(i => frozenGL.indexOf(i) !== -1).length,
             allReal: live.every(i => POKEMON.some(p => p.speciesId === i)),
             noVariants: live.every(i => !/_shadow$|_mega|_primal/.test(i)),
             ultra: derive('Ultra League', 10).length,
             master: derive('Master League', 10).length };
  });
  t('the pool is drawn from the live rankings, not the frozen list',
    pool.overlap <= 2, pool.overlap + ' of 10 shared with the old hardcoded list');
  t('every drawn pick is a real Pokemon in the roster', pool.allReal, pool.live.length + ' picks');
  /* shadows rank beside their own base forms, so an underived pool would be
     half the same face twice; megas are not standard-GBL legal. */
  t('no shadow, mega or primal duplicates in the pool', pool.noVariants, 'clean');
  t('all three leagues fill', pool.live.length === 10 && pool.ultra === 10 && pool.master === 10,
    pool.live.length + '/' + pool.ultra + '/' + pool.master);

  t('zero JS errors through the whole pass', errs.length === 0, errs.join(' | ') || 'clean');

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  await b.close(); server.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('megatest CRASHED:', e); process.exit(1); });
