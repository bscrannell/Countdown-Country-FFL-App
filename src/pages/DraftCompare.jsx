import { useEffect, useMemo, useState } from "react";
import { Section, Move } from "../ui.jsx";
import { managerGrades } from "../../lib/draftGrades.js";
import { DraftNav } from "./Draft.jsx";
import { loadGrades, countedClasses } from "./DraftGrades.jsx";

const signed = (n) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(Math.round(n))}`;
const tone = (n) => (n >= 0.5 ? "pos" : n <= -0.5 ? "neg" : "muted");
const pickLabel = (p) => `${p.round}.${String(p.slot).padStart(2, "0")}`;

// Season totals vs points per game, side by side.
export default function DraftCompare() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [withNewest, setWithNewest] = useState(true);
  const [show, setShow] = useState(15);
  useEffect(() => { loadGrades().then(setData, (e) => setErr(e.message)); }, []);

  const view = useMemo(() => {
    if (!data) return null;
    const T = countedClasses(data.metrics.total.classes, withNewest);
    const P = countedClasses(data.metrics.ppg.classes, withNewest);
    const tm = managerGrades(T.counted);
    const pm = Object.fromEntries(managerGrades(P.counted).map((m) => [m.userId, m]));
    const managers = tm.map((m) => ({ userId: m.userId, total: m, ppg: pm[m.userId] }));

    const picks = [];
    for (const c of T.counted) {
      const other = P.counted.find((x) => x.season === c.season);
      const possible = c.seasonsCounted.reduce((a, y) => a + (data.seasonsInfo[y].weeks || 17), 0);
      for (const t of c.picks) {
        const g = other.picks.find((x) => x.pickNo === t.pickNo);
        picks.push({ season: c.season, t, g, diff: g.score - t.score, possible });
      }
    }
    picks.sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff) || a.t.pickNo - b.t.pickNo);
    const sameRank = managers.filter((m) => m.total.rank === m.ppg.rank).length;
    const close = picks.filter((x) => Math.abs(x.diff) < 10).length;
    return { managers, picks, sameRank, close, newest: T.newest, early: T.early };
  }, [data, withNewest]);

  if (err) return <div className="page"><DraftNav /><div className="notice notice-bad">{err}</div></div>;
  if (!view) return <div className="page loading"><DraftNav />Grading every rookie pick since 2022…</div>;

  const name = (id) => data.names[id] || "Former manager";
  const info = data.seasonsInfo;

  return (
    <div className="page">
      <DraftNav />
      <h1 className="page-title">Compare draft grades</h1>
      <p className="lede">
        The same picks graded two ways. <strong>Season totals</strong> measure what a pick delivered, so missed games count against it. <strong>Per game</strong> measures how good the player is when he plays, so they don't. Where the two disagree shows what each one rewards.
      </p>
      {view.early ? (
        <label className="field check grades-toggle">
          <input type="checkbox" checked={withNewest} onChange={(e) => setWithNewest(e.target.checked)} />
          <span>Count the {view.newest.season} class ({info[view.newest.season].weeks} weeks played so far)</span>
        </label>
      ) : null}

      <Section title="Report card both ways">
        <div className="table-wrap">
          <table className="table grades compare">
            <thead>
              <tr>
                <th scope="col" className="rowhead">Manager</th>
                <th scope="col" className="num">Totals</th>
                <th scope="col" className="num">Per game</th>
                <th scope="col" className="num">Change</th>
                <th scope="col" className="num">Score, totals</th>
                <th scope="col" className="num">Score, per game</th>
              </tr>
            </thead>
            <tbody>
              {view.managers.map(({ userId, total, ppg }) => (
                <tr key={userId}>
                  <th scope="row">{name(userId)}</th>
                  <td className="num strong">{total.rank}</td>
                  <td className="num strong">{ppg.rank}</td>
                  <td className="num"><Move n={total.rank - ppg.rank} context="on per game compared with season totals" /></td>
                  <td className={`num ${tone(total.score)}`}>{signed(total.score)}</td>
                  <td className={`num ${tone(ppg.score)}`}>{signed(ppg.score)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="footnote">
          {view.sameRank} of {view.managers.length} managers rank the same either way. Change is how many places a manager moves on per game compared with season totals.
        </p>
      </Section>

      <Section title="Where they disagree most" intro={`${view.close} of ${view.picks.length} picks grade within 10 points either way. These are the ones that don't.`}>
        <div className="table-wrap">
          <table className="table grades compare">
            <thead>
              <tr>
                <th scope="col" className="rowhead">Player</th>
                <th scope="col" className="num">Totals</th>
                <th scope="col" className="num">Per game</th>
                <th scope="col" className="num">Games</th>
                <th scope="col">Why</th>
              </tr>
            </thead>
            <tbody>
              {view.picks.slice(0, show).map(({ season, t, g, possible }) => (
                <tr key={`${season}-${t.pickNo}`}>
                  <th scope="row">
                    <span className="who-text">
                      <span className="who-name">{t.name}</span>
                      <span className="who-team">{t.pos}, {season} {pickLabel(t)} by {name(t.by)}</span>
                    </span>
                  </th>
                  <td className="num nowrap"><span className={`strong ${tone(t.score)}`}>{signed(t.score)}</span><span className="calc-sub">redraft #{t.redraftRank}</span></td>
                  <td className="num nowrap"><span className={`strong ${tone(g.score)}`}>{signed(g.score)}</span><span className="calc-sub">redraft #{g.redraftRank}</span></td>
                  <td className="num nowrap">{t.gp}<span className="muted small"> of {possible}</span></td>
                  <td className="small why">{why(t, g, possible)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {show < view.picks.length ? (
          <p><button type="button" className="btn btn-quiet" onClick={() => setShow(view.picks.length)}>Show all {view.picks.length} picks</button></p>
        ) : null}
      </Section>

      <Section title="Which to trust">
        <ul className="method">
          <li><strong>Season totals</strong> answer "what did this pick give the team?" A star who missed half a season delivered half a season, and a steady starter who never missed a week gets full credit for showing up.</li>
          <li><strong>Per game</strong> answers "how good is the player?" It's kinder to injured stars and harder on durable players who pile up points without being especially good per game, which is often a QB in superflex.</li>
          <li>If the two mostly agree, either is fine. If a manager's rank depends heavily on which one you pick, look at the players behind it in the table above.</li>
        </ul>
      </Section>
    </div>
  );
}

// A one-line reason for the gap between the two grades.
function why(t, g, possible) {
  const share = possible ? t.gp / possible : 1;
  if (g.lowSample) return `Too few games to rank per game (${t.gp}), so per game drops him to the bottom.`;
  if (g.score > t.score) {
    return share < 0.75
      ? `Missed ${possible - t.gp} games. Per game doesn't hold that against him; totals does.`
      : "Better per game than his totals suggest.";
  }
  return share >= 0.85
    ? `Played ${t.gp} of ${possible} games. Totals reward that availability; per game he's closer to replacement.`
    : "His totals look better than his per-game level.";
}
