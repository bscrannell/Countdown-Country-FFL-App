// Week-over-week movement for the jersey race, the playoff standings and the
// draft order. A move is how many places someone climbed: +2 means up two
// spots since last week, -1 down one, 0 unchanged.
//  - Jersey race: the leaderboard with and without the latest graded week.
//  - Standings: Sleeper only gives season totals, so last week's table is the
//    current one with the latest week's game taken back out.
//  - Draft order: non-playoff teams sort by Max PF, which Sleeper doesn't break
//    down by week, so the server saves a snapshot of the order each week
//    (see api/league.js) and the move is measured against the last one.

import { leaderboard } from "./bets.js";
import { standings } from "./league.js";

const gradedWeeks = (legs) => [...new Set(legs.filter((l) => l.result !== "pending").map((l) => l.week))].sort((a, b) => a - b);

export function jerseyMoves(legs, members, weeks, board) {
  const graded = gradedWeeks(legs);
  if (graded.length < 2) return null;
  const latest = graded[graded.length - 1];
  const since = graded[graded.length - 2];
  const prev = leaderboard(legs.filter((l) => l.week < latest), members, weeks.filter((w) => w < latest));
  const prevRank = Object.fromEntries(prev.map((r) => [r.userId, r.rank]));
  const now = board || leaderboard(legs, members, weeks);
  return { since, by: Object.fromEntries(now.map((r) => [r.userId, prevRank[r.userId] - r.rank])) };
}

// The season totals as they stood before `week` was played.
export function membersBefore(L, week) {
  const wk = (L.weeks && L.weeks[week]) || [];
  const entry = Object.fromEntries(wk.map((e) => [e.rosterId, e]));
  return L.members.map((m) => {
    const e = entry[m.rosterId];
    if (!e) return { ...m };
    const opp = e.matchupId == null ? null : wk.find((o) => o.matchupId === e.matchupId && o.rosterId !== e.rosterId);
    const r = { ...m, pf: m.pf - e.points, pa: m.pa - (opp ? opp.points : 0) };
    if (opp) {
      if (e.points > opp.points) r.wins -= 1;
      else if (e.points < opp.points) r.losses -= 1;
      else r.ties -= 1;
    }
    return r;
  });
}

// Standings only change in the regular season, so during the playoffs this
// keeps showing how the final regular-season week moved the table.
export function standingsMoves(L, st) {
  const week = Math.min(L.lastScoredWeek || 0, (L.playoffWeekStart || 15) - 1);
  if (week < 2 || !(L.weeks && L.weeks[week])) return null;
  const prev = standings({ ...L, members: membersBefore(L, week) });
  const prevRank = Object.fromEntries(prev.rows.map((r) => [r.rosterId, r.rank]));
  return { since: week - 1, by: Object.fromEntries(st.rows.map((r) => [r.rosterId, prevRank[r.rosterId] - r.rank])) };
}

// The draft order as { rosterId: slot }, the shape the server snapshots.
export const draftSlots = (draft) => Object.fromEntries(draft.slots.map((s) => [s.team.rosterId, s.slot]));

export function sameSlots(a, b) {
  if (!a || !b) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => a[k] === b[k]);
}

// `prev` is the snapshot the server sent: { week, slots }. An earlier slot is
// a move up the board.
export function draftMoves(draft, prev) {
  if (!prev || !prev.slots) return null;
  const by = {};
  for (const s of draft.slots) {
    const before = prev.slots[s.team.rosterId];
    by[s.team.rosterId] = before == null ? null : before - s.slot;
  }
  return { since: prev.week, by };
}
