import { gradedLeagues, leagueShape, loadDrafts, nflState, seasonByWeeks, seasonToDate } from "../lib/draftData.js";
import { gradeDrafts, FIRST_GRADED_DRAFT, METRICS } from "../lib/draftGrades.js";
import { NICKNAMES } from "../lib/config.js";
import saved from "../lib/data/draft-seasons.js";

export default async function handler(req, res) {
  try {
    const data = await loadDraftGrades();
    res.setHeader("Cache-Control", "public, s-maxage=21600, stale-while-revalidate=86400");
    res.status(200).json(data);
  } catch (e) {
    res.status(502).json({ error: `Couldn't load draft grades from Sleeper: ${e.message}` });
  }
}

async function loadDraftGrades() {
  const [leagues, state] = await Promise.all([gradedLeagues(), nflState()]);
  if (!leagues.length) throw new Error("League not found");
  const current = leagues[0];
  const { drafts, names } = await loadDrafts(leagues);

  // Finished seasons come from the saved file; the rest from Sleeper.
  const seasons = { ...saved.seasons };
  for (const lg of leagues) {
    if (seasons[lg.season]) continue;
    const thisSeason = state && String(state.season) === String(lg.season);
    if (thisSeason && state.season_type === "pre") continue; // nothing played yet
    const { lastWeek } = leagueShape(lg);
    seasons[lg.season] =
      thisSeason && state.season_type === "regular" && state.week <= lastWeek
        ? await seasonToDate(lg, Math.max(0, state.week - 1))
        : await seasonByWeeks(lg, lastWeek); // over, but not saved yet
  }

  return {
    // The same picks graded both ways, so the page can show either and compare them.
    metrics: Object.fromEntries(METRICS.map((m) => [m, gradeDrafts(drafts, seasons, current.season, m)])),
    firstSeason: String(FIRST_GRADED_DRAFT),
    names,
    members: Object.keys(NICKNAMES),
    seasonsInfo: Object.fromEntries(Object.entries(seasons).map(([y, s]) => [y, { weeks: s.weeks, partial: !!s.partial, repl: s.repl, replPpg: s.replPpg, minGp: s.minGp }])),
    fetchedAt: new Date().toISOString(),
  };
}
