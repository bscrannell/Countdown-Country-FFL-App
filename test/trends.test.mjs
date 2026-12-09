import { test } from "node:test";
import assert from "node:assert/strict";
process.env.SLEEPER_FIXTURES = "1";
const { loadLeague } = await import("../lib/sleeper.js");
const { standings, bracket, draftOrder } = await import("../lib/league.js");
const { membersBefore, standingsMoves, jerseyMoves, draftMoves, draftSlots, sameSlots } = await import("../lib/trends.js");
const { seedLegs } = await import("../lib/seed.js");

const L = await loadLeague();

// Every team's record and points, added up game by game through `upTo`.
function replay(L, upTo) {
  const t = Object.fromEntries(L.members.map((m) => [m.rosterId, { wins: 0, losses: 0, ties: 0, pf: 0 }]));
  for (let w = 1; w <= upTo; w++) {
    const wk = L.weeks[w] || [];
    for (const e of wk) {
      const opp = wk.find((o) => o.matchupId === e.matchupId && o.rosterId !== e.rosterId);
      t[e.rosterId].pf += e.points;
      if (!opp) continue;
      if (e.points > opp.points) t[e.rosterId].wins++;
      else if (e.points < opp.points) t[e.rosterId].losses++;
      else t[e.rosterId].ties++;
    }
  }
  return t;
}

const close = (a, b) => Math.abs(a - b) < 0.01;

test("Sleeper's season totals equal the games added up", () => {
  const t = replay(L, L.lastScoredWeek);
  for (const m of L.members) {
    assert.deepEqual([m.wins, m.losses, m.ties], [t[m.rosterId].wins, t[m.rosterId].losses, t[m.rosterId].ties], m.name);
    assert.ok(close(m.pf, t[m.rosterId].pf), `${m.name} PF ${m.pf} vs ${t[m.rosterId].pf}`);
  }
});

test("taking the latest week out gives last week's table", () => {
  const t = replay(L, L.lastScoredWeek - 1);
  for (const m of membersBefore(L, L.lastScoredWeek)) {
    assert.deepEqual([m.wins, m.losses, m.ties], [t[m.rosterId].wins, t[m.rosterId].losses, t[m.rosterId].ties], m.name);
    assert.ok(close(m.pf, t[m.rosterId].pf), m.name);
  }
});

test("standings moves compare against the week before", () => {
  const st = standings(L);
  const mv = standingsMoves(L, st);
  assert.equal(mv.since, L.lastScoredWeek - 1);
  const prev = standings({ ...L, members: membersBefore(L, L.lastScoredWeek) });
  for (const r of st.rows) {
    const before = prev.rows.find((x) => x.rosterId === r.rosterId).rank;
    assert.equal(mv.by[r.rosterId], before - r.rank, r.name);
  }
  // Moves are a reshuffle: what goes up comes down.
  assert.equal(Object.values(mv.by).reduce((a, b) => a + b, 0), 0);
});

test("jersey moves: +2 means up two places since the previous graded week", () => {
  const members = [...L.members];
  const legs = seedLegs();
  const weeks = [...new Set(legs.map((l) => l.week))].sort((a, b) => a - b);
  const mv = jerseyMoves(legs, members, weeks);
  assert.equal(mv.since, weeks[weeks.length - 2]);
  assert.equal(Object.keys(mv.by).length, members.length);
  // Hand-made case: B passes A in week 2.
  const two = [{ userId: "a", name: "A" }, { userId: "b", name: "B" }];
  const mk = (userId, week, result, odds) => ({ userId, week, result, odds });
  const m2 = jerseyMoves([mk("a", 1, "win", 100), mk("b", 1, "loss", 100), mk("a", 2, "loss", 100), mk("b", 2, "win", 300)], two, [1, 2]);
  assert.deepEqual(m2, { since: 1, by: { b: 1, a: -1 } });
  // Pending legs in the newest week don't count as a new week.
  const m3 = jerseyMoves([mk("a", 1, "win", 100), mk("b", 1, "loss", 100), mk("a", 2, "loss", 100), mk("b", 2, "win", 300), mk("a", 3, "pending", 100)], two, [1, 2, 3]);
  assert.equal(m3.since, 1);
  assert.equal(jerseyMoves([mk("a", 1, "win", 100)], two, [1]), null);
});

test("draft moves read the saved snapshot; an earlier pick is a move up", () => {
  const st = standings(L);
  const d = draftOrder(L, st, bracket(L, st));
  const now = draftSlots(d);
  assert.equal(draftMoves(d, null), null);
  const ids = Object.keys(now);
  const swapped = { ...now, [ids[0]]: now[ids[1]], [ids[1]]: now[ids[0]] };
  const mv = draftMoves(d, { week: 6, slots: swapped });
  assert.equal(mv.since, 6);
  assert.equal(mv.by[ids[0]], now[ids[1]] - now[ids[0]]);
  assert.equal(mv.by[ids[2]], 0);
  assert.ok(sameSlots(now, JSON.parse(JSON.stringify(now))), "a snapshot round-trips through JSON");
  assert.ok(!sameSlots(now, swapped));
});
