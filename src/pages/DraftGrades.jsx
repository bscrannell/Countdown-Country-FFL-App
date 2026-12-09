import { useEffect, useMemo, useRef, useState } from "react";
import { Section, Tabs, Empty, Move } from "../ui.jsx";
import { getJSON } from "../client.js";
import { managerGrades, roundGrades, draftRounds, pickValue, STEAL, BUST } from "../../lib/draftGrades.js";
import { DraftNav } from "./Draft.jsx";

const signed = (n) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(Math.round(n))}`;
const tone = (n) => (n >= 0.5 ? "pos" : n <= -0.5 ? "neg" : "muted");
const pickLabel = (p) => `${p.round}.${String(p.slot).padStart(2, "0")}`;
const lastName = (name) => name.split(" ").slice(1).join(" ") || name;

// Both grade pages and the compare page use the same payload; fetch it once.
let gradesRequest = null;
export function loadGrades() {
  if (!gradesRequest) gradesRequest = getJSON("/api/draft-grades").catch((e) => { gradesRequest = null; throw e; });
  return gradesRequest;
}

export const METRIC_TEXT = {
  total: { title: "Draft grades", short: "season totals", measure: "points over replacement" },
  ppg: { title: "Draft grades: per game", short: "points per game", measure: "points per game over replacement" },
};

// The 2026 class only counts once it's had more than part of one season.
export function countedClasses(classes, withNewest) {
  const newest = classes[classes.length - 1];
  const early = !!newest && newest.partial && newest.seasonsCounted.length === 1;
  return { newest, early, counted: withNewest || !early ? classes : classes.slice(0, -1) };
}

export default function DraftGrades({ metric = "total" }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [withNewest, setWithNewest] = useState(true);
  const [season, setSeason] = useState(null);
  const [who, setWho] = useState("");
  const [order, setOrder] = useState("draft");
  const [detail, setDetail] = useState(null); // { season, pickNo } of the pick being explained
  useEffect(() => { loadGrades().then(setData, (e) => setErr(e.message)); }, []);

  const ppg = metric === "ppg";
  const classes = data ? data.metrics[metric].classes : [];
  // A class still in its first season is graded on a few weeks of games.
  const { newest, early: newestIsEarly, counted } = countedClasses(classes, withNewest);
  const board = useMemo(() => {
    if (!data) return [];
    const rows = managerGrades(counted);
    const seen = new Set(rows.map((r) => r.userId));
    for (const id of data.members) if (!seen.has(id)) rows.push({ userId: id, picks: 0, score: 0, perPick: 0, steals: 0, busts: 0, best: null, worst: null, rank: null });
    return rows;
  }, [data, counted]);

  if (err) return <div className="page"><DraftNav /><div className="notice notice-bad">{err}</div></div>;
  if (!data) return <div className="page loading"><DraftNav />Grading every rookie pick since 2022…</div>;

  const name = (id) => data.names[id] || "Former manager";
  const shown = classes.find((c) => c.season === season) || classes[0];
  const picks = (shown ? shown.picks : [])
    .filter((p) => !who || p.by === who)
    .sort((a, b) => (order === "redraft" ? a.redraftRank - b.redraftRank : a.pickNo - b.pickNo));
  const info = data.seasonsInfo;
  const range = shown ? seasonRange(shown, info) : "";

  return (
    <div className="page">
      <DraftNav />
      <h1 className="page-title">{METRIC_TEXT[metric].title}</h1>
      <p className="lede">
        {ppg
          ? `The same grades as the season-totals page, but production is measured per game played, so injuries and missed games don't count against a player. Each class is re-ranked by points per game over replacement, then every pick is graded on where the player was taken against where he'd go in that redraft.`
          : `How every rookie pick since ${data.firstSeason} has turned out. Each class is re-ranked by what the players have actually scored in this league, then every pick is graded on where the player was taken against where he'd go in that redraft. Credit goes to whoever made the pick.`}
      </p>

      <Section title="Report card">
        {newestIsEarly ? (
          <label className="field check grades-toggle">
            <input type="checkbox" checked={withNewest} onChange={(e) => setWithNewest(e.target.checked)} />
            <span>Count the {newest.season} class ({info[newest.season].weeks} weeks played so far)</span>
          </label>
        ) : null}
        <div className="table-wrap">
          <table className="table grades">
            <thead>
              <tr>
                <th scope="col" className="num">#</th>
                <th scope="col" className="rowhead">Manager</th>
                <th scope="col" className="num">Score</th>
                <th scope="col" className="num">Picks</th>
                <th scope="col" className="num">Per pick</th>
                <th scope="col" className="num">Steals</th>
                <th scope="col" className="num">Busts</th>
                <th scope="col">Best pick</th>
                <th scope="col">Worst pick</th>
              </tr>
            </thead>
            <tbody>
              {board.map((m) => (
                <tr key={m.userId} className={m.picks ? "" : "out"}>
                  <td className="num">{m.rank || ""}</td>
                  <th scope="row">
                    <button type="button" className="linklike" onClick={() => { setWho(m.userId); document.getElementById("classes").scrollIntoView({ behavior: "smooth" }); }}>
                      {name(m.userId)}
                    </button>
                  </th>
                  <td className={`num strong ${m.picks ? tone(m.score) : "muted"}`}>{m.picks ? signed(m.score) : "—"}</td>
                  <td className="num">{m.picks}</td>
                  <td className={`num ${m.picks ? tone(m.perPick) : "muted"}`}>{m.picks ? signed(m.perPick) : "—"}</td>
                  <td className="num">{m.picks ? m.steals : "—"}</td>
                  <td className="num">{m.picks ? m.busts : "—"}</td>
                  <td className="small">{m.best ? <PickRef p={m.best} onOpen={setDetail} /> : <span className="muted">No picks</span>}</td>
                  <td className="small">{m.worst && m.worst !== m.best ? <PickRef p={m.worst} onOpen={setDetail} /> : <span className="muted">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="footnote">
          Score adds up every pick's grade. A steal is +{STEAL} or better, a bust {BUST} or worse. Teams that traded all their picks away have nothing to grade.
        </p>
      </Section>

      <RoundBoard classes={counted} members={data.members} name={name} onOpen={setDetail} />


      <Section title="Draft classes" id="classes">
        <Tabs value={shown && shown.season} onChange={setSeason} options={classes.map((c) => ({ value: c.season, label: c.season }))} />
        <div className="grades-controls">
          <label className="field">
            <span>Manager</span>
            <select value={who} onChange={(e) => setWho(e.target.value)}>
              <option value="">Everyone</option>
              {[...new Set(classes.flatMap((c) => c.picks.map((p) => p.by)))]
                .sort((a, b) => name(a).localeCompare(name(b)))
                .map((id) => <option key={id} value={id}>{name(id)}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Order</span>
            <select value={order} onChange={(e) => setOrder(e.target.value)}>
              <option value="draft">As drafted</option>
              <option value="redraft">Redraft today</option>
            </select>
          </label>
        </div>
        <p className="section-intro">{range} Tap a player to see how his grade was worked out, or tap Redraft to see where everyone would go today.</p>
        {picks.length ? (
          <div className="table-wrap">
            <table className="table grades">
              <thead>
                <tr>
                  <SortHeader label="Pick" value="draft" order={order} setOrder={setOrder} />
                  <th scope="col" className="rowhead">Player</th>
                  <th scope="col" className="num">Grade</th>
                  <SortHeader label="Redraft" value="redraft" order={order} setOrder={setOrder} />
                  <th scope="col">Made by</th>
                  {ppg ? (
                    <>
                      <th scope="col" className="num">Games</th>
                      <th scope="col" className="num">PPG</th>
                      <th scope="col" className="num">Over repl. / game</th>
                    </>
                  ) : (
                    <>
                      <th scope="col" className="num">Points</th>
                      <th scope="col" className="num">Over repl.</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {picks.map((p) => (
                  <tr key={p.pickNo}>
                    <td className="num">{pickLabel(p)}</td>
                    <th scope="row">
                      <span className="who-text">
                        <button type="button" className="linklike who-name" onClick={() => setDetail({ season: shown.season, pickNo: p.pickNo })} aria-haspopup="dialog">
                          {p.name}
                        </button>
                        <span className="who-team">{p.pos}{p.team ? ` · ${p.team}` : ""}</span>
                      </span>
                    </th>
                    <td className="num nowrap">
                      <span className={`strong ${tone(p.score)}`}>{signed(p.score)}</span>
                      {p.verdict ? <span className={`verdict verdict-${p.verdict}`}>{p.verdict === "steal" ? "Steal" : "Bust"}</span> : null}
                    </td>
                    <td className="num nowrap redraft-cell">
                      {p.redraftRank}
                      <span className="muted small redraft-of"> of {shown.picks.length}</span>
                      <Move n={p.draftRank - p.redraftRank} context="from where he was taken" />
                    </td>
                    <td>
                      {name(p.by)}
                      {p.from ? <span className="muted small"> via {name(p.from)}</span> : null}
                    </td>
                    {ppg ? (
                      <>
                        <td className="num">{p.gp}{p.lowSample ? <span className="calc-sub">too few</span> : null}</td>
                        <td className="num">{p.gp ? p.ppg.toFixed(1) : "—"}</td>
                        <td className="num">{p.lowSample ? <span className="muted">—</span> : p.parPg.toFixed(1)}</td>
                      </>
                    ) : (
                      <>
                        <td className="num" title={p.seasons.map((s) => `${s.season}: ${Math.round(s.pts)} pts in ${s.gp} games`).join("\n")}>{Math.round(p.pts)}</td>
                        <td className="num">{Math.round(p.par)}</td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>{name(who)} didn't make a pick in the {shown.season} draft.</Empty>
        )}
      </Section>

      <Section title="How grades work">
        <ul className="method">
          <li><strong>Points</strong> are fantasy points in this league's scoring for weeks 1 to 17 of each season since the player was drafted, whoever rostered him.</li>
          {ppg ? (
            <>
              <li><strong>Over replacement per game</strong> is a player's points per game minus what the best per-game player at his position who wouldn't start in this league averaged, so QBs, RBs, WRs and TEs compare fairly. A season below that counts as 0. In {lastFull(info)} it was {replLine(info[lastFull(info)], "replPpg", 1)} points per game.</li>
              <li><strong>Seasons are weighted by games played,</strong> so a 4-game season counts for less than a 17-game one. Games a player missed don't count against him.</li>
              <li><strong>Too few games:</strong> a player needs {classes[0] ? classes[0].minGames : 8} games since he was drafted (fewer for a class that's only played part of a season) or he goes to the bottom of the redraft. Otherwise one hot month could top a class.</li>
              <li><strong>Redraft</strong> ranks the class by points per game over replacement.</li>
            </>
          ) : (
            <>
              <li><strong>Over replacement</strong> is points above the best player at that position who wouldn't start in a 12-team league like this one, so QBs, RBs, WRs and TEs compare fairly. A season below that counts as 0. In {lastFull(info)} it was {replLine(info[lastFull(info)])} points.</li>
              <li><strong>Redraft</strong> ranks the class by points over replacement. Everyone in a class has had the same seasons, so older and newer classes are graded fairly.</li>
            </>
          )}
          <li><strong>Grade</strong> is the value of the redraft slot minus the value of the slot the player was taken at, with 1.01 worth 100, 1.12 about 47, 2.12 about 21 and 3.12 about 9. Taking a starter late earns the most; missing early costs the most.</li>
          <li>IDP and kicker picks aren't graded. The 2022 draft was held offline, so its picks come from the league's draft sheet rather than Sleeper.</li>
        </ul>
      </Section>

      {detail ? <PickDetail key={`${detail.season}-${detail.pickNo}`} data={data} metric={metric} at={detail} name={name} onClose={() => setDetail(null)} /> : null}
    </div>
  );
}

// A column header that sorts the class table; tapping it again does nothing,
// since each column has one natural order (as drafted, or best first).
function SortHeader({ label, value, order, setOrder }) {
  const active = order === value;
  return (
    <th scope="col" className="num" aria-sort={active ? "ascending" : "none"}>
      <button type="button" className={active ? "sort-btn active" : "sort-btn"} onClick={() => setOrder(value)}>
        {label}
        <span className="sort-mark" aria-hidden="true">{active ? "▾" : "▿"}</span>
      </button>
    </th>
  );
}

// Who drafts best in each round. Traded picks give some managers several
// picks in a round and others none, so the default ranks by average.
function RoundBoard({ classes, members, name, onOpen }) {
  const rounds = draftRounds(classes);
  const [round, setRound] = useState(1);
  const [rank, setRank] = useState("perPick");
  const r = rounds.includes(round) ? round : rounds[0];
  if (!r) return null;
  const rows = roundGrades(classes, r, rank);
  const seen = new Set(rows.map((m) => m.userId));
  for (const id of members) if (!seen.has(id)) rows.push({ userId: id, picks: 0, score: 0, perPick: 0, steals: 0, busts: 0, best: null, worst: null, rank: null });
  const years = classes.filter((c) => c.picks.some((p) => p.round === r)).map((c) => c.season);
  const byTotal = rank === "total";

  return (
    <Section title="By round" id="rounds">
      <Tabs value={r} onChange={setRound} options={rounds.map((n) => ({ value: n, label: `Round ${n}` }))} />
      <div className="grades-controls">
        <label className="field">
          <span>Rank by</span>
          <select value={rank} onChange={(e) => setRank(e.target.value)}>
            <option value="perPick">Average per pick</option>
            <option value="total">Total grade</option>
          </select>
        </label>
      </div>
      <div className="table-wrap">
        <table className="table grades">
          <thead>
            <tr>
              <th scope="col" className="num">#</th>
              <th scope="col" className="rowhead">Manager</th>
              <th scope="col" className="num">{byTotal ? "Total" : "Per pick"}</th>
              <th scope="col" className="num">Picks</th>
              <th scope="col" className="num">{byTotal ? "Per pick" : "Total"}</th>
              <th scope="col" className="num">Steals</th>
              <th scope="col" className="num">Busts</th>
              <th scope="col">Best pick</th>
              <th scope="col">Worst pick</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => {
              const lead = byTotal ? m.score : m.perPick;
              const other = byTotal ? m.perPick : m.score;
              return (
                <tr key={m.userId} className={m.picks ? "" : "out"}>
                  <td className="num">{m.rank || ""}</td>
                  <th scope="row">{name(m.userId)}</th>
                  <td className={`num strong ${m.picks ? tone(lead) : "muted"}`}>{m.picks ? signed(lead) : "—"}</td>
                  <td className="num">{m.picks}</td>
                  <td className={`num ${m.picks ? tone(other) : "muted"}`}>{m.picks ? signed(other) : "—"}</td>
                  <td className="num">{m.picks ? m.steals : "—"}</td>
                  <td className="num">{m.picks ? m.busts : "—"}</td>
                  <td className="small">{m.best ? <PickRef p={m.best} onOpen={onOpen} /> : <span className="muted">No picks</span>}</td>
                  <td className="small">{m.worst && m.worst !== m.best ? <PickRef p={m.worst} onOpen={onOpen} /> : <span className="muted">—</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="footnote">
        Round {r} picks from the {years.join(", ")} {years.length === 1 ? "draft" : "drafts"}, credited to whoever made them.
        {byTotal ? " Total favors managers who held more picks in the round." : " Check the Picks column: an average over one or two picks can swing on a single player."}
      </p>
    </Section>
  );
}

function PickRef({ p, onOpen }) {
  return (
    <button type="button" className="linklike plain" onClick={() => onOpen({ season: p.season, pickNo: p.pickNo })} aria-haspopup="dialog">
      {lastName(p.name)}, {p.season} {pickLabel(p)} <span className={tone(p.score)}>({signed(p.score)})</span>
    </button>
  );
}

const fmt1 = (n) => n.toFixed(1);
function ordinal(n) {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  const suffix = teen ? "th" : { 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th";
  return `${n}${suffix}`;
}

// The worked-out grade for one pick: production, redraft and the curve.
function PickDetail({ data, metric, at, name, onClose }) {
  const ref = useRef(null);
  const ppg = metric === "ppg";
  const cls = data.metrics[metric].classes.find((c) => c.season === at.season);
  const p = cls && cls.picks.find((x) => x.pickNo === at.pickNo);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  if (!p) return null;

  const info = data.seasonsInfo;
  const ranked = [...cls.picks].sort((a, b) => a.redraftRank - b.redraftRank);
  const i = p.redraftRank - 1;
  const near = ranked.slice(Math.max(0, i - 2), i + 3);
  const vRedraft = pickValue(p.redraftRank);
  const vDraft = pickValue(p.draftRank);
  const skipped = p.draftRank !== p.pickNo;
  const close = () => ref.current && ref.current.close();

  return (
    <dialog ref={ref} className="sheet" aria-labelledby="pick-detail-title" onClose={onClose} onClick={(e) => e.target === ref.current && close()}>
      <div className="sheet-head">
        <div>
          <h2 id="pick-detail-title">{p.name}</h2>
          <p className="sheet-sub">
            {p.pos}{p.team ? ` · ${p.team}` : ""}. Taken {pickLabel(p)} in {cls.season} by {name(p.by)}{p.from ? ` (via ${name(p.from)})` : ""}.
          </p>
        </div>
        <button type="button" className="sheet-close" onClick={close} aria-label="Close">×</button>
      </div>
      <div className="sheet-grade">
        <span className={`sheet-score ${tone(p.score)}`}>{signed(p.score)}</span>
        {p.verdict ? <span className={`verdict verdict-${p.verdict}`}>{p.verdict === "steal" ? "Steal" : "Bust"}</span> : <span className="muted small">Grade</span>}
      </div>

      {ppg ? <PerGameTable p={p} cls={cls} info={info} /> : (
      <>
      <h3>1. Points over replacement</h3>
      <p className="sheet-note">
        Fantasy points in this league's scoring, weeks 1 to 17, minus what the best {p.pos} who wouldn't start in this league scored. A season below that counts as 0, not a negative.
      </p>
      <div className="table-wrap">
        <table className="table calc">
          <thead>
            <tr>
              <th scope="col">Season</th>
              <th scope="col" className="num">Points</th>
              <th scope="col" className="num">Games</th>
              <th scope="col" className="num">Repl.</th>
              <th scope="col" className="num">Over</th>
            </tr>
          </thead>
          <tbody>
            {p.seasons.map((s) => {
              const repl = info[s.season].repl[p.pos];
              const partial = info[s.season].partial;
              return (
                <tr key={s.season}>
                  <td>{s.season}{partial ? <span className="calc-sub">thru wk {info[s.season].weeks}</span> : null}</td>
                  <td className="num">{fmt1(s.pts)}</td>
                  <td className="num">{s.gp}</td>
                  <td className="num muted">{fmt1(repl)}</td>
                  <td className="num strong">
                    {fmt1(s.par)}
                    {s.par === 0 && s.pts < repl ? <span className="calc-sub">below</span> : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Total</th>
              <td className="num">{fmt1(p.pts)}</td>
              <td className="num">{p.gp}</td>
              <td />
              <td className="num strong">{fmt1(p.par)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      </>
      )}

      <h3>2. Redraft the {cls.season} class</h3>
      <p className="sheet-note">
        Everyone in the class ranked by {METRIC_TEXT[metric].measure}. {p.name.split(" ")[0]} comes out <strong>{ordinal(p.redraftRank)} of {cls.picks.length}</strong>
        {skipped ? `, against being the ${ordinal(p.draftRank)} QB, RB, WR or TE taken (IDP and kicker picks are skipped).` : `, against going ${ordinal(p.draftRank)} overall.`}
      </p>
      <ol className="near">
        {near.map((q) => (
          <li key={q.pickNo} className={q === p ? "me" : ""}>
            <span className="near-rank">{q.redraftRank}</span>
            <span className="near-name">{q.name} <span className="muted small">{q.pos}</span></span>
            <span className="near-taken muted small">taken {pickLabel(q)}</span>
            <span className="near-par">{ppg ? (q.lowSample ? "—" : q.parPg.toFixed(1)) : Math.round(q.par)}</span>
          </li>
        ))}
      </ol>

      <h3>3. Grade on the pick curve</h3>
      <p className="sheet-note">Each slot has a value: 1.01 is 100, and every pick after is worth about 6.6% less.</p>
      <dl className="calc-lines">
        <dt>Value of the {ordinal(p.redraftRank)} pick, where he'd go today</dt>
        <dd>{fmt1(vRedraft)}</dd>
        <dt>Value of the {ordinal(p.draftRank)} pick, where he was taken</dt>
        <dd>− {fmt1(vDraft)}</dd>
        <dt className="total">Grade</dt>
        <dd className={`total ${tone(p.score)}`}>{signed(p.score)}</dd>
      </dl>
      <p className="sheet-note">
        {fmt1(vRedraft)} − {fmt1(vDraft)} = {(vRedraft - vDraft).toFixed(1)}, rounded to {signed(p.score)}.{" "}
        {p.verdict === "steal" ? `That's +${STEAL} or better, so it counts as a steal.` : p.verdict === "bust" ? `That's ${BUST} or worse, so it counts as a bust.` : `A steal needs +${STEAL} and a bust ${BUST}, so this one is neither.`}
      </p>
    </dialog>
  );
}

function seasonRange(c, info) {
  const ys = c.seasonsCounted;
  if (!ys.length) return "";
  const last = ys[ys.length - 1];
  const span = ys.length > 1 ? `${ys[0]} to ${last}` : last;
  return `Production from ${span}${info[last] && info[last].partial ? `, with ${last} through week ${info[last].weeks}` : ""}.`;
}

const lastFull = (info) => Object.keys(info).filter((y) => !info[y].partial).sort().pop();
const replLine = (s, key = "repl", digits = 0) => (s && s[key] ? ["QB", "RB", "WR", "TE"].map((p) => `${p} ${s[key][p].toFixed(digits)}`).join(", ") : "—");

// Step 1 of the breakdown on the per-game page.
function PerGameTable({ p, cls, info }) {
  return (
    <>
      <h3>1. Points per game over replacement</h3>
      <p className="sheet-note">
        Points per game in this league's scoring, minus what the best per-game {p.pos} who wouldn't start in this league averaged. A season below that counts as 0. Seasons are weighted by games played, so missed games don't count against him.
      </p>
      <div className="table-wrap">
        <table className="table calc">
          <thead>
            <tr>
              <th scope="col">Season</th>
              <th scope="col" className="num">Games</th>
              <th scope="col" className="num">PPG</th>
              <th scope="col" className="num">Repl.</th>
              <th scope="col" className="num">Over</th>
            </tr>
          </thead>
          <tbody>
            {p.seasons.map((s) => {
              const repl = info[s.season].replPpg ? info[s.season].replPpg[p.pos] : 0;
              return (
                <tr key={s.season}>
                  <td>{s.season}{info[s.season].partial ? <span className="calc-sub">thru wk {info[s.season].weeks}</span> : null}</td>
                  <td className="num">{s.gp}</td>
                  <td className="num">{s.gp ? s.ppg.toFixed(1) : "—"}</td>
                  <td className="num muted">{repl.toFixed(1)}</td>
                  <td className="num strong">
                    {s.gp ? s.parPg.toFixed(1) : <span className="muted">—</span>}
                    {s.gp && s.parPg === 0 ? <span className="calc-sub">below</span> : null}
                    {!s.gp ? <span className="calc-sub">didn't play</span> : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Career</th>
              <td className="num">{p.gp}</td>
              <td className="num">{p.gp ? p.ppg.toFixed(1) : "—"}</td>
              <td />
              <td className="num strong">{p.lowSample ? "—" : p.parPg.toFixed(1)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="sheet-note">
        {p.lowSample
          ? `Only ${p.gp} games so far; this class needs ${cls.minGames} to be ranked, so he goes to the bottom of the redraft.`
          : `Career: each season's "over" weighted by its games, ${p.seasons.filter((s) => s.gp).map((s) => `${s.parPg.toFixed(2)} × ${s.gp}`).join(" + ")}, divided by ${p.gp} games = ${p.parPg.toFixed(2)} a game.`}
      </p>
    </>
  );
}
