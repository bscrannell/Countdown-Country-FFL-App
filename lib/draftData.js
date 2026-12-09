// Server-side loaders for draft grades: past rookie drafts and season
// production from Sleeper. Used by api/draft-grades.js and by
// scripts/build-draft-seasons.mjs, which saves finished seasons into
// lib/data/draft-seasons.js so they never have to be downloaded again.

import { LEAGUE_ID, NICKNAMES } from "./config.js";
import { FIRST_GRADED_DRAFT, GRADED_POSITIONS, fantasyPoints, summarizeSeason } from "./draftGrades.js";
import draft2022 from "./data/draft-2022.js";

const API = "https://api.sleeper.app/v1";
// Sleeper's stats feed (unofficial). Unlike /v1/stats it includes positions.
const STATS = "https://api.sleeper.com/stats/nfl";
const POSITIONS = GRADED_POSITIONS.map((p) => `position%5B%5D=${p}`).join("&");

async function get(url) {
  const res = await fetch(url, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`Sleeper ${url.replace(/^https:\/\/[^/]+/, "")} answered ${res.status}`);
  return res.json();
}

export const nflState = () => get(`${API}/state/nfl`);

// League seasons from the current one back to the first graded draft, newest first.
export async function gradedLeagues(leagueId = LEAGUE_ID) {
  const out = [];
  let id = leagueId;
  for (let guard = 0; id && id !== "0" && guard < 20; guard++) {
    const lg = await get(`${API}/league/${id}`);
    if (!lg || Number(lg.season) < FIRST_GRADED_DRAFT) break;
    out.push(lg);
    id = lg.previous_league_id;
  }
  return out;
}

// Fantasy weeks end with the championship, before the NFL's last week.
export const leagueShape = (lg) => ({
  season: String(lg.season),
  scoring: lg.scoring_settings || {},
  rosterPositions: lg.roster_positions || [],
  teams: lg.total_rosters || 12,
  lastWeek: ((lg.settings && lg.settings.playoff_week_start) || 15) + 2,
});

// A two-way player such as Travis Hunter is listed as a DB but is WR-eligible
// in fantasy, so fall back to the first graded position he can fill. His
// points stay the league's full scoring (defensive stats included), which is
// what Sleeper credits a manager who starts him.
export const gradedPosition = (player) =>
  GRADED_POSITIONS.includes(player.position)
    ? player.position
    : (player.fantasy_positions || []).find((p) => GRADED_POSITIONS.includes(p));

function statRows(data) {
  const seen = new Set();
  const out = [];
  for (const r of Array.isArray(data) ? data : Object.values(data || {})) {
    if (!r || !r.player_id || !r.stats || !r.player || seen.has(r.player_id)) continue;
    const pos = gradedPosition(r.player);
    if (!pos) continue;
    seen.add(r.player_id);
    out.push({ id: r.player_id, pos, stats: r.stats });
  }
  return out;
}

// One week of production in the league's scoring: [{ id, pos, pts, gp }].
export async function weekPoints(lg, week) {
  const { scoring } = leagueShape(lg);
  const rows = statRows(await get(`${STATS}/${lg.season}/${week}?season_type=regular&${POSITIONS}`));
  return rows.map((r) => ({ id: r.id, pos: r.pos, pts: fantasyPoints(r.stats, scoring), gp: r.stats.gp || 0 }));
}

// A finished season, week by week so the NFL's week 18 is left out.
export async function seasonByWeeks(lg, lastWeek = leagueShape(lg).lastWeek) {
  const total = {};
  for (let w = 1; w <= lastWeek; w++) {
    for (const r of await weekPoints(lg, w)) {
      const t = (total[r.id] = total[r.id] || { id: r.id, pos: r.pos, pts: 0, gp: 0 });
      t.pts += r.pts;
      t.gp += r.gp;
    }
  }
  return summarizeSeason(Object.values(total), leagueShape(lg), { weeks: lastWeek });
}

// The season in progress, from Sleeper's season-to-date totals (one request).
export async function seasonToDate(lg, throughWeek) {
  const shape = leagueShape(lg);
  const rows = statRows(await get(`${STATS}/${lg.season}?season_type=regular&${POSITIONS}`));
  const scored = rows.map((r) => ({ id: r.id, pos: r.pos, pts: fantasyPoints(r.stats, shape.scoring), gp: r.stats.gp || 0 }));
  return summarizeSeason(scored, shape, { weeks: throughWeek, partial: true });
}

// Drafts held off Sleeper, entered by hand (see lib/data/draft-2022.js).
const MANUAL_DRAFTS = [draft2022];

// A hand-entered draft in the same shape as a Sleeper one.
export function manualDraft({ season, aliases = {}, picks }) {
  const idOf = Object.fromEntries(Object.entries(NICKNAMES).map(([id, n]) => [n, id]));
  const user = (n) => {
    const id = idOf[aliases[n] || n];
    if (!id) throw new Error(`${season} draft: no manager called "${n}" in lib/config.js`);
    return id;
  };
  return {
    season,
    draftId: `manual-${season}`,
    picks: picks.map(([pick, by, from, pos, name, team, playerId], i) => {
      const [round, slot] = pick.split(".").map(Number);
      return { pickNo: i + 1, round, slot, playerId, name, pos, team, by: user(by), from: from ? user(from) : null };
    }),
  };
}

// Every completed draft in the graded seasons, with who made each pick and
// whose slot it originally was (both Sleeper user ids), plus display names.
export async function loadDrafts(leagues) {
  const drafts = [];
  const names = {};
  for (const lg of leagues) {
    const [rosters, users, list] = await Promise.all([
      get(`${API}/league/${lg.league_id}/rosters`),
      get(`${API}/league/${lg.league_id}/users`),
      get(`${API}/league/${lg.league_id}/drafts`),
    ]);
    for (const u of users || []) names[u.user_id] = names[u.user_id] || NICKNAMES[u.user_id] || u.display_name;
    const manual = MANUAL_DRAFTS.find((m) => m.season === String(lg.season));
    if (manual) {
      drafts.push(manualDraft(manual));
      continue;
    }
    const ownerOf = Object.fromEntries((rosters || []).map((r) => [r.roster_id, r.owner_id]));
    for (const d of list || []) {
      if (d.status !== "complete") continue;
      const [picks, full] = await Promise.all([get(`${API}/draft/${d.draft_id}/picks`), get(`${API}/draft/${d.draft_id}`)]);
      const slotRoster = (full && full.slot_to_roster_id) || {};
      drafts.push({
        season: String(lg.season),
        draftId: d.draft_id,
        picks: (picks || []).map((p) => {
          const m = p.metadata || {};
          // The team that owned the pick gets the credit, whoever clicked it.
          const by = ownerOf[p.roster_id] || p.picked_by;
          const orig = ownerOf[slotRoster[p.draft_slot]];
          return {
            pickNo: p.pick_no,
            round: p.round,
            slot: p.draft_slot,
            playerId: p.player_id,
            name: `${m.first_name || ""} ${m.last_name || ""}`.trim(),
            pos: m.position || null,
            team: m.team || null,
            by,
            from: orig && orig !== by ? orig : null,
          };
        }),
      });
    }
  }
  for (const [id, n] of Object.entries(NICKNAMES)) names[id] = n;
  return { drafts, names };
}
