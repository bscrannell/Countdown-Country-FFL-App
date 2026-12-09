// Rookie draft grades. Pure logic shared by the API and the build script.
//
// How a pick is graded:
//  1. Production is fantasy points in the league's own scoring, weeks 1-17,
//     turned into points above replacement (PAR) per season so a QB, RB, WR
//     and TE can be compared. Replacement is the best player at the position
//     who wouldn't start in a league this size. A season below replacement
//     counts as 0, never negative.
//  2. Each draft class is re-ranked by PAR since it was drafted: the redraft.
//     Every player in a class has had the same seasons, so classes of
//     different ages are compared fairly.
//  3. A pick's score is what the slot it would go in today is worth minus
//     what the slot it was taken at is worth, on a pick-value curve where
//     1.01 = 100. Missing at 1.02 costs a lot; finding a starter at 3.10
//     earns a lot.
// Credit goes to the person who made the pick. IDP and kickers aren't graded.
//
// Two ways to measure production, so they can be compared:
//  - "total": season points over replacement, added up. Missed games cost you.
//  - "ppg": points per game over a per-game replacement level, averaged over
//    the games played. Missed games don't count against a player, but he needs
//    enough games (MIN_GAMES, prorated for young classes) to be ranked.

export const FIRST_GRADED_DRAFT = 2022;
export const GRADED_POSITIONS = ["QB", "RB", "WR", "TE"];

// Value of the nth pick: 1.01 = 100, 1.12 ≈ 47, 2.12 ≈ 21, 3.12 ≈ 9.
const DECAY = 0.068;
export const pickValue = (n) => 100 * Math.exp(-DECAY * (n - 1));

export const STEAL = 20;
export const BUST = -20;

export const METRICS = ["total", "ppg"];
// Games a player needs since being drafted for his per-game number to count.
export const MIN_GAMES = 8;
// Games a player needs in one season to help set that season's per-game replacement level.
export const minSeasonGames = (weeks) => Math.max(3, Math.round((6 * weeks) / 17));

export function fantasyPoints(stats, scoring) {
  let pts = 0;
  for (const k in stats) {
    const v = stats[k];
    if (typeof v === "number" && typeof scoring[k] === "number") pts += scoring[k] * v;
  }
  return pts;
}

// Which positions can fill each Sleeper lineup slot, narrowest first.
const SLOTS = [
  ["QB", ["QB"]],
  ["RB", ["RB"]],
  ["WR", ["WR"]],
  ["TE", ["TE"]],
  ["WRRB_FLEX", ["RB", "WR"]],
  ["REC_FLEX", ["WR", "TE"]],
  ["FLEX", ["RB", "WR", "TE"]],
  ["SUPER_FLEX", ["QB", "RB", "WR", "TE"]],
];

// players: [{ pos, pts }]. Fills every team's starting lineup with the best
// players available, narrowest slots first; replacement level at a position
// is the best player left over there.
export function replacementLevels(players, rosterPositions, teams) {
  const pools = Object.fromEntries(GRADED_POSITIONS.map((p) => [p, []]));
  for (const p of players) if (pools[p.pos]) pools[p.pos].push(p.pts);
  for (const p of GRADED_POSITIONS) pools[p].sort((a, b) => b - a);
  const next = Object.fromEntries(GRADED_POSITIONS.map((p) => [p, 0]));
  const top = (pos) => (next[pos] < pools[pos].length ? pools[pos][next[pos]] : -Infinity);
  const count = {};
  for (const s of rosterPositions || []) count[s] = (count[s] || 0) + 1;
  for (const [slot, eligible] of SLOTS) {
    for (let i = 0; i < (count[slot] || 0) * teams; i++) {
      const best = eligible.reduce((a, b) => (top(b) > top(a) ? b : a));
      if (top(best) === -Infinity) break;
      next[best]++;
    }
  }
  return Object.fromEntries(GRADED_POSITIONS.map((p) => [p, Math.max(0, top(p) === -Infinity ? 0 : top(p))]));
}

const round2 = (n) => Math.round(n * 100) / 100;

const roundAll = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, round2(v)]));

// rows: [{ id, pos, pts, gp }] for one season, already in league scoring.
// Returns the compact shape stored per season: replacement levels (season
// totals and per game) plus each player's points and games.
export function summarizeSeason(rows, league, extra = {}) {
  const weeks = extra.weeks || 17;
  const repl = replacementLevels(rows, league.rosterPositions, league.teams);
  const minGp = minSeasonGames(weeks);
  const perGame = rows.filter((r) => r.gp >= minGp).map((r) => ({ pos: r.pos, pts: r.pts / r.gp }));
  const replPpg = replacementLevels(perGame, league.rosterPositions, league.teams);
  const players = {};
  for (const r of rows) if (r.pts > 0 || r.gp > 0) players[r.id] = [round2(r.pts), r.gp || 0];
  return { repl: roundAll(repl), replPpg: roundAll(replPpg), minGp, players, ...extra };
}

