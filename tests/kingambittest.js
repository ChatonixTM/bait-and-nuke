/* kingambittest — MEWTWO VS KINGAMBIT, MASTER LEAGUE: the test case of the danger ranking (Nov 28 2026).
   ═══════════════════════════════════════════════════════════════════════════════════════════════════
   Marth, on his iPhone, on the live board, verbatim: "Just so you know if this is this WIDLY inaccurate then (kinggambit
   is the absolute wall to all psychics - mainly mewtwo, he can't do shit unless he has flamethrower) all other 'worst
   nightmares' need to be carefully reviewed and updated when you have time please"

   WHY THE BOARD BURIES IT (measured, v81): Kingambit IS in Mewtwo's Master pool and IS a Hard counter, but its threat is
   0.76, #49 of 259, because the threat's type ratio divides Kingambit's hit (2.00, dark) by Mewtwo's best reply ON PAPER,
   which is Focus Blast at 3.40 (this chart's 4x, non-STAB 0.85). Psycho Cut and Psystrike do nothing to a Dark/Steel, so
   that 3.40 is a 75-energy move Kingambit shields. A small shield-aware duel (a scratch prototype) agrees with Marth:
   Kingambit wins 1-1 and 2-2 shields and loses only 0-0, where one unshielded Focus Blast KOs it.

   ⚠ NOT FIXED IN v81, ON PURPOSE. Two narrow engine fixes were prototyped in a copy and both broke boards this house
   already validated (replacing the paper ratio sent Toxapex #1 → #32 and Lanturn #4 → #76 on Azumarill's GL board, Sableye
   #1 → #9 on Medicham's; a raise-only version kept those but reshuffled every board with an unreviewed signal built on
   auto-picked kits). The real fix is per-matchup battle simulation with the movesets players actually run, which is its
   own row, needs his yes for any borrowed data or simulator, and is out of this round's scope (the coordinator's ruling).
   So this bench holds two facts hard and the gap open:
     1. the pool: Kingambit is on Mewtwo's Master board's candidate list, as a Hard counter (red if it ever drops out);
     2. the diagnosis: the paper reply that buries it is Focus Blast, and Mewtwo's fast move and bait cannot touch it;
     3. THE GAP, a tripwire: Kingambit is NOT yet in Mewtwo's top 5 by danger. The day it is, this line goes RED on
        purpose, saying "the gap closed: make this a hard top-5 check", so the fix cannot land without the case
        becoming a real assertion. Until then it prints the rank every run, in plain sight, never silently. */
require(require('path').join(__dirname, 'harness.js'));
let pass = 0, fail = 0;
const t = (n, c, d) => { c ? pass++ : fail++; console.log((c ? '✅' : '❌ FAIL'), n, d ? '— ' + d : ''); };
global.__LEAGUE = 'Master League';
const mew = POKEMON.find((p) => p.speciesId === 'mewtwo');
const pool = findNightmares(mew, 5000);
const kg = pool.find((n) => n.c.speciesId === 'kingambit');

// 1. the pool
t('Kingambit is in Mewtwo\'s Master League candidate pool, tagged a Hard counter (tier 1)', !!kg && kg.tier === 1,
  kg ? 'tier ' + kg.tier + ', PvPoke Master score ' + META_SCORES['10000'].kingambit : 'ABSENT from the pool');

// 2. the diagnosis
const fl = mew.fastMoves.map((i) => MOVES[i]).filter(Boolean), cl = mew.chargedMoves.map((i) => MOVES[i]).filter(Boolean);
const kit = pickDefaultLoadout(mew, fl, cl);
const dk = ['dark', 'steel'];
t('the paper reply that buries it: Mewtwo\'s best answer to Kingambit on paper is its nuke, Focus Blast (3.40)',
  !!kg && kit.nuke && kit.nuke.moveId === 'FOCUS_BLAST' && Math.abs(kg.myBest - 3.4) < 0.01,
  'auto kit ' + kit.fast.name + ' / ' + (kit.bait && kit.bait.name) + ' / ' + kit.nuke.name + '; paper reply ' + (kg ? kg.myBest.toFixed(2) : '?'));
t('and Mewtwo\'s fast move and bait cannot touch a Dark/Steel (psychic does 0 here), so that reply is a shieldable 75-energy move',
  defMult(kit.fast.type, dk) === 0 && (!kit.bait || defMult(kit.bait.type, dk) === 0) && kit.nuke.energy >= 75,
  kit.fast.name + ' x' + defMult(kit.fast.type, dk) + ', ' + (kit.bait ? kit.bait.name + ' x' + defMult(kit.bait.type, dk) : 'no bait') + ', ' + kit.nuke.name + ' ' + kit.nuke.energy + 'e');

// 3. the gap, held open in plain sight
const byDanger = pool.slice().sort((a, b) => (b.threat || 0) - (a.threat || 0));
const rank = byDanger.findIndex((n) => n.c.speciesId === 'kingambit') + 1;
if (rank >= 1 && rank <= 5) {
  t('THE GAP CLOSED: Kingambit now ranks #' + rank + ' of Mewtwo\'s threats. Make this a hard "top 5" check and retire the tripwire', false);
} else {
  t('KNOWN GAP (Marth, Nov 28; its own row): Kingambit should be in Mewtwo\'s top 5 by danger and is #' + rank + ' of ' + byDanger.length, rank > 5,
    'tripwire: this line turns red the day the ranking puts it in the top 5');
}

console.log(); console.log(pass + '/' + (pass + fail) + ' PASSED');
process.exit(fail ? 1 : 0);
