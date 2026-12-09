import { test } from "node:test";
import assert from "node:assert/strict";
import { fantasyPoints, replacementLevels, gradeDrafts, managerGrades, roundGrades, draftRounds, pickValue } from "../lib/draftGrades.js";
import saved from "../lib/data/draft-seasons.js";

test("fantasy points apply the league's scoring to raw stats", () => {
  const scoring = { rec: 0.5, rec_yd: 0.1, rec_td: 6, fum_lost: -2 };
  assert.equal(fantasyPoints({ rec: 6, rec_yd: 85, rec_td: 1, fum_lost: 1, gp: 1, pts_ppr: 99 }, scoring), 3 + 8.5 + 6 - 2);
});

test("replacement level fills lineups narrowest slot first", () => {
  // 1 team: QB, RB, FLEX, SUPER_FLEX
  const players = [
    { pos: "QB", pts: 300 }, { pos: "QB", pts: 250 }, { pos: "QB", pts: 100 },
    { pos: "RB", pts: 200 }, { pos: "RB", pts: 150 }, { pos: "RB", pts: 90 },
    { pos: "WR", pts: 160 }, { pos: "WR", pts: 80 },
    { pos: "TE", pts: 70 },
  ];
  const r = replacementLevels(players, ["QB", "RB", "FLEX", "SUPER_FLEX", "BN", "IDP_FLEX"], 1);
  // QB 300, RB 200, FLEX takes WR 160, SUPER_FLEX takes QB 250.
  assert.deepEqual(r, { QB: 100, RB: 150, WR: 80, TE: 70 });
});

const season = (repl, players) => ({ repl, players });
const pick = (pickNo, playerId, pos, by, extra = {}) => ({ pickNo, round: Math.ceil(pickNo / 2), slot: ((pickNo - 1) % 2) + 1, playerId, name: `P ${playerId}`, pos, team: null, by, from: null, ...extra });

test("a class is re-ranked by production and each pick graded against its slot", () => {
  const drafts = [{ season: "2024", draftId: "d", picks: [
    pick(1, "a", "RB", "u1"),
    pick(2, "b", "WR", "u2"),
    pick(3, "c", "QB", "u1"),
    pick(4, "k", "K", "u2"), // kickers aren't graded
    pick(5, "i", "LB", "u2"), // nor IDP
  ] }];
  const seasons = {
    2024: season({ QB: 100, RB: 100, WR: 100, TE: 100 }, { a: [90, 10], b: [150, 17], c: [400, 17] }),
    2025: season({ QB: 100, RB: 100, WR: 100, TE: 100 }, { a: [110, 12], c: [300, 16] }),
  };
  const { classes, managers } = gradeDrafts(drafts, seasons, "2025");
  const c = classes[0];
  assert.equal(c.picks.length, 3);
  const by = Object.fromEntries(c.picks.map((p) => [p.playerId, p]));
  assert.deepEqual([by.a.par, by.b.par, by.c.par], [10, 50, 500]); // below replacement counts 0, not negative
  assert.deepEqual([by.c.redraftRank, by.b.redraftRank, by.a.redraftRank], [1, 2, 3]);
  assert.equal(by.c.score, Math.round(pickValue(1) - pickValue(3)));
  assert.equal(by.a.score, Math.round(pickValue(3) - pickValue(1)));
  assert.equal(by.a.verdict, null); // 1.01 -> 3rd costs 13, short of a bust
  // Credit follows the person who made the pick.
  const u1 = managers.find((m) => m.userId === "u1");
  assert.equal(u1.picks, 2);
  assert.equal(u1.score, by.a.score + by.c.score);
});

test("drafts before 2022 and classes with no graded picks are left out", () => {
  const drafts = [
    { season: "2021", draftId: "old", picks: [pick(1, "a", "RB", "u1")] },
    { season: "2026", draftId: "idp", picks: [pick(1, "x", "LB", "u1")] },
  ];
  assert.equal(gradeDrafts(drafts, {}, "2026").classes.length, 0);
});

test("managers rank by total grade", () => {
  const rows = managerGrades([{ season: "2024", picks: [
    { by: "a", score: 30, par: 1, verdict: "steal", name: "X", pickNo: 1 },
    { by: "b", score: -5, par: 0, verdict: null, name: "Y", pickNo: 2 },
    { by: "a", score: -25, par: 0, verdict: "bust", name: "Z", pickNo: 3 },
  ] }]);
  assert.deepEqual(rows.map((r) => [r.userId, r.score, r.rank, r.steals, r.busts]), [["a", 5, 1, 1, 1], ["b", -5, 2, 0, 0]]);
  assert.equal(rows[0].best.name, "X");
  assert.equal(rows[0].worst.name, "Z");
});

test("saved seasons look sane", () => {
  for (const y of ["2023", "2024", "2025"]) {
    const s = saved.seasons[y];
    assert.ok(s, `${y} saved`);
    assert.equal(s.weeks, 17);
    for (const p of ["QB", "RB", "WR", "TE"]) assert.ok(s.repl[p] > 50 && s.repl[p] < 250, `${y} ${p} replacement ${s.repl[p]}`);
    assert.ok(Object.keys(s.players).length > 400);
  }
  // Bijan Robinson's 2024: a full season well above replacement.
  const [pts, gp] = saved.seasons["2024"].players["9509"];
  assert.ok(gp >= 15 && pts > 250, `Bijan 2024: ${pts} in ${gp}`);
});