// drafts: [{ season, draftId, picks: [{ pickNo, round, slot, playerId, name,
//   pos, team, by, from }] }] where by/from are Sleeper user ids.
// seasons: { "2024": { repl, replPpg, players, partial?, weeks } }.
// metric: "total" or "ppg" (see the top of this file).
export function gradeDrafts(drafts, seasons, currentSeason, metric = "total") {
  const classes = [];
  for (const d of drafts) {
    if (Number(d.season) < FIRST_GRADED_DRAFT) continue;
    const graded = d.picks
      .filter((p) => GRADED_POSITIONS.includes(p.pos) && p.playerId)
      .sort((a, b) => a.pickNo - b.pickNo)
      .map((p, i) => ({ ...p, draftRank: i + 1 }));
    if (!graded.length) continue;
    const years = [];
    for (let y = Number(d.season); y <= Number(currentSeason); y++) if (seasons[y]) years.push(String(y));
    for (const p of graded) {
      p.seasons = years.map((y) => {
        const s = seasons[y];
        const [pts, gp] = s.players[p.playerId] || [0, 0];
        const ppg = gp ? pts / gp : 0;
        const replPg = (s.replPpg && s.replPpg[p.pos]) || 0;
        return {
          season: y,
          pts,
          gp,
          par: round2(Math.max(0, pts - (s.repl[p.pos] || 0))),
          ppg: round2(ppg),
          parPg: gp ? round2(Math.max(0, ppg - replPg)) : null,
        };
      });
      p.pts = round2(p.seasons.reduce((a, s) => a + s.pts, 0));
      p.par = round2(p.seasons.reduce((a, s) => a + s.par, 0));
      p.gp = p.seasons.reduce((a, s) => a + s.gp, 0);
      p.ppg = p.gp ? round2(p.pts / p.gp) : 0;
      // Per-game value over replacement, averaged over the games he played.
      p.parPg = p.gp ? round2(p.seasons.reduce((a, s) => a + (s.parPg || 0) * s.gp, 0) / p.gp) : 0;
    }
    // A young class hasn't had 17 weeks yet, so the games bar is prorated.
    const weeksAvailable = years.reduce((a, y) => a + (seasons[y].weeks || 17), 0);
    const minGames = Math.min(MIN_GAMES, Math.ceil((weeksAvailable * MIN_GAMES) / 17));
    for (const p of graded) {
      p.lowSample = p.gp < minGames;
      p.value = metric === "ppg" ? (p.lowSample ? 0 : p.parPg) : p.par;
    }
    [...graded]
      .sort((a, b) => b.value - a.value || b.pts - a.pts || a.pickNo - b.pickNo)
      .forEach((p, i) => (p.redraftRank = i + 1));
    for (const p of graded) {
      p.score = Math.round(pickValue(p.redraftRank) - pickValue(p.draftRank));
      p.verdict = p.score >= STEAL ? "steal" : p.score <= BUST ? "bust" : null;
    }
    classes.push({
      season: String(d.season),
      draftId: d.draftId,
      partial: years.some((y) => seasons[y].partial),
      seasonsCounted: years,
      minGames,
      picks: graded,
    });
  }
  classes.sort((a, b) => Number(a.season) - Number(b.season));
  return { metric, classes, managers: managerGrades(classes) };
}

export function managerGrades(classes) {
  const by = {};
  for (const c of classes) {
    for (const p of c.picks) {
      const m = (by[p.by] = by[p.by] || { userId: p.by, picks: 0, score: 0, steals: 0, busts: 0, par: 0, best: null, worst: null, byClass: {} });
      m.picks++;
      m.score += p.score;
      m.par += p.par;
      if (p.verdict === "steal") m.steals++;
      if (p.verdict === "bust") m.busts++;
      const ref = { season: c.season, pickNo: p.pickNo, round: p.round, slot: p.slot, name: p.name, pos: p.pos, score: p.score, redraftRank: p.redraftRank, draftRank: p.draftRank };
      if (!m.best || p.score > m.best.score) m.best = ref;
      if (!m.worst || p.score < m.worst.score) m.worst = ref;
      m.byClass[c.season] = (m.byClass[c.season] || 0) + p.score;
    }
  }
  const rows = Object.values(by).map((m) => ({ ...m, par: round2(m.par), perPick: m.picks ? m.score / m.picks : 0 }));
  rows.sort((a, b) => b.score - a.score || b.perPick - a.perPick);
  rows.forEach((r, i) => (r.rank = i + 1));
  return rows;
}

export const draftRounds = (classes) => [...new Set(classes.flatMap((c) => c.picks.map((p) => p.round)))].sort((a, b) => a - b);

// Managers graded on one round's picks only, ranked by average grade per
// pick (rank: "perPick") or by the round's total (rank: "total").
export function roundGrades(classes, round, rank = "perPick") {
  const rows = managerGrades(classes.map((c) => ({ ...c, picks: c.picks.filter((p) => p.round === round) })));
  if (rank === "perPick") rows.sort((a, b) => b.perPick - a.perPick || b.score - a.score);
  rows.forEach((r, i) => (r.rank = i + 1));
  return rows;
}
