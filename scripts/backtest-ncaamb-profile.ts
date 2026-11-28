import { pool } from "../src/server/db.js";
import { getNcaambMatchupAnalysis } from "../src/server/ncaambMatchupAnalysis.js";

type Pick = {
  pickDate: string;
  awayTeam: string;
  homeTeam: string;
  selectedTeam: string;
  spread: number;
};
type Result = {
  startsOn: string;
  awayTeam: string;
  homeTeam: string;
  awayScore: number;
  homeScore: number;
};
type Outcome = "won" | "lost" | "push";

const key = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const matchupKey = (date: string, away: string, home: string) => `${date}|${key(away)}|${key(home)}`;
const record = (outcomes: Outcome[]) => ({
  wins: outcomes.filter((outcome) => outcome === "won").length,
  losses: outcomes.filter((outcome) => outcome === "lost").length,
  pushes: outcomes.filter((outcome) => outcome === "push").length,
  winPct: Number((outcomes.filter((outcome) => outcome === "won").length
    / Math.max(1, outcomes.filter((outcome) => outcome !== "push").length) * 100).toFixed(1))
});

const todayCentral = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit"
}).format(new Date());

const picks = await pool.query<Pick>(`
  SELECT pick_date::text AS "pickDate", away_team AS "awayTeam", home_team AS "homeTeam",
         selected_team AS "selectedTeam", spread::float8 AS spread
  FROM chine_daily_pick
  WHERE sport = 'NCAAMB' AND market_key = 'spreads' AND pick_date < $1::date
  ORDER BY pick_date, starts_at
`, [todayCentral]);
const results = await pool.query<Result>(`
  SELECT starts_on::text AS "startsOn", away_team AS "awayTeam", home_team AS "homeTeam",
         away_score AS "awayScore", home_score AS "homeScore"
  FROM game_result
  WHERE sport = 'NCAAMB' AND starts_on < $1::date
`, [todayCentral]);
const resultMap = new Map(results.rows.map((result) => [matchupKey(result.startsOn, result.awayTeam, result.homeTeam), result]));

const evaluated: Array<{ outcome: Outcome; agrees: boolean; index: number; atsMargin: number }> = [];
for (const date of [...new Set(picks.rows.map((pick) => pick.pickDate))]) {
  const analysis = await getNcaambMatchupAnalysis(date);
  for (const pick of picks.rows.filter((row) => row.pickDate === date)) {
    const comparison = analysis.comparisons.find((row) => key(row.team) === key(pick.selectedTeam));
    const result = resultMap.get(matchupKey(date, pick.awayTeam, pick.homeTeam));
    if (!comparison || !result || comparison.games < 5 || comparison.opponentGames < 5) continue;
    const selectedMargin = key(pick.selectedTeam) === key(pick.awayTeam)
      ? result.awayScore - result.homeScore
      : result.homeScore - result.awayScore;
    const atsMargin = selectedMargin + pick.spread;
    evaluated.push({
      outcome: atsMargin > 0 ? "won" : atsMargin < 0 ? "lost" : "push",
      agrees: comparison.comparisonIndex > 0,
      index: comparison.comparisonIndex,
      atsMargin
    });
  }
}

const agreed = evaluated.filter((row) => row.agrees);
const disagreed = evaluated.filter((row) => !row.agrees);
const flipped = disagreed.map((row): Outcome => row.outcome === "won" ? "lost" : row.outcome === "lost" ? "won" : "push");
const profileOutcomes = evaluated.map((row): Outcome => row.agrees
  ? row.outcome
  : row.outcome === "won" ? "lost" : row.outcome === "lost" ? "won" : "push");
const thresholds = [0, 0.25, 0.5, 0.75, 1].map((threshold) => {
  const rows = evaluated.filter((row) => Math.abs(row.index) >= threshold);
  const outcomes = rows.map((row): Outcome => row.agrees
    ? row.outcome
    : row.outcome === "won" ? "lost" : row.outcome === "lost" ? "won" : "push");
  return {
    minimumAbsoluteIndex: threshold,
    sample: rows.length,
    existing: record(rows.map((row) => row.outcome)),
    profile: record(outcomes)
  };
});

console.log(JSON.stringify({
  range: { from: picks.rows[0]?.pickDate ?? null, through: picks.rows.at(-1)?.pickDate ?? null },
  minimumPriorGamesPerTeam: 5,
  snapshots: picks.rowCount,
  eligibleSettled: evaluated.length,
  existingModel: record(evaluated.map((row) => row.outcome)),
  whenProfileAgreed: { sample: agreed.length, ...record(agreed.map((row) => row.outcome)) },
  whenProfileDisagreed: { sample: disagreed.length, existing: record(disagreed.map((row) => row.outcome)), flipped: record(flipped) },
  profileSideForEveryEligibleGame: record(profileOutcomes),
  profileSideBySignalStrength: thresholds
}, null, 2));

await pool.end();