test("per game: missed games don't count, but too few games can't top a class", () => {
  const drafts = [{ season: "2024", draftId: "d", picks: [
    pick(1, "durable", "RB", "u1"), // 17 games, 11 ppg
    pick(2, "injured", "RB", "u2"), // 9 games, 20 ppg
    pick(3, "cameo", "WR", "u2"), // 3 games, 30 ppg
  ] }];
  const seasons = { 2024: { weeks: 17, repl: { QB: 100, RB: 100, WR: 100, TE: 100 }, replPpg: { QB: 15, RB: 9, WR: 9, TE: 8 },
    players: { durable: [187, 17], injured: [180, 9], cameo: [90, 3] } } };
  const total = gradeDrafts(drafts, seasons, "2024", "total").classes[0].picks;
  const ppg = gradeDrafts(drafts, seasons, "2024", "ppg").classes[0].picks;
  const rank = (list, id) => list.find((p) => p.playerId === id).redraftRank;
  // Totals: the durable back's 187 beats the injured one's 180.
  assert.equal(rank(total, "durable"), 1);
  // Per game: 20 ppg beats 11, and the 3-game cameo is too small a sample to rank.
  assert.equal(rank(ppg, "injured"), 1);
  assert.equal(rank(ppg, "cameo"), 3);
  const inj = ppg.find((p) => p.playerId === "injured");
  assert.equal(inj.parPg, 11); // 20 - 9
  assert.equal(ppg.find((p) => p.playerId === "cameo").lowSample, true);
});

test("a young class needs fewer games to be ranked per game", () => {
  const drafts = [{ season: "2026", draftId: "d", picks: [pick(1, "a", "WR", "u1")] }];
  const seasons = { 2026: { weeks: 8, partial: true, repl: { QB: 1, RB: 1, WR: 1, TE: 1 }, replPpg: { QB: 1, RB: 1, WR: 1, TE: 1 }, players: { a: [40, 4] } } };
  const c = gradeDrafts(drafts, seasons, "2026", "ppg").classes[0];
  assert.equal(c.minGames, 4); // 8 of 17 weeks played -> 8 × 8/17, rounded up
  assert.equal(c.picks[0].lowSample, false);
});

test("saved seasons include per-game replacement levels", () => {
  for (const y of ["2023", "2024", "2025"]) {
    const r = saved.seasons[y].replPpg;
    assert.ok(r.QB > r.RB && r.RB > 5 && r.QB < 25, `${y} ${JSON.stringify(r)}`);
  }
});

test("the hand-entered 2022 draft resolves every manager and player", async () => {
  const { manualDraft } = await import("../lib/draftData.js");
  const { default: d2022 } = await import("../lib/data/draft-2022.js");
  const d = manualDraft(d2022);
  assert.equal(d.picks.length, 50);
  assert.deepEqual(d.picks.map((p) => p.pickNo), d.picks.map((_, i) => i + 1));
  for (const p of d.picks) {
    assert.match(p.by, /^\d+$/, `${p.name}: who picked`);
    assert.ok(p.from === null || /^\d+$/.test(p.from), `${p.name}: whose pick`);
    assert.match(p.playerId, /^\d+$/, `${p.name}: player id`);
  }
  assert.equal(new Set(d.picks.map((p) => p.playerId)).size, 50);
  const hall = d.picks[0];
  assert.deepEqual([hall.round, hall.slot, hall.name, hall.pos], [1, 1, "Breece Hall", "RB"]);
  assert.equal(d.picks.find((p) => p.round === 2 && p.slot === 20).name, "Khalil Shakir");
  assert.throws(() => manualDraft({ season: "2022", picks: [["1.01", "Nobody", "", "RB", "X", "NYJ", "1"]] }), /Nobody/);
});

test("round rankings grade only that round's picks, by average or total", () => {
  const g = (by, round, score) => ({ by, round, slot: 1, pickNo: 0, name: "x", pos: "RB", score, par: 0, verdict: null });
  const classes = [
    { season: "2023", picks: [g("u1", 1, 10), g("u1", 1, 10), g("u1", 1, 10), g("u2", 1, 25), g("u2", 2, -40), g("u3", 3, 5)] },
    { season: "2024", picks: [g("u3", 1, -5), g("u1", 2, 8)] },
  ];
  assert.deepEqual(draftRounds(classes), [1, 2, 3]);
  const avg = roundGrades(classes, 1);
  assert.deepEqual(avg.map((m) => [m.userId, m.rank, m.picks, m.score]), [["u2", 1, 1, 25], ["u1", 2, 3, 30], ["u3", 3, 1, -5]]);
  const total = roundGrades(classes, 1, "total");
  assert.deepEqual(total.map((m) => m.userId), ["u1", "u2", "u3"]);
  assert.deepEqual(roundGrades(classes, 2).map((m) => [m.userId, m.score]), [["u1", 8], ["u2", -40]]);
});
