import { loadLeague } from "../lib/sleeper.js";
import { standings, bracket, draftOrder } from "../lib/league.js";
import { draftSlots, sameSlots } from "../lib/trends.js";
import * as store from "../lib/store.js";

export default async function handler(req, res) {
  try {
    const data = await loadLeague();
    data.draftPrev = await trackDraft(data);
    res.setHeader("Cache-Control", "public, s-maxage=120, stale-while-revalidate=600");
    res.status(200).json(data);
  } catch (e) {
    res.status(502).json({ error: `Couldn't load the league from Sleeper: ${e.message}` });
  }
}

// Saves this week's projected draft order (only when it changed) and returns
// the snapshot from the most recent earlier week, so the page can show how
// each team moved. A storage problem never blocks the league data.
async function trackDraft(L) {
  if (!store.storageReady() || !L.lastScoredWeek) return null;
  try {
    const st = standings(L);
    const slots = draftSlots(draftOrder(L, st, bracket(L, st)));
    const snaps = await store.readDraftSnapshots(L.season);
    const week = L.lastScoredWeek;
    if (!snaps[week] || !sameSlots(snaps[week].slots, slots)) await store.putDraftSnapshot(L.season, week, slots);
    const earlier = Object.keys(snaps).map(Number).filter((w) => w < week);
    if (!earlier.length) return null;
    const prevWeek = Math.max(...earlier);
    return { week: prevWeek, slots: snaps[prevWeek].slots };
  } catch (e) {
    console.error("Draft snapshot failed:", e.message);
    return null;
  }
}
