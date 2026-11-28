import { randomUUID } from "node:crypto";
import type pg from "pg";
import { americanToDecimal, ensureWeeklyEntry, estimatePayoutCents, roundRobinPayoutCents, roundRobinWays } from "./betting.js";
import { config } from "./config.js";
import { query, transaction } from "./db.js";
import { footballTeamKey } from "./odds.js";
import { refreshNbaContext } from "./nba-context.js";
import { collegeEventKey, collegeTeamKey, fetchCollegeScheduleEventKeys, primeCollegeTeamAliases } from "./collegeTeams.js";
import { getNcaambMatchupAnalysis, type NcaambMatchupAnalysis } from "./ncaambMatchupAnalysis.js";

export const legacyModelVersion = "phase3-context-heuristic-v6";
export const modelVersion = "phase3-context-heuristic-v9";
const modelActivationDate = process.env.STAKEWARS_AI_V7_START_DATE ?? "2026-07-09";

const modelVersionForDate = (runFor: string) => runFor >= modelActivationDate ? modelVersion : legacyModelVersion;

export type CandidateLine = {
  id: string;
  provider_event_id: string | null;
  sport: "MLB" | "NHL" | "NFL" | "NBA" | "NCAAMB" | "NCAAF";
  starts_at: Date;
  home_team: string;
  away_team: string;
  selected_team: string;
  spread: string;
  odds_american: number;
  market_key: "h2h" | "spreads";
};

export type ScoredCandidate = CandidateLine & {
  score: number;
  confidence: number;
  impliedProbability: number;
  fairProbability: number;
  edge: number;
  features: Record<string, number | string | boolean | null>;
  reasons: string[];
};

type PublishedAiPick = {
  id: string;
  gameLineId: string;
  sport: CandidateLine["sport"];
  selectedTeam: string;
  score: number;
  confidence: number;
  edge: number;
  stakeCents: number;
  locked: boolean;
  wagerId: string | null;
  reasons: string[];
  explanation: string;
  awayTeam: string;
  homeTeam: string;
  marketKey: "h2h" | "spreads";
  spread: string;
  oddsAmerican: number;
  startsAt: string;
  features: Record<string, number | string | boolean | null>;
};

export type MlbHeuristicContext = {
  winPctDiff7: number | null;
  runDiffPerGameDiff7: number | null;
  winPctDiff14: number | null;
  runDiffPerGameDiff14: number | null;
  selectedRunsForPerGame7: number | null;
  opponentRunsForPerGame7: number | null;
  runsForPerGameDiff7: number | null;
  selectedRunsForPerGame14: number | null;
  opponentRunsForPerGame14: number | null;
  runsForPerGameDiff14: number | null;
  selectedRunsAgainstPerGame7: number | null;
  opponentRunsAgainstPerGame7: number | null;
  runsAgainstPerGameDiff7: number | null;
  selectedRunsAgainstPerGame14: number | null;
  opponentRunsAgainstPerGame14: number | null;
  runsAgainstPerGameDiff14: number | null;
  selectedHitterOpsVsPitchHand: number | null;
  opponentHitterOpsVsPitchHand: number | null;
  hitterOpsVsPitchHandDiff: number | null;
  selectedHitterObpVsPitchHand: number | null;
  opponentHitterObpVsPitchHand: number | null;
  hitterObpVsPitchHandDiff: number | null;
  selectedHitterSlgVsPitchHand: number | null;
  opponentHitterSlgVsPitchHand: number | null;
  hitterSlgVsPitchHandDiff: number | null;
  selectedOppositeHandBatters: number | null;
  opponentOppositeHandBatters: number | null;
  oppositeHandBattersDiff: number | null;
  selectedLineupConfirmed: boolean | null;
  opponentLineupConfirmed: boolean | null;
  selectedLineupAvg: number | null;
  opponentLineupAvg: number | null;
  lineupAvgDiff: number | null;
  selectedLineupHomeRuns: number | null;
  opponentLineupHomeRuns: number | null;
  lineupHomeRunsDiff: number | null;
  selectedLineupRbi: number | null;
  opponentLineupRbi: number | null;
  lineupRbiDiff: number | null;
  selectedVenueWinPct: number | null;
  opponentVenueWinPct: number | null;
  venueWinPctDiff: number | null;
  selectedVenueRunDiffPerGame: number | null;
  opponentVenueRunDiffPerGame: number | null;
  venueRunDiffPerGameDiff: number | null;
  selectedRestDays: number | null;
  opponentRestDays: number | null;
  restDaysDiff: number | null;
  selectedVenueChanged: boolean | null;
  opponentVenueChanged: boolean | null;
  probablePitcherKnown: boolean;
  bullpenDataKnown: boolean;
  injuryDataKnown: boolean;
  selectedStarterEra: number | null;
  opponentStarterEra: number | null;
  starterEraDiff: number | null;
  selectedStarterAdjustedEra: number | null;
  opponentStarterAdjustedEra: number | null;
  starterAdjustedEraDiff: number | null;
  selectedStarterWhip: number | null;
  opponentStarterWhip: number | null;
  starterWhipDiff: number | null;
  selectedStarterHomeRunsPer9: number | null;
  opponentStarterHomeRunsPer9: number | null;
  starterHomeRunsPer9Diff: number | null;
  selectedStarterStrikeoutsPer9: number | null;
  opponentStarterStrikeoutsPer9: number | null;
  starterStrikeoutsPer9Diff: number | null;
  selectedStarterWalksPer9: number | null;
  opponentStarterWalksPer9: number | null;
  starterWalksPer9Diff: number | null;
  selectedStarterKbb: number | null;
  opponentStarterKbb: number | null;
  starterKbbDiff: number | null;
  selectedStarterVenueEra: number | null;
  opponentStarterVenueEra: number | null;
  starterVenueEraDiff: number | null;
  selectedStarterVenueWhip: number | null;
  opponentStarterVenueWhip: number | null;
  starterVenueWhipDiff: number | null;
  selectedStarterVenueHomeRunsPer9: number | null;
  opponentStarterVenueHomeRunsPer9: number | null;
  starterVenueHomeRunsPer9Diff: number | null;
  selectedStarterVenueStrikeoutsPer9: number | null;
  opponentStarterVenueStrikeoutsPer9: number | null;
  starterVenueStrikeoutsPer9Diff: number | null;
  selectedStarterVenueWalksPer9: number | null;
  opponentStarterVenueWalksPer9: number | null;
  starterVenueWalksPer9Diff: number | null;
  selectedStarterVenueKbb: number | null;
  opponentStarterVenueKbb: number | null;
  starterVenueKbbDiff: number | null;
  selectedStarterRecentEra: number | null;
  opponentStarterRecentEra: number | null;
  starterRecentEraDiff: number | null;
  selectedStarterRecentKbb: number | null;
  opponentStarterRecentKbb: number | null;
  starterRecentKbbDiff: number | null;
  selectedStarterRecentPitches: number | null;
  opponentStarterRecentPitches: number | null;
  starterRecentPitchesDiff: number | null;
  selectedStarterFip30: number | null;
  opponentStarterFip30: number | null;
  starterFip30Diff: number | null;
  selectedStarterXfipLike30: number | null;
  opponentStarterXfipLike30: number | null;
  starterXfipLike30Diff: number | null;
  selectedStarterKMinusBbPct30: number | null;
  opponentStarterKMinusBbPct30: number | null;
  starterKMinusBbPct30Diff: number | null;
  selectedStarterSwSiera30: number | null;
  opponentStarterSwSiera30: number | null;
  starterSwSiera30Diff: number | null;
  selectedBullpenPitchesLast3: number | null;
  opponentBullpenPitchesLast3: number | null;
  bullpenPitchesLast3Diff: number | null;
  selectedBullpenPitchesLast1: number | null;
  opponentBullpenPitchesLast1: number | null;
  bullpenPitchesLast1Diff: number | null;
  selectedBullpenEraLast3: number | null;
  opponentBullpenEraLast3: number | null;
  bullpenEraLast3Diff: number | null;
  selectedBullpenWhipLast3: number | null;
  opponentBullpenWhipLast3: number | null;
  bullpenWhipLast3Diff: number | null;
  selectedBullpenKbbLast3: number | null;
  opponentBullpenKbbLast3: number | null;
  bullpenKbbLast3Diff: number | null;
  selectedBullpenFip30: number | null;
  opponentBullpenFip30: number | null;
  bullpenFip30Diff: number | null;
  selectedBullpenXfipLike30: number | null;
  opponentBullpenXfipLike30: number | null;
  bullpenXfipLike30Diff: number | null;
  selectedBullpenKMinusBbPct30: number | null;
  opponentBullpenKMinusBbPct30: number | null;
  bullpenKMinusBbPct30Diff: number | null;
  selectedBullpenSwSiera30: number | null;
  opponentBullpenSwSiera30: number | null;
  bullpenSwSiera30Diff: number | null;
  selectedActiveIlPlayers: number | null;
  opponentActiveIlPlayers: number | null;
  activeIlPlayersDiff: number | null;
  selectedActiveIlPitchers: number | null;
  opponentActiveIlPitchers: number | null;
  activeIlPitchersDiff: number | null;
  openingOddsAmerican: number | null;
  previousOddsAmerican: number | null;
  lineMovementAmerican: number | null;
  lineMovementImplied: number | null;
  openingSpread: number | null;
  previousSpread: number | null;
  lineMovementSpread: number | null;
  lineSnapshotCount: number | null;
};

type TeamGame = {
  startsOn: string;
  team: string;
  opponent: string;
  homeTeam: string;
  isHome: boolean;
  runsFor: number;
  runsAgainst: number;
  won: boolean;
};

type FootballTeamGame = {
  startsOn: string;
  team: string;
  opponent: string;
  homeTeam: string;
  isHome: boolean;
  pointsFor: number;
  pointsAgainst: number;
  margin: number;
  won: boolean;
};

type NhlTeamGame = {
  startsOn: string;
  team: string;
  isHome: boolean;
  goalsFor: number;
  goalsAgainst: number;
  won: boolean;
  earnedPoint: boolean;
};

type BasketballTeamGame = {
  startsOn: string;
  opponent: string;
  venueTeam: string;
  isHome: boolean;
  pointsFor: number;
  pointsAgainst: number;
  margin: number;
  offensiveRating: number | null;
  defensiveRating: number | null;
  pace: number | null;
  playerMinutes: Record<string, number>;
};

export type BasketballHeuristicContext = {
  selectedGamesPlayed: number;
  opponentGamesPlayed: number;
  selectedMarginPerGame10: number | null;
  opponentMarginPerGame10: number | null;
  marginPerGameDiff10: number | null;
  selectedMarginPerGame20: number | null;
  opponentMarginPerGame20: number | null;
  marginPerGameDiff20: number | null;
  selectedPointsForPerGame10: number | null;
  opponentPointsForPerGame10: number | null;
  pointsForPerGameDiff10: number | null;
  selectedPointsAgainstPerGame10: number | null;
  opponentPointsAgainstPerGame10: number | null;
  pointsAgainstPerGameDiff10: number | null;
  selectedVenueMarginPerGame: number | null;
  opponentVenueMarginPerGame: number | null;
  venueMarginPerGameDiff: number | null;
  selectedRestDays: number | null;
  opponentRestDays: number | null;
  restDaysDiff: number | null;
  selectedBackToBack: boolean;
  opponentBackToBack: boolean;
  selectedOffensiveRating10: number | null;
  opponentOffensiveRating10: number | null;
  offensiveRatingDiff10: number | null;
  selectedDefensiveRating10: number | null;
  opponentDefensiveRating10: number | null;
  defensiveRatingDiff10: number | null;
  selectedPace10: number | null;
  opponentPace10: number | null;
  paceMismatch: number | null;
  selectedStrengthOfSchedule: number | null;
  opponentStrengthOfSchedule: number | null;
  strengthOfScheduleDiff: number | null;
  selectedUnavailableRotationMinutes: number | null;
  opponentUnavailableRotationMinutes: number | null;
  availabilityAdvantage: number | null;
  selectedRotationContinuity: number | null;
  opponentRotationContinuity: number | null;
  rotationContinuityAdvantage: number | null;
  selectedTravelMiles: number | null;
  opponentTravelMiles: number | null;
  travelAdvantage: number | null;
  projectedMargin: number;
  listedSpread: number;
  projectedMarginVsSpread: number;
  dataCompleteness: number;
} & MarketMovementContext;

export type NcaambHeuristicContext = {
  selectedGamesPlayed: number;
  opponentGamesPlayed: number;
  selectedPointsFor5: number | null;
  opponentPointsFor5: number | null;
  selectedPointsAgainst5: number | null;
  opponentPointsAgainst5: number | null;
  selectedMargin5: number | null;
  opponentMargin5: number | null;
  selectedMargin10: number | null;
  opponentMargin10: number | null;
  strengthOfScheduleDiff: number | null;
  selectedRestDays: number | null;
  opponentRestDays: number | null;
  restDaysDiff: number | null;
  selectedBackToBack: boolean;
  opponentBackToBack: boolean;
  selectedMarginVolatility10: number | null;
  opponentMarginVolatility10: number | null;
  homeCourtAdjustment: number;
  projectedMargin: number;
  listedSpread: number;
  projectedMarginVsSpread: number;
  profileComparisonIndex: number | null;
  profileScoringComparison: number | null;
  profileShootingComparison: number | null;
  profileMarginAdjustment: number;
  dataCompleteness: number;
  injuryDataAvailable: false;
} & MarketMovementContext;

export const ncaambProfileMarginAdjustment = (comparisonIndex: number | null) => {
  if (comparisonIndex === null || !Number.isFinite(comparisonIndex)) return 0;
  const magnitude = Math.abs(comparisonIndex);
  if (magnitude < 0.25) return 0;
  const points = magnitude < 0.5
    ? 0.5
    : magnitude < 0.75
      ? 1
      : magnitude < 1
        ? 1.75
        : Math.min(4, 2.5 + (magnitude - 1) * 0.75);
  return Math.sign(comparisonIndex) * points;
};

type NhlHeuristicContext = {
  selectedGamesPlayed: number | null;
  opponentGamesPlayed: number | null;
  selectedWinPct: number | null;
  opponentWinPct: number | null;
  winPctDiff: number | null;
  selectedPointPct: number | null;
  opponentPointPct: number | null;
  pointPctDiff: number | null;
  selectedRegulationWinPct: number | null;
  opponentRegulationWinPct: number | null;
  regulationWinPctDiff: number | null;
  selectedGoalsForPerGame: number | null;
  opponentGoalsForPerGame: number | null;
  goalsForPerGameDiff: number | null;
  selectedGoalsAgainstPerGame: number | null;
  opponentGoalsAgainstPerGame: number | null;
  goalsAgainstPerGameDiff: number | null;
  selectedGoalDiffPerGame: number | null;
  opponentGoalDiffPerGame: number | null;
  goalDiffPerGameDiff: number | null;
  selectedRecentPointPct: number | null;
  opponentRecentPointPct: number | null;
  recentPointPctDiff: number | null;
  selectedRecentGoalDiffPerGame: number | null;
  opponentRecentGoalDiffPerGame: number | null;
  recentGoalDiffPerGameDiff: number | null;
  selectedVenuePointPct: number | null;
  opponentVenuePointPct: number | null;
  venuePointPctDiff: number | null;
  selectedVenueGoalDiffPerGame: number | null;
  opponentVenueGoalDiffPerGame: number | null;
  venueGoalDiffPerGameDiff: number | null;
  selectedRestDays: number | null;
  opponentRestDays: number | null;
  restDaysDiff: number | null;
  selectedBackToBack: boolean;
  opponentBackToBack: boolean;
  selectedStreak: number | null;
  opponentStreak: number | null;
  dataCompleteness: number;
} & MarketMovementContext;

type NhlStandingsTeam = {
  teamName?: { default?: string };
  gamesPlayed?: number;
  wins?: number;
  points?: number;
  winPctg?: number;
  pointPctg?: number;
  regulationWinPctg?: number;
  goalFor?: number;
  goalAgainst?: number;
  goalDifferential?: number;
  l10GamesPlayed?: number;
  l10Points?: number;
  l10GoalDifferential?: number;
  homeGamesPlayed?: number;
  homePoints?: number;
  homeGoalDifferential?: number;
  roadGamesPlayed?: number;
  roadPoints?: number;
  roadGoalDifferential?: number;
  streakCode?: string;
  streakCount?: number;
};

type MlbStoredContext = {
  starts_at: Date;
  starts_on?: string;
  away_team_id?: number | null;
  home_team_id?: number | null;
  away_probable_pitcher_id?: number | null;
  home_probable_pitcher_id?: number | null;
  away_pitcher_stats: Record<string, unknown>;
  home_pitcher_stats: Record<string, unknown>;
  away_bullpen: Record<string, unknown>;
  home_bullpen: Record<string, unknown>;
  away_injuries: Record<string, unknown>;
  home_injuries: Record<string, unknown>;
  context: Record<string, unknown>;
  awayStarterRolling?: RollingMetric | null;
  homeStarterRolling?: RollingMetric | null;
  awayBullpenRolling?: RollingMetric | null;
  homeBullpenRolling?: RollingMetric | null;
};

type MarketMovementContext = {
  openingOddsAmerican: number | null;
  previousOddsAmerican: number | null;
  lineMovementAmerican: number | null;
  lineMovementImplied: number | null;
  openingSpread: number | null;
  previousSpread: number | null;
  lineMovementSpread: number | null;
  lineSnapshotCount: number | null;
};

type FootballHeuristicContext = {
  selectedPointsForPerGame3: number | null;
  opponentPointsForPerGame3: number | null;
  pointsForPerGameDiff3: number | null;
  selectedPointsAgainstPerGame3: number | null;
  opponentPointsAgainstPerGame3: number | null;
  pointsAgainstPerGameDiff3: number | null;
  selectedMarginPerGame3: number | null;
  opponentMarginPerGame3: number | null;
  marginPerGameDiff3: number | null;
  selectedPointsForPerGame6: number | null;
  opponentPointsForPerGame6: number | null;
  pointsForPerGameDiff6: number | null;
  selectedPointsAgainstPerGame6: number | null;
  opponentPointsAgainstPerGame6: number | null;
  pointsAgainstPerGameDiff6: number | null;
  selectedMarginPerGame6: number | null;
  opponentMarginPerGame6: number | null;
  marginPerGameDiff6: number | null;
  selectedVenueMarginPerGame: number | null;
  opponentVenueMarginPerGame: number | null;
  venueMarginPerGameDiff: number | null;
  selectedRestDays: number | null;
  opponentRestDays: number | null;
  restDaysDiff: number | null;
  selectedPreviousMargin: number | null;
  opponentPreviousMargin: number | null;
  previousMarginDiff: number | null;
  isHome: boolean;
  isRoad: boolean;
  isFavorite: boolean;
  isLargeFavorite: boolean;
  earlySeasonRosterUncertainty: boolean;
  projectedMargin: number;
  listedSpread: number;
  projectedMarginVsSpread: number;
  selectedPriorSeasonPowerRating: number | null;
  opponentPriorSeasonPowerRating: number | null;
  priorSeasonPowerRatingDiff: number | null;
  selectedPriorSeasonWinPct: number | null;
  opponentPriorSeasonWinPct: number | null;
  selectedPriorSeasonMarginPerGame: number | null;
  opponentPriorSeasonMarginPerGame: number | null;
  qbStarterQuality: number | null;
  qbContinuity: number | null;
  offensiveLineContinuity: number | null;
  returningProduction: number | null;
  coordinatorContinuity: number | null;
  trenchMismatch: number | null;
  passingMismatch: number | null;
  rushingMismatch: number | null;
  explosivePlayMismatch: number | null;
  strengthOfSchedule: number | null;
  homeFieldAdvantage: number;
  restAdvantage: number;
  travelDisadvantage: number;
  shortWeekDisadvantage: number;
  lookAheadSpot: number | null;
  letdownSpot: number;
  keyInjuries: number | null;
  turnoverRegression: number | null;
  specialTeamsAdvantage: number | null;
  paceTempoMismatch: number | null;
  recentPerformance: number | null;
  marketLineMovement: number | null;
  reverseLineMovement: number | null;
  largeSpreadFavoriteBehavior: number;
  backupDepthAdvantage: number | null;
  motivationGameImportance: number | null;
  dataCompleteness: number;
} & MarketMovementContext;

type RollingMetric = {
  fip: number | null;
  xfip_like: number | null;
  sw_fip: number | null;
  sw_xfip: number | null;
  sw_siera: number | null;
  k_minus_bb_pct: number | null;
};

type ConfidenceBucket = "80%+" | "75-79.9%" | "70-74.9%" | "67-69.9%" | "60-66.9%" | "<60%";

type ScoreOptions = {
  modelVersion: string;
  confidenceCalibration?: Map<ConfidenceBucket, number>;
};

const confidenceBucket = (confidence: number): ConfidenceBucket => {
  if (confidence >= 0.8) return "80%+";
  if (confidence >= 0.75) return "75-79.9%";
  if (confidence >= 0.7) return "70-74.9%";
  if (confidence >= 0.67) return "67-69.9%";
  if (confidence >= 0.6) return "60-66.9%";
  return "<60%";
};

const isFootballSpreadSport = (sport: CandidateLine["sport"]) => sport === "NFL" || sport === "NCAAF";
const isNhlMarket = (line: CandidateLine) => line.sport === "NHL" && (line.market_key === "h2h" || line.market_key === "spreads");

const defaultConfidenceCalibration = new Map<ConfidenceBucket, number>([
  ["80%+", -0.018],
  ["75-79.9%", 0.006],
  ["70-74.9%", -0.028],
  ["67-69.9%", -0.004],
  ["60-66.9%", -0.004],
  ["<60%", 0]
]);

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const impliedProbability = (american: number) => {
  if (american > 0) {
    return 100 / (american + 100);
  }
  return Math.abs(american) / (Math.abs(american) + 100);
};

const stableProviderMatchId = (providerEventId: string | null) => {
  const parts = providerEventId?.split("|") ?? [];
  const matchId = parts[0]?.startsWith("americanfootball_")
    ? parts[1]
    : parts[0]?.split(":")[0];
  return matchId || null;
};

export const eventKey = (line: CandidateLine) => {
  if (line.sport === "NCAAMB") {
    return collegeEventKey("NCAAMB", line.starts_at, line.away_team, line.home_team);
  }
  return stableProviderMatchId(line.provider_event_id)
    ?? `${line.sport}:${line.starts_at.toISOString()}:${line.away_team}:${line.home_team}:${line.market_key}`;
};

const dateOnly = (date: Date | string) => new Date(date).toISOString().slice(0, 10);

const storedContextExactKey = (startsAt: Date | string, awayTeam: string, homeTeam: string) =>
  `${new Date(startsAt).toISOString()}:${awayTeam}:${homeTeam}`;

const storedContextDateKey = (startsOn: string, awayTeam: string, homeTeam: string) =>
  `${startsOn}:${awayTeam}:${homeTeam}`;

const nearestStoredContext = (
  line: Pick<CandidateLine, "starts_at" | "away_team" | "home_team">,
  contexts: Array<MlbStoredContext & { away_team: string; home_team: string }>,
  toleranceMinutes = 90
) => {
  const candidates = contexts
    .filter((context) => context.away_team === line.away_team && context.home_team === line.home_team)
    .map((context) => ({
      context,
      diffMs: Math.abs(context.starts_at.getTime() - line.starts_at.getTime())
    }))
    .filter((candidate) => candidate.diffMs <= toleranceMinutes * 60 * 1000)
    .sort((left, right) => left.diffMs - right.diffMs);

  return candidates[0]?.context;
};

const centralDate = (date = new Date()) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
};

const daysBetween = (start: string, end: string) => {
  return Math.round((new Date(`${end}T00:00:00Z`).getTime() - new Date(`${start}T00:00:00Z`).getTime()) / 86_400_000);
};

const formForGames = (games: TeamGame[], limit: number) => {
  const selected = games.slice(-limit);
  if (!selected.length) {
    return null;
  }

  const wins = selected.filter((game) => game.won).length;
  const runsFor = selected.reduce((sum, game) => sum + game.runsFor, 0);
  const runsAgainst = selected.reduce((sum, game) => sum + game.runsAgainst, 0);
  return {
    games: selected.length,
    winPct: wins / selected.length,
    runsForPerGame: runsFor / selected.length,
    runsAgainstPerGame: runsAgainst / selected.length,
    runDiffPerGame: (runsFor - runsAgainst) / selected.length
  };
};

const footballFormForGames = (games: FootballTeamGame[], limit: number) => {
  const selected = games.slice(-limit);
  if (!selected.length) {
    return null;
  }

  const wins = selected.filter((game) => game.won).length;
  const pointsFor = selected.reduce((sum, game) => sum + game.pointsFor, 0);
  const pointsAgainst = selected.reduce((sum, game) => sum + game.pointsAgainst, 0);
  return {
    games: selected.length,
    winPct: wins / selected.length,
    pointsForPerGame: pointsFor / selected.length,
    pointsAgainstPerGame: pointsAgainst / selected.length,
    marginPerGame: (pointsFor - pointsAgainst) / selected.length
  };
};

const nhlFormForGames = (games: NhlTeamGame[], limit: number) => {
  const selected = games.slice(-limit);
  if (!selected.length) return null;
  const goalsFor = selected.reduce((sum, game) => sum + game.goalsFor, 0);
  const goalsAgainst = selected.reduce((sum, game) => sum + game.goalsAgainst, 0);
  return {
    games: selected.length,
    winPct: selected.filter((game) => game.won).length / selected.length,
    pointPct: selected.filter((game) => game.earnedPoint).length / selected.length,
    goalsForPerGame: goalsFor / selected.length,
    goalsAgainstPerGame: goalsAgainst / selected.length,
    goalDiffPerGame: (goalsFor - goalsAgainst) / selected.length
  };
};

const perGame = (value: number | null | undefined, games: number | null | undefined) =>
  value === null || value === undefined || !games ? null : value / games;

const pointsPct = (points: number | null | undefined, games: number | null | undefined) =>
  points === null || points === undefined || !games ? null : points / (games * 2);

const normalizeTeamName = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const fetchNhlStandings = async () => {
  try {
    const response = await fetch("https://api-web.nhle.com/v1/standings/now", {
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) return [];
    const body = await response.json() as { standings?: NhlStandingsTeam[] };
    return body.standings ?? [];
  } catch {
    return [];
  }
};

const footballPriorSeasonPowerForGames = (games: FootballTeamGame[]) => {
  const selected = games.slice(-17);
  const form = footballFormForGames(selected, selected.length);
  if (!form) {
    return null;
  }

  const winPctComponent = (form.winPct - 0.5) * 12;
  const marginComponent = form.marginPerGame * 1.35;
  const powerRating = clamp(winPctComponent + marginComponent, -24, 24);
  return {
    games: form.games,
    winPct: form.winPct,
    marginPerGame: form.marginPerGame,
    powerRating
  };
};

const diffOrNull = (left: number | null | undefined, right: number | null | undefined) =>
  left === null || left === undefined || right === null || right === undefined ? null : left - right;

const numericFeature = (value: unknown) => {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value !== "string") {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const nestedNumber = (object: Record<string, unknown> | undefined, path: string[]) => {
  let cursor: unknown = object;
  for (const key of path) {
    if (!cursor || typeof cursor !== "object") {
      return null;
    }
    cursor = (cursor as Record<string, unknown>)[key];
  }
  return numericFeature(cursor);
};

const ratioOrNull = (numerator: number | null | undefined, denominator: number | null | undefined) => {
  if (numerator === null || numerator === undefined || denominator === null || denominator === undefined) {
    return null;
  }
  if (denominator === 0) {
    return numerator > 0 ? numerator : null;
  }
  return numerator / denominator;
};

const formattedOdds = (odds: number) => odds > 0 ? `+${odds}` : String(odds);

const rounded = (value: unknown, digits = 2) => {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return null;
  }
  return Number(value.toFixed(digits));
};

const formatPct = (value: unknown) => {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return null;
  }
  return `${Math.round(value * 100)}%`;
};

const comparisonFact = (selectedTeam: string, opponent: string, selectedValue: unknown, opponentValue: unknown, label: string, lowerIsBetter = false) => {
  const selected = rounded(selectedValue);
  const other = rounded(opponentValue);
  if (selected === null || other === null) {
    return null;
  }
  const betterTeam = lowerIsBetter ? (selected <= other ? selectedTeam : opponent) : (selected >= other ? selectedTeam : opponent);
  return {
    fact: `${label}: ${selectedTeam} ${selected} vs ${opponent} ${other}`,
    edge: betterTeam
  };
};

const explanationBullet = (item: { fact: string; edge: string }) => {
  return `• ${item.fact}\n  Edge: ${item.edge}`;
};

const hasExplanationFact = (item: { fact: string; edge: string } | null): item is { fact: string; edge: string } => Boolean(item);

const fallbackAiExplanation = (pick: Omit<PublishedAiPick, "id" | "explanation" | "stakeCents" | "locked" | "wagerId" | "gameLineId">) => {
  const opponent = pick.selectedTeam === pick.awayTeam ? pick.homeTeam : pick.awayTeam;
  const market = pick.marketKey === "h2h" ? `moneyline ${formattedOdds(pick.oddsAmerican)}` : `run line ${pick.spread} (${formattedOdds(pick.oddsAmerican)})`;
  const matchupFacts = [
    comparisonFact(pick.selectedTeam, opponent, pick.features.selectedHitterOpsVsPitchHand, pick.features.opponentHitterOpsVsPitchHand, "Projected lineup OPS vs opposing pitcher hand"),
    comparisonFact(pick.selectedTeam, opponent, pick.features.selectedHitterObpVsPitchHand, pick.features.opponentHitterObpVsPitchHand, "Projected lineup OBP vs opposing pitcher hand"),
    comparisonFact(pick.selectedTeam, opponent, pick.features.selectedHitterSlgVsPitchHand, pick.features.opponentHitterSlgVsPitchHand, "Projected lineup SLG vs opposing pitcher hand"),
    comparisonFact(pick.selectedTeam, opponent, pick.features.selectedOppositeHandBatters, pick.features.opponentOppositeHandBatters, "Opposite-hand bats vs starter"),
    comparisonFact(pick.selectedTeam, opponent, pick.features.selectedLineupAvg, pick.features.opponentLineupAvg, "Confirmed lineup average"),
    comparisonFact(pick.selectedTeam, opponent, pick.features.selectedLineupHomeRuns, pick.features.opponentLineupHomeRuns, "Confirmed lineup home runs"),
    comparisonFact(pick.selectedTeam, opponent, pick.features.selectedLineupRbi, pick.features.opponentLineupRbi, "Confirmed lineup RBI")
  ].filter(hasExplanationFact);
  const gameStateFacts = [
    comparisonFact(pick.selectedTeam, opponent, pick.features.selectedRunsForPerGame7, pick.features.opponentRunsForPerGame7, "Recent scoring"),
    comparisonFact(pick.selectedTeam, opponent, pick.features.selectedRunsAgainstPerGame7, pick.features.opponentRunsAgainstPerGame7, "Recent run prevention", true),
    comparisonFact(pick.selectedTeam, opponent, pick.features.selectedStarterEra, pick.features.opponentStarterEra, "Starter ERA", true),
    comparisonFact(pick.selectedTeam, opponent, pick.features.selectedStarterSwFip30, pick.features.opponentStarterSwFip30, "Starter 30-day swFIP", true),
    comparisonFact(pick.selectedTeam, opponent, pick.features.selectedStarterSwxFip30, pick.features.opponentStarterSwxFip30, "Starter 30-day swxFIP", true),
    comparisonFact(pick.selectedTeam, opponent, pick.features.selectedStarterSwSiera30, pick.features.opponentStarterSwSiera30, "Starter 30-day swSIERA", true),
    comparisonFact(pick.selectedTeam, opponent, pick.features.selectedStarterHomeRunsPer9, pick.features.opponentStarterHomeRunsPer9, "Starter HR/9", true),
    comparisonFact(pick.selectedTeam, opponent, pick.features.selectedBullpenPitchesLast3, pick.features.opponentBullpenPitchesLast3, "Bullpen pitches last three games", true),
    comparisonFact(pick.selectedTeam, opponent, pick.features.selectedBullpenEraLast3, pick.features.opponentBullpenEraLast3, "Bullpen ERA last three games", true),
    comparisonFact(pick.selectedTeam, opponent, pick.features.selectedBullpenSwFip30, pick.features.opponentBullpenSwFip30, "Bullpen 30-day swFIP", true),
    comparisonFact(pick.selectedTeam, opponent, pick.features.selectedBullpenSwxFip30, pick.features.opponentBullpenSwxFip30, "Bullpen 30-day swxFIP", true),
    comparisonFact(pick.selectedTeam, opponent, pick.features.selectedBullpenSwSiera30, pick.features.opponentBullpenSwSiera30, "Bullpen 30-day swSIERA", true)
  ].filter(hasExplanationFact);
  const confidence = formatPct(pick.confidence);
  const lead = `The model prefers ${pick.selectedTeam} on the ${market}${confidence ? ` at ${confidence} confidence` : ""}.`;
  const facts = [...matchupFacts.slice(0, 1), ...gameStateFacts].slice(0, 3);
  return [lead, ...facts.map(explanationBullet)].join("\n");
};

const openAiOutputText = (body: unknown) => {
  if (!body || typeof body !== "object") {
    return null;
  }
  const direct = (body as { output_text?: unknown }).output_text;
  if (typeof direct === "string" && direct.trim()) {
    return direct.trim();
  }
  const output = (body as { output?: unknown }).output;
  if (!Array.isArray(output)) {
    return null;
  }
  const parts: string[] = [];
  for (const item of output) {
    if (!item || typeof item !== "object") continue;
    const content = (item as { content?: unknown }).content;
    if (!Array.isArray(content)) continue;
    for (const contentItem of content) {
      if (!contentItem || typeof contentItem !== "object") continue;
      const text = (contentItem as { text?: unknown }).text;
      if (typeof text === "string") {
        parts.push(text);
      }
    }
  }
  return parts.join("").trim() || null;
};

const buildExplanationData = (pick: PublishedAiPick) => {
  const opponent = pick.selectedTeam === pick.awayTeam ? pick.homeTeam : pick.awayTeam;
  return {
    game: `${pick.awayTeam} at ${pick.homeTeam}`,
    startsAt: pick.startsAt,
    pick: pick.selectedTeam,
    opponent,
    market: pick.marketKey === "h2h" ? "moneyline" : isFootballSpreadSport(pick.sport) ? "spread" : "runline",
    line: pick.marketKey === "h2h" ? formattedOdds(pick.oddsAmerican) : `${pick.spread} (${formattedOdds(pick.oddsAmerican)})`,
    confidence: rounded(pick.confidence, 4),
    modelEdge: rounded(pick.edge, 4),
    reasons: pick.reasons,
    features: pick.features
  };
};

const ncaafComparisonFact = (
  selectedTeam: string,
  opponent: string,
  selectedValue: unknown,
  opponentValue: unknown,
  label: string,
  lowerIsBetter = false
) => {
  const selected = rounded(selectedValue, 1);
  const other = rounded(opponentValue, 1);
  if (selected === null || other === null) {
    return null;
  }
  const betterTeam = lowerIsBetter ? (selected <= other ? selectedTeam : opponent) : (selected >= other ? selectedTeam : opponent);
  return {
    fact: `${label}: ${selectedTeam} ${selected} vs ${opponent} ${other}`,
    edge: betterTeam
  };
};

const fallbackNcaafExplanation = (pick: Omit<PublishedAiPick, "id" | "explanation" | "stakeCents" | "locked" | "wagerId" | "gameLineId">) => {
  const opponent = pick.selectedTeam === pick.awayTeam ? pick.homeTeam : pick.awayTeam;
  const confidence = formatPct(pick.confidence);
  const spread = Number(pick.spread);
  const projectedMargin = rounded(pick.features.projectedMargin, 1);
  const atsEdge = rounded(pick.features.projectedMarginVsSpread, 1);
  const lead = `Chine projects ${pick.selectedTeam} ${spread > 0 ? `+${pick.spread}` : pick.spread} against the spread${confidence ? ` at ${confidence} confidence` : ""}.`;
  const marginFact = projectedMargin === null || atsEdge === null
    ? null
    : {
      fact: `Projected margin: ${projectedMargin > 0 ? "+" : ""}${projectedMargin} vs listed spread ${spread > 0 ? "+" : ""}${pick.spread}`,
      edge: atsEdge > 0 ? pick.selectedTeam : opponent
    };
  const facts = [
    marginFact,
    ncaafComparisonFact(pick.selectedTeam, opponent, pick.features.selectedMarginPerGame3, pick.features.opponentMarginPerGame3, "Recent scoring margin"),
    ncaafComparisonFact(pick.selectedTeam, opponent, pick.features.selectedPointsForPerGame3, pick.features.opponentPointsForPerGame3, "Recent offense"),
    ncaafComparisonFact(pick.selectedTeam, opponent, pick.features.selectedPointsAgainstPerGame3, pick.features.opponentPointsAgainstPerGame3, "Recent defense", true),
    ncaafComparisonFact(pick.selectedTeam, opponent, pick.features.selectedVenueMarginPerGame, pick.features.opponentVenueMarginPerGame, "Venue split margin"),
    ncaafComparisonFact(pick.selectedTeam, opponent, pick.features.selectedPriorSeasonPowerRating, pick.features.opponentPriorSeasonPowerRating, "Prior-season power rating"),
    ncaafComparisonFact(pick.selectedTeam, opponent, pick.features.selectedRestDays, pick.features.opponentRestDays, "Rest days")
  ].filter(hasExplanationFact).slice(0, 4);
  return [lead, ...facts.map(explanationBullet)].join("\n");
};

const fallbackNhlExplanation = (pick: Omit<PublishedAiPick, "id" | "explanation" | "stakeCents" | "locked" | "wagerId" | "gameLineId">) => {
  const opponent = pick.selectedTeam === pick.awayTeam ? pick.homeTeam : pick.awayTeam;
  const confidence = formatPct(pick.confidence);
  const lead = `Chine prefers ${pick.selectedTeam} on the moneyline at ${formattedOdds(pick.oddsAmerican)}${confidence ? ` with ${confidence} confidence` : ""}.`;
  const facts = [
    comparisonFact(pick.selectedTeam, opponent, pick.features.selectedPointPct, pick.features.opponentPointPct, "Season points percentage"),
    comparisonFact(pick.selectedTeam, opponent, pick.features.selectedGoalDiffPerGame, pick.features.opponentGoalDiffPerGame, "Goal differential per game"),
    comparisonFact(pick.selectedTeam, opponent, pick.features.selectedRecentPointPct, pick.features.opponentRecentPointPct, "Recent points percentage"),
    comparisonFact(pick.selectedTeam, opponent, pick.features.selectedRecentGoalDiffPerGame, pick.features.opponentRecentGoalDiffPerGame, "Recent goal differential per game"),
    comparisonFact(pick.selectedTeam, opponent, pick.features.selectedVenuePointPct, pick.features.opponentVenuePointPct, "Home/road points percentage")
  ].filter(hasExplanationFact).slice(0, 3);
  return [lead, ...facts.map(explanationBullet)].join("\n");
};

const generateOpenAiExplanation = async (pick: PublishedAiPick) => {
  if (!config.openAiApiKey) {
    return pick.explanation;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.openAiApiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: config.openAiModel,
        max_output_tokens: 180,
        input: [
          {
            role: "system",
            content: [
              {
                type: "input_text",
                text: [
                  "You write concise sports model explanations for a free entertainment contest.",
                  "Use only the supplied data. Do not invent player names, injuries, pitch counts, innings, odds, or statistics.",
                  "Explain why the model prefers the pick, not why it is guaranteed to win.",
                  "When MLB hitter split or confirmed lineup data is available, include at least one lineup strength or batter-vs-pitcher-handedness detail.",
                  "When football projected margin, recent scoring margin, rest, venue, or market movement data is available, include at least one concrete spread-related detail.",
                  "Use this format after the opening sentence: bullet fact on one line, then 'Edge: Team' on the next line. Mention specific stats when they are available.",
                  "Do not include markdown tables, betting advice disclaimers, or phrases like 'lock' or 'sure thing'."
                ].join(" ")
              }
            ]
          },
          {
            role: "user",
            content: [
              {
                type: "input_text",
                text: `With these considerations, generate an explanation as to why this is the model's preferred pick in today's game:\n${JSON.stringify(buildExplanationData(pick), null, 2)}`
              }
            ]
          }
        ]
      }),
      signal: controller.signal
    });

    if (!response.ok) {
      return pick.explanation;
    }

    const text = openAiOutputText(await response.json());
    return text && text.length <= 1200 ? text : pick.explanation;
  } catch {
    return pick.explanation;
  } finally {
    clearTimeout(timeout);
  }
};

const enrichPublishedExplanations = async (published: PublishedAiPick[]) => {
  if (!config.openAiApiKey || published.length === 0) {
    return published;
  }

  const enriched: PublishedAiPick[] = [];
  for (const pick of published) {
    const explanation = await generateOpenAiExplanation(pick);
    if (explanation !== pick.explanation) {
      await query("UPDATE ai_pick SET explanation = $1 WHERE id = $2", [explanation, pick.id]);
    }
    enriched.push({ ...pick, explanation });
  }
  return enriched;
};

const storedSideContext = (stored: MlbStoredContext | null | undefined, side: "away" | "home") => {
  if (!stored) {
    return {
      pitcher: {},
      bullpen: {},
      injuries: {}
    } as {
      pitcher: Record<string, unknown>;
      bullpen: Record<string, unknown>;
      injuries: Record<string, unknown>;
    };
  }

  return side === "away"
    ? { pitcher: stored.away_pitcher_stats ?? {}, bullpen: stored.away_bullpen ?? {}, injuries: stored.away_injuries ?? {} }
    : { pitcher: stored.home_pitcher_stats ?? {}, bullpen: stored.home_bullpen ?? {}, injuries: stored.home_injuries ?? {} };
};

const storedHitterSplits = (stored: MlbStoredContext | null | undefined, side: "away" | "home") => {
  const key = side === "away" ? "awayHitterSplits" : "homeHitterSplits";
  const value = stored?.context?.[key];
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
};

const storedLineup = (stored: MlbStoredContext | null | undefined, side: "away" | "home") => {
  const key = side === "away" ? "awayLineup" : "homeLineup";
  const value = stored?.context?.[key];
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
};

const lineupSummary = (lineup: Record<string, unknown>) => {
  const players = Array.isArray(lineup.players) ? lineup.players as Array<Record<string, unknown>> : [];
  const averages = players
    .map((player) => numericFeature(player.avg))
    .filter((value): value is number => value !== null);
  return {
    confirmed: lineup.confirmed === true,
    avg: averages.length ? averages.reduce((sum, value) => sum + value, 0) / averages.length : null,
    homeRuns: players.reduce((sum, player) => sum + (numericFeature(player.homeRuns) ?? 0), 0),
    rbi: players.reduce((sum, player) => sum + (numericFeature(player.rbi) ?? 0), 0)
  };
};

const contextFromStored = (
  base: Omit<
    MlbHeuristicContext,
    | "probablePitcherKnown"
    | "bullpenDataKnown"
    | "injuryDataKnown"
    | "selectedStarterEra"
    | "opponentStarterEra"
    | "starterEraDiff"
    | "selectedStarterAdjustedEra"
    | "opponentStarterAdjustedEra"
    | "starterAdjustedEraDiff"
    | "selectedStarterWhip"
    | "opponentStarterWhip"
    | "starterWhipDiff"
    | "selectedStarterHomeRunsPer9"
    | "opponentStarterHomeRunsPer9"
    | "starterHomeRunsPer9Diff"
    | "selectedStarterStrikeoutsPer9"
    | "opponentStarterStrikeoutsPer9"
    | "starterStrikeoutsPer9Diff"
    | "selectedStarterWalksPer9"
    | "opponentStarterWalksPer9"
    | "starterWalksPer9Diff"
    | "selectedStarterKbb"
    | "opponentStarterKbb"
    | "starterKbbDiff"
    | "selectedStarterVenueEra"
    | "opponentStarterVenueEra"
    | "starterVenueEraDiff"
    | "selectedStarterVenueWhip"
    | "opponentStarterVenueWhip"
    | "starterVenueWhipDiff"
    | "selectedStarterVenueHomeRunsPer9"
    | "opponentStarterVenueHomeRunsPer9"
    | "starterVenueHomeRunsPer9Diff"
    | "selectedStarterVenueStrikeoutsPer9"
    | "opponentStarterVenueStrikeoutsPer9"
    | "starterVenueStrikeoutsPer9Diff"
    | "selectedStarterVenueWalksPer9"
    | "opponentStarterVenueWalksPer9"
    | "starterVenueWalksPer9Diff"
    | "selectedStarterVenueKbb"
    | "opponentStarterVenueKbb"
    | "starterVenueKbbDiff"
    | "selectedStarterRecentEra"
    | "opponentStarterRecentEra"
    | "starterRecentEraDiff"
    | "selectedStarterRecentKbb"
    | "opponentStarterRecentKbb"
    | "starterRecentKbbDiff"
    | "selectedStarterRecentPitches"
    | "opponentStarterRecentPitches"
    | "starterRecentPitchesDiff"
    | "selectedStarterFip30"
    | "opponentStarterFip30"
    | "starterFip30Diff"
    | "selectedStarterXfipLike30"
    | "opponentStarterXfipLike30"
    | "starterXfipLike30Diff"
    | "selectedStarterKMinusBbPct30"
    | "opponentStarterKMinusBbPct30"
    | "starterKMinusBbPct30Diff"
    | "selectedStarterSwSiera30"
    | "opponentStarterSwSiera30"
    | "starterSwSiera30Diff"
    | "selectedHitterOpsVsPitchHand"
    | "opponentHitterOpsVsPitchHand"
    | "hitterOpsVsPitchHandDiff"
    | "selectedHitterObpVsPitchHand"
    | "opponentHitterObpVsPitchHand"
    | "hitterObpVsPitchHandDiff"
    | "selectedHitterSlgVsPitchHand"
    | "opponentHitterSlgVsPitchHand"
    | "hitterSlgVsPitchHandDiff"
    | "selectedOppositeHandBatters"
    | "opponentOppositeHandBatters"
    | "oppositeHandBattersDiff"
    | "selectedLineupConfirmed"
    | "opponentLineupConfirmed"
    | "selectedLineupAvg"
    | "opponentLineupAvg"
    | "lineupAvgDiff"
    | "selectedLineupHomeRuns"
    | "opponentLineupHomeRuns"
    | "lineupHomeRunsDiff"
    | "selectedLineupRbi"
    | "opponentLineupRbi"
    | "lineupRbiDiff"
    | "selectedBullpenPitchesLast3"
    | "opponentBullpenPitchesLast3"
    | "bullpenPitchesLast3Diff"
    | "selectedBullpenPitchesLast1"
    | "opponentBullpenPitchesLast1"
    | "bullpenPitchesLast1Diff"
    | "selectedBullpenEraLast3"
    | "opponentBullpenEraLast3"
    | "bullpenEraLast3Diff"
    | "selectedBullpenWhipLast3"
    | "opponentBullpenWhipLast3"
    | "bullpenWhipLast3Diff"
    | "selectedBullpenKbbLast3"
    | "opponentBullpenKbbLast3"
    | "bullpenKbbLast3Diff"
    | "selectedBullpenFip30"
    | "opponentBullpenFip30"
    | "bullpenFip30Diff"
    | "selectedBullpenXfipLike30"
    | "opponentBullpenXfipLike30"
    | "bullpenXfipLike30Diff"
    | "selectedBullpenKMinusBbPct30"
    | "opponentBullpenKMinusBbPct30"
    | "bullpenKMinusBbPct30Diff"
    | "selectedBullpenSwSiera30"
    | "opponentBullpenSwSiera30"
    | "bullpenSwSiera30Diff"
    | "selectedActiveIlPlayers"
    | "opponentActiveIlPlayers"
    | "activeIlPlayersDiff"
    | "selectedActiveIlPitchers"
    | "opponentActiveIlPitchers"
    | "activeIlPitchersDiff"
    | "openingOddsAmerican"
    | "previousOddsAmerican"
    | "lineMovementAmerican"
    | "lineMovementImplied"
    | "openingSpread"
    | "previousSpread"
    | "lineMovementSpread"
    | "lineSnapshotCount"
  >,
  stored: MlbStoredContext | null | undefined,
  selectedSide: "away" | "home",
  movement: MarketMovementContext | null = null
): MlbHeuristicContext => {
  const opponentSide = selectedSide === "away" ? "home" : "away";
  const selected = storedSideContext(stored, selectedSide);
  const opponent = storedSideContext(stored, opponentSide);
  const selectedHitters = storedHitterSplits(stored, selectedSide);
  const opponentHitters = storedHitterSplits(stored, opponentSide);
  const selectedLineup = lineupSummary(storedLineup(stored, selectedSide));
  const opponentLineup = lineupSummary(storedLineup(stored, opponentSide));
  const selectedHitterOpsVsPitchHand = numericFeature(selectedHitters.averageOpsVsPitchHand);
  const opponentHitterOpsVsPitchHand = numericFeature(opponentHitters.averageOpsVsPitchHand);
  const selectedHitterObpVsPitchHand = numericFeature(selectedHitters.averageObpVsPitchHand);
  const opponentHitterObpVsPitchHand = numericFeature(opponentHitters.averageObpVsPitchHand);
  const selectedHitterSlgVsPitchHand = numericFeature(selectedHitters.averageSlgVsPitchHand);
  const opponentHitterSlgVsPitchHand = numericFeature(opponentHitters.averageSlgVsPitchHand);
  const selectedOppositeHandBatters = numericFeature(selectedHitters.oppositeHandBatters);
  const opponentOppositeHandBatters = numericFeature(opponentHitters.oppositeHandBatters);
  const selectedStarterEra = nestedNumber(selected.pitcher, ["season", "era"]);
  const opponentStarterEra = nestedNumber(opponent.pitcher, ["season", "era"]);
  const selectedStarterAdjustedEra = nestedNumber(selected.pitcher, ["season", "adjustedEraExcludingWorstOlderStart"]);
  const opponentStarterAdjustedEra = nestedNumber(opponent.pitcher, ["season", "adjustedEraExcludingWorstOlderStart"]);
  const selectedStarterWhip = nestedNumber(selected.pitcher, ["season", "whip"]);
  const opponentStarterWhip = nestedNumber(opponent.pitcher, ["season", "whip"]);
  const selectedStarterHomeRunsPer9 = nestedNumber(selected.pitcher, ["season", "homeRunsPer9"]);
  const opponentStarterHomeRunsPer9 = nestedNumber(opponent.pitcher, ["season", "homeRunsPer9"]);
  const selectedStarterStrikeoutsPer9 = nestedNumber(selected.pitcher, ["season", "strikeoutsPer9"]);
  const opponentStarterStrikeoutsPer9 = nestedNumber(opponent.pitcher, ["season", "strikeoutsPer9"]);
  const selectedStarterWalksPer9 = nestedNumber(selected.pitcher, ["season", "walksPer9"]);
  const opponentStarterWalksPer9 = nestedNumber(opponent.pitcher, ["season", "walksPer9"]);
  const selectedStarterKbb = nestedNumber(selected.pitcher, ["season", "strikeoutWalkRatio"]);
  const opponentStarterKbb = nestedNumber(opponent.pitcher, ["season", "strikeoutWalkRatio"]);
  const selectedVenueSplitKey = selectedSide === "home" ? "home" : "away";
  const opponentVenueSplitKey = opponentSide === "home" ? "home" : "away";
  const selectedStarterVenueEra = nestedNumber(selected.pitcher, ["venueSplits", selectedVenueSplitKey, "era"]);
  const opponentStarterVenueEra = nestedNumber(opponent.pitcher, ["venueSplits", opponentVenueSplitKey, "era"]);
  const selectedStarterVenueWhip = nestedNumber(selected.pitcher, ["venueSplits", selectedVenueSplitKey, "whip"]);
  const opponentStarterVenueWhip = nestedNumber(opponent.pitcher, ["venueSplits", opponentVenueSplitKey, "whip"]);
  const selectedStarterVenueHomeRunsPer9 = nestedNumber(selected.pitcher, ["venueSplits", selectedVenueSplitKey, "homeRunsPer9"]);
  const opponentStarterVenueHomeRunsPer9 = nestedNumber(opponent.pitcher, ["venueSplits", opponentVenueSplitKey, "homeRunsPer9"]);
  const selectedStarterVenueStrikeoutsPer9 = nestedNumber(selected.pitcher, ["venueSplits", selectedVenueSplitKey, "strikeoutsPer9"]);
  const opponentStarterVenueStrikeoutsPer9 = nestedNumber(opponent.pitcher, ["venueSplits", opponentVenueSplitKey, "strikeoutsPer9"]);
  const selectedStarterVenueWalksPer9 = nestedNumber(selected.pitcher, ["venueSplits", selectedVenueSplitKey, "walksPer9"]);
  const opponentStarterVenueWalksPer9 = nestedNumber(opponent.pitcher, ["venueSplits", opponentVenueSplitKey, "walksPer9"]);
  const selectedStarterVenueKbb = nestedNumber(selected.pitcher, ["venueSplits", selectedVenueSplitKey, "strikeoutWalkRatio"]);
  const opponentStarterVenueKbb = nestedNumber(opponent.pitcher, ["venueSplits", opponentVenueSplitKey, "strikeoutWalkRatio"]);
  const selectedStarterRecentEra = nestedNumber(selected.pitcher, ["recent", "era"]);
  const opponentStarterRecentEra = nestedNumber(opponent.pitcher, ["recent", "era"]);
  const selectedStarterRecentKbb = nestedNumber(selected.pitcher, ["recent", "strikeoutWalkRatio"]);
  const opponentStarterRecentKbb = nestedNumber(opponent.pitcher, ["recent", "strikeoutWalkRatio"]);
  const selectedStarterRecentPitches = nestedNumber(selected.pitcher, ["recent", "pitches"]);
  const opponentStarterRecentPitches = nestedNumber(opponent.pitcher, ["recent", "pitches"]);
  const selectedStarterRolling = selectedSide === "away" ? stored?.awayStarterRolling : stored?.homeStarterRolling;
  const opponentStarterRolling = selectedSide === "away" ? stored?.homeStarterRolling : stored?.awayStarterRolling;
  const selectedBullpenRolling = selectedSide === "away" ? stored?.awayBullpenRolling : stored?.homeBullpenRolling;
  const opponentBullpenRolling = selectedSide === "away" ? stored?.homeBullpenRolling : stored?.awayBullpenRolling;
  const selectedStarterFip30 = numericFeature(selectedStarterRolling?.sw_fip) ?? numericFeature(selectedStarterRolling?.fip);
  const opponentStarterFip30 = numericFeature(opponentStarterRolling?.sw_fip) ?? numericFeature(opponentStarterRolling?.fip);
  const selectedStarterXfipLike30 = numericFeature(selectedStarterRolling?.sw_xfip) ?? numericFeature(selectedStarterRolling?.xfip_like);
  const opponentStarterXfipLike30 = numericFeature(opponentStarterRolling?.sw_xfip) ?? numericFeature(opponentStarterRolling?.xfip_like);
  const selectedStarterKMinusBbPct30 = numericFeature(selectedStarterRolling?.k_minus_bb_pct);
  const opponentStarterKMinusBbPct30 = numericFeature(opponentStarterRolling?.k_minus_bb_pct);
  const selectedStarterSwSiera30 = numericFeature(selectedStarterRolling?.sw_siera);
  const opponentStarterSwSiera30 = numericFeature(opponentStarterRolling?.sw_siera);
  const selectedBullpenFip30 = numericFeature(selectedBullpenRolling?.sw_fip) ?? numericFeature(selectedBullpenRolling?.fip);
  const opponentBullpenFip30 = numericFeature(opponentBullpenRolling?.sw_fip) ?? numericFeature(opponentBullpenRolling?.fip);
  const selectedBullpenXfipLike30 = numericFeature(selectedBullpenRolling?.sw_xfip) ?? numericFeature(selectedBullpenRolling?.xfip_like);
  const opponentBullpenXfipLike30 = numericFeature(opponentBullpenRolling?.sw_xfip) ?? numericFeature(opponentBullpenRolling?.xfip_like);
  const selectedBullpenKMinusBbPct30 = numericFeature(selectedBullpenRolling?.k_minus_bb_pct);
  const opponentBullpenKMinusBbPct30 = numericFeature(opponentBullpenRolling?.k_minus_bb_pct);
  const selectedBullpenSwSiera30 = numericFeature(selectedBullpenRolling?.sw_siera);
  const opponentBullpenSwSiera30 = numericFeature(opponentBullpenRolling?.sw_siera);
  const selectedBullpenPitchesLast3 = numericFeature(selected.bullpen.pitchesLast3);
  const opponentBullpenPitchesLast3 = numericFeature(opponent.bullpen.pitchesLast3);
  const selectedBullpenPitchesLast1 = numericFeature(selected.bullpen.pitchesLast1);
  const opponentBullpenPitchesLast1 = numericFeature(opponent.bullpen.pitchesLast1);
  const selectedBullpenEraLast3 = numericFeature(selected.bullpen.eraLast3);
  const opponentBullpenEraLast3 = numericFeature(opponent.bullpen.eraLast3);
  const selectedBullpenWhipLast3 = numericFeature(selected.bullpen.whipLast3);
  const opponentBullpenWhipLast3 = numericFeature(opponent.bullpen.whipLast3);
  const selectedBullpenKbbLast3 = ratioOrNull(
    numericFeature(selected.bullpen.strikeoutsLast3),
    numericFeature(selected.bullpen.walksLast3)
  );
  const opponentBullpenKbbLast3 = ratioOrNull(
    numericFeature(opponent.bullpen.strikeoutsLast3),
    numericFeature(opponent.bullpen.walksLast3)
  );
  const selectedActiveIlPlayers = numericFeature(selected.injuries.activeIlPlayers);
  const opponentActiveIlPlayers = numericFeature(opponent.injuries.activeIlPlayers);
  const selectedActiveIlPitchers = numericFeature(selected.injuries.activeIlPitchers);
  const opponentActiveIlPitchers = numericFeature(opponent.injuries.activeIlPitchers);

  return {
    ...base,
    probablePitcherKnown: Boolean(stored?.context?.probablePitcherKnown),
    bullpenDataKnown: Boolean(stored?.context?.bullpenDataKnown),
    injuryDataKnown: Boolean(stored?.context?.injuryDataKnown),
    selectedHitterOpsVsPitchHand,
    opponentHitterOpsVsPitchHand,
    hitterOpsVsPitchHandDiff: diffOrNull(selectedHitterOpsVsPitchHand, opponentHitterOpsVsPitchHand),
    selectedHitterObpVsPitchHand,
    opponentHitterObpVsPitchHand,
    hitterObpVsPitchHandDiff: diffOrNull(selectedHitterObpVsPitchHand, opponentHitterObpVsPitchHand),
    selectedHitterSlgVsPitchHand,
    opponentHitterSlgVsPitchHand,
    hitterSlgVsPitchHandDiff: diffOrNull(selectedHitterSlgVsPitchHand, opponentHitterSlgVsPitchHand),
    selectedOppositeHandBatters,
    opponentOppositeHandBatters,
    oppositeHandBattersDiff: diffOrNull(selectedOppositeHandBatters, opponentOppositeHandBatters),
    selectedLineupConfirmed: selectedLineup.confirmed,
    opponentLineupConfirmed: opponentLineup.confirmed,
    selectedLineupAvg: selectedLineup.avg,
    opponentLineupAvg: opponentLineup.avg,
    lineupAvgDiff: diffOrNull(selectedLineup.avg, opponentLineup.avg),
    selectedLineupHomeRuns: selectedLineup.homeRuns,
    opponentLineupHomeRuns: opponentLineup.homeRuns,
    lineupHomeRunsDiff: diffOrNull(selectedLineup.homeRuns, opponentLineup.homeRuns),
    selectedLineupRbi: selectedLineup.rbi,
    opponentLineupRbi: opponentLineup.rbi,
    lineupRbiDiff: diffOrNull(selectedLineup.rbi, opponentLineup.rbi),
    selectedStarterEra,
    opponentStarterEra,
    starterEraDiff: diffOrNull(selectedStarterEra, opponentStarterEra),
    selectedStarterAdjustedEra,
    opponentStarterAdjustedEra,
    starterAdjustedEraDiff: diffOrNull(selectedStarterAdjustedEra, opponentStarterAdjustedEra),
    selectedStarterWhip,
    opponentStarterWhip,
    starterWhipDiff: diffOrNull(selectedStarterWhip, opponentStarterWhip),
    selectedStarterHomeRunsPer9,
    opponentStarterHomeRunsPer9,
    starterHomeRunsPer9Diff: diffOrNull(selectedStarterHomeRunsPer9, opponentStarterHomeRunsPer9),
    selectedStarterStrikeoutsPer9,
    opponentStarterStrikeoutsPer9,
    starterStrikeoutsPer9Diff: diffOrNull(selectedStarterStrikeoutsPer9, opponentStarterStrikeoutsPer9),
    selectedStarterWalksPer9,
    opponentStarterWalksPer9,
    starterWalksPer9Diff: diffOrNull(selectedStarterWalksPer9, opponentStarterWalksPer9),
    selectedStarterKbb,
    opponentStarterKbb,
    starterKbbDiff: diffOrNull(selectedStarterKbb, opponentStarterKbb),
    selectedStarterVenueEra,
    opponentStarterVenueEra,
    starterVenueEraDiff: diffOrNull(selectedStarterVenueEra, opponentStarterVenueEra),
    selectedStarterVenueWhip,
    opponentStarterVenueWhip,
    starterVenueWhipDiff: diffOrNull(selectedStarterVenueWhip, opponentStarterVenueWhip),
    selectedStarterVenueHomeRunsPer9,
    opponentStarterVenueHomeRunsPer9,
    starterVenueHomeRunsPer9Diff: diffOrNull(selectedStarterVenueHomeRunsPer9, opponentStarterVenueHomeRunsPer9),
    selectedStarterVenueStrikeoutsPer9,
    opponentStarterVenueStrikeoutsPer9,
    starterVenueStrikeoutsPer9Diff: diffOrNull(selectedStarterVenueStrikeoutsPer9, opponentStarterVenueStrikeoutsPer9),
    selectedStarterVenueWalksPer9,
    opponentStarterVenueWalksPer9,
    starterVenueWalksPer9Diff: diffOrNull(selectedStarterVenueWalksPer9, opponentStarterVenueWalksPer9),
    selectedStarterVenueKbb,
    opponentStarterVenueKbb,
    starterVenueKbbDiff: diffOrNull(selectedStarterVenueKbb, opponentStarterVenueKbb),
    selectedStarterRecentEra,
    opponentStarterRecentEra,
    starterRecentEraDiff: diffOrNull(selectedStarterRecentEra, opponentStarterRecentEra),
    selectedStarterRecentKbb,
    opponentStarterRecentKbb,
    starterRecentKbbDiff: diffOrNull(selectedStarterRecentKbb, opponentStarterRecentKbb),
    selectedStarterRecentPitches,
    opponentStarterRecentPitches,
    starterRecentPitchesDiff: diffOrNull(selectedStarterRecentPitches, opponentStarterRecentPitches),
    selectedStarterFip30,
    opponentStarterFip30,
    starterFip30Diff: diffOrNull(selectedStarterFip30, opponentStarterFip30),
    selectedStarterXfipLike30,
    opponentStarterXfipLike30,
    starterXfipLike30Diff: diffOrNull(selectedStarterXfipLike30, opponentStarterXfipLike30),
    selectedStarterKMinusBbPct30,
    opponentStarterKMinusBbPct30,
    starterKMinusBbPct30Diff: diffOrNull(selectedStarterKMinusBbPct30, opponentStarterKMinusBbPct30),
    selectedStarterSwSiera30,
    opponentStarterSwSiera30,
    starterSwSiera30Diff: diffOrNull(selectedStarterSwSiera30, opponentStarterSwSiera30),
    selectedBullpenPitchesLast3,
    opponentBullpenPitchesLast3,
    bullpenPitchesLast3Diff: diffOrNull(selectedBullpenPitchesLast3, opponentBullpenPitchesLast3),
    selectedBullpenPitchesLast1,
    opponentBullpenPitchesLast1,
    bullpenPitchesLast1Diff: diffOrNull(selectedBullpenPitchesLast1, opponentBullpenPitchesLast1),
    selectedBullpenEraLast3,
    opponentBullpenEraLast3,
    bullpenEraLast3Diff: diffOrNull(selectedBullpenEraLast3, opponentBullpenEraLast3),
    selectedBullpenWhipLast3,
    opponentBullpenWhipLast3,
    bullpenWhipLast3Diff: diffOrNull(selectedBullpenWhipLast3, opponentBullpenWhipLast3),
    selectedBullpenKbbLast3,
    opponentBullpenKbbLast3,
    bullpenKbbLast3Diff: diffOrNull(selectedBullpenKbbLast3, opponentBullpenKbbLast3),
    selectedBullpenFip30,
    opponentBullpenFip30,
    bullpenFip30Diff: diffOrNull(selectedBullpenFip30, opponentBullpenFip30),
    selectedBullpenXfipLike30,
    opponentBullpenXfipLike30,
    bullpenXfipLike30Diff: diffOrNull(selectedBullpenXfipLike30, opponentBullpenXfipLike30),
    selectedBullpenKMinusBbPct30,
    opponentBullpenKMinusBbPct30,
    bullpenKMinusBbPct30Diff: diffOrNull(selectedBullpenKMinusBbPct30, opponentBullpenKMinusBbPct30),
    selectedBullpenSwSiera30,
    opponentBullpenSwSiera30,
    bullpenSwSiera30Diff: diffOrNull(selectedBullpenSwSiera30, opponentBullpenSwSiera30),
    selectedActiveIlPlayers,
    opponentActiveIlPlayers,
    activeIlPlayersDiff: diffOrNull(selectedActiveIlPlayers, opponentActiveIlPlayers),
    selectedActiveIlPitchers,
    opponentActiveIlPitchers,
    activeIlPitchersDiff: diffOrNull(selectedActiveIlPitchers, opponentActiveIlPitchers),
    openingOddsAmerican: movement?.openingOddsAmerican ?? null,
    previousOddsAmerican: movement?.previousOddsAmerican ?? null,
    lineMovementAmerican: movement?.lineMovementAmerican ?? null,
    lineMovementImplied: movement?.lineMovementImplied ?? null,
    openingSpread: movement?.openingSpread ?? null,
    previousSpread: movement?.previousSpread ?? null,
    lineMovementSpread: movement?.lineMovementSpread ?? null,
    lineSnapshotCount: movement?.lineSnapshotCount ?? null
  };
};

const movementKey = (line: Pick<CandidateLine, "starts_at" | "away_team" | "home_team" | "market_key" | "selected_team">) =>
  `${line.starts_at.toISOString()}:${line.away_team}:${line.home_team}:${line.market_key}:${line.selected_team}`;

const buildMarketMovements = async (client: pg.PoolClient, lines: CandidateLine[], sport: CandidateLine["sport"] = "MLB") => {
  if (!lines.length) {
    return new Map<string, MarketMovementContext>();
  }

  const start = new Date(Math.min(...lines.map((line) => line.starts_at.getTime())));
  start.setUTCDate(start.getUTCDate() - 3);
  const end = new Date(Math.max(...lines.map((line) => line.starts_at.getTime())));
  end.setUTCDate(end.getUTCDate() + 1);
  const teams = [...new Set(lines.flatMap((line) => [line.away_team, line.home_team]))];

  const snapshots = await client.query<{
    starts_at: Date;
    away_team: string;
    home_team: string;
    market_key: "h2h" | "spreads";
    selected_team: string;
    captured_at: Date;
    odds_american: number;
    spread: string;
  }>(
    `
      SELECT starts_at, away_team, home_team, market_key, selected_team, captured_at, odds_american, spread
      FROM ai_candidate_snapshot
      WHERE sport = $4
        AND starts_at BETWEEN $1 AND $2
        AND (away_team = ANY($3::text[]) OR home_team = ANY($3::text[]))
      ORDER BY captured_at ASC
    `,
    [start, end, teams, sport]
  );

  const byKey = new Map<string, typeof snapshots.rows>();
  for (const row of snapshots.rows) {
    const key = movementKey(row);
    byKey.set(key, [...(byKey.get(key) ?? []), row]);
  }

  const movements = new Map<string, MarketMovementContext>();
  for (const line of lines) {
    const rows = byKey.get(movementKey(line)) ?? [];
    if (!rows.length) {
      movements.set(line.id, {
        openingOddsAmerican: null,
        previousOddsAmerican: null,
        lineMovementAmerican: null,
        lineMovementImplied: null,
        openingSpread: null,
        previousSpread: null,
        lineMovementSpread: null,
        lineSnapshotCount: 0
      });
      continue;
    }

    const opening = rows[0];
    const previous = [...rows].reverse().find((row) =>
      row.odds_american !== line.odds_american || Number(row.spread) !== Number(line.spread)
    ) ?? rows.at(-1)!;
    const openingSpread = Number(opening.spread);
    const currentSpread = Number(line.spread);
    const previousSpread = Number(previous.spread);
    movements.set(line.id, {
      openingOddsAmerican: opening.odds_american,
      previousOddsAmerican: previous.odds_american,
      lineMovementAmerican: line.odds_american - opening.odds_american,
      lineMovementImplied: impliedProbability(line.odds_american) - impliedProbability(opening.odds_american),
      openingSpread: Number.isFinite(openingSpread) ? openingSpread : null,
      previousSpread: Number.isFinite(previousSpread) ? previousSpread : null,
      lineMovementSpread: Number.isFinite(openingSpread) && Number.isFinite(currentSpread) ? openingSpread - currentSpread : null,
      lineSnapshotCount: rows.length
    });
  }

  return movements;
};

const buildConfidenceCalibration = async (client: pg.PoolClient, targetDate: string) => {
  const calibration = new Map(defaultConfidenceCalibration);
  const rows = await client.query<{
    bucket: ConfidenceBucket;
    decisions: string;
    wins: string;
    average_confidence: string;
  }>(
    `
      WITH settled AS (
        SELECT
          p.confidence::numeric AS confidence,
          w.status
        FROM ai_pick p
        JOIN ai_model_run r ON r.id = p.run_id
        JOIN wager w ON w.id = p.wager_id
        WHERE w.kind = 'straight'
          AND w.status IN ('won', 'lost')
          AND p.published_for < $1::date
          AND r.model_version IN ($2, $3)
      ),
      bucketed AS (
        SELECT
          CASE
            WHEN confidence >= 0.80 THEN '80%+'
            WHEN confidence >= 0.75 THEN '75-79.9%'
            WHEN confidence >= 0.70 THEN '70-74.9%'
            WHEN confidence >= 0.67 THEN '67-69.9%'
            WHEN confidence >= 0.60 THEN '60-66.9%'
            ELSE '<60%'
          END AS bucket,
          confidence,
          status
        FROM settled
      )
      SELECT
        bucket,
        count(*)::text AS decisions,
        count(*) FILTER (WHERE status = 'won')::text AS wins,
        avg(confidence)::text AS average_confidence
      FROM bucketed
      GROUP BY bucket
    `,
    [targetDate, legacyModelVersion, modelVersion]
  );

  for (const row of rows.rows) {
    const decisions = Number(row.decisions);
    if (decisions < 8) {
      continue;
    }
    const winPct = Number(row.wins) / decisions;
    const averageConfidence = Number(row.average_confidence);
    if (!Number.isFinite(winPct) || !Number.isFinite(averageConfidence)) {
      continue;
    }
    calibration.set(row.bucket, clamp((winPct - averageConfidence) * 0.35, -0.04, 0.025));
  }

  return calibration;
};

const scoreFootballSpreadLine = (
  line: CandidateLine,
  eventMarketCounts: Map<string, number>,
  context: FootballHeuristicContext | null,
  options: ScoreOptions
): ScoredCandidate => {
  const implied = impliedProbability(line.odds_american);
  const spreadValue = Number(line.spread);
  const reasons: string[] = [];

  if (line.market_key !== "spreads") {
    return {
      ...line,
      score: -100,
      confidence: 0.1,
      impliedProbability: implied,
      fairProbability: implied,
      edge: 0,
      features: {
        impliedProbability: implied,
        fairProbability: implied,
        edge: 0,
        isMoneyline: line.market_key === "h2h",
        modelVersion: options.modelVersion,
        modelProfile: "football-spread-v1",
        rejectedReason: `${line.sport} Chine model is spread-only`
      },
      reasons: [`${line.sport} spread-only model rejects non-spread market`]
    };
  }

  const atsEdgePoints = context?.projectedMarginVsSpread ?? 0;
  let fair = implied + clamp(atsEdgePoints / 30, -0.18, 0.18);

  if ((context?.projectedMarginVsSpread ?? 0) >= 4) {
    fair += 0.045;
    reasons.push("Projected margin clears listed spread");
  } else if ((context?.projectedMarginVsSpread ?? 0) >= 2) {
    fair += 0.025;
    reasons.push("Projected spread edge");
  } else if ((context?.projectedMarginVsSpread ?? 0) <= -2) {
    fair -= 0.04;
    reasons.push("Projected margin trails listed spread");
  }

  if ((context?.marginPerGameDiff3 ?? 0) >= 10) {
    fair += 0.025;
    reasons.push("Recent performance edge");
  } else if ((context?.marginPerGameDiff3 ?? 0) <= -10) {
    fair -= 0.025;
    reasons.push("Recent performance concern");
  }

  if ((context?.pointsForPerGameDiff3 ?? 0) >= 7) {
    fair += 0.015;
    reasons.push("Recent offense edge");
  } else if ((context?.pointsForPerGameDiff3 ?? 0) <= -7) {
    fair -= 0.015;
    reasons.push("Recent offense concern");
  }

  if ((context?.pointsAgainstPerGameDiff3 ?? 0) <= -7) {
    fair += 0.015;
    reasons.push("Recent defense edge");
  } else if ((context?.pointsAgainstPerGameDiff3 ?? 0) >= 7) {
    fair -= 0.015;
    reasons.push("Recent defense concern");
  }

  if ((context?.trenchMismatch ?? 0) >= 10) {
    fair += 0.018;
    reasons.push("Offensive/defensive trench mismatch edge");
  } else if ((context?.trenchMismatch ?? 0) <= -10) {
    fair -= 0.018;
    reasons.push("Offensive/defensive trench mismatch concern");
  }

  if ((context?.priorSeasonPowerRatingDiff ?? 0) >= 6) {
    fair += 0.022;
    reasons.push("Prior-season power rating edge");
  } else if ((context?.priorSeasonPowerRatingDiff ?? 0) >= 3) {
    fair += 0.012;
    reasons.push("Prior-season profile edge");
  } else if ((context?.priorSeasonPowerRatingDiff ?? 0) <= -6) {
    fair -= 0.022;
    reasons.push("Prior-season power rating concern");
  } else if ((context?.priorSeasonPowerRatingDiff ?? 0) <= -3) {
    fair -= 0.012;
    reasons.push("Prior-season profile concern");
  }

  if ((context?.venueMarginPerGameDiff ?? 0) >= 7) {
    fair += 0.012;
    reasons.push("Venue split edge");
  } else if ((context?.venueMarginPerGameDiff ?? 0) <= -7) {
    fair -= 0.012;
    reasons.push("Venue split concern");
  }

  if ((context?.homeFieldAdvantage ?? 0) > 0) {
    fair += 0.01;
    reasons.push("Home-field advantage");
  } else if ((context?.travelDisadvantage ?? 0) < 0) {
    fair -= 0.004;
    reasons.push("Travel disadvantage");
  }

  if ((context?.restDaysDiff ?? 0) >= 2) {
    fair += 0.01;
    reasons.push("Rest advantage");
  } else if ((context?.restDaysDiff ?? 0) <= -2) {
    fair -= 0.012;
    reasons.push("Rest disadvantage");
  }

  if ((context?.shortWeekDisadvantage ?? 0) < 0) {
    fair -= 0.012;
    reasons.push("Short-week disadvantage");
  }

  if ((context?.letdownSpot ?? 0) < 0) {
    fair -= 0.008;
    reasons.push("Letdown spot after large previous win");
  }

  if ((context?.lineSnapshotCount ?? 0) >= 2) {
    if ((context?.lineMovementSpread ?? 0) >= 1) {
      fair += 0.008;
      reasons.push("Market line movement toward pick");
    } else if ((context?.lineMovementSpread ?? 0) <= -1) {
      fair -= 0.012;
      reasons.push("Market line movement against pick");
    }

    if ((context?.lineMovementSpread ?? 0) <= -1 && (context?.lineMovementImplied ?? 0) >= 0.015) {
      fair += 0.006;
      reasons.push("Reverse line movement signal");
    }
  }

  if ((context?.largeSpreadFavoriteBehavior ?? 0) < 0) {
    fair -= Math.abs(context?.largeSpreadFavoriteBehavior ?? 0) / 100;
    reasons.push("Large-spread favorite behavior penalty");
  }

  if (context?.earlySeasonRosterUncertainty) {
    fair -= 0.012;
    reasons.push("Early-season roster uncertainty");
  }

  if ((context?.dataCompleteness ?? 0) < 0.3) {
    fair -= 0.04;
    reasons.push(`Limited data for ${line.sport} matchup`);
  }

  if ((context?.dataCompleteness ?? 0) < 0.5 && Math.abs(spreadValue) >= 28) {
    fair -= 0.025;
    reasons.push("Large spread requires stronger supporting data");
  }

  fair = clamp(fair, 0.02, 0.9);
  const edge = fair - implied;
  const uncalibratedConfidence = 0.5 + (fair - 0.5) * 0.75 + Math.max(edge, 0) * 0.25;
  const displayConfidence = clamp(uncalibratedConfidence, 0.1, 0.99);
  const confidence = displayConfidence;
  const score = edge * 100 + confidence * 10 + Math.max(atsEdgePoints, 0) * 0.35;

  return {
    ...line,
    score,
    confidence,
    impliedProbability: implied,
    fairProbability: fair,
    edge,
    features: {
      impliedProbability: implied,
      fairProbability: fair,
      edge,
      isHome: context?.isHome ?? line.selected_team === line.home_team,
      isFavorite: context?.isFavorite ?? spreadValue < 0,
      isMoneyline: false,
      spread: spreadValue,
      marketCompleteness: eventMarketCounts.get(eventKey(line)) ?? 1,
      modelVersion: options.modelVersion,
      modelProfile: "football-spread-v1",
      confidenceBucket: confidenceBucket(displayConfidence),
      confidenceCalibrationAdjustment: 0,
      uncalibratedConfidence,
      confidenceCap: null,
      appliedConfidenceCaps: null,
      decimalOdds: americanToDecimal(line.odds_american),
      ...context
    },
    reasons: reasons.length ? reasons : [`${line.sport} spread model projection`]
  };
};

export const scoreNhlMoneyline = (
  line: CandidateLine,
  eventMarketCounts: Map<string, number>,
  context: NhlHeuristicContext | null,
  options: ScoreOptions = { modelVersion }
): ScoredCandidate => {
  const implied = impliedProbability(line.odds_american);
  const reasons: string[] = [];

  if (!isNhlMarket(line)) {
    return {
      ...line,
      score: -100,
      confidence: 0.1,
      impliedProbability: implied,
      fairProbability: implied,
      edge: 0,
      features: {
        impliedProbability: implied,
        fairProbability: implied,
        edge: 0,
        modelVersion: options.modelVersion,
        modelProfile: "nhl-moneyline-v1",
        rejectedReason: "NHL Chine model supports moneyline and puck-line markets only"
      },
      reasons: ["NHL model rejects unsupported market"]
    };
  }

  let fair = implied;
  const pointPctDiff = context?.pointPctDiff ?? 0;
  const goalDiff = context?.goalDiffPerGameDiff ?? 0;
  const recentPointPctDiff = context?.recentPointPctDiff ?? 0;
  const recentGoalDiff = context?.recentGoalDiffPerGameDiff ?? 0;
  const venuePointPctDiff = context?.venuePointPctDiff ?? 0;
  const venueGoalDiff = context?.venueGoalDiffPerGameDiff ?? 0;

  fair += clamp(pointPctDiff * 0.12, -0.055, 0.055);
  fair += clamp(goalDiff * 0.022, -0.05, 0.05);
  fair += clamp(recentPointPctDiff * 0.055, -0.025, 0.025);
  fair += clamp(recentGoalDiff * 0.011, -0.025, 0.025);
  fair += clamp(venuePointPctDiff * 0.035, -0.018, 0.018);
  fair += clamp(venueGoalDiff * 0.007, -0.014, 0.014);

  if (line.selected_team === line.home_team) {
    fair += 0.018;
    reasons.push("Home-ice advantage");
  } else {
    fair -= 0.006;
    reasons.push("Road-team adjustment");
  }
  if (pointPctDiff >= 0.12) reasons.push("Season points-percentage edge");
  else if (pointPctDiff <= -0.12) reasons.push("Season points-percentage concern");
  if (goalDiff >= 0.65) reasons.push("Season goal-differential edge");
  else if (goalDiff <= -0.65) reasons.push("Season goal-differential concern");
  if (recentPointPctDiff >= 0.15 || recentGoalDiff >= 0.75) reasons.push("Recent form edge");
  else if (recentPointPctDiff <= -0.15 || recentGoalDiff <= -0.75) reasons.push("Recent form concern");
  if (venuePointPctDiff >= 0.15 || venueGoalDiff >= 0.75) reasons.push("Home/road split edge");
  else if (venuePointPctDiff <= -0.15 || venueGoalDiff <= -0.75) reasons.push("Home/road split concern");

  if (context?.selectedBackToBack && !context.opponentBackToBack) {
    fair -= 0.022;
    reasons.push("Back-to-back fatigue concern");
  } else if (!context?.selectedBackToBack && context?.opponentBackToBack) {
    fair += 0.018;
    reasons.push("Rest advantage against back-to-back opponent");
  } else if ((context?.restDaysDiff ?? 0) >= 2) {
    fair += 0.008;
    reasons.push("Rest advantage");
  } else if ((context?.restDaysDiff ?? 0) <= -2) {
    fair -= 0.01;
    reasons.push("Rest disadvantage");
  }

  if ((context?.selectedStreak ?? 0) >= 3) {
    fair += 0.006;
    reasons.push("Positive current streak");
  } else if ((context?.selectedStreak ?? 0) <= -3) {
    fair -= 0.006;
    reasons.push("Negative current streak");
  }

  if ((context?.lineSnapshotCount ?? 0) >= 2) {
    const movement = context?.lineMovementImplied ?? 0;
    fair += clamp(movement * 0.12, -0.006, 0.006);
    if (movement >= 0.02) reasons.push("Modest market support");
    else if (movement <= -0.02) reasons.push("Market movement against pick");
  }

  const completeness = context?.dataCompleteness ?? 0;
  if (completeness < 0.45) {
    fair = implied + (fair - implied) * 0.4;
    reasons.push("Limited early-season NHL sample");
  } else if (completeness < 0.7) {
    fair = implied + (fair - implied) * 0.72;
  }

  if (line.market_key === "spreads") {
    const projectedGoalMargin = goalDiff * 0.45
      + recentGoalDiff * 0.35
      + venueGoalDiff * 0.2
      + (line.selected_team === line.home_team ? 0.2 : -0.08)
      + (context?.selectedBackToBack && !context.opponentBackToBack ? -0.18 : 0)
      + (!context?.selectedBackToBack && context?.opponentBackToBack ? 0.15 : 0);
    const puckLine = Number(line.spread);
    const modeledCoverProbability = 1 / (1 + Math.exp(-(projectedGoalMargin + puckLine) / 1.1));
    const evidenceWeight = 0.3 + completeness * 0.65;
    fair = implied + (modeledCoverProbability - implied) * evidenceWeight;
    reasons.push(puckLine < 0 ? "Favorite puck-line evaluation" : "Underdog puck-line protection");
    if (projectedGoalMargin + puckLine >= 0.35) reasons.push("Projected goal margin clears the puck line");
    else if (projectedGoalMargin + puckLine <= -0.35) reasons.push("Projected goal margin trails the puck line");
  }

  fair = clamp(fair, 0.08, 0.92);
  const edge = fair - implied;
  const expectedValue = fair * americanToDecimal(line.odds_american) - 1;
  const uncalibratedConfidence = 0.5 + (fair - 0.5) * 0.72 + Math.max(edge, 0) * 0.2;
  const confidence = line.market_key === "spreads" ? fair : clamp(uncalibratedConfidence, 0.1, 0.9);
  const score = expectedValue * 100 + confidence * 5;

  return {
    ...line,
    score,
    confidence,
    impliedProbability: implied,
    fairProbability: fair,
    edge,
    features: {
      impliedProbability: implied,
      fairProbability: fair,
      edge,
      isHome: line.selected_team === line.home_team,
      isFavorite: line.odds_american < 0,
      isMoneyline: line.market_key === "h2h",
      marketCompleteness: eventMarketCounts.get(eventKey(line)) ?? 1,
      modelVersion: options.modelVersion,
      modelProfile: line.market_key === "h2h" ? "nhl-moneyline-v2" : "nhl-puckline-v1",
      expectedValue,
      confidenceBucket: confidenceBucket(confidence),
      confidenceCalibrationAdjustment: 0,
      uncalibratedConfidence,
      confidenceCap: 0.9,
      decimalOdds: americanToDecimal(line.odds_american),
      ...context
    },
    reasons: reasons.length ? reasons : ["NHL price and team-strength projection"]
  };
};

const isAiWagerEligible = (candidate: ScoredCandidate, minimumConfidence: number) => {
  if (candidate.sport !== "NHL") return candidate.confidence >= minimumConfidence;
  const expectedValue = Number(candidate.features.expectedValue ?? -1);
  if (expectedValue < 0.03) return false;
  if (candidate.market_key === "h2h") return candidate.fairProbability >= 0.58;
  const spread = Number(candidate.spread);
  return spread < 0 ? candidate.fairProbability >= 0.3 : candidate.fairProbability >= 0.62;
};

export const scoreNbaSpreadLine = (
  line: CandidateLine,
  eventMarketCounts: Map<string, number>,
  context: BasketballHeuristicContext | null,
  options: ScoreOptions = { modelVersion }
): ScoredCandidate => {
  const implied = impliedProbability(line.odds_american);
  if (line.market_key !== "spreads") {
    return {
      ...line, score: -100, confidence: 0.1, impliedProbability: implied,
      fairProbability: implied, edge: 0,
      features: {
        impliedProbability: implied, fairProbability: implied, edge: 0,
        modelVersion: options.modelVersion, modelProfile: "nba-spread-v2",
        rejectedReason: "NBA Chine model is spread-only"
      },
      reasons: ["NBA spread-only model rejects non-spread market"]
    };
  }

  const reasons: string[] = [];
  const atsEdgePoints = context?.projectedMarginVsSpread ?? 0;
  const completeness = context?.dataCompleteness ?? 0;
  const modeledCoverProbability = 1 / (1 + Math.exp(-atsEdgePoints / 7.5));
  const evidenceWeight = 0.2 + completeness * 0.65;
  let fair = implied + (modeledCoverProbability - implied) * evidenceWeight;

  if ((context?.lineSnapshotCount ?? 0) >= 2) {
    fair += clamp((context?.lineMovementSpread ?? 0) * 0.004, -0.01, 0.01);
    if ((context?.lineMovementSpread ?? 0) >= 1) reasons.push("Spread movement supports the pick");
    else if ((context?.lineMovementSpread ?? 0) <= -1) reasons.push("Spread movement opposes the pick");
  }
  if (atsEdgePoints >= 3) reasons.push("Projected margin clears the listed spread");
  else if (atsEdgePoints >= 1.5) reasons.push("Projected margin shows a spread edge");
  else if (atsEdgePoints <= -1.5) reasons.push("Projected margin trails the listed spread");
  if ((context?.marginPerGameDiff10 ?? 0) >= 6) reasons.push("Recent point-differential edge");
  else if ((context?.marginPerGameDiff10 ?? 0) <= -6) reasons.push("Recent point-differential concern");
  if ((context?.pointsForPerGameDiff10 ?? 0) >= 7) reasons.push("Recent scoring edge");
  if ((context?.pointsAgainstPerGameDiff10 ?? 0) <= -7) reasons.push("Recent defensive edge");
  if ((context?.venueMarginPerGameDiff ?? 0) >= 5) reasons.push("Home/road split edge");
  if ((context?.offensiveRatingDiff10 ?? 0) >= 4) reasons.push("Possession-adjusted offensive efficiency edge");
  if ((context?.defensiveRatingDiff10 ?? 0) <= -4) reasons.push("Possession-adjusted defensive efficiency edge");
  if ((context?.strengthOfScheduleDiff ?? 0) >= 2) reasons.push("Stronger recent schedule");
  if ((context?.availabilityAdvantage ?? 0) >= 20) reasons.push("Healthier projected rotation");
  else if ((context?.availabilityAdvantage ?? 0) <= -20) reasons.push("Projected rotation availability concern");
  if ((context?.rotationContinuityAdvantage ?? 0) >= 0.25) reasons.push("More stable recent rotation");
  if ((context?.travelAdvantage ?? 0) >= 1000) reasons.push("Travel advantage");
  else if ((context?.travelAdvantage ?? 0) <= -1000) reasons.push("Travel burden concern");
  if (context?.selectedBackToBack && !context.opponentBackToBack) reasons.push("Back-to-back fatigue concern");
  else if (!context?.selectedBackToBack && context?.opponentBackToBack) reasons.push("Rest edge against a back-to-back opponent");
  if (completeness < 0.45) reasons.push("Limited early-season NBA sample");

  fair = clamp(fair, 0.15, 0.85);
  const edge = fair - implied;
  return {
    ...line,
    score: edge * 100 + fair * 10 + Math.max(atsEdgePoints, 0) * 0.25,
    confidence: fair,
    impliedProbability: implied,
    fairProbability: fair,
    edge,
    features: {
      impliedProbability: implied, fairProbability: fair, edge,
      isHome: line.selected_team === line.home_team,
      isFavorite: Number(line.spread) < 0,
      isMoneyline: false,
      marketCompleteness: eventMarketCounts.get(eventKey(line)) ?? 1,
      modelVersion: options.modelVersion, modelProfile: "nba-spread-v2",
      confidenceBucket: confidenceBucket(fair), decimalOdds: americanToDecimal(line.odds_american),
      ...context
    },
    reasons: reasons.length ? reasons : ["NBA projected margin versus spread"]
  };
};

export const scoreNcaambSpreadLine = (
  line: CandidateLine,
  eventMarketCounts: Map<string, number>,
  context: NcaambHeuristicContext | null,
  options: ScoreOptions = { modelVersion }
): ScoredCandidate => {
  const implied = impliedProbability(line.odds_american);
  if (line.market_key !== "spreads") {
    return {
      ...line, score: -100, confidence: 0.1, impliedProbability: implied,
      fairProbability: implied, edge: 0,
      features: {
        impliedProbability: implied, fairProbability: implied, edge: 0,
        modelVersion: options.modelVersion, modelProfile: "ncaamb-spread-v1",
        rejectedReason: "NCAAMB experimental model is spread-only"
      },
      reasons: ["NCAAMB spread-only model rejects non-spread market"]
    };
  }

  const reasons: string[] = [];
  const atsEdgePoints = context?.projectedMarginVsSpread ?? 0;
  const completeness = context?.dataCompleteness ?? 0;
  const modeledCoverProbability = 1 / (1 + Math.exp(-atsEdgePoints / 8.5));
  const evidenceWeight = 0.2 + completeness * 0.6;
  let fair = implied + (modeledCoverProbability - implied) * evidenceWeight;

  if ((context?.lineSnapshotCount ?? 0) >= 2) {
    fair += clamp((context?.lineMovementSpread ?? 0) * 0.003, -0.008, 0.008);
    if ((context?.lineMovementSpread ?? 0) >= 1) reasons.push("Spread movement supports the pick");
    else if ((context?.lineMovementSpread ?? 0) <= -1) reasons.push("Spread movement opposes the pick");
  }
  if (atsEdgePoints >= 3) reasons.push("Projected margin clears the listed spread");
  else if (atsEdgePoints >= 1.5) reasons.push("Projected margin shows a spread edge");
  else if (atsEdgePoints <= -1.5) reasons.push("Projected margin trails the listed spread");
  if (((context?.selectedPointsFor5 ?? 0) - (context?.opponentPointsFor5 ?? 0)) >= 7) reasons.push("Recent scoring-offense edge");
  if (((context?.selectedPointsAgainst5 ?? 0) - (context?.opponentPointsAgainst5 ?? 0)) <= -7) reasons.push("Recent scoring-defense edge");
  if ((context?.strengthOfScheduleDiff ?? 0) >= 3) reasons.push("Stronger recent schedule");
  if ((context?.restDaysDiff ?? 0) >= 2) reasons.push("Rest advantage");
  else if ((context?.restDaysDiff ?? 0) <= -2) reasons.push("Rest disadvantage");
  if ((context?.homeCourtAdjustment ?? 0) > 0) reasons.push("Home-court advantage");
  if ((context?.profileComparisonIndex ?? 0) >= 0.25) reasons.push("Season scoring and shooting profile supports the pick");
  else if ((context?.profileComparisonIndex ?? 0) <= -0.25) reasons.push("Season scoring and shooting profile opposes the pick");
  if (completeness < 0.5) reasons.push("Limited early-season college sample");

  fair = clamp(fair, 0.22, 0.78);
  const edge = fair - implied;
  return {
    ...line,
    score: edge * 100 + fair * 10 + Math.max(atsEdgePoints, 0) * 0.2,
    confidence: fair,
    impliedProbability: implied,
    fairProbability: fair,
    edge,
    features: {
      impliedProbability: implied, fairProbability: fair, edge,
      isHome: line.selected_team === line.home_team,
      isFavorite: Number(line.spread) < 0,
      isMoneyline: false,
      marketCompleteness: eventMarketCounts.get(eventKey(line)) ?? 1,
      modelVersion: options.modelVersion, modelProfile: "ncaamb-spread-v2",
      confidenceBucket: confidenceBucket(fair), decimalOdds: americanToDecimal(line.odds_american),
      ...context
    },
    reasons: reasons.length ? reasons : ["NCAAMB projected margin versus spread"]
  };
};

export const scoreLine = (
  line: CandidateLine,
  eventMarketCounts: Map<string, number>,
  heuristicContext: MlbHeuristicContext | FootballHeuristicContext | NhlHeuristicContext | BasketballHeuristicContext | NcaambHeuristicContext | null = null,
  options: ScoreOptions = { modelVersion }
): ScoredCandidate => {
  if (isFootballSpreadSport(line.sport)) {
    return scoreFootballSpreadLine(line, eventMarketCounts, heuristicContext as FootballHeuristicContext | null, options);
  }
  if (line.sport === "NHL") {
    return scoreNhlMoneyline(line, eventMarketCounts, heuristicContext as NhlHeuristicContext | null, options);
  }
  if (line.sport === "NBA") {
    return scoreNbaSpreadLine(line, eventMarketCounts, heuristicContext as BasketballHeuristicContext | null, options);
  }
  if (line.sport === "NCAAMB") {
    return scoreNcaambSpreadLine(line, eventMarketCounts, heuristicContext as NcaambHeuristicContext | null, options);
  }

  const context = heuristicContext as MlbHeuristicContext | null;
  const implied = impliedProbability(line.odds_american);
  const isHome = line.selected_team === line.home_team;
  const isFavorite = line.odds_american < 0;
  const isMoneyline = line.market_key === "h2h";
  const useV7 = options.modelVersion === modelVersion;
  const marketModelProfile = isMoneyline ? "moneyline-v7" : "runline-v7";
  const spreadValue = Number(line.spread);
  const marketCompleteness = eventMarketCounts.get(eventKey(line)) ?? 1;

  let fair = implied;
  let confidenceCap = useV7 && isMoneyline ? 0.88 : 0.9;
  const appliedCaps: string[] = [];
  const reasons: string[] = [];

  if (isHome) {
    fair += 0.018;
    reasons.push("Small home-field bump");
  } else {
    fair -= 0.006;
    reasons.push("Road-team penalty");
  }

  if (isMoneyline && !isFavorite && line.odds_american <= 180) {
    fair += 0.014;
    reasons.push("Playable underdog price");
  }

  if (isMoneyline && isFavorite && line.odds_american >= -145) {
    fair += 0.01;
    reasons.push("Favorite price not overly expensive");
  }

  if (!isMoneyline && Math.abs(spreadValue) <= 1.5) {
    fair += 0.006;
    reasons.push("Standard baseball runline");
  }

  if (useV7) {
    if (isMoneyline) {
      fair += 0.003;
      reasons.push("Moneyline-specific model profile");
    } else {
      fair -= 0.006;
      confidenceCap = Math.min(confidenceCap, 0.74);
      appliedCaps.push("runline variance");
      reasons.push("Runline-specific variance adjustment");
    }
  }

  if (marketCompleteness > 1) {
    fair += 0.004;
    reasons.push("Multiple complete markets available for game");
  }

  if (context) {
    if ((context.winPctDiff7 ?? 0) >= 0.15) {
      fair += 0.006;
      reasons.push("Recent win-form edge");
    } else if ((context.winPctDiff7 ?? 0) <= -0.15) {
      fair -= 0.004;
      reasons.push("Recent win-form concern");
    }

    if ((context.runDiffPerGameDiff14 ?? 0) >= 1) {
      fair += 0.008;
      reasons.push("Two-week run-differential edge");
    } else if ((context.runDiffPerGameDiff14 ?? 0) <= -1) {
      fair -= 0.008;
      reasons.push("Two-week run-differential concern");
    }

    if ((context.runsForPerGameDiff7 ?? 0) >= 1) {
      fair += 0.006;
      reasons.push("Recent offense edge");
    } else if ((context.runsForPerGameDiff7 ?? 0) <= -1) {
      fair -= 0.006;
      reasons.push("Recent offense concern");
    }

    if ((context.runsForPerGameDiff14 ?? 0) >= 0.75) {
      fair += 0.003;
      reasons.push("Two-week offense edge");
    } else if ((context.runsForPerGameDiff14 ?? 0) <= -0.75) {
      fair -= 0.003;
      reasons.push("Two-week offense concern");
    }

    if ((context.runsAgainstPerGameDiff7 ?? 0) <= -1) {
      fair += 0.004;
      reasons.push("Recent run-prevention edge");
    } else if ((context.runsAgainstPerGameDiff7 ?? 0) >= 1) {
      fair -= 0.004;
      reasons.push("Recent run-prevention concern");
    }

    if ((context.runsAgainstPerGameDiff14 ?? 0) <= -0.75) {
      fair += 0.003;
      reasons.push("Two-week run-prevention edge");
    } else if ((context.runsAgainstPerGameDiff14 ?? 0) >= 0.75) {
      fair -= 0.003;
      reasons.push("Two-week run-prevention concern");
    }

    if ((context.hitterOpsVsPitchHandDiff ?? 0) >= 0.05) {
      fair += 0.004;
      reasons.push("Hitter split OPS edge vs pitcher hand");
    } else if ((context.hitterOpsVsPitchHandDiff ?? 0) <= -0.05) {
      fair -= 0.004;
      reasons.push("Hitter split OPS concern vs pitcher hand");
    }

    if (useV7) {
      if ((context.hitterOpsVsPitchHandDiff ?? 0) >= 0.08) {
        fair += 0.006;
        reasons.push("Strong lineup OPS matchup edge vs pitcher hand");
      } else if ((context.hitterOpsVsPitchHandDiff ?? 0) <= -0.08) {
        fair -= 0.006;
        reasons.push("Strong lineup OPS matchup concern vs pitcher hand");
      }

      if ((context.hitterSlgVsPitchHandDiff ?? 0) >= 0.06) {
        fair += 0.004;
        reasons.push("Power split edge vs pitcher hand");
      } else if ((context.hitterSlgVsPitchHandDiff ?? 0) <= -0.06) {
        fair -= 0.004;
        reasons.push("Power split concern vs pitcher hand");
      }
    }

    if ((context.hitterObpVsPitchHandDiff ?? 0) >= 0.025) {
      fair += 0.002;
      reasons.push("Hitter split OBP edge vs pitcher hand");
    } else if ((context.hitterObpVsPitchHandDiff ?? 0) <= -0.025) {
      fair -= 0.002;
      reasons.push("Hitter split OBP concern vs pitcher hand");
    }

    if ((context.oppositeHandBattersDiff ?? 0) >= 2) {
      fair += 0.001;
      reasons.push("Platoon-count edge");
    } else if ((context.oppositeHandBattersDiff ?? 0) <= -2) {
      fair -= 0.001;
      reasons.push("Platoon-count concern");
    }

    if (context.selectedLineupConfirmed && context.opponentLineupConfirmed) {
      if ((context.lineupAvgDiff ?? 0) >= 0.015) {
        fair += 0.002;
        reasons.push("Confirmed lineup batting-average edge");
      } else if ((context.lineupAvgDiff ?? 0) <= -0.015) {
        fair -= 0.002;
        reasons.push("Confirmed lineup batting-average concern");
      }

      if ((context.lineupHomeRunsDiff ?? 0) >= 20) {
        fair += 0.002;
        reasons.push("Confirmed lineup power edge");
      } else if ((context.lineupHomeRunsDiff ?? 0) <= -20) {
        fair -= 0.002;
        reasons.push("Confirmed lineup power concern");
      }

      if (useV7) {
        if ((context.lineupHomeRunsDiff ?? 0) >= 30) {
          fair += 0.003;
          reasons.push("Strong confirmed lineup power edge");
        } else if ((context.lineupHomeRunsDiff ?? 0) <= -30) {
          fair -= 0.003;
          reasons.push("Strong confirmed lineup power concern");
        }

        if ((context.lineupRbiDiff ?? 0) >= 45) {
          fair += 0.002;
          reasons.push("Confirmed run-production lineup edge");
        } else if ((context.lineupRbiDiff ?? 0) <= -45) {
          fair -= 0.002;
          reasons.push("Confirmed run-production lineup concern");
        }
      }
    }

    if ((context.venueWinPctDiff ?? 0) >= 0.15) {
      fair += 0.004;
      reasons.push("Home/road split edge");
    } else if ((context.venueWinPctDiff ?? 0) <= -0.15) {
      fair -= 0.004;
      reasons.push("Home/road split concern");
    }

    if ((context.venueRunDiffPerGameDiff ?? 0) >= 1) {
      fair += 0.004;
      reasons.push("Venue run-differential edge");
    } else if ((context.venueRunDiffPerGameDiff ?? 0) <= -1) {
      fair -= 0.004;
      reasons.push("Venue run-differential concern");
    }

    if ((context.restDaysDiff ?? 0) >= 1) {
      fair += 0.003;
      reasons.push("Rest advantage");
    } else if ((context.restDaysDiff ?? 0) <= -1) {
      fair -= 0.003;
      reasons.push("Rest disadvantage");
    }

    if (context.selectedVenueChanged && !context.opponentVenueChanged) {
      fair -= 0.002;
      reasons.push("Travel/venue change disadvantage");
    }

    if ((context.starterEraDiff ?? 0) <= -0.75) {
      fair += 0.006;
      reasons.push("Starting pitcher ERA edge");
    } else if ((context.starterEraDiff ?? 0) >= 0.75) {
      fair -= 0.006;
      reasons.push("Starting pitcher ERA concern");
    }

    if ((context.starterAdjustedEraDiff ?? 0) <= -0.75) {
      fair += 0.004;
      reasons.push("Adjusted starting pitcher ERA edge");
    } else if ((context.starterAdjustedEraDiff ?? 0) >= 0.75) {
      fair -= 0.004;
      reasons.push("Adjusted starting pitcher ERA concern");
    }

    if ((context.starterWhipDiff ?? 0) <= -0.15) {
      fair += 0.004;
      reasons.push("Starting pitcher traffic edge");
    } else if ((context.starterWhipDiff ?? 0) >= 0.15) {
      fair -= 0.004;
      reasons.push("Starting pitcher traffic concern");
    }

    if ((context.starterHomeRunsPer9Diff ?? 0) <= -0.3) {
      fair += 0.002;
      reasons.push("Starting pitcher home-run suppression edge");
    } else if ((context.starterHomeRunsPer9Diff ?? 0) >= 0.3) {
      fair -= 0.002;
      reasons.push("Starting pitcher home-run concern");
    }

    if ((context.starterStrikeoutsPer9Diff ?? 0) >= 1) {
      fair += 0.004;
      reasons.push("Starting pitcher strikeout edge");
    } else if ((context.starterStrikeoutsPer9Diff ?? 0) <= -1) {
      fair -= 0.004;
      reasons.push("Starting pitcher strikeout concern");
    }

    if ((context.starterWalksPer9Diff ?? 0) <= -0.5) {
      fair += 0.002;
      reasons.push("Starting pitcher walk-rate edge");
    } else if ((context.starterWalksPer9Diff ?? 0) >= 0.5) {
      fair -= 0.002;
      reasons.push("Starting pitcher walk-rate concern");
    }

    if ((context.starterKbbDiff ?? 0) >= 1) {
      fair += 0.005;
      reasons.push("Starting pitcher command edge");
    } else if ((context.starterKbbDiff ?? 0) <= -1) {
      fair -= 0.005;
      reasons.push("Starting pitcher command concern");
    }

    if (useV7) {
      if ((context.starterVenueEraDiff ?? 0) <= -1.25) {
        fair += 0.003;
        reasons.push("Starting pitcher venue ERA edge");
      } else if ((context.starterVenueEraDiff ?? 0) >= 1.25) {
        fair -= 0.003;
        reasons.push("Starting pitcher venue ERA concern");
      }

      if ((context.starterVenueWhipDiff ?? 0) <= -0.2) {
        fair += 0.002;
        reasons.push("Starting pitcher venue traffic edge");
      } else if ((context.starterVenueWhipDiff ?? 0) >= 0.2) {
        fair -= 0.002;
        reasons.push("Starting pitcher venue traffic concern");
      }

      if ((context.starterVenueHomeRunsPer9Diff ?? 0) <= -0.45) {
        fair += 0.002;
        reasons.push("Starting pitcher venue home-run suppression edge");
      } else if ((context.starterVenueHomeRunsPer9Diff ?? 0) >= 0.45) {
        fair -= 0.002;
        reasons.push("Starting pitcher venue home-run concern");
      }

      if ((context.starterVenueStrikeoutsPer9Diff ?? 0) >= 1.25) {
        fair += 0.002;
        reasons.push("Starting pitcher venue strikeout edge");
      } else if ((context.starterVenueStrikeoutsPer9Diff ?? 0) <= -1.25) {
        fair -= 0.002;
        reasons.push("Starting pitcher venue strikeout concern");
      }

      if ((context.starterVenueWalksPer9Diff ?? 0) <= -0.75) {
        fair += 0.0015;
        reasons.push("Starting pitcher venue walk-rate edge");
      } else if ((context.starterVenueWalksPer9Diff ?? 0) >= 0.75) {
        fair -= 0.0015;
        reasons.push("Starting pitcher venue walk-rate concern");
      }

      if ((context.starterVenueKbbDiff ?? 0) >= 1.25) {
        fair += 0.002;
        reasons.push("Starting pitcher venue command edge");
      } else if ((context.starterVenueKbbDiff ?? 0) <= -1.25) {
        fair -= 0.002;
        reasons.push("Starting pitcher venue command concern");
      }
    }

    const dominantStarterEdgeSignals = [
      (context.starterEraDiff ?? 0) <= -2,
      (context.starterWhipDiff ?? 0) <= -0.4,
      (context.starterHomeRunsPer9Diff ?? 0) <= -0.4,
      (context.starterStrikeoutsPer9Diff ?? 0) >= 3,
      (context.starterWalksPer9Diff ?? 0) <= -1,
      (context.starterKbbDiff ?? 0) >= 2.5
    ].filter(Boolean).length;
    const dominantStarterConcernSignals = [
      (context.starterEraDiff ?? 0) >= 2,
      (context.starterWhipDiff ?? 0) >= 0.4,
      (context.starterHomeRunsPer9Diff ?? 0) >= 0.4,
      (context.starterStrikeoutsPer9Diff ?? 0) <= -3,
      (context.starterWalksPer9Diff ?? 0) >= 1,
      (context.starterKbbDiff ?? 0) <= -2.5
    ].filter(Boolean).length;
    if (dominantStarterEdgeSignals >= 4) {
      fair += 0.04;
      reasons.push("Dominant starting pitcher mismatch edge");
    } else if (dominantStarterConcernSignals >= 4) {
      fair -= 0.04;
      reasons.push("Dominant starting pitcher mismatch concern");
    }

    if (useV7 && !context.probablePitcherKnown) {
      fair -= 0.015;
      confidenceCap = Math.min(confidenceCap, 0.66);
      appliedCaps.push("unconfirmed probable pitchers");
      reasons.push("Probable pitcher uncertainty cap");
    }

    if ((context.starterRecentEraDiff ?? 0) <= -0.75) {
      fair += 0.004;
      reasons.push("Recent starting pitcher ERA edge");
    } else if ((context.starterRecentEraDiff ?? 0) >= 0.75) {
      fair -= 0.004;
      reasons.push("Recent starting pitcher ERA concern");
    }

    if ((context.starterRecentKbbDiff ?? 0) >= 1) {
      fair += 0.004;
      reasons.push("Recent starting pitcher command edge");
    } else if ((context.starterRecentKbbDiff ?? 0) <= -1) {
      fair -= 0.004;
      reasons.push("Recent starting pitcher command concern");
    }

    if ((context.starterRecentPitchesDiff ?? 0) <= -35) {
      fair += 0.002;
      reasons.push("Recent starter workload edge");
    } else if ((context.starterRecentPitchesDiff ?? 0) >= 35) {
      fair -= 0.002;
      reasons.push("Recent starter workload concern");
    }

    if (useV7) {
      if ((context.starterFip30Diff ?? 0) <= -0.45) {
        fair += 0.006;
        reasons.push("30-day starter swFIP edge");
      } else if ((context.starterFip30Diff ?? 0) >= 0.45) {
        fair -= 0.006;
        reasons.push("30-day starter swFIP concern");
      }

      if ((context.starterXfipLike30Diff ?? 0) <= -0.35) {
        fair += 0.004;
        reasons.push("30-day starter swxFIP edge");
      } else if ((context.starterXfipLike30Diff ?? 0) >= 0.35) {
        fair -= 0.004;
        reasons.push("30-day starter swxFIP concern");
      }

      if ((context.starterSwSiera30Diff ?? 0) <= -0.35) {
        fair += 0.004;
        reasons.push("30-day starter swSIERA edge");
      } else if ((context.starterSwSiera30Diff ?? 0) >= 0.35) {
        fair -= 0.004;
        reasons.push("30-day starter swSIERA concern");
      }

      if ((context.starterKMinusBbPct30Diff ?? 0) >= 0.04) {
        fair += 0.004;
        reasons.push("30-day starter K-BB edge");
      } else if ((context.starterKMinusBbPct30Diff ?? 0) <= -0.04) {
        fair -= 0.004;
        reasons.push("30-day starter K-BB concern");
      }
    }

    if ((context.bullpenPitchesLast3Diff ?? 0) <= -45) {
      fair += 0.001;
      reasons.push("Bullpen freshness edge");
    } else if ((context.bullpenPitchesLast3Diff ?? 0) >= 45) {
      fair -= 0.001;
      reasons.push("Bullpen workload concern");
    }

    if ((context.bullpenEraLast3Diff ?? 0) <= -1) {
      fair += 0.001;
      reasons.push("Recent bullpen ERA edge");
    } else if ((context.bullpenEraLast3Diff ?? 0) >= 1) {
      fair -= 0.001;
      reasons.push("Recent bullpen ERA concern");
    }

    if ((context.bullpenPitchesLast1Diff ?? 0) <= -25) {
      fair += 0.002;
      reasons.push("Yesterday bullpen workload edge");
    } else if ((context.bullpenPitchesLast1Diff ?? 0) >= 25) {
      fair -= 0.002;
      reasons.push("Yesterday bullpen workload concern");
    }

    if ((context.bullpenWhipLast3Diff ?? 0) <= -0.2) {
      fair += 0.003;
      reasons.push("Recent bullpen traffic edge");
    } else if ((context.bullpenWhipLast3Diff ?? 0) >= 0.2) {
      fair -= 0.003;
      reasons.push("Recent bullpen traffic concern");
    }

    if (useV7) {
      if ((context.bullpenFip30Diff ?? 0) <= -0.45) {
        fair += 0.004;
        reasons.push("30-day bullpen swFIP edge");
      } else if ((context.bullpenFip30Diff ?? 0) >= 0.45) {
        fair -= 0.004;
        reasons.push("30-day bullpen swFIP concern");
      }

      if ((context.bullpenXfipLike30Diff ?? 0) <= -0.35) {
        fair += 0.003;
        reasons.push("30-day bullpen swxFIP edge");
      } else if ((context.bullpenXfipLike30Diff ?? 0) >= 0.35) {
        fair -= 0.003;
        reasons.push("30-day bullpen swxFIP concern");
      }

      if ((context.bullpenSwSiera30Diff ?? 0) <= -0.35) {
        fair += 0.003;
        reasons.push("30-day bullpen swSIERA edge");
      } else if ((context.bullpenSwSiera30Diff ?? 0) >= 0.35) {
        fair -= 0.003;
        reasons.push("30-day bullpen swSIERA concern");
      }

    }

    if ((context.activeIlPitchersDiff ?? 0) <= -2) {
      fair += 0.002;
      reasons.push("Pitching injury availability edge");
    } else if ((context.activeIlPitchersDiff ?? 0) >= 2) {
      fair -= 0.002;
      reasons.push("Pitching injury availability concern");
    }

    if ((context.lineSnapshotCount ?? 0) >= 2) {
      if ((context.lineMovementImplied ?? 0) >= 0.02) {
        fair += 0.001;
        reasons.push("Market movement toward pick");
      } else if ((context.lineMovementImplied ?? 0) <= -0.02) {
        fair -= 0.003;
        reasons.push("Market movement against pick");
      }
    }

    if (useV7 && (context.lineSnapshotCount ?? 0) >= 2) {
      const strongContextEdge = dominantStarterEdgeSignals >= 3
        || (context.hitterOpsVsPitchHandDiff ?? 0) >= 0.08
        || (context.runDiffPerGameDiff14 ?? 0) >= 1.25;
      if ((context.lineMovementImplied ?? 0) <= -0.025 && !strongContextEdge) {
        fair -= 0.01;
        confidenceCap = Math.min(confidenceCap, 0.66);
        appliedCaps.push("market moving against pick");
        reasons.push("Market sanity cap for adverse line movement");
      } else if ((context.lineMovementImplied ?? 0) <= -0.025) {
        fair -= 0.004;
        reasons.push("Adverse market movement partly offset by model context");
      } else if ((context.lineMovementImplied ?? 0) >= 0.025) {
        fair += 0.001;
        reasons.push("Market confirmation edge");
      }
    }
  }

  fair = clamp(fair, 0.02, 0.92);
  const edge = fair - implied;
  const uncalibratedConfidence = clamp(fair + Math.max(edge, 0) * 2, 0.1, 0.9);
  const calibrationBucket = confidenceBucket(uncalibratedConfidence);
  const calibrationAdjustment = useV7
    ? options.confidenceCalibration?.get(calibrationBucket) ?? defaultConfidenceCalibration.get(calibrationBucket) ?? 0
    : 0;
  const confidence = clamp(uncalibratedConfidence + calibrationAdjustment, 0.1, confidenceCap);
  const score = edge * 100 + confidence * 10;

  return {
    ...line,
    score,
    confidence,
    impliedProbability: implied,
    fairProbability: fair,
    edge,
    features: {
      impliedProbability: implied,
      fairProbability: fair,
      edge,
      isHome,
      isFavorite,
      isMoneyline,
      spread: spreadValue,
      marketCompleteness,
      modelVersion: options.modelVersion,
      modelProfile: useV7 ? marketModelProfile : "legacy-v6",
      confidenceBucket: calibrationBucket,
      confidenceCalibrationAdjustment: calibrationAdjustment,
      uncalibratedConfidence,
      confidenceCap,
      appliedConfidenceCaps: appliedCaps.join(", ") || null,
      decimalOdds: americanToDecimal(line.odds_american),
      winPctDiff7: context?.winPctDiff7 ?? null,
      runDiffPerGameDiff7: context?.runDiffPerGameDiff7 ?? null,
      winPctDiff14: context?.winPctDiff14 ?? null,
      runDiffPerGameDiff14: context?.runDiffPerGameDiff14 ?? null,
      selectedRunsForPerGame7: context?.selectedRunsForPerGame7 ?? null,
      opponentRunsForPerGame7: context?.opponentRunsForPerGame7 ?? null,
      runsForPerGameDiff7: context?.runsForPerGameDiff7 ?? null,
      selectedRunsForPerGame14: context?.selectedRunsForPerGame14 ?? null,
      opponentRunsForPerGame14: context?.opponentRunsForPerGame14 ?? null,
      runsForPerGameDiff14: context?.runsForPerGameDiff14 ?? null,
      selectedRunsAgainstPerGame7: context?.selectedRunsAgainstPerGame7 ?? null,
      opponentRunsAgainstPerGame7: context?.opponentRunsAgainstPerGame7 ?? null,
      runsAgainstPerGameDiff7: context?.runsAgainstPerGameDiff7 ?? null,
      selectedRunsAgainstPerGame14: context?.selectedRunsAgainstPerGame14 ?? null,
      opponentRunsAgainstPerGame14: context?.opponentRunsAgainstPerGame14 ?? null,
      runsAgainstPerGameDiff14: context?.runsAgainstPerGameDiff14 ?? null,
      selectedHitterOpsVsPitchHand: context?.selectedHitterOpsVsPitchHand ?? null,
      opponentHitterOpsVsPitchHand: context?.opponentHitterOpsVsPitchHand ?? null,
      hitterOpsVsPitchHandDiff: context?.hitterOpsVsPitchHandDiff ?? null,
      selectedHitterObpVsPitchHand: context?.selectedHitterObpVsPitchHand ?? null,
      opponentHitterObpVsPitchHand: context?.opponentHitterObpVsPitchHand ?? null,
      hitterObpVsPitchHandDiff: context?.hitterObpVsPitchHandDiff ?? null,
      selectedHitterSlgVsPitchHand: context?.selectedHitterSlgVsPitchHand ?? null,
      opponentHitterSlgVsPitchHand: context?.opponentHitterSlgVsPitchHand ?? null,
      hitterSlgVsPitchHandDiff: context?.hitterSlgVsPitchHandDiff ?? null,
      selectedOppositeHandBatters: context?.selectedOppositeHandBatters ?? null,
      opponentOppositeHandBatters: context?.opponentOppositeHandBatters ?? null,
      oppositeHandBattersDiff: context?.oppositeHandBattersDiff ?? null,
      selectedLineupConfirmed: context?.selectedLineupConfirmed ?? null,
      opponentLineupConfirmed: context?.opponentLineupConfirmed ?? null,
      selectedLineupAvg: context?.selectedLineupAvg ?? null,
      opponentLineupAvg: context?.opponentLineupAvg ?? null,
      lineupAvgDiff: context?.lineupAvgDiff ?? null,
      selectedLineupHomeRuns: context?.selectedLineupHomeRuns ?? null,
      opponentLineupHomeRuns: context?.opponentLineupHomeRuns ?? null,
      lineupHomeRunsDiff: context?.lineupHomeRunsDiff ?? null,
      selectedLineupRbi: context?.selectedLineupRbi ?? null,
      opponentLineupRbi: context?.opponentLineupRbi ?? null,
      lineupRbiDiff: context?.lineupRbiDiff ?? null,
      selectedVenueWinPct: context?.selectedVenueWinPct ?? null,
      opponentVenueWinPct: context?.opponentVenueWinPct ?? null,
      venueWinPctDiff: context?.venueWinPctDiff ?? null,
      selectedVenueRunDiffPerGame: context?.selectedVenueRunDiffPerGame ?? null,
      opponentVenueRunDiffPerGame: context?.opponentVenueRunDiffPerGame ?? null,
      venueRunDiffPerGameDiff: context?.venueRunDiffPerGameDiff ?? null,
      selectedRestDays: context?.selectedRestDays ?? null,
      opponentRestDays: context?.opponentRestDays ?? null,
      restDaysDiff: context?.restDaysDiff ?? null,
      selectedVenueChanged: context?.selectedVenueChanged ?? null,
      opponentVenueChanged: context?.opponentVenueChanged ?? null,
      probablePitcherKnown: context?.probablePitcherKnown ?? false,
      bullpenDataKnown: context?.bullpenDataKnown ?? false,
      injuryDataKnown: context?.injuryDataKnown ?? false,
      selectedStarterEra: context?.selectedStarterEra ?? null,
      opponentStarterEra: context?.opponentStarterEra ?? null,
      starterEraDiff: context?.starterEraDiff ?? null,
      selectedStarterAdjustedEra: context?.selectedStarterAdjustedEra ?? null,
      opponentStarterAdjustedEra: context?.opponentStarterAdjustedEra ?? null,
      starterAdjustedEraDiff: context?.starterAdjustedEraDiff ?? null,
      selectedStarterWhip: context?.selectedStarterWhip ?? null,
      opponentStarterWhip: context?.opponentStarterWhip ?? null,
      starterWhipDiff: context?.starterWhipDiff ?? null,
      selectedStarterHomeRunsPer9: context?.selectedStarterHomeRunsPer9 ?? null,
      opponentStarterHomeRunsPer9: context?.opponentStarterHomeRunsPer9 ?? null,
      starterHomeRunsPer9Diff: context?.starterHomeRunsPer9Diff ?? null,
      selectedStarterStrikeoutsPer9: context?.selectedStarterStrikeoutsPer9 ?? null,
      opponentStarterStrikeoutsPer9: context?.opponentStarterStrikeoutsPer9 ?? null,
      starterStrikeoutsPer9Diff: context?.starterStrikeoutsPer9Diff ?? null,
      selectedStarterWalksPer9: context?.selectedStarterWalksPer9 ?? null,
      opponentStarterWalksPer9: context?.opponentStarterWalksPer9 ?? null,
      starterWalksPer9Diff: context?.starterWalksPer9Diff ?? null,
      selectedStarterKbb: context?.selectedStarterKbb ?? null,
      opponentStarterKbb: context?.opponentStarterKbb ?? null,
      starterKbbDiff: context?.starterKbbDiff ?? null,
      selectedStarterVenueEra: context?.selectedStarterVenueEra ?? null,
      opponentStarterVenueEra: context?.opponentStarterVenueEra ?? null,
      starterVenueEraDiff: context?.starterVenueEraDiff ?? null,
      selectedStarterVenueWhip: context?.selectedStarterVenueWhip ?? null,
      opponentStarterVenueWhip: context?.opponentStarterVenueWhip ?? null,
      starterVenueWhipDiff: context?.starterVenueWhipDiff ?? null,
      selectedStarterVenueHomeRunsPer9: context?.selectedStarterVenueHomeRunsPer9 ?? null,
      opponentStarterVenueHomeRunsPer9: context?.opponentStarterVenueHomeRunsPer9 ?? null,
      starterVenueHomeRunsPer9Diff: context?.starterVenueHomeRunsPer9Diff ?? null,
      selectedStarterVenueStrikeoutsPer9: context?.selectedStarterVenueStrikeoutsPer9 ?? null,
      opponentStarterVenueStrikeoutsPer9: context?.opponentStarterVenueStrikeoutsPer9 ?? null,
      starterVenueStrikeoutsPer9Diff: context?.starterVenueStrikeoutsPer9Diff ?? null,
      selectedStarterVenueWalksPer9: context?.selectedStarterVenueWalksPer9 ?? null,
      opponentStarterVenueWalksPer9: context?.opponentStarterVenueWalksPer9 ?? null,
      starterVenueWalksPer9Diff: context?.starterVenueWalksPer9Diff ?? null,
      selectedStarterVenueKbb: context?.selectedStarterVenueKbb ?? null,
      opponentStarterVenueKbb: context?.opponentStarterVenueKbb ?? null,
      starterVenueKbbDiff: context?.starterVenueKbbDiff ?? null,
      selectedStarterRecentEra: context?.selectedStarterRecentEra ?? null,
      opponentStarterRecentEra: context?.opponentStarterRecentEra ?? null,
      starterRecentEraDiff: context?.starterRecentEraDiff ?? null,
      selectedStarterRecentKbb: context?.selectedStarterRecentKbb ?? null,
      opponentStarterRecentKbb: context?.opponentStarterRecentKbb ?? null,
      starterRecentKbbDiff: context?.starterRecentKbbDiff ?? null,
      selectedStarterRecentPitches: context?.selectedStarterRecentPitches ?? null,
      opponentStarterRecentPitches: context?.opponentStarterRecentPitches ?? null,
      starterRecentPitchesDiff: context?.starterRecentPitchesDiff ?? null,
      selectedStarterFip30: context?.selectedStarterFip30 ?? null,
      opponentStarterFip30: context?.opponentStarterFip30 ?? null,
      starterFip30Diff: context?.starterFip30Diff ?? null,
      selectedStarterSwFip30: context?.selectedStarterFip30 ?? null,
      opponentStarterSwFip30: context?.opponentStarterFip30 ?? null,
      starterSwFip30Diff: context?.starterFip30Diff ?? null,
      selectedStarterXfipLike30: context?.selectedStarterXfipLike30 ?? null,
      opponentStarterXfipLike30: context?.opponentStarterXfipLike30 ?? null,
      starterXfipLike30Diff: context?.starterXfipLike30Diff ?? null,
      selectedStarterSwxFip30: context?.selectedStarterXfipLike30 ?? null,
      opponentStarterSwxFip30: context?.opponentStarterXfipLike30 ?? null,
      starterSwxFip30Diff: context?.starterXfipLike30Diff ?? null,
      selectedStarterKMinusBbPct30: context?.selectedStarterKMinusBbPct30 ?? null,
      opponentStarterKMinusBbPct30: context?.opponentStarterKMinusBbPct30 ?? null,
      starterKMinusBbPct30Diff: context?.starterKMinusBbPct30Diff ?? null,
      selectedStarterSwSiera30: context?.selectedStarterSwSiera30 ?? null,
      opponentStarterSwSiera30: context?.opponentStarterSwSiera30 ?? null,
      starterSwSiera30Diff: context?.starterSwSiera30Diff ?? null,
      selectedBullpenPitchesLast3: context?.selectedBullpenPitchesLast3 ?? null,
      opponentBullpenPitchesLast3: context?.opponentBullpenPitchesLast3 ?? null,
      bullpenPitchesLast3Diff: context?.bullpenPitchesLast3Diff ?? null,
      selectedBullpenPitchesLast1: context?.selectedBullpenPitchesLast1 ?? null,
      opponentBullpenPitchesLast1: context?.opponentBullpenPitchesLast1 ?? null,
      bullpenPitchesLast1Diff: context?.bullpenPitchesLast1Diff ?? null,
      selectedBullpenEraLast3: context?.selectedBullpenEraLast3 ?? null,
      opponentBullpenEraLast3: context?.opponentBullpenEraLast3 ?? null,
      bullpenEraLast3Diff: context?.bullpenEraLast3Diff ?? null,
      selectedBullpenWhipLast3: context?.selectedBullpenWhipLast3 ?? null,
      opponentBullpenWhipLast3: context?.opponentBullpenWhipLast3 ?? null,
      bullpenWhipLast3Diff: context?.bullpenWhipLast3Diff ?? null,
      selectedBullpenKbbLast3: context?.selectedBullpenKbbLast3 ?? null,
      opponentBullpenKbbLast3: context?.opponentBullpenKbbLast3 ?? null,
      bullpenKbbLast3Diff: context?.bullpenKbbLast3Diff ?? null,
      selectedBullpenFip30: context?.selectedBullpenFip30 ?? null,
      opponentBullpenFip30: context?.opponentBullpenFip30 ?? null,
      bullpenFip30Diff: context?.bullpenFip30Diff ?? null,
      selectedBullpenSwFip30: context?.selectedBullpenFip30 ?? null,
      opponentBullpenSwFip30: context?.opponentBullpenFip30 ?? null,
      bullpenSwFip30Diff: context?.bullpenFip30Diff ?? null,
      selectedBullpenXfipLike30: context?.selectedBullpenXfipLike30 ?? null,
      opponentBullpenXfipLike30: context?.opponentBullpenXfipLike30 ?? null,
      bullpenXfipLike30Diff: context?.bullpenXfipLike30Diff ?? null,
      selectedBullpenSwxFip30: context?.selectedBullpenXfipLike30 ?? null,
      opponentBullpenSwxFip30: context?.opponentBullpenXfipLike30 ?? null,
      bullpenSwxFip30Diff: context?.bullpenXfipLike30Diff ?? null,
      selectedBullpenKMinusBbPct30: context?.selectedBullpenKMinusBbPct30 ?? null,
      opponentBullpenKMinusBbPct30: context?.opponentBullpenKMinusBbPct30 ?? null,
      bullpenKMinusBbPct30Diff: context?.bullpenKMinusBbPct30Diff ?? null,
      selectedBullpenSwSiera30: context?.selectedBullpenSwSiera30 ?? null,
      opponentBullpenSwSiera30: context?.opponentBullpenSwSiera30 ?? null,
      bullpenSwSiera30Diff: context?.bullpenSwSiera30Diff ?? null,
      selectedActiveIlPlayers: context?.selectedActiveIlPlayers ?? null,
      opponentActiveIlPlayers: context?.opponentActiveIlPlayers ?? null,
      activeIlPlayersDiff: context?.activeIlPlayersDiff ?? null,
      selectedActiveIlPitchers: context?.selectedActiveIlPitchers ?? null,
      opponentActiveIlPitchers: context?.opponentActiveIlPitchers ?? null,
      activeIlPitchersDiff: context?.activeIlPitchersDiff ?? null,
      openingOddsAmerican: context?.openingOddsAmerican ?? null,
      previousOddsAmerican: context?.previousOddsAmerican ?? null,
      lineMovementAmerican: context?.lineMovementAmerican ?? null,
      lineMovementImplied: context?.lineMovementImplied ?? null,
      openingSpread: context?.openingSpread ?? null,
      previousSpread: context?.previousSpread ?? null,
      lineMovementSpread: context?.lineMovementSpread ?? null,
      lineSnapshotCount: context?.lineSnapshotCount ?? null
    },
    reasons
  };
};

const buildMlbContexts = async (client: pg.PoolClient, lines: CandidateLine[]) => {
  const mlbLines = lines.filter((line) => line.sport === "MLB");
  if (!mlbLines.length) {
    return new Map<string, MlbHeuristicContext>();
  }

  const dates = mlbLines.map((line) => dateOnly(line.starts_at)).sort();
  const start = new Date(`${dates[0]}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - 21);
  const end = dates[dates.length - 1];
  const teams = [...new Set(mlbLines.flatMap((line) => [line.away_team, line.home_team]))];

  const results = await client.query<{
    starts_on: string;
    away_team: string;
    home_team: string;
    away_score: number;
    home_score: number;
  }>(
    `
      SELECT starts_on::text, away_team, home_team, away_score, home_score
      FROM game_result
      WHERE sport = 'MLB'
        AND source = 'mlb-stats-api'
        AND starts_on BETWEEN $1::date AND $2::date
        AND (away_team = ANY($3::text[]) OR home_team = ANY($3::text[]))
      ORDER BY starts_on ASC, starts_at ASC NULLS LAST
    `,
    [dateOnly(start), end, teams]
  );

  const storedContexts = await client.query<MlbStoredContext & {
    starts_on: string;
    away_team: string;
    home_team: string;
  }>(
    `
      SELECT
        starts_on::text,
        starts_at,
        away_team_id,
        home_team_id,
        away_probable_pitcher_id,
        home_probable_pitcher_id,
        away_team,
        home_team,
        away_pitcher_stats,
        home_pitcher_stats,
        away_bullpen,
        home_bullpen,
        away_injuries,
        home_injuries,
        context
      FROM mlb_game_context
      WHERE starts_on BETWEEN $1::date AND $2::date
        AND (away_team = ANY($3::text[]) OR home_team = ANY($3::text[]))
    `,
    [dates[0], end, teams]
  );
  const rollingMetricDates = [...new Set(storedContexts.rows.map((context) => context.starts_on))];
  const rollingPitcherIds = [...new Set(storedContexts.rows.flatMap((context) => [
    context.away_probable_pitcher_id,
    context.home_probable_pitcher_id
  ]).filter((id): id is number => typeof id === "number"))];
  const rollingTeamIds = [...new Set(storedContexts.rows.flatMap((context) => [
    context.away_team_id,
    context.home_team_id
  ]).filter((id): id is number => typeof id === "number"))];
  const rollingPitchers = rollingMetricDates.length && rollingPitcherIds.length
    ? await client.query<RollingMetric & { as_of_date: string; player_id: number }>(
      `
        SELECT as_of_date::text, player_id, fip, xfip_like, sw_fip, sw_xfip, sw_siera, k_minus_bb_pct
        FROM mlb_pitcher_rolling_metric
        WHERE as_of_date = ANY($1::date[])
          AND player_id = ANY($2::int[])
          AND role = 'starter'
          AND window_days = 30
      `,
      [rollingMetricDates, rollingPitcherIds]
    )
    : { rows: [] };
  const rollingBullpens = rollingMetricDates.length && rollingTeamIds.length
    ? await client.query<RollingMetric & { as_of_date: string; team_id: number }>(
      `
        SELECT as_of_date::text, team_id, fip, xfip_like, sw_fip, sw_xfip, sw_siera, k_minus_bb_pct
        FROM mlb_team_bullpen_rolling_metric
        WHERE as_of_date = ANY($1::date[])
          AND team_id = ANY($2::int[])
          AND window_days = 30
      `,
      [rollingMetricDates, rollingTeamIds]
    )
    : { rows: [] };
  const rollingPitcherByDatePlayer = new Map(rollingPitchers.rows.map((row) => [`${row.as_of_date}:${row.player_id}`, row]));
  const rollingBullpenByDateTeam = new Map(rollingBullpens.rows.map((row) => [`${row.as_of_date}:${row.team_id}`, row]));
  const storedByExactGame = new Map<string, MlbStoredContext>();
  const storedByDateGame = new Map<string, Array<MlbStoredContext & { away_team: string; home_team: string }>>();
  for (const context of storedContexts.rows) {
    context.awayStarterRolling = context.away_probable_pitcher_id
      ? rollingPitcherByDatePlayer.get(`${context.starts_on}:${context.away_probable_pitcher_id}`) ?? null
      : null;
    context.homeStarterRolling = context.home_probable_pitcher_id
      ? rollingPitcherByDatePlayer.get(`${context.starts_on}:${context.home_probable_pitcher_id}`) ?? null
      : null;
    context.awayBullpenRolling = context.away_team_id
      ? rollingBullpenByDateTeam.get(`${context.starts_on}:${context.away_team_id}`) ?? null
      : null;
    context.homeBullpenRolling = context.home_team_id
      ? rollingBullpenByDateTeam.get(`${context.starts_on}:${context.home_team_id}`) ?? null
      : null;
    storedByExactGame.set(storedContextExactKey(context.starts_at, context.away_team, context.home_team), context);
    const dateKey = storedContextDateKey(context.starts_on, context.away_team, context.home_team);
    storedByDateGame.set(dateKey, [...(storedByDateGame.get(dateKey) ?? []), context]);
  }
  const marketMovements = await buildMarketMovements(client, mlbLines);

  const history = new Map<string, TeamGame[]>();
  for (const game of results.rows) {
    const awayHistory = history.get(game.away_team) ?? [];
    const homeHistory = history.get(game.home_team) ?? [];
    history.set(game.away_team, [...awayHistory, {
      startsOn: game.starts_on,
      team: game.away_team,
      opponent: game.home_team,
      homeTeam: game.home_team,
      isHome: false,
      runsFor: game.away_score,
      runsAgainst: game.home_score,
      won: game.away_score > game.home_score
    }]);
    history.set(game.home_team, [...homeHistory, {
      startsOn: game.starts_on,
      team: game.home_team,
      opponent: game.away_team,
      homeTeam: game.home_team,
      isHome: true,
      runsFor: game.home_score,
      runsAgainst: game.away_score,
      won: game.home_score > game.away_score
    }]);
  }

  const contexts = new Map<string, MlbHeuristicContext>();
  for (const line of mlbLines) {
    const startsOn = dateOnly(line.starts_at);
    const selected = line.selected_team;
    const opponent = selected === line.away_team ? line.home_team : line.away_team;
    const selectedGames = (history.get(selected) ?? []).filter((game) => game.startsOn < startsOn);
    const opponentGames = (history.get(opponent) ?? []).filter((game) => game.startsOn < startsOn);
    const selected7 = formForGames(selectedGames, 7);
    const opponent7 = formForGames(opponentGames, 7);
    const selected14 = formForGames(selectedGames, 14);
    const opponent14 = formForGames(opponentGames, 14);
    const selectedLast = selectedGames.at(-1);
    const opponentLast = opponentGames.at(-1);
    const selectedRestDays = selectedLast ? Math.max(0, daysBetween(selectedLast.startsOn, startsOn) - 1) : null;
    const opponentRestDays = opponentLast ? Math.max(0, daysBetween(opponentLast.startsOn, startsOn) - 1) : null;
    const selectedIsHome = selected === line.home_team;
    const opponentIsHome = opponent === line.home_team;
    const selectedVenue = formForGames(selectedGames.filter((game) => game.isHome === selectedIsHome), 20);
    const opponentVenue = formForGames(opponentGames.filter((game) => game.isHome === opponentIsHome), 20);
    const selectedSide = selected === line.away_team ? "away" : "home";
    const exactStored = storedByExactGame.get(storedContextExactKey(line.starts_at, line.away_team, line.home_team));
    const dateStored = storedByDateGame.get(storedContextDateKey(startsOn, line.away_team, line.home_team)) ?? [];
    const stored = exactStored
      ?? nearestStoredContext(line, dateStored)
      ?? (dateStored.length === 1 ? dateStored[0] : undefined);

    contexts.set(line.id, contextFromStored({
      winPctDiff7: diffOrNull(selected7?.winPct, opponent7?.winPct),
      runDiffPerGameDiff7: diffOrNull(selected7?.runDiffPerGame, opponent7?.runDiffPerGame),
      winPctDiff14: diffOrNull(selected14?.winPct, opponent14?.winPct),
      runDiffPerGameDiff14: diffOrNull(selected14?.runDiffPerGame, opponent14?.runDiffPerGame),
      selectedRunsForPerGame7: selected7?.runsForPerGame ?? null,
      opponentRunsForPerGame7: opponent7?.runsForPerGame ?? null,
      runsForPerGameDiff7: diffOrNull(selected7?.runsForPerGame, opponent7?.runsForPerGame),
      selectedRunsForPerGame14: selected14?.runsForPerGame ?? null,
      opponentRunsForPerGame14: opponent14?.runsForPerGame ?? null,
      runsForPerGameDiff14: diffOrNull(selected14?.runsForPerGame, opponent14?.runsForPerGame),
      selectedRunsAgainstPerGame7: selected7?.runsAgainstPerGame ?? null,
      opponentRunsAgainstPerGame7: opponent7?.runsAgainstPerGame ?? null,
      runsAgainstPerGameDiff7: diffOrNull(selected7?.runsAgainstPerGame, opponent7?.runsAgainstPerGame),
      selectedRunsAgainstPerGame14: selected14?.runsAgainstPerGame ?? null,
      opponentRunsAgainstPerGame14: opponent14?.runsAgainstPerGame ?? null,
      runsAgainstPerGameDiff14: diffOrNull(selected14?.runsAgainstPerGame, opponent14?.runsAgainstPerGame),
      selectedVenueWinPct: selectedVenue?.winPct ?? null,
      opponentVenueWinPct: opponentVenue?.winPct ?? null,
      venueWinPctDiff: diffOrNull(selectedVenue?.winPct, opponentVenue?.winPct),
      selectedVenueRunDiffPerGame: selectedVenue?.runDiffPerGame ?? null,
      opponentVenueRunDiffPerGame: opponentVenue?.runDiffPerGame ?? null,
      venueRunDiffPerGameDiff: diffOrNull(selectedVenue?.runDiffPerGame, opponentVenue?.runDiffPerGame),
      selectedRestDays,
      opponentRestDays,
      restDaysDiff: diffOrNull(selectedRestDays, opponentRestDays),
      selectedVenueChanged: selectedLast ? selectedLast.isHome !== selectedIsHome : null,
      opponentVenueChanged: opponentLast ? opponentLast.isHome !== opponentIsHome : null
    }, stored, selectedSide, marketMovements.get(line.id) ?? null));
  }

  return contexts;
};

export const buildNhlContexts = async (client: pg.PoolClient, lines: CandidateLine[]) => {
  const nhlLines = lines.filter((line) => line.sport === "NHL");
  if (!nhlLines.length) return new Map<string, NhlHeuristicContext>();

  const dates = nhlLines.map((line) => dateOnly(line.starts_at)).sort();
  const historyStart = new Date(`${dates[0]}T00:00:00Z`);
  historyStart.setUTCDate(historyStart.getUTCDate() - 45);
  const teams = [...new Set(nhlLines.flatMap((line) => [line.away_team, line.home_team]))];
  const results = await client.query<{
    starts_on: string;
    away_team: string;
    home_team: string;
    away_score: number;
    home_score: number;
  }>(
    `
      SELECT starts_on::text, away_team, home_team, away_score, home_score
      FROM game_result
      WHERE sport = 'NHL'
        AND starts_on BETWEEN $1::date AND $2::date
        AND (away_team = ANY($3::text[]) OR home_team = ANY($3::text[]))
      ORDER BY starts_on ASC, starts_at ASC NULLS LAST
    `,
    [dateOnly(historyStart), dates.at(-1), teams]
  );
  const [standings, movements] = await Promise.all([
    fetchNhlStandings(),
    buildMarketMovements(client, nhlLines, "NHL")
  ]);

  const history = new Map<string, NhlTeamGame[]>();
  for (const game of results.rows) {
    history.set(game.away_team, [...(history.get(game.away_team) ?? []), {
      startsOn: game.starts_on, team: game.away_team, isHome: false,
      goalsFor: game.away_score, goalsAgainst: game.home_score,
      won: game.away_score > game.home_score, earnedPoint: game.away_score > game.home_score
    }]);
    history.set(game.home_team, [...(history.get(game.home_team) ?? []), {
      startsOn: game.starts_on, team: game.home_team, isHome: true,
      goalsFor: game.home_score, goalsAgainst: game.away_score,
      won: game.home_score > game.away_score, earnedPoint: game.home_score > game.away_score
    }]);
  }

  const standingsByTeam = new Map(standings
    .filter((team) => team.teamName?.default)
    .map((team) => [normalizeTeamName(team.teamName!.default!), team]));
  const contexts = new Map<string, NhlHeuristicContext>();

  for (const line of nhlLines) {
    const startsOn = dateOnly(line.starts_at);
    const selectedTeam = line.selected_team;
    const opponentTeam = selectedTeam === line.away_team ? line.home_team : line.away_team;
    const selectedIsHome = selectedTeam === line.home_team;
    const selectedStanding = standingsByTeam.get(normalizeTeamName(selectedTeam));
    const opponentStanding = standingsByTeam.get(normalizeTeamName(opponentTeam));
    const selectedHistory = (history.get(selectedTeam) ?? []).filter((game) => game.startsOn < startsOn);
    const opponentHistory = (history.get(opponentTeam) ?? []).filter((game) => game.startsOn < startsOn);
    const selectedRecent = nhlFormForGames(selectedHistory, 10);
    const opponentRecent = nhlFormForGames(opponentHistory, 10);
    const selectedLast = selectedHistory.at(-1);
    const opponentLast = opponentHistory.at(-1);
    const selectedRestDays = selectedLast ? Math.max(0, daysBetween(selectedLast.startsOn, startsOn) - 1) : null;
    const opponentRestDays = opponentLast ? Math.max(0, daysBetween(opponentLast.startsOn, startsOn) - 1) : null;
    const selectedGamesPlayed = selectedStanding?.gamesPlayed ?? null;
    const opponentGamesPlayed = opponentStanding?.gamesPlayed ?? null;
    const selectedWinPct = selectedStanding?.winPctg ?? ratioOrNull(selectedStanding?.wins, selectedGamesPlayed);
    const opponentWinPct = opponentStanding?.winPctg ?? ratioOrNull(opponentStanding?.wins, opponentGamesPlayed);
    const selectedPointPct = selectedStanding?.pointPctg ?? pointsPct(selectedStanding?.points, selectedGamesPlayed);
    const opponentPointPct = opponentStanding?.pointPctg ?? pointsPct(opponentStanding?.points, opponentGamesPlayed);
    const selectedRegulationWinPct = selectedStanding?.regulationWinPctg ?? null;
    const opponentRegulationWinPct = opponentStanding?.regulationWinPctg ?? null;
    const selectedGoalsForPerGame = perGame(selectedStanding?.goalFor, selectedGamesPlayed);
    const opponentGoalsForPerGame = perGame(opponentStanding?.goalFor, opponentGamesPlayed);
    const selectedGoalsAgainstPerGame = perGame(selectedStanding?.goalAgainst, selectedGamesPlayed);
    const opponentGoalsAgainstPerGame = perGame(opponentStanding?.goalAgainst, opponentGamesPlayed);
    const selectedGoalDiffPerGame = perGame(selectedStanding?.goalDifferential, selectedGamesPlayed);
    const opponentGoalDiffPerGame = perGame(opponentStanding?.goalDifferential, opponentGamesPlayed);
    const selectedRecentGames = selectedStanding?.l10GamesPlayed ?? selectedRecent?.games ?? null;
    const opponentRecentGames = opponentStanding?.l10GamesPlayed ?? opponentRecent?.games ?? null;
    const selectedRecentPointPct = pointsPct(selectedStanding?.l10Points, selectedRecentGames) ?? selectedRecent?.pointPct ?? null;
    const opponentRecentPointPct = pointsPct(opponentStanding?.l10Points, opponentRecentGames) ?? opponentRecent?.pointPct ?? null;
    const selectedRecentGoalDiffPerGame = perGame(selectedStanding?.l10GoalDifferential, selectedRecentGames) ?? selectedRecent?.goalDiffPerGame ?? null;
    const opponentRecentGoalDiffPerGame = perGame(opponentStanding?.l10GoalDifferential, opponentRecentGames) ?? opponentRecent?.goalDiffPerGame ?? null;
    const selectedVenueGames = selectedIsHome ? selectedStanding?.homeGamesPlayed : selectedStanding?.roadGamesPlayed;
    const opponentVenueGames = selectedIsHome ? opponentStanding?.roadGamesPlayed : opponentStanding?.homeGamesPlayed;
    const selectedVenuePoints = selectedIsHome ? selectedStanding?.homePoints : selectedStanding?.roadPoints;
    const opponentVenuePoints = selectedIsHome ? opponentStanding?.roadPoints : opponentStanding?.homePoints;
    const selectedVenueGoalDiff = selectedIsHome ? selectedStanding?.homeGoalDifferential : selectedStanding?.roadGoalDifferential;
    const opponentVenueGoalDiff = selectedIsHome ? opponentStanding?.roadGoalDifferential : opponentStanding?.homeGoalDifferential;
    const selectedVenuePointPct = pointsPct(selectedVenuePoints, selectedVenueGames);
    const opponentVenuePointPct = pointsPct(opponentVenuePoints, opponentVenueGames);
    const selectedVenueGoalDiffPerGame = perGame(selectedVenueGoalDiff, selectedVenueGames);
    const opponentVenueGoalDiffPerGame = perGame(opponentVenueGoalDiff, opponentVenueGames);
    const movement = movements.get(line.id);
    const streakValue = (standing: NhlStandingsTeam | undefined) => {
      if (!standing?.streakCount || !standing.streakCode) return null;
      return standing.streakCode.toUpperCase().startsWith("W") ? standing.streakCount : -standing.streakCount;
    };
    const dataCompleteness = [
      selectedPointPct, opponentPointPct, selectedGoalDiffPerGame, opponentGoalDiffPerGame,
      selectedRecentPointPct, opponentRecentPointPct, selectedVenuePointPct, opponentVenuePointPct
    ].filter((value) => value !== null && value !== undefined).length / 8;

    contexts.set(line.id, {
      selectedGamesPlayed, opponentGamesPlayed,
      selectedWinPct, opponentWinPct, winPctDiff: diffOrNull(selectedWinPct, opponentWinPct),
      selectedPointPct, opponentPointPct, pointPctDiff: diffOrNull(selectedPointPct, opponentPointPct),
      selectedRegulationWinPct, opponentRegulationWinPct,
      regulationWinPctDiff: diffOrNull(selectedRegulationWinPct, opponentRegulationWinPct),
      selectedGoalsForPerGame, opponentGoalsForPerGame,
      goalsForPerGameDiff: diffOrNull(selectedGoalsForPerGame, opponentGoalsForPerGame),
      selectedGoalsAgainstPerGame, opponentGoalsAgainstPerGame,
      goalsAgainstPerGameDiff: diffOrNull(selectedGoalsAgainstPerGame, opponentGoalsAgainstPerGame),
      selectedGoalDiffPerGame, opponentGoalDiffPerGame,
      goalDiffPerGameDiff: diffOrNull(selectedGoalDiffPerGame, opponentGoalDiffPerGame),
      selectedRecentPointPct, opponentRecentPointPct,
      recentPointPctDiff: diffOrNull(selectedRecentPointPct, opponentRecentPointPct),
      selectedRecentGoalDiffPerGame, opponentRecentGoalDiffPerGame,
      recentGoalDiffPerGameDiff: diffOrNull(selectedRecentGoalDiffPerGame, opponentRecentGoalDiffPerGame),
      selectedVenuePointPct, opponentVenuePointPct,
      venuePointPctDiff: diffOrNull(selectedVenuePointPct, opponentVenuePointPct),
      selectedVenueGoalDiffPerGame, opponentVenueGoalDiffPerGame,
      venueGoalDiffPerGameDiff: diffOrNull(selectedVenueGoalDiffPerGame, opponentVenueGoalDiffPerGame),
      selectedRestDays, opponentRestDays, restDaysDiff: diffOrNull(selectedRestDays, opponentRestDays),
      selectedBackToBack: selectedRestDays === 0,
      opponentBackToBack: opponentRestDays === 0,
      selectedStreak: streakValue(selectedStanding), opponentStreak: streakValue(opponentStanding),
      dataCompleteness,
      openingOddsAmerican: movement?.openingOddsAmerican ?? null,
      previousOddsAmerican: movement?.previousOddsAmerican ?? null,
      lineMovementAmerican: movement?.lineMovementAmerican ?? null,
      lineMovementImplied: movement?.lineMovementImplied ?? null,
      openingSpread: movement?.openingSpread ?? null,
      previousSpread: movement?.previousSpread ?? null,
      lineMovementSpread: movement?.lineMovementSpread ?? null,
      lineSnapshotCount: movement?.lineSnapshotCount ?? null
    });
  }
  return contexts;
};

const basketballForm = (games: BasketballTeamGame[], count: number) => {
  const sample = games.slice(-count);
  if (!sample.length) return null;
  const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const nullableAverage = (values: Array<number | null>) => {
    const usable = values.filter((value): value is number => value !== null && Number.isFinite(value));
    return usable.length ? average(usable) : null;
  };
  return {
    games: sample.length,
    pointsForPerGame: average(sample.map((game) => game.pointsFor)),
    pointsAgainstPerGame: average(sample.map((game) => game.pointsAgainst)),
    marginPerGame: average(sample.map((game) => game.margin)),
    offensiveRating: nullableAverage(sample.map((game) => game.offensiveRating)),
    defensiveRating: nullableAverage(sample.map((game) => game.defensiveRating)),
    pace: nullableAverage(sample.map((game) => game.pace))
  };
};

const nbaCoordinates: Record<string, [number, number]> = {
  "Atlanta Hawks": [33.757, -84.396], "Boston Celtics": [42.366, -71.062], "Brooklyn Nets": [40.683, -73.975],
  "Charlotte Hornets": [35.225, -80.839], "Chicago Bulls": [41.881, -87.674], "Cleveland Cavaliers": [41.497, -81.688],
  "Dallas Mavericks": [32.790, -96.810], "Denver Nuggets": [39.749, -105.008], "Detroit Pistons": [42.341, -83.055],
  "Golden State Warriors": [37.768, -122.388], "Houston Rockets": [29.751, -95.362], "Indiana Pacers": [39.764, -86.156],
  "LA Clippers": [33.953, -118.339], "Los Angeles Clippers": [33.953, -118.339], "Los Angeles Lakers": [34.043, -118.267],
  "Memphis Grizzlies": [35.138, -90.051], "Miami Heat": [25.781, -80.188], "Milwaukee Bucks": [43.045, -87.917],
  "Minnesota Timberwolves": [44.980, -93.276], "New Orleans Pelicans": [29.949, -90.082], "New York Knicks": [40.751, -73.994],
  "Oklahoma City Thunder": [35.463, -97.515], "Orlando Magic": [28.539, -81.384], "Philadelphia 76ers": [39.901, -75.172],
  "Phoenix Suns": [33.446, -112.071], "Portland Trail Blazers": [45.532, -122.667], "Sacramento Kings": [38.580, -121.500],
  "San Antonio Spurs": [29.427, -98.438], "Toronto Raptors": [43.643, -79.379], "Utah Jazz": [40.768, -111.901],
  "Washington Wizards": [38.898, -77.021]
};

const travelMiles = (from: string | undefined, to: string) => {
  const a = from ? nbaCoordinates[from] : null;
  const b = nbaCoordinates[to];
  if (!a || !b) return null;
  const radians = (value: number) => value * Math.PI / 180;
  const dLat = radians(b[0] - a[0]);
  const dLon = radians(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(radians(a[0])) * Math.cos(radians(b[0])) * Math.sin(dLon / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.sqrt(h));
};

const rotationContinuity = (games: BasketballTeamGame[]) => {
  if (games.length < 6) return null;
  const rotation = (sample: BasketballTeamGame[]) => {
    const totals = new Map<string, number>();
    for (const game of sample) for (const [player, minutes] of Object.entries(game.playerMinutes)) {
      totals.set(player, (totals.get(player) ?? 0) + minutes);
    }
    return new Set([...totals].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([player]) => player));
  };
  const recent = rotation(games.slice(-3));
  const prior = rotation(games.slice(-6, -3));
  if (!recent.size || !prior.size) return null;
  return [...recent].filter((player) => prior.has(player)).length / Math.max(recent.size, prior.size);
};

type NcaambTeamGame = {
  startsOn: string;
  opponentKey: string;
  pointsFor: number;
  pointsAgainst: number;
  margin: number;
};

const ncaambForm = (games: NcaambTeamGame[], count: number) => {
  const sample = games.slice(-count);
  if (!sample.length) return null;
  const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const margins = sample.map((game) => game.margin);
  const meanMargin = average(margins);
  return {
    games: sample.length,
    pointsFor: average(sample.map((game) => game.pointsFor)),
    pointsAgainst: average(sample.map((game) => game.pointsAgainst)),
    margin: meanMargin,
    volatility: Math.sqrt(average(margins.map((margin) => (margin - meanMargin) ** 2)))
  };
};

export const buildNcaambContexts = async (client: pg.PoolClient, lines: CandidateLine[]) => {
  const collegeLines = lines.filter((line) => line.sport === "NCAAMB" && line.market_key === "spreads");
  if (!collegeLines.length) return new Map<string, NcaambHeuristicContext>();
  await primeCollegeTeamAliases(client);
  const dates = collegeLines.map((line) => dateOnly(line.starts_at)).sort();
  const historyStart = new Date(`${dates[0]}T00:00:00Z`);
  historyStart.setUTCDate(historyStart.getUTCDate() - 240);
  const [results, movements] = await Promise.all([
    client.query<{
      starts_on: string; away_team: string; home_team: string; away_score: number; home_score: number;
    }>(`
      SELECT starts_on::text, away_team, home_team, away_score, home_score
      FROM game_result
      WHERE sport = 'NCAAMB' AND starts_on BETWEEN $1::date AND $2::date
      ORDER BY starts_on, starts_at NULLS LAST
    `, [dateOnly(historyStart), dates.at(-1)]),
    buildMarketMovements(client, collegeLines, "NCAAMB")
  ]);

  const history = new Map<string, NcaambTeamGame[]>();
  for (const game of results.rows) {
    const awayKey = collegeTeamKey("NCAAMB", game.away_team);
    const homeKey = collegeTeamKey("NCAAMB", game.home_team);
    history.set(awayKey, [...(history.get(awayKey) ?? []), {
      startsOn: game.starts_on, opponentKey: homeKey,
      pointsFor: game.away_score, pointsAgainst: game.home_score,
      margin: game.away_score - game.home_score
    }]);
    history.set(homeKey, [...(history.get(homeKey) ?? []), {
      startsOn: game.starts_on, opponentKey: awayKey,
      pointsFor: game.home_score, pointsAgainst: game.away_score,
      margin: game.home_score - game.away_score
    }]);
  }
  const power = new Map([...history].map(([team, games]) => [team, ncaambForm(games, 20)?.margin ?? 0]));
  const profileAnalyses = new Map<string, NcaambMatchupAnalysis | null>();
  await Promise.all([...new Set(collegeLines.map((line) => dateOnly(line.starts_at)))].map(async (date) => {
    try {
      profileAnalyses.set(date, await getNcaambMatchupAnalysis(date));
    } catch (error) {
      console.warn(`NCAAMB profile analysis unavailable for ${date}:`, (error as Error).message);
      profileAnalyses.set(date, null);
    }
  }));
  const contexts = new Map<string, NcaambHeuristicContext>();
  for (const line of collegeLines) {
    const startsOn = dateOnly(line.starts_at);
    const selectedKey = collegeTeamKey("NCAAMB", line.selected_team);
    const opponentName = line.selected_team === line.away_team ? line.home_team : line.away_team;
    const opponentKey = collegeTeamKey("NCAAMB", opponentName);
    const selectedGames = (history.get(selectedKey) ?? []).filter((game) => game.startsOn < startsOn);
    const opponentGames = (history.get(opponentKey) ?? []).filter((game) => game.startsOn < startsOn);
    const selected5 = ncaambForm(selectedGames, 5);
    const opponent5 = ncaambForm(opponentGames, 5);
    const selected10 = ncaambForm(selectedGames, 10);
    const opponent10 = ncaambForm(opponentGames, 10);
    const average = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
    const selectedSos = average(selectedGames.slice(-10).map((game) => power.get(game.opponentKey) ?? 0));
    const opponentSos = average(opponentGames.slice(-10).map((game) => power.get(game.opponentKey) ?? 0));
    const sosDiff = diffOrNull(selectedSos, opponentSos);
    const selectedLast = selectedGames.at(-1);
    const opponentLast = opponentGames.at(-1);
    const selectedRestDays = selectedLast ? Math.max(0, daysBetween(selectedLast.startsOn, startsOn) - 1) : null;
    const opponentRestDays = opponentLast ? Math.max(0, daysBetween(opponentLast.startsOn, startsOn) - 1) : null;
    const restDaysDiff = diffOrNull(selectedRestDays, opponentRestDays);
    const homeCourtAdjustment = line.selected_team === line.home_team ? 3.2 : -3.2;
    const recentMargin = (selected10?.margin ?? 0) - (opponent10?.margin ?? 0);
    const shortFormMargin = (selected5?.margin ?? 0) - (opponent5?.margin ?? 0);
    const restAdjustment = clamp((restDaysDiff ?? 0) * 0.35, -1.5, 1.5);
    const profile = profileAnalyses.get(startsOn)?.comparisons.find((comparison) =>
      collegeTeamKey("NCAAMB", comparison.team) === selectedKey
      && collegeTeamKey("NCAAMB", comparison.opponent) === opponentKey
      && comparison.games >= 5
      && comparison.opponentGames >= 5
    );
    const profileComparisonIndex = profile?.comparisonIndex ?? null;
    const profileMarginAdjustment = ncaambProfileMarginAdjustment(profileComparisonIndex);
    const projectedMargin = recentMargin * 0.65 + shortFormMargin * 0.2 + (sosDiff ?? 0) * 0.15
      + homeCourtAdjustment + restAdjustment + profileMarginAdjustment;
    const listedSpread = Number(line.spread);
    const sampleCompleteness = Math.min(Math.min(selectedGames.length, opponentGames.length) / 10, 1);
    const availableComponents = [selected10, opponent10, selectedSos, opponentSos, selectedRestDays, opponentRestDays]
      .filter((value) => value !== null).length;
    const movement = movements.get(line.id);
    contexts.set(line.id, {
      selectedGamesPlayed: selectedGames.length, opponentGamesPlayed: opponentGames.length,
      selectedPointsFor5: selected5?.pointsFor ?? null, opponentPointsFor5: opponent5?.pointsFor ?? null,
      selectedPointsAgainst5: selected5?.pointsAgainst ?? null, opponentPointsAgainst5: opponent5?.pointsAgainst ?? null,
      selectedMargin5: selected5?.margin ?? null, opponentMargin5: opponent5?.margin ?? null,
      selectedMargin10: selected10?.margin ?? null, opponentMargin10: opponent10?.margin ?? null,
      strengthOfScheduleDiff: sosDiff,
      selectedRestDays, opponentRestDays, restDaysDiff,
      selectedBackToBack: selectedRestDays === 0, opponentBackToBack: opponentRestDays === 0,
      selectedMarginVolatility10: selected10?.volatility ?? null,
      opponentMarginVolatility10: opponent10?.volatility ?? null,
      homeCourtAdjustment, projectedMargin, listedSpread,
      projectedMarginVsSpread: projectedMargin + listedSpread,
      profileComparisonIndex,
      profileScoringComparison: profile?.scoringComparison ?? null,
      profileShootingComparison: profile?.shootingComparison ?? null,
      profileMarginAdjustment,
      dataCompleteness: sampleCompleteness * (availableComponents / 6),
      injuryDataAvailable: false,
      openingOddsAmerican: movement?.openingOddsAmerican ?? null,
      previousOddsAmerican: movement?.previousOddsAmerican ?? null,
      lineMovementAmerican: movement?.lineMovementAmerican ?? null,
      lineMovementImplied: movement?.lineMovementImplied ?? null,
      openingSpread: movement?.openingSpread ?? null,
      previousSpread: movement?.previousSpread ?? null,
      lineMovementSpread: movement?.lineMovementSpread ?? null,
      lineSnapshotCount: movement?.lineSnapshotCount ?? null
    });
  }
  return contexts;
};

export const buildBasketballContexts = async (client: pg.PoolClient, lines: CandidateLine[]) => {
  const nbaLines = lines.filter((line) => line.sport === "NBA" && line.market_key === "spreads");
  if (!nbaLines.length) return new Map<string, BasketballHeuristicContext>();

  const dates = nbaLines.map((line) => dateOnly(line.starts_at)).sort();
  const historyStart = new Date(`${dates[0]}T00:00:00Z`);
  historyStart.setUTCDate(historyStart.getUTCDate() - 400);
  const teams = [...new Set(nbaLines.flatMap((line) => [line.away_team, line.home_team]))];
  const [results, movements] = await Promise.all([
    client.query<{
      provider_game_id: string | null; starts_on: string; away_team: string; home_team: string; away_score: number; home_score: number;
    }>(
      `
        SELECT provider_game_id, starts_on::text, away_team, home_team, away_score, home_score
        FROM game_result
        WHERE sport = 'NBA'
          AND starts_on BETWEEN $1::date AND $2::date
          AND (away_team = ANY($3::text[]) OR home_team = ANY($3::text[]))
        ORDER BY starts_on ASC, starts_at ASC NULLS LAST
      `,
      [dateOnly(historyStart), dates.at(-1), teams]
    ),
    buildMarketMovements(client, nbaLines, "NBA")
  ]);

  await refreshNbaContext(
    client,
    results.rows.filter((game) => game.provider_game_id).map((game) => ({
      providerGameId: game.provider_game_id!, startsOn: game.starts_on
    })),
    dates
  );
  const [metricResult, availabilityResult] = await Promise.all([
    client.query<{
      provider_game_id: string; team: string; offensive_rating: string; defensive_rating: string; pace: string;
      player_minutes: Record<string, number>;
    }>(`
      SELECT provider_game_id, team, offensive_rating::text, defensive_rating::text, pace::text, player_minutes
      FROM nba_team_game_metric WHERE starts_on BETWEEN $1::date AND $2::date
    `, [dateOnly(historyStart), dates.at(-1)]),
    client.query<{
      starts_on: string; team: string; unavailable_rotation_minutes: string; questionable_rotation_minutes: string;
    }>(`
      SELECT starts_on::text, team, unavailable_rotation_minutes::text, questionable_rotation_minutes::text
      FROM nba_event_availability WHERE starts_on = ANY($1::date[])
    `, [dates])
  ]);
  const metrics = new Map(metricResult.rows.map((row) => [`${row.provider_game_id}:${row.team}`, row]));
  const availability = new Map(availabilityResult.rows.map((row) => [`${row.starts_on}:${row.team}`,
    Number(row.unavailable_rotation_minutes) + Number(row.questionable_rotation_minutes) * 0.35]));

  const history = new Map<string, BasketballTeamGame[]>();
  for (const game of results.rows) {
    const awayMetric = game.provider_game_id ? metrics.get(`${game.provider_game_id}:${game.away_team}`) : null;
    const homeMetric = game.provider_game_id ? metrics.get(`${game.provider_game_id}:${game.home_team}`) : null;
    history.set(game.away_team, [...(history.get(game.away_team) ?? []), {
      startsOn: game.starts_on, opponent: game.home_team, venueTeam: game.home_team,
      isHome: false, pointsFor: game.away_score, pointsAgainst: game.home_score,
      margin: game.away_score - game.home_score,
      offensiveRating: awayMetric ? Number(awayMetric.offensive_rating) : null,
      defensiveRating: awayMetric ? Number(awayMetric.defensive_rating) : null,
      pace: awayMetric ? Number(awayMetric.pace) : null
      , playerMinutes: awayMetric?.player_minutes ?? {}
    }]);
    history.set(game.home_team, [...(history.get(game.home_team) ?? []), {
      startsOn: game.starts_on, opponent: game.away_team, venueTeam: game.home_team,
      isHome: true, pointsFor: game.home_score, pointsAgainst: game.away_score,
      margin: game.home_score - game.away_score,
      offensiveRating: homeMetric ? Number(homeMetric.offensive_rating) : null,
      defensiveRating: homeMetric ? Number(homeMetric.defensive_rating) : null,
      pace: homeMetric ? Number(homeMetric.pace) : null
      , playerMinutes: homeMetric?.player_minutes ?? {}
    }]);
  }

  const teamSeasonMargin = new Map([...history].map(([team, games]) => [team,
    games.length ? games.slice(-30).reduce((sum, game) => sum + game.margin, 0) / Math.min(games.length, 30) : 0]));

  const contexts = new Map<string, BasketballHeuristicContext>();
  for (const line of nbaLines) {
    const startsOn = dateOnly(line.starts_at);
    const selected = line.selected_team;
    const opponent = selected === line.away_team ? line.home_team : line.away_team;
    const selectedIsHome = selected === line.home_team;
    const selectedGames = (history.get(selected) ?? []).filter((game) => game.startsOn < startsOn);
    const opponentGames = (history.get(opponent) ?? []).filter((game) => game.startsOn < startsOn);
    const selected10 = basketballForm(selectedGames, 10);
    const opponent10 = basketballForm(opponentGames, 10);
    const selected20 = basketballForm(selectedGames, 20);
    const opponent20 = basketballForm(opponentGames, 20);
    const selectedVenue = basketballForm(selectedGames.filter((game) => game.isHome === selectedIsHome), 12);
    const opponentVenue = basketballForm(opponentGames.filter((game) => game.isHome !== selectedIsHome), 12);
    const selectedLast = selectedGames.at(-1);
    const opponentLast = opponentGames.at(-1);
    const selectedRestDays = selectedLast ? Math.max(0, daysBetween(selectedLast.startsOn, startsOn) - 1) : null;
    const opponentRestDays = opponentLast ? Math.max(0, daysBetween(opponentLast.startsOn, startsOn) - 1) : null;
    const margin10 = diffOrNull(selected10?.marginPerGame, opponent10?.marginPerGame);
    const margin20 = diffOrNull(selected20?.marginPerGame, opponent20?.marginPerGame);
    const venueMargin = diffOrNull(selectedVenue?.marginPerGame, opponentVenue?.marginPerGame);
    const restAdjustment = selectedRestDays === 0 && opponentRestDays !== 0 ? -1.5
      : opponentRestDays === 0 && selectedRestDays !== 0 ? 1.5
        : clamp(((selectedRestDays ?? 1) - (opponentRestDays ?? 1)) * 0.35, -1, 1);
    const selectedOffensiveRating = selected10 && Number.isFinite(selected10.offensiveRating) ? selected10.offensiveRating : null;
    const opponentOffensiveRating = opponent10 && Number.isFinite(opponent10.offensiveRating) ? opponent10.offensiveRating : null;
    const selectedDefensiveRating = selected10 && Number.isFinite(selected10.defensiveRating) ? selected10.defensiveRating : null;
    const opponentDefensiveRating = opponent10 && Number.isFinite(opponent10.defensiveRating) ? opponent10.defensiveRating : null;
    const selectedPace = selected10 && Number.isFinite(selected10.pace) ? selected10.pace : null;
    const opponentPace = opponent10 && Number.isFinite(opponent10.pace) ? opponent10.pace : null;
    const efficiencyEdge = selectedOffensiveRating === null || opponentOffensiveRating === null ||
      selectedDefensiveRating === null || opponentDefensiveRating === null ? null
      : ((selectedOffensiveRating - opponentDefensiveRating) - (opponentOffensiveRating - selectedDefensiveRating)) / 2;
    const selectedSos = selectedGames.slice(-20).map((game) => teamSeasonMargin.get(game.opponent) ?? 0);
    const opponentSos = opponentGames.slice(-20).map((game) => teamSeasonMargin.get(game.opponent) ?? 0);
    const averageOrNull = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
    const selectedStrengthOfSchedule = averageOrNull(selectedSos);
    const opponentStrengthOfSchedule = averageOrNull(opponentSos);
    const sosEdge = diffOrNull(selectedStrengthOfSchedule, opponentStrengthOfSchedule);
    const selectedUnavailable = availability.get(`${startsOn}:${selected}`) ?? 0;
    const opponentUnavailable = availability.get(`${startsOn}:${opponent}`) ?? 0;
    const availabilityAdvantage = opponentUnavailable - selectedUnavailable;
    const selectedRotationContinuity = rotationContinuity(selectedGames);
    const opponentRotationContinuity = rotationContinuity(opponentGames);
    const rotationContinuityAdvantage = diffOrNull(selectedRotationContinuity, opponentRotationContinuity);
    const currentVenue = line.home_team;
    const selectedTravelMiles = travelMiles(selectedLast?.venueTeam, currentVenue);
    const opponentTravelMiles = travelMiles(opponentLast?.venueTeam, currentVenue);
    const travelAdvantage = selectedTravelMiles === null || opponentTravelMiles === null ? null : opponentTravelMiles - selectedTravelMiles;
    const available = [margin10, margin20, venueMargin, efficiencyEdge, sosEdge].filter((value) => value !== null).length;
    const weightedMargins = [
      margin10 === null ? null : { value: margin10, weight: 0.5 },
      margin20 === null ? null : { value: margin20, weight: 0.3 },
      venueMargin === null ? null : { value: venueMargin, weight: 0.2 }
    ].filter((item): item is { value: number; weight: number } => item !== null);
    const weightTotal = weightedMargins.reduce((sum, item) => sum + item.weight, 0);
    const historicalMargin = weightTotal
      ? weightedMargins.reduce((sum, item) => sum + item.value * item.weight, 0) / weightTotal
      : 0;
    const efficiencyAdjustment = clamp((efficiencyEdge ?? 0) * 0.22, -3, 3);
    const sosAdjustment = clamp((sosEdge ?? 0) * 0.12, -1.25, 1.25);
    const availabilityAdjustment = clamp(availabilityAdvantage * 0.045, -2.5, 2.5);
    const travelAdjustment = clamp((travelAdvantage ?? 0) / 1000 * 0.35, -0.75, 0.75);
    const rotationAdjustment = clamp((rotationContinuityAdvantage ?? 0) * 1.5, -0.75, 0.75);
    const projectedMargin = historicalMargin + (selectedIsHome ? 2 : -2) + restAdjustment +
      efficiencyAdjustment + sosAdjustment + availabilityAdjustment + travelAdjustment + rotationAdjustment;
    const listedSpread = Number(line.spread);
    const movement = movements.get(line.id);
    const sampleCompleteness = Math.min(Math.min(selectedGames.length, opponentGames.length) / 20, 1);
    const dataCompleteness = (available / 5) * sampleCompleteness;

    contexts.set(line.id, {
      selectedGamesPlayed: selectedGames.length, opponentGamesPlayed: opponentGames.length,
      selectedMarginPerGame10: selected10?.marginPerGame ?? null,
      opponentMarginPerGame10: opponent10?.marginPerGame ?? null,
      marginPerGameDiff10: margin10,
      selectedMarginPerGame20: selected20?.marginPerGame ?? null,
      opponentMarginPerGame20: opponent20?.marginPerGame ?? null,
      marginPerGameDiff20: margin20,
      selectedPointsForPerGame10: selected10?.pointsForPerGame ?? null,
      opponentPointsForPerGame10: opponent10?.pointsForPerGame ?? null,
      pointsForPerGameDiff10: diffOrNull(selected10?.pointsForPerGame, opponent10?.pointsForPerGame),
      selectedPointsAgainstPerGame10: selected10?.pointsAgainstPerGame ?? null,
      opponentPointsAgainstPerGame10: opponent10?.pointsAgainstPerGame ?? null,
      pointsAgainstPerGameDiff10: diffOrNull(selected10?.pointsAgainstPerGame, opponent10?.pointsAgainstPerGame),
      selectedVenueMarginPerGame: selectedVenue?.marginPerGame ?? null,
      opponentVenueMarginPerGame: opponentVenue?.marginPerGame ?? null,
      venueMarginPerGameDiff: venueMargin,
      selectedRestDays, opponentRestDays, restDaysDiff: diffOrNull(selectedRestDays, opponentRestDays),
      selectedBackToBack: selectedRestDays === 0, opponentBackToBack: opponentRestDays === 0,
      selectedOffensiveRating10: selectedOffensiveRating,
      opponentOffensiveRating10: opponentOffensiveRating,
      offensiveRatingDiff10: diffOrNull(selectedOffensiveRating, opponentOffensiveRating),
      selectedDefensiveRating10: selectedDefensiveRating,
      opponentDefensiveRating10: opponentDefensiveRating,
      defensiveRatingDiff10: diffOrNull(selectedDefensiveRating, opponentDefensiveRating),
      selectedPace10: selectedPace, opponentPace10: opponentPace,
      paceMismatch: diffOrNull(selectedPace, opponentPace),
      selectedStrengthOfSchedule, opponentStrengthOfSchedule,
      strengthOfScheduleDiff: sosEdge,
      selectedUnavailableRotationMinutes: selectedUnavailable,
      opponentUnavailableRotationMinutes: opponentUnavailable,
      availabilityAdvantage,
      selectedRotationContinuity, opponentRotationContinuity, rotationContinuityAdvantage,
      selectedTravelMiles, opponentTravelMiles, travelAdvantage,
      projectedMargin, listedSpread, projectedMarginVsSpread: projectedMargin + listedSpread,
      dataCompleteness,
      openingOddsAmerican: movement?.openingOddsAmerican ?? null,
      previousOddsAmerican: movement?.previousOddsAmerican ?? null,
      lineMovementAmerican: movement?.lineMovementAmerican ?? null,
      lineMovementImplied: movement?.lineMovementImplied ?? null,
      openingSpread: movement?.openingSpread ?? null,
      previousSpread: movement?.previousSpread ?? null,
      lineMovementSpread: movement?.lineMovementSpread ?? null,
      lineSnapshotCount: movement?.lineSnapshotCount ?? null
    });
  }
  return contexts;
};

export const buildFootballContexts = async (client: pg.PoolClient, lines: CandidateLine[]) => {
  const footballLines = lines.filter((line) => isFootballSpreadSport(line.sport));
  if (!footballLines.length) {
    return new Map<string, FootballHeuristicContext>();
  }
  const sports = [...new Set(footballLines.map((line) => line.sport))];

  const dates = footballLines.map((line) => dateOnly(line.starts_at)).sort();
  const start = new Date(`${dates[0]}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - 75);
  const end = dates[dates.length - 1];

  const results = await client.query<{
    sport: "NFL" | "NCAAF";
    starts_on: string;
    away_team: string;
    home_team: string;
    away_score: number;
    home_score: number;
  }>(
    `
      SELECT sport, starts_on::text, away_team, home_team, away_score, home_score
      FROM game_result
      WHERE sport = ANY($3::sport_key[])
        AND starts_on BETWEEN $1::date AND $2::date
      ORDER BY starts_on ASC, starts_at ASC NULLS LAST
    `,
    [dateOnly(start), end, sports]
  );

  const history = new Map<string, FootballTeamGame[]>();
  for (const game of results.rows) {
    const awayMargin = game.away_score - game.home_score;
    const homeMargin = game.home_score - game.away_score;
    const awayKey = `${game.sport}|${footballTeamKey(game.sport, game.away_team)}`;
    const homeKey = `${game.sport}|${footballTeamKey(game.sport, game.home_team)}`;
    history.set(awayKey, [...(history.get(awayKey) ?? []), {
      startsOn: game.starts_on,
      team: game.away_team,
      opponent: game.home_team,
      homeTeam: game.home_team,
      isHome: false,
      pointsFor: game.away_score,
      pointsAgainst: game.home_score,
      margin: awayMargin,
      won: awayMargin > 0
    }]);
    history.set(homeKey, [...(history.get(homeKey) ?? []), {
      startsOn: game.starts_on,
      team: game.home_team,
      opponent: game.away_team,
      homeTeam: game.home_team,
      isHome: true,
      pointsFor: game.home_score,
      pointsAgainst: game.away_score,
      margin: homeMargin,
      won: homeMargin > 0
    }]);
  }

  const marketMovements = sports.length === 1
    ? await buildMarketMovements(client, footballLines, sports[0])
    : new Map<string, MarketMovementContext>();
  const contexts = new Map<string, FootballHeuristicContext>();

  for (const line of footballLines) {
    const footballSport = line.sport as "NFL" | "NCAAF";
    const startsOn = dateOnly(line.starts_at);
    const selected = line.selected_team;
    const opponent = selected === line.away_team ? line.home_team : line.away_team;
    const selectedIsHome = selected === line.home_team;
    const opponentIsHome = opponent === line.home_team;
    const spread = Number(line.spread);
    const selectedGames = (history.get(`${footballSport}|${footballTeamKey(footballSport, selected)}`) ?? []).filter((game) => game.startsOn < startsOn);
    const opponentGames = (history.get(`${footballSport}|${footballTeamKey(footballSport, opponent)}`) ?? []).filter((game) => game.startsOn < startsOn);
    const selected3 = footballFormForGames(selectedGames, 3);
    const opponent3 = footballFormForGames(opponentGames, 3);
    const selected6 = footballFormForGames(selectedGames, 6);
    const opponent6 = footballFormForGames(opponentGames, 6);
    const selectedPriorSeason = footballPriorSeasonPowerForGames(selectedGames);
    const opponentPriorSeason = footballPriorSeasonPowerForGames(opponentGames);
    const priorSeasonPowerRatingDiff = diffOrNull(selectedPriorSeason?.powerRating, opponentPriorSeason?.powerRating);
    const selectedVenue = footballFormForGames(selectedGames.filter((game) => game.isHome === selectedIsHome), 8);
    const opponentVenue = footballFormForGames(opponentGames.filter((game) => game.isHome === opponentIsHome), 8);
    const selectedLast = selectedGames.at(-1);
    const opponentLast = opponentGames.at(-1);
    const selectedRestDays = selectedLast ? Math.max(0, daysBetween(selectedLast.startsOn, startsOn) - 1) : null;
    const opponentRestDays = opponentLast ? Math.max(0, daysBetween(opponentLast.startsOn, startsOn) - 1) : null;
    const restDaysDiff = diffOrNull(selectedRestDays, opponentRestDays);
    const movement = marketMovements.get(line.id) ?? null;
    const monthDay = (line.starts_at.getUTCMonth() + 1) * 100 + line.starts_at.getUTCDate();
    const earlySeasonRosterUncertainty = monthDay >= 820 && monthDay <= 920;
    const homeFieldAdvantage = selectedIsHome ? 2.5 : selected === line.away_team ? -1.25 : 0;
    const restAdvantage = clamp((restDaysDiff ?? 0) * 0.35, -1.5, 1.5);
    const travelDisadvantage = selectedIsHome ? 0 : -0.75;
    const shortWeekDisadvantage = selectedRestDays !== null && selectedRestDays < 6 ? -1.25 : 0;
    const letdownSpot = selectedLast && selectedLast.margin >= 28 ? -0.75 : 0;
    const recentPerformance = diffOrNull(selected3?.marginPerGame, opponent3?.marginPerGame);
    const priorSeasonPowerMargin = clamp((priorSeasonPowerRatingDiff ?? 0) * 0.28, -4.5, 4.5);
    const trenchMismatch = diffOrNull(
      selected3 ? selected3.pointsForPerGame - selected3.pointsAgainstPerGame : null,
      opponent3 ? opponent3.pointsForPerGame - opponent3.pointsAgainstPerGame : null
    );
    const marketLineMovement = movement?.lineMovementSpread ?? null;
    const reverseLineMovement = movement?.lineMovementSpread !== null && movement?.lineMovementSpread !== undefined && movement.lineMovementSpread < -1
      ? movement.lineMovementSpread
      : null;
    const largeSpreadFavoriteBehavior = spread <= -21 ? -1.25 : spread <= -14 ? -0.5 : 0;
    const baseFormMargin = (recentPerformance ?? diffOrNull(selected6?.marginPerGame, opponent6?.marginPerGame) ?? 0) * 0.32;
    const venueMargin = (diffOrNull(selectedVenue?.marginPerGame, opponentVenue?.marginPerGame) ?? 0) * 0.12;
    const marketMargin = (marketLineMovement ?? 0) * 0.45;
    const rawProjectedMargin = priorSeasonPowerMargin + baseFormMargin + venueMargin + homeFieldAdvantage + restAdvantage + travelDisadvantage + shortWeekDisadvantage + letdownSpot + largeSpreadFavoriteBehavior + marketMargin;
    const dataSignals = [
      selected3 && opponent3,
      selected6 && opponent6,
      selectedVenue && opponentVenue,
      selectedPriorSeason && opponentPriorSeason,
      movement && (movement.lineSnapshotCount ?? 0) >= 2
    ].filter(Boolean).length;
    const dataCompleteness = dataSignals / 5;
    const marketBaselineMargin = -spread;
    const projectedMargin = Number((marketBaselineMargin + (rawProjectedMargin - marketBaselineMargin) * dataCompleteness).toFixed(2));
    const projectedMarginVsSpread = Number((projectedMargin + spread).toFixed(2));

    contexts.set(line.id, {
      selectedPointsForPerGame3: selected3?.pointsForPerGame ?? null,
      opponentPointsForPerGame3: opponent3?.pointsForPerGame ?? null,
      pointsForPerGameDiff3: diffOrNull(selected3?.pointsForPerGame, opponent3?.pointsForPerGame),
      selectedPointsAgainstPerGame3: selected3?.pointsAgainstPerGame ?? null,
      opponentPointsAgainstPerGame3: opponent3?.pointsAgainstPerGame ?? null,
      pointsAgainstPerGameDiff3: diffOrNull(selected3?.pointsAgainstPerGame, opponent3?.pointsAgainstPerGame),
      selectedMarginPerGame3: selected3?.marginPerGame ?? null,
      opponentMarginPerGame3: opponent3?.marginPerGame ?? null,
      marginPerGameDiff3: diffOrNull(selected3?.marginPerGame, opponent3?.marginPerGame),
      selectedPointsForPerGame6: selected6?.pointsForPerGame ?? null,
      opponentPointsForPerGame6: opponent6?.pointsForPerGame ?? null,
      pointsForPerGameDiff6: diffOrNull(selected6?.pointsForPerGame, opponent6?.pointsForPerGame),
      selectedPointsAgainstPerGame6: selected6?.pointsAgainstPerGame ?? null,
      opponentPointsAgainstPerGame6: opponent6?.pointsAgainstPerGame ?? null,
      pointsAgainstPerGameDiff6: diffOrNull(selected6?.pointsAgainstPerGame, opponent6?.pointsAgainstPerGame),
      selectedMarginPerGame6: selected6?.marginPerGame ?? null,
      opponentMarginPerGame6: opponent6?.marginPerGame ?? null,
      marginPerGameDiff6: diffOrNull(selected6?.marginPerGame, opponent6?.marginPerGame),
      selectedVenueMarginPerGame: selectedVenue?.marginPerGame ?? null,
      opponentVenueMarginPerGame: opponentVenue?.marginPerGame ?? null,
      venueMarginPerGameDiff: diffOrNull(selectedVenue?.marginPerGame, opponentVenue?.marginPerGame),
      selectedRestDays,
      opponentRestDays,
      restDaysDiff,
      selectedPreviousMargin: selectedLast?.margin ?? null,
      opponentPreviousMargin: opponentLast?.margin ?? null,
      previousMarginDiff: diffOrNull(selectedLast?.margin, opponentLast?.margin),
      isHome: selectedIsHome,
      isRoad: !selectedIsHome,
      isFavorite: spread < 0,
      isLargeFavorite: spread <= -14,
      earlySeasonRosterUncertainty,
      projectedMargin,
      listedSpread: spread,
      projectedMarginVsSpread,
      selectedPriorSeasonPowerRating: selectedPriorSeason?.powerRating ?? null,
      opponentPriorSeasonPowerRating: opponentPriorSeason?.powerRating ?? null,
      priorSeasonPowerRatingDiff,
      selectedPriorSeasonWinPct: selectedPriorSeason?.winPct ?? null,
      opponentPriorSeasonWinPct: opponentPriorSeason?.winPct ?? null,
      selectedPriorSeasonMarginPerGame: selectedPriorSeason?.marginPerGame ?? null,
      opponentPriorSeasonMarginPerGame: opponentPriorSeason?.marginPerGame ?? null,
      qbStarterQuality: null,
      qbContinuity: null,
      offensiveLineContinuity: null,
      returningProduction: null,
      coordinatorContinuity: null,
      trenchMismatch,
      passingMismatch: null,
      rushingMismatch: null,
      explosivePlayMismatch: null,
      strengthOfSchedule: null,
      homeFieldAdvantage,
      restAdvantage,
      travelDisadvantage,
      shortWeekDisadvantage,
      lookAheadSpot: null,
      letdownSpot,
      keyInjuries: null,
      turnoverRegression: null,
      specialTeamsAdvantage: null,
      paceTempoMismatch: null,
      recentPerformance,
      marketLineMovement,
      reverseLineMovement,
      largeSpreadFavoriteBehavior,
      backupDepthAdvantage: null,
      motivationGameImportance: null,
      dataCompleteness,
      openingOddsAmerican: movement?.openingOddsAmerican ?? null,
      previousOddsAmerican: movement?.previousOddsAmerican ?? null,
      lineMovementAmerican: movement?.lineMovementAmerican ?? null,
      lineMovementImplied: movement?.lineMovementImplied ?? null,
      openingSpread: movement?.openingSpread ?? null,
      previousSpread: movement?.previousSpread ?? null,
      lineMovementSpread: movement?.lineMovementSpread ?? null,
      lineSnapshotCount: movement?.lineSnapshotCount ?? null
    });
  }

  return contexts;
};

const placeAiWager = async (
  client: pg.PoolClient,
  userId: string,
  candidate: ScoredCandidate,
  stakeCents: number
) => {
  const entry = await ensureWeeklyEntry(client, userId);
  if (entry.balance_cents < stakeCents) {
    return null;
  }

  const potentialPayout = estimatePayoutCents(stakeCents, [candidate.odds_american]);
  const wagerId = randomUUID();

  await client.query(
    `
      INSERT INTO wager (id, user_id, weekly_entry_id, kind, stake_cents, potential_payout_cents, legs_count)
      VALUES ($1, $2, $3, 'straight', $4, $5, 1)
      ON CONFLICT DO NOTHING
    `,
    [wagerId, userId, entry.id, stakeCents, potentialPayout]
  );

  await client.query(
    `
      INSERT INTO wager_leg (id, wager_id, game_line_id, selected_team, spread, odds_american)
      VALUES ($1, $2, $3, $4, $5, $6)
    `,
    [randomUUID(), wagerId, candidate.id, candidate.selected_team, candidate.spread, candidate.odds_american]
  );

  await client.query("UPDATE weekly_entry SET balance_cents = balance_cents - $1 WHERE id = $2", [stakeCents, entry.id]);
  return wagerId;
};

const placeAiRoundRobinWager = async (
  client: pg.PoolClient,
  userId: string,
  candidates: ScoredCandidate[],
  stakePerWayCents: number
) => {
  const entry = await ensureWeeklyEntry(client, userId);
  const maxLegs = candidates.length;
  const ways = roundRobinWays(candidates.length, maxLegs, 2);
  const totalStakeCents = stakePerWayCents * ways;
  if (!ways || entry.balance_cents < totalStakeCents) {
    return null;
  }

  const potentialPayout = roundRobinPayoutCents(
    stakePerWayCents,
    candidates.map((candidate) => candidate.odds_american),
    maxLegs,
    2
  );
  const wagerId = randomUUID();

  await client.query(
    `
      INSERT INTO wager (
        id, user_id, weekly_entry_id, kind, stake_cents, potential_payout_cents,
        legs_count, round_robin_ways, round_robin_min_legs,
        round_robin_max_legs, round_robin_stake_per_way_cents
      )
      VALUES ($1, $2, $3, 'round_robin', $4, $5, $6, $7, 2, $8, $9)
    `,
    [wagerId, userId, entry.id, totalStakeCents, potentialPayout, candidates.length, ways, maxLegs, stakePerWayCents]
  );

  for (const candidate of candidates) {
    await client.query(
      `
        INSERT INTO wager_leg (id, wager_id, game_line_id, selected_team, spread, odds_american)
        VALUES ($1, $2, $3, $4, $5, $6)
      `,
      [randomUUID(), wagerId, candidate.id, candidate.selected_team, candidate.spread, candidate.odds_american]
    );
  }

  await client.query("UPDATE weekly_entry SET balance_cents = balance_cents - $1 WHERE id = $2", [totalStakeCents, entry.id]);
  return wagerId;
};

const placeAiParlayWager = async (
  client: pg.PoolClient,
  userId: string,
  candidates: ScoredCandidate[],
  stakeCents: number
) => {
  const entry = await ensureWeeklyEntry(client, userId);
  if (candidates.length < 2 || stakeCents <= 0 || entry.balance_cents < stakeCents) {
    return null;
  }

  const potentialPayout = estimatePayoutCents(stakeCents, candidates.map((candidate) => candidate.odds_american));
  const wagerId = randomUUID();

  await client.query(
    `
      INSERT INTO wager (id, user_id, weekly_entry_id, kind, stake_cents, potential_payout_cents, legs_count)
      VALUES ($1, $2, $3, 'parlay', $4, $5, $6)
    `,
    [wagerId, userId, entry.id, stakeCents, potentialPayout, candidates.length]
  );

  for (const candidate of candidates) {
    await client.query(
      `
        INSERT INTO wager_leg (id, wager_id, game_line_id, selected_team, spread, odds_american)
        VALUES ($1, $2, $3, $4, $5, $6)
      `,
      [randomUUID(), wagerId, candidate.id, candidate.selected_team, candidate.spread, candidate.odds_american]
    );
  }

  await client.query("UPDATE weekly_entry SET balance_cents = balance_cents - $1 WHERE id = $2", [stakeCents, entry.id]);
  return wagerId;
};

const gameKeyForPick = (pick: Pick<CandidateLine, "provider_event_id" | "starts_at" | "away_team" | "home_team">) =>
  stableProviderMatchId(pick.provider_event_id)
    ?? `${pick.starts_at.toISOString()}:${pick.away_team}:${pick.home_team}`;

const teamKeyForPick = (pick: Pick<CandidateLine, "selected_team">) => pick.selected_team.trim().toLowerCase();

export const dailyAiWagerMinConfidence = 0.7;
export const dailyAiStraightBankrollFraction = 0.6;
export const dailyAiReducedStraightBankrollThresholdCents = 500_000;
export const dailyAiHighBankrollStraightBankrollFraction = 0.4;
export const dailyAiMaxStraightWagerBankrollFraction = 0.2;
export const dailyAiParlayBankrollFraction = 0.1;
const dailyAiRoundRobinEnabled = false;
const dailyAiParlayPicks = 2;
const dailyAiRoundRobinPicks = 3;
const dailyAiRoundRobinMinExpectedRoi = 0.08;
const dailyAiRoundRobinMinOddsAmerican = -230;
const dailyAiRoundRobinMaxOddsAmerican = 160;

export const placeDailyAiParlay = async ({
  forDate = centralDate(),
  lockWindowMinutes = 60
}: {
  forDate?: string;
  lockWindowMinutes?: number;
} = {}) => transaction(async (client) => {
  const aiUser = await client.query<{ id: string }>(
    "SELECT id FROM app_user WHERE username = $1 AND role = 'system' LIMIT 1",
    [config.aiUsername]
  );
  const userId = aiUser.rows[0]?.id;
  if (!userId) return { wagerId: null, skippedReason: "system user missing", selectedPicks: 0 };

  const existing = await client.query<{ id: string }>(
    `
      SELECT id
      FROM wager
      WHERE user_id = $1
        AND kind = 'parlay'
        AND (placed_at AT TIME ZONE 'America/Chicago')::date = $2::date
      ORDER BY placed_at ASC
      LIMIT 1
    `,
    [userId, forDate]
  );
  if (existing.rowCount) {
    return { wagerId: existing.rows[0].id, skippedReason: null, selectedPicks: dailyAiParlayPicks };
  }

  const candidates = await client.query<CandidateLine & { confidence: number; score: number; edge: number }>(
    `
      SELECT
        gl.id,
        gl.provider_event_id,
        gl.sport,
        gl.starts_at,
        gl.home_team,
        gl.away_team,
        p.selected_team,
        gl.spread::text,
        gl.odds_american,
        gl.market_key,
        p.confidence::float8 AS confidence,
        p.score::float8 AS score,
        COALESCE((p.features->>'edge')::float8, 0) AS edge
      FROM ai_pick p
      JOIN game_line gl ON gl.id = p.game_line_id
      WHERE p.published_for = $1::date
        AND p.confidence >= $2
        AND gl.starts_at > now()
        AND (
          (gl.sport IN ('NFL', 'NCAAF') AND gl.market_key = 'spreads')
          OR (gl.sport NOT IN ('NFL', 'NCAAF') AND gl.market_key = 'h2h')
        )
      ORDER BY p.confidence DESC, p.score DESC, gl.starts_at ASC
    `,
    [forDate, dailyAiWagerMinConfidence]
  );

  const gameKeys = new Set<string>();
  const teamKeys = new Set<string>();
  const selected: ScoredCandidate[] = [];
  for (const candidate of candidates.rows) {
    const gameKey = gameKeyForPick(candidate);
    const teamKey = teamKeyForPick(candidate);
    if (gameKeys.has(gameKey) || teamKeys.has(teamKey)) continue;
    gameKeys.add(gameKey);
    teamKeys.add(teamKey);
    selected.push({
      ...candidate,
      impliedProbability: impliedProbability(candidate.odds_american),
      fairProbability: impliedProbability(candidate.odds_american) + candidate.edge,
      features: {},
      reasons: []
    });
    if (selected.length === dailyAiParlayPicks) break;
  }

  if (selected.length < dailyAiParlayPicks) {
    return { wagerId: null, skippedReason: `only ${selected.length} wager-eligible picks available`, selectedPicks: selected.length };
  }

  const lockAt = Math.min(...selected.map((pick) => pick.starts_at.getTime() - lockWindowMinutes * 60 * 1000));
  if (Date.now() < lockAt) {
    return { wagerId: null, skippedReason: "before parlay lock window", selectedPicks: selected.length };
  }

  const bankroll = await client.query<{ starting_balance_cents: number }>(
    `
      SELECT starting_balance_cents
      FROM ai_daily_bankroll
      WHERE user_id = $1 AND bankroll_date = $2::date
      LIMIT 1
    `,
    [userId, forDate]
  );
  const startingBalanceCents = bankroll.rows[0]?.starting_balance_cents ?? 0;
  const stakeCents = Math.max(0, Math.floor(startingBalanceCents * dailyAiParlayBankrollFraction));
  if (stakeCents <= 0) return { wagerId: null, skippedReason: "parlay stake is zero", selectedPicks: selected.length };

  const wagerId = await placeAiParlayWager(client, userId, selected, stakeCents);
  return {
    wagerId,
    skippedReason: wagerId ? null : "insufficient bankroll for parlay",
    selectedPicks: selected.length,
    stakeCents,
    legs: selected.map((pick) => ({
      gameLineId: pick.id,
      sport: pick.sport,
      selectedTeam: pick.selected_team,
      startsAt: pick.starts_at.toISOString(),
      confidence: pick.confidence
    }))
  };
});

const isTruthyFeature = (value: number | string | boolean | null | undefined) => value === true;

const aiRoundRobinCandidateRejectionReason = (candidate: ScoredCandidate) => {
  if (candidate.market_key !== "h2h") {
    return "round robin is moneyline only";
  }
  if (candidate.confidence < dailyAiWagerMinConfidence) {
    return "confidence below round robin threshold";
  }
  if (candidate.edge <= 0) {
    return "non-positive model edge";
  }
  if (
    candidate.odds_american < dailyAiRoundRobinMinOddsAmerican
    || candidate.odds_american > dailyAiRoundRobinMaxOddsAmerican
  ) {
    return "outside round robin odds range";
  }
  if (candidate.sport === "MLB" && !isTruthyFeature(candidate.features.probablePitcherKnown)) {
    return "probable pitcher data unavailable";
  }
  if (!Number.isFinite(candidate.fairProbability) || candidate.fairProbability <= 0 || candidate.fairProbability >= 1) {
    return "expected value unavailable";
  }
  return null;
};

export const dailyAiStraightBankrollFractionForStartingBankroll = (
  startingBankrollCents: number,
  configuredFraction = dailyAiStraightBankrollFraction
) => startingBankrollCents > dailyAiReducedStraightBankrollThresholdCents
  ? Math.min(configuredFraction, dailyAiHighBankrollStraightBankrollFraction)
  : configuredFraction;

const expectedRoundRobinRoi = (candidates: ScoredCandidate[], maxLegs = candidates.length, minLegs = 2) => {
  if (candidates.length < minLegs || maxLegs < minLegs || maxLegs > candidates.length) {
    return null;
  }

  let expectedReturn = 0;
  let ways = 0;
  const visit = (start: number, size: number, selected: number[]) => {
    if (selected.length === size) {
      ways += 1;
      const winProbability = selected.reduce((product, index) => product * candidates[index].fairProbability, 1);
      const decimalPayout = selected.reduce((product, index) => product * americanToDecimal(candidates[index].odds_american), 1);
      expectedReturn += winProbability * decimalPayout;
      return;
    }

    for (let index = start; index <= candidates.length - (size - selected.length); index += 1) {
      visit(index + 1, size, [...selected, index]);
    }
  };

  for (let size = minLegs; size <= maxLegs; size += 1) {
    visit(0, size, []);
  }

  return ways > 0 ? expectedReturn / ways - 1 : null;
};

const updateAiPickClosingLines = async (client: pg.PoolClient, sport: CandidateLine["sport"], beforeDate: string) => {
  const result = await client.query<{ id: string }>(
    `
      WITH closing AS (
        SELECT DISTINCT ON (p.id)
          p.id AS pick_id,
          s.game_line_id AS closing_game_line_id,
          s.odds_american,
          s.spread,
          s.captured_at
        FROM ai_pick p
        JOIN game_line gl ON gl.id = p.game_line_id
        JOIN ai_candidate_snapshot s ON s.sport = gl.sport
          AND s.market_key = gl.market_key
          AND s.selected_team = p.selected_team
          AND s.away_team = gl.away_team
          AND s.home_team = gl.home_team
          AND s.starts_at BETWEEN gl.starts_at - interval '3 hours' AND gl.starts_at + interval '3 hours'
          AND s.captured_at <= gl.starts_at
        WHERE gl.sport = $1
          AND p.locked_at IS NOT NULL
          AND p.closing_odds_american IS NULL
          AND p.published_for < $2::date
        ORDER BY p.id, s.captured_at DESC
      )
      UPDATE ai_pick p
      SET closing_game_line_id = closing.closing_game_line_id,
          closing_odds_american = closing.odds_american,
          closing_spread = closing.spread,
          closing_captured_at = closing.captured_at
      FROM closing
      WHERE p.id = closing.pick_id
      RETURNING p.id
    `,
    [sport, beforeDate]
  );
  return result.rowCount ?? 0;
};

export const generateAiPicks = async ({
  sport = "MLB",
  maxPicks = 3,
  stakeCents = 10000,
  placeWagers = true,
  marketKey,
  forDate,
  sortBy = "score",
  uniqueGames = false,
  stakeFractionOfBalance,
  lockWindowMinutes = 60,
  aiWagerMinConfidence = dailyAiWagerMinConfidence,
  aiStraightBankrollFraction = dailyAiStraightBankrollFraction,
  aiRoundRobinBankrollFraction = 0.25,
  aiRoundRobinPicks = dailyAiRoundRobinPicks
}: {
  sport?: "MLB" | "NHL" | "NFL" | "NBA" | "NCAAMB" | "NCAAF";
  maxPicks?: number;
  stakeCents?: number;
  placeWagers?: boolean;
  marketKey?: "h2h" | "spreads";
  forDate?: string;
  sortBy?: "score" | "confidence";
  uniqueGames?: boolean;
  stakeFractionOfBalance?: number;
  lockWindowMinutes?: number;
  aiWagerMinConfidence?: number;
  aiStraightBankrollFraction?: number;
  aiRoundRobinBankrollFraction?: number;
  aiRoundRobinPicks?: number;
} = {}) => {
  // Basketball models are observation-only until they have enough tracked results to validate.
  if (sport === "NBA" || sport === "NCAAMB") placeWagers = false;
  const result = await transaction(async (client) => {
    const runId = randomUUID();
    const today = forDate ?? centralDate();
    const activeModelVersion = modelVersionForDate(today);
    const now = new Date();

    const run = await client.query<{ id: string }>(
      `
        INSERT INTO ai_model_run (id, model_version, sport, run_for, notes)
        VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (model_version, sport, run_for)
        DO UPDATE SET created_at = now(), notes = EXCLUDED.notes
        RETURNING id
      `,
      [
        runId,
        activeModelVersion,
        sport,
        today,
        activeModelVersion === modelVersion
          ? "Transparent heuristic v8 using calibrated MLB confidence, market-specific profiles, MLB starter/lineup context, and football spread-margin context"
          : "Transparent heuristic using market, recent form, rest, and venue-change features"
      ]
    );

    const activeLines = await client.query<CandidateLine>(
      `
        SELECT
          id,
          provider_event_id,
          sport,
          starts_at,
          home_team,
          away_team,
          favorite_team AS selected_team,
          spread,
          odds_american,
          market_key
        FROM game_line
        WHERE is_active = true
          AND sport = $1
          AND starts_at > now()
          AND (starts_at AT TIME ZONE 'America/Chicago')::date = $2::date
          AND ($3::text IS NULL OR market_key = $3::text)
          AND ($1::text NOT IN ('NFL', 'NCAAF', 'NBA', 'NCAAMB') OR market_key = 'spreads')
        ORDER BY starts_at ASC, market_key ASC
      `,
      [sport, today, marketKey ?? null]
    );

    const eventMarketCounts = new Map<string, number>();
    for (const line of activeLines.rows) {
      eventMarketCounts.set(eventKey(line), (eventMarketCounts.get(eventKey(line)) ?? 0) + 1);
    }

    const mlbContexts = await buildMlbContexts(client, activeLines.rows);
    const nhlContexts = await buildNhlContexts(client, activeLines.rows);
    const footballContexts = await buildFootballContexts(client, activeLines.rows);
    const basketballContexts = await buildBasketballContexts(client, activeLines.rows);
    const ncaambContexts = await buildNcaambContexts(client, activeLines.rows);
    const confidenceCalibration = activeModelVersion === modelVersion
      ? await buildConfidenceCalibration(client, today)
      : undefined;
    const scored = activeLines.rows
      .map((line) => scoreLine(line, eventMarketCounts, isFootballSpreadSport(line.sport)
        ? footballContexts.get(line.id) ?? null
        : line.sport === "NHL"
          ? nhlContexts.get(line.id) ?? null
          : line.sport === "NBA"
            ? basketballContexts.get(line.id) ?? null
          : line.sport === "NCAAMB"
            ? ncaambContexts.get(line.id) ?? null
          : mlbContexts.get(line.id) ?? null, {
        modelVersion: activeModelVersion,
        confidenceCalibration
      }))
      .sort((a, b) =>
        sport === "NHL"
          ? b.score - a.score || b.confidence - a.confidence
          : sortBy === "confidence"
          ? b.confidence - a.confidence || b.score - a.score
          : b.score - a.score || b.confidence - a.confidence
      );

    for (const candidate of scored) {
      await client.query(
        `
          INSERT INTO ai_pick_candidate (
            id, run_id, game_line_id, selected_team, score, confidence,
            implied_probability, fair_probability, edge, features, reasons
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
          ON CONFLICT (run_id, game_line_id) DO UPDATE SET
            score = EXCLUDED.score,
            confidence = EXCLUDED.confidence,
            implied_probability = EXCLUDED.implied_probability,
            fair_probability = EXCLUDED.fair_probability,
            edge = EXCLUDED.edge,
            features = EXCLUDED.features,
            reasons = EXCLUDED.reasons
        `,
        [
          randomUUID(),
          run.rows[0].id,
          candidate.id,
          candidate.selected_team,
          candidate.score,
          candidate.confidence,
          candidate.impliedProbability,
          candidate.fairProbability,
          candidate.edge,
          JSON.stringify(candidate.features),
          candidate.reasons
        ]
      );
    }

    const lockedResult = await client.query<{
      game_line_id: string;
      provider_event_id: string | null;
      starts_at: Date;
      away_team: string;
      home_team: string;
      selected_team: string;
    }>(
      `
        SELECT p.game_line_id, gl.provider_event_id, gl.starts_at, gl.away_team, gl.home_team, p.selected_team
        FROM ai_pick p
        JOIN game_line gl ON gl.id = p.game_line_id
        WHERE p.published_for = $1
          AND p.locked_at IS NOT NULL
          AND p.wager_id IS NOT NULL
          AND gl.sport = $2
      `,
      [today, sport]
    );
    const lockedGameKeys = new Set(lockedResult.rows.map((pick) => gameKeyForPick(pick)));
    const openSlots = Math.max(0, maxPicks - lockedGameKeys.size);
    const addUniquePick = (acc: ScoredCandidate[], candidate: ScoredCandidate, limit?: number) => {
      if (limit !== undefined && acc.length >= limit) {
        return;
      }
      const gameKey = gameKeyForPick(candidate);
      if (lockedGameKeys.has(gameKey)) {
        return;
      }
      if ((uniqueGames || candidate.sport === "NHL") && acc.some((pick) => gameKeyForPick(pick) === gameKey)) {
        return;
      }
      acc.push(candidate);
    };

    const projected = scored.reduce<ScoredCandidate[]>((acc, candidate) => {
      if (!isAiWagerEligible(candidate, aiWagerMinConfidence)) {
        return acc;
      }
      addUniquePick(acc, candidate, openSlots);
      return acc;
    }, []);
    const wageringCandidates = scored.reduce<ScoredCandidate[]>((acc, candidate) => {
      if (isAiWagerEligible(candidate, aiWagerMinConfidence)) {
        addUniquePick(acc, candidate);
      }
      return acc;
    }, []);
    const selected = [...projected];
    for (const candidate of wageringCandidates) {
      addUniquePick(selected, candidate);
    }

    const aiUser = await client.query<{ id: string }>("SELECT id FROM app_user WHERE username = $1 AND role = 'system'", [
      config.aiUsername
    ]);
    const aiEntry = placeWagers && aiUser.rowCount ? await ensureWeeklyEntry(client, aiUser.rows[0].id) : null;
    const existingDailyAiStraightWagers = placeWagers && aiUser.rowCount
      ? await client.query<{
        stake_cents: number;
        provider_event_id: string | null;
        starts_at: Date;
        away_team: string;
        home_team: string;
        selected_team: string;
      }>(
        `
          SELECT
            w.stake_cents,
            gl.provider_event_id,
            gl.starts_at,
            gl.away_team,
            gl.home_team,
            wl.selected_team
          FROM wager w
          JOIN wager_leg wl ON wl.wager_id = w.id
          JOIN game_line gl ON gl.id = wl.game_line_id
          WHERE w.user_id = $1
            AND w.kind = 'straight'
            AND (w.placed_at AT TIME ZONE 'America/Chicago')::date = $2::date
            AND gl.sport = $3
        `,
        [aiUser.rows[0].id, today, sport]
      )
      : null;
    const existingDailyAiRoundRobin = placeWagers && aiUser.rowCount
      ? await client.query<{ id: string; round_robin_stake_per_way_cents: number | null }>(
        `
          SELECT w.id, w.round_robin_stake_per_way_cents
          FROM wager w
          WHERE w.user_id = $1
            AND w.kind = 'round_robin'
            AND (w.placed_at AT TIME ZONE 'America/Chicago')::date = $2::date
          ORDER BY w.placed_at ASC
          LIMIT 1
        `,
        [aiUser.rows[0].id, today]
      )
      : null;
    const existingDailyAiParlay = placeWagers && aiUser.rowCount
      ? await client.query<{ id: string; stake_cents: number }>(
        `
          SELECT w.id, w.stake_cents
          FROM wager w
          WHERE w.user_id = $1
            AND w.kind = 'parlay'
            AND (w.placed_at AT TIME ZONE 'America/Chicago')::date = $2::date
          ORDER BY w.placed_at ASC
          LIMIT 1
        `,
        [aiUser.rows[0].id, today]
      )
      : null;
    const dailyAiStake = placeWagers && aiUser.rowCount
      ? await client.query<{ total_stake_cents: string | null }>(
        `
          SELECT COALESCE(sum(w.stake_cents), 0)::text AS total_stake_cents
          FROM wager w
          WHERE w.user_id = $1
            AND (w.placed_at AT TIME ZONE 'America/Chicago')::date = $2::date
        `,
        [aiUser.rows[0].id, today]
      )
      : null;
    const dailyAiBankroll = placeWagers && aiUser.rowCount && aiEntry
      ? await client.query<{ starting_balance_cents: number }>(
        `
          INSERT INTO ai_daily_bankroll (id, user_id, bankroll_date, starting_balance_cents)
          VALUES ($1, $2, $3, $4)
          ON CONFLICT (user_id, bankroll_date) DO UPDATE
          SET user_id = EXCLUDED.user_id
          RETURNING starting_balance_cents
        `,
        [
          randomUUID(),
          aiUser.rows[0].id,
          today,
          aiEntry.balance_cents + Number(dailyAiStake?.rows[0]?.total_stake_cents ?? 0)
        ]
      )
      : null;
    const dailyStartingBankrollCents = dailyAiBankroll?.rows[0]?.starting_balance_cents ?? 0;
    const existingStraightStakeCents = existingDailyAiStraightWagers?.rows.reduce(
      (total, wager) => total + wager.stake_cents,
      0
    ) ?? 0;
    const existingStraightGameKeys = new Set(existingDailyAiStraightWagers?.rows.map((wager) => gameKeyForPick(wager)) ?? []);
    const existingStraightTeamKeys = new Set(existingDailyAiStraightWagers?.rows.map((wager) => teamKeyForPick(wager)) ?? []);
    const pendingLockedStraightPicks = placeWagers && aiUser.rowCount
      ? await client.query<{
        game_line_id: string;
        provider_event_id: string | null;
        starts_at: Date;
        away_team: string;
        home_team: string;
        selected_team: string;
      }>(
        `
          SELECT
            p.game_line_id,
            gl.provider_event_id,
            gl.starts_at,
            gl.away_team,
            gl.home_team,
            p.selected_team
          FROM ai_pick p
          JOIN game_line gl ON gl.id = p.game_line_id
          WHERE p.published_for = $1
            AND p.locked_at IS NOT NULL
            AND p.wager_id IS NULL
            AND p.confidence >= $2
            AND gl.sport = $3
            AND (
              (gl.sport IN ('NFL', 'NCAAF') AND gl.market_key = 'spreads')
              OR (gl.sport NOT IN ('NFL', 'NCAAF') AND gl.market_key = 'h2h')
            )
            AND gl.starts_at > now()
        `,
        [today, aiWagerMinConfidence, sport]
      )
      : null;
    const pendingStraightGameKeys = new Set<string>();
    for (const pick of pendingLockedStraightPicks?.rows ?? []) {
      if (!existingStraightGameKeys.has(gameKeyForPick(pick)) && !existingStraightTeamKeys.has(teamKeyForPick(pick))) {
        pendingStraightGameKeys.add(gameKeyForPick(pick));
      }
    }
    const newStraightWagerSlotKeys = new Set<string>();
    for (const candidate of wageringCandidates) {
      if (!existingStraightGameKeys.has(gameKeyForPick(candidate)) && !existingStraightTeamKeys.has(teamKeyForPick(candidate))) {
        newStraightWagerSlotKeys.add(gameKeyForPick(candidate));
      }
    }
    for (const gameKey of pendingStraightGameKeys) {
      if (!existingStraightGameKeys.has(gameKey)) {
        newStraightWagerSlotKeys.add(gameKey);
      }
    }
    const effectiveDailyStraightBankrollFraction = dailyAiStraightBankrollFractionForStartingBankroll(
      dailyStartingBankrollCents,
      aiStraightBankrollFraction
    );
    const dailyStraightBudgetCents = Math.floor(dailyStartingBankrollCents * effectiveDailyStraightBankrollFraction);
    const maxStraightStakeCents = Math.floor(dailyStartingBankrollCents * dailyAiMaxStraightWagerBankrollFraction);
    const remainingDailyStraightBudgetCents = Math.max(0, dailyStraightBudgetCents - existingStraightStakeCents);
    const straightBufferSlots = 1;
    const plannedStraightSlots = Math.max(
      existingStraightGameKeys.size + newStraightWagerSlotKeys.size + straightBufferSlots,
      1
    );
    const uncappedPlannedStraightStakeCents = dailyStraightBudgetCents > 0
      ? Math.max(1, Math.floor(dailyStraightBudgetCents / plannedStraightSlots))
      : 0;
    const plannedStraightStakeCents = uncappedPlannedStraightStakeCents > 0
      ? Math.max(1, Math.min(uncappedPlannedStraightStakeCents, maxStraightStakeCents))
      : 0;
    const dailyStraightPlan = placeWagers && aiUser.rowCount && aiEntry && plannedStraightStakeCents > 0
      ? await client.query<{ straight_wager_stake_cents: number | null; straight_wager_slots: number | null }>(
        `
          UPDATE ai_daily_bankroll
          SET
            straight_wager_stake_cents = CASE
              WHEN $5::integer = 0 THEN $3
              ELSE COALESCE(straight_wager_stake_cents, $3)
            END,
            straight_wager_slots = CASE
              WHEN $5::integer = 0 THEN $4
              ELSE COALESCE(straight_wager_slots, $4)
            END
          WHERE user_id = $1
            AND bankroll_date = $2::date
          RETURNING straight_wager_stake_cents, straight_wager_slots
        `,
        [aiUser.rows[0].id, today, plannedStraightStakeCents, plannedStraightSlots, existingStraightStakeCents]
      )
      : null;
    const anchoredStraightStakeCents = dailyStraightPlan?.rows[0]?.straight_wager_stake_cents ?? plannedStraightStakeCents;
    const cappedAnchoredStraightStakeCents = anchoredStraightStakeCents > 0
      ? Math.max(1, Math.min(anchoredStraightStakeCents, maxStraightStakeCents))
      : 0;
    const dailyStraightStakeCents = aiEntry && newStraightWagerSlotKeys.size > 0 && anchoredStraightStakeCents > 0
      ? remainingDailyStraightBudgetCents >= cappedAnchoredStraightStakeCents ? cappedAnchoredStraightStakeCents : 0
      : aiEntry && stakeFractionOfBalance !== undefined
      ? Math.max(1, Math.floor(aiEntry.balance_cents * stakeFractionOfBalance))
      : stakeCents;
    const roundRobinCandidateRejectCounts = new Map<string, number>();
    const roundRobinCandidates = wageringCandidates.filter((candidate) => {
      const reason = aiRoundRobinCandidateRejectionReason(candidate);
      if (reason) {
        roundRobinCandidateRejectCounts.set(reason, (roundRobinCandidateRejectCounts.get(reason) ?? 0) + 1);
        return false;
      }
      return true;
    });
    const roundRobinGameKeys = new Set<string>();
    const roundRobinTeamKeys = new Set<string>();
    const roundRobinPicks = roundRobinCandidates.reduce<ScoredCandidate[]>((acc, candidate) => {
      if (acc.length >= aiRoundRobinPicks) {
        return acc;
      }
      const gameKey = gameKeyForPick(candidate);
      const selectedTeamKey = teamKeyForPick(candidate);
      if (roundRobinGameKeys.has(gameKey) || roundRobinTeamKeys.has(selectedTeamKey)) {
        return acc;
      }
      roundRobinGameKeys.add(gameKey);
      roundRobinTeamKeys.add(selectedTeamKey);
      acc.push(candidate);
      return acc;
    }, []);
    const dailyRoundRobinWays = roundRobinPicks.length === aiRoundRobinPicks
      ? roundRobinWays(roundRobinPicks.length, roundRobinPicks.length, 2)
      : 0;
    const dailyRoundRobinExpectedRoi = dailyRoundRobinWays > 0
      ? expectedRoundRobinRoi(roundRobinPicks, roundRobinPicks.length, 2)
      : null;
    const dailyRoundRobinStakePerWayCents = existingDailyAiRoundRobin?.rowCount
      ? existingDailyAiRoundRobin.rows[0].round_robin_stake_per_way_cents ?? 0
      : dailyRoundRobinWays > 0
        ? Math.max(1, Math.floor((dailyStartingBankrollCents * aiRoundRobinBankrollFraction) / dailyRoundRobinWays))
        : 0;
    const parlayPicks: ScoredCandidate[] = [];
    const dailyParlayStakeCents = existingDailyAiParlay?.rowCount
      ? existingDailyAiParlay.rows[0].stake_cents
      : dailyStartingBankrollCents > 0
        ? Math.max(1, Math.floor(dailyStartingBankrollCents * dailyAiParlayBankrollFraction))
        : 0;

    await client.query(
      `
        DELETE FROM ai_pick p
        USING game_line gl
        WHERE gl.id = p.game_line_id
          AND gl.sport = $1
          AND p.published_for = $2
          AND p.locked_at IS NULL
          AND NOT EXISTS (
            SELECT 1
            FROM reddit_pick_track rpt
            WHERE rpt.ai_pick_id = p.id
              AND rpt.locked_at IS NOT NULL
          )
          AND NOT EXISTS (
            SELECT 1
            FROM reddit_parlay_leg_track rplt
            JOIN reddit_parlay_track rpt ON rpt.id = rplt.parlay_id
            WHERE rplt.ai_pick_id = p.id
              AND rpt.locked_at IS NOT NULL
          )
      `,
      [sport, today]
    );

    const published: PublishedAiPick[] = [];
    let dailyRoundRobinWagerId = existingDailyAiRoundRobin?.rows[0]?.id ?? null;
    let dailyParlayWagerId = existingDailyAiParlay?.rows[0]?.id ?? null;
    const shouldLockRoundRobin = dailyAiRoundRobinEnabled
      && roundRobinPicks.length === aiRoundRobinPicks
      && dailyRoundRobinWays > 0
      && dailyRoundRobinExpectedRoi !== null
      && dailyRoundRobinExpectedRoi >= dailyAiRoundRobinMinExpectedRoi
      && now >= new Date(Math.min(...roundRobinPicks.map((pick) => pick.starts_at.getTime() - lockWindowMinutes * 60 * 1000)))
      && roundRobinPicks.every((pick) => now < pick.starts_at);
    let dailyRoundRobinSkippedReason: string | null = null;
    if (!dailyAiRoundRobinEnabled) {
      dailyRoundRobinSkippedReason = "round robin disabled";
    } else if (roundRobinPicks.length < aiRoundRobinPicks) {
      const rejectionSummary = [...roundRobinCandidateRejectCounts.entries()]
        .map(([reason, count]) => `${reason}: ${count}`)
        .join("; ");
      dailyRoundRobinSkippedReason = `only ${roundRobinPicks.length} package-eligible picks available${rejectionSummary ? ` (${rejectionSummary})` : ""}`;
    } else if (!dailyRoundRobinWays) {
      dailyRoundRobinSkippedReason = "no round robin ways calculated";
    } else if (dailyRoundRobinExpectedRoi === null) {
      dailyRoundRobinSkippedReason = "round robin expected value unavailable";
    } else if (dailyRoundRobinExpectedRoi < dailyAiRoundRobinMinExpectedRoi) {
      dailyRoundRobinSkippedReason = `round robin expected ROI ${(dailyRoundRobinExpectedRoi * 100).toFixed(1)}% below ${(dailyAiRoundRobinMinExpectedRoi * 100).toFixed(1)}% threshold`;
    } else if (now < new Date(Math.min(...roundRobinPicks.map((pick) => pick.starts_at.getTime() - lockWindowMinutes * 60 * 1000)))) {
      dailyRoundRobinSkippedReason = "before round robin lock window";
    } else if (!roundRobinPicks.every((pick) => now < pick.starts_at)) {
      dailyRoundRobinSkippedReason = "one or more round robin picks already started";
    } else if (!placeWagers) {
      dailyRoundRobinSkippedReason = "wager placement disabled";
    } else if (!aiUser.rowCount) {
      dailyRoundRobinSkippedReason = "system user missing";
    } else if (dailyRoundRobinWagerId) {
      dailyRoundRobinSkippedReason = "round robin already placed";
    } else if (dailyRoundRobinStakePerWayCents <= 0) {
      dailyRoundRobinSkippedReason = "round robin stake per way is zero";
    }

    if (
      shouldLockRoundRobin
      && placeWagers
      && aiUser.rowCount
      && !dailyRoundRobinWagerId
      && dailyRoundRobinStakePerWayCents > 0
    ) {
      dailyRoundRobinWagerId = await placeAiRoundRobinWager(
        client,
        aiUser.rows[0].id,
        roundRobinPicks,
        dailyRoundRobinStakePerWayCents
      );
      if (!dailyRoundRobinWagerId) {
        dailyRoundRobinSkippedReason = "insufficient bankroll for round robin";
      }
    }

    const shouldLockDailyParlay = false;
    const dailyParlaySkippedReason = dailyParlayWagerId ? null : "handled after all daily sports are evaluated";

    for (const candidate of selected) {
      const lockAt = new Date(candidate.starts_at.getTime() - lockWindowMinutes * 60 * 1000);
      const shouldLock = now >= lockAt && now < candidate.starts_at;
      const shouldWagerStraight = shouldLock && isAiWagerEligible(candidate, aiWagerMinConfidence);
      let wagerId: string | null = null;
      let wagerSkippedReason: string | null = null;

      if (
        shouldWagerStraight
        && dailyStraightStakeCents > 0
        && placeWagers
        && aiUser.rowCount
        && !existingStraightTeamKeys.has(teamKeyForPick(candidate))
      ) {
        const existing = await client.query<{ wager_id: string | null }>(
          `
            SELECT w.id AS wager_id
            FROM wager w
            JOIN wager_leg wl ON wl.wager_id = w.id
            JOIN game_line gl ON gl.id = wl.game_line_id
            WHERE w.user_id = $1 AND wl.game_line_id = $2
              AND w.kind = 'straight'
              AND (w.placed_at AT TIME ZONE 'America/Chicago')::date = $3::date
            UNION ALL
            SELECT w.id AS wager_id
            FROM wager w
            JOIN wager_leg wl ON wl.wager_id = w.id
            JOIN game_line gl ON gl.id = wl.game_line_id
            WHERE w.user_id = $1
              AND w.kind = 'straight'
              AND (w.placed_at AT TIME ZONE 'America/Chicago')::date = $3::date
              AND gl.sport = $4
              AND gl.away_team = $5
              AND gl.home_team = $6
              AND gl.starts_at BETWEEN $7::timestamptz - interval '3 hours' AND $7::timestamptz + interval '3 hours'
            LIMIT 1
          `,
          [
            aiUser.rows[0].id,
            candidate.id,
            today,
            candidate.sport,
            candidate.away_team,
            candidate.home_team,
            candidate.starts_at
          ]
        );
        wagerId = existing.rows[0]?.wager_id ?? null;
        if (!wagerId) {
          wagerId = await placeAiWager(client, aiUser.rows[0].id, candidate, dailyStraightStakeCents);
          if (wagerId) {
            existingStraightTeamKeys.add(teamKeyForPick(candidate));
            existingStraightGameKeys.add(gameKeyForPick(candidate));
          }
        }
      }
      if (shouldWagerStraight && !wagerId) {
        if (!placeWagers) {
          wagerSkippedReason = "wager placement disabled";
        } else if (!aiUser.rowCount) {
          wagerSkippedReason = "system user missing";
        } else if (existingStraightTeamKeys.has(teamKeyForPick(candidate))) {
          wagerSkippedReason = "team already wagered today";
        } else if (dailyStraightStakeCents <= 0) {
          wagerSkippedReason = "daily straight budget exhausted";
        } else {
          wagerSkippedReason = "wager was not placed";
        }
      }

      const features = wagerSkippedReason
        ? { ...candidate.features, aiWagerSkippedReason: wagerSkippedReason }
        : candidate.features;

      const explanationInput = {
        sport: candidate.sport,
        selectedTeam: candidate.selected_team,
        score: Number(candidate.score.toFixed(4)),
        confidence: Number(candidate.confidence.toFixed(4)),
        edge: Number(candidate.edge.toFixed(4)),
        reasons: candidate.reasons,
        awayTeam: candidate.away_team,
        homeTeam: candidate.home_team,
        marketKey: candidate.market_key,
        spread: candidate.spread,
        oddsAmerican: candidate.odds_american,
        startsAt: candidate.starts_at.toISOString(),
        features
      };
      const explanation = isFootballSpreadSport(candidate.sport)
        ? fallbackNcaafExplanation(explanationInput)
        : candidate.sport === "NHL"
          ? fallbackNhlExplanation(explanationInput)
          : fallbackAiExplanation(explanationInput);
      const pickResult = await client.query<{ id: string }>(
        `
          INSERT INTO ai_pick (
            id, game_line_id, selected_team, published_for, run_id, score,
            confidence, reasons, features, locked_at, wager_id, explanation,
            model_version, locked_odds_american, locked_spread, locked_line_captured_at
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
          ON CONFLICT (game_line_id, published_for) DO UPDATE SET
            selected_team = EXCLUDED.selected_team,
            run_id = EXCLUDED.run_id,
            score = EXCLUDED.score,
            confidence = EXCLUDED.confidence,
            reasons = EXCLUDED.reasons,
            features = EXCLUDED.features,
            locked_at = COALESCE(ai_pick.locked_at, EXCLUDED.locked_at),
            wager_id = COALESCE(ai_pick.wager_id, EXCLUDED.wager_id),
            explanation = EXCLUDED.explanation,
            model_version = COALESCE(ai_pick.model_version, EXCLUDED.model_version),
            locked_odds_american = COALESCE(ai_pick.locked_odds_american, EXCLUDED.locked_odds_american),
            locked_spread = COALESCE(ai_pick.locked_spread, EXCLUDED.locked_spread),
            locked_line_captured_at = COALESCE(ai_pick.locked_line_captured_at, EXCLUDED.locked_line_captured_at)
          RETURNING id
        `,
        [
          randomUUID(),
          candidate.id,
          candidate.selected_team,
          today,
          run.rows[0].id,
          candidate.score,
          candidate.confidence,
          candidate.reasons,
          JSON.stringify(features),
          shouldLock ? now : null,
          wagerId,
          explanation,
          activeModelVersion,
          shouldLock ? candidate.odds_american : null,
          shouldLock ? candidate.spread : null,
          shouldLock ? now : null
        ]
      );
      published.push({
        id: pickResult.rows[0].id,
        gameLineId: candidate.id,
        sport: candidate.sport,
        selectedTeam: candidate.selected_team,
        score: Number(candidate.score.toFixed(4)),
        confidence: Number(candidate.confidence.toFixed(4)),
        edge: Number(candidate.edge.toFixed(4)),
        stakeCents: shouldWagerStraight && placeWagers ? dailyStraightStakeCents : 0,
        locked: shouldLock,
        wagerId,
        reasons: candidate.reasons,
        explanation,
        awayTeam: candidate.away_team,
        homeTeam: candidate.home_team,
        marketKey: candidate.market_key,
        spread: candidate.spread,
        oddsAmerican: candidate.odds_american,
        startsAt: candidate.starts_at.toISOString(),
        features
      });
    }

    const result = {
      runId: run.rows[0].id,
      modelVersion: activeModelVersion,
      candidates: scored.length,
      locked: lockedGameKeys.size + published.filter((pick) => pick.locked).length,
      projected: published.filter((pick) => !pick.locked).length,
      dailyRoundRobin: {
        enabled: dailyAiRoundRobinEnabled,
        requiredPicks: aiRoundRobinPicks,
        eligiblePicks: wageringCandidates.length,
        packageEligiblePicks: roundRobinCandidates.length,
        selectedPicks: roundRobinPicks.length,
        ways: dailyRoundRobinWays,
        expectedRoi: dailyRoundRobinExpectedRoi === null ? null : Number(dailyRoundRobinExpectedRoi.toFixed(4)),
        minExpectedRoi: dailyAiRoundRobinMinExpectedRoi,
        oddsRange: {
          minAmerican: dailyAiRoundRobinMinOddsAmerican,
          maxAmerican: dailyAiRoundRobinMaxOddsAmerican
        },
        stakePerWayCents: dailyRoundRobinStakePerWayCents,
        wagerId: dailyRoundRobinWagerId,
        shouldLock: shouldLockRoundRobin,
        skippedReason: dailyRoundRobinWagerId ? null : dailyRoundRobinSkippedReason
      },
      dailyParlay: {
        enabled: true,
        requiredPicks: dailyAiParlayPicks,
        selectedPicks: parlayPicks.length,
        bankrollFraction: dailyAiParlayBankrollFraction,
        stakeCents: dailyParlayStakeCents,
        wagerId: dailyParlayWagerId,
        shouldLock: shouldLockDailyParlay,
        skippedReason: dailyParlayWagerId ? null : dailyParlaySkippedReason
      },
      dailyStraight: {
        bankrollFraction: effectiveDailyStraightBankrollFraction,
        budgetCents: dailyStraightBudgetCents,
        remainingBudgetCents: remainingDailyStraightBudgetCents,
        maxStakeCents: maxStraightStakeCents,
        plannedSlots: dailyStraightPlan?.rows[0]?.straight_wager_slots ?? plannedStraightSlots,
        bufferSlots: straightBufferSlots,
        uncappedPlannedStakeCents: uncappedPlannedStraightStakeCents,
        plannedStakeCents: cappedAnchoredStraightStakeCents,
        stakeCents: dailyStraightStakeCents
      },
      published
    };

    return result;
  });

  const published = await enrichPublishedExplanations(result.published);
  return { ...result, published };
};

export const snapshotAiCandidates = async ({
  sport = "MLB",
  source = "manual"
}: {
  sport?: "MLB" | "NHL" | "NFL" | "NBA" | "NCAAMB" | "NCAAF";
  source?: string;
} = {}) => {
  return transaction(async (client) => {
    const today = centralDate();
    const activeModelVersion = modelVersionForDate(today);
    const activeLines = await client.query<CandidateLine>(
      `
        SELECT
          id,
          provider_event_id,
          sport,
          starts_at,
          home_team,
          away_team,
          favorite_team AS selected_team,
          spread,
          odds_american,
          market_key
        FROM game_line
        WHERE is_active = true
          AND sport = $1
          AND starts_at > now()
          AND ($1::text NOT IN ('NFL', 'NCAAF', 'NBA', 'NCAAMB') OR market_key = 'spreads')
        ORDER BY starts_at ASC, market_key ASC
      `,
      [sport]
    );

    const eventMarketCounts = new Map<string, number>();
    for (const line of activeLines.rows) {
      eventMarketCounts.set(eventKey(line), (eventMarketCounts.get(eventKey(line)) ?? 0) + 1);
    }

    const mlbContexts = await buildMlbContexts(client, activeLines.rows);
    const nhlContexts = await buildNhlContexts(client, activeLines.rows);
    const footballContexts = await buildFootballContexts(client, activeLines.rows);
    const basketballContexts = await buildBasketballContexts(client, activeLines.rows);
    const ncaambContexts = await buildNcaambContexts(client, activeLines.rows);
    const confidenceCalibration = activeModelVersion === modelVersion
      ? await buildConfidenceCalibration(client, today)
      : undefined;
    const scored = activeLines.rows.map((line) => scoreLine(line, eventMarketCounts, isFootballSpreadSport(line.sport)
      ? footballContexts.get(line.id) ?? null
      : line.sport === "NHL"
        ? nhlContexts.get(line.id) ?? null
        : line.sport === "NBA"
          ? basketballContexts.get(line.id) ?? null
        : line.sport === "NCAAMB"
          ? ncaambContexts.get(line.id) ?? null
        : mlbContexts.get(line.id) ?? null, {
      modelVersion: activeModelVersion,
      confidenceCalibration
    }));
    const capturedAt = new Date();

    for (const candidate of scored) {
      await client.query(
        `
          INSERT INTO ai_candidate_snapshot (
            id, captured_at, model_version, sport, game_line_id, provider_event_id,
            market_key, selected_team, away_team, home_team, starts_at,
            odds_american, spread, score, confidence, implied_probability,
            fair_probability, edge, features, reasons, source
          )
          VALUES (
            $1, $2, $3, $4, $5, $6,
            $7, $8, $9, $10, $11,
            $12, $13, $14, $15, $16,
            $17, $18, $19::jsonb, $20, $21
          )
        `,
        [
          randomUUID(),
          capturedAt,
          activeModelVersion,
          candidate.sport,
          candidate.id,
          candidate.provider_event_id,
          candidate.market_key,
          candidate.selected_team,
          candidate.away_team,
          candidate.home_team,
          candidate.starts_at,
          candidate.odds_american,
          candidate.spread,
          candidate.score,
          candidate.confidence,
          candidate.impliedProbability,
          candidate.fairProbability,
          candidate.edge,
          JSON.stringify(candidate.features),
          candidate.reasons,
          source
        ]
      );
    }

    const closingLinesUpdated = await updateAiPickClosingLines(client, sport, today);

    return {
      capturedAt: capturedAt.toISOString(),
      modelVersion: activeModelVersion,
      sport,
      snapshots: scored.length,
      closingLinesUpdated
    };
  });
};

export const recordDailyChinePicks = async (forDate = centralDate()) => {
  return transaction(async (client) => {
    await primeCollegeTeamAliases(client);
    const ncaambScheduleKeys = await fetchCollegeScheduleEventKeys("NCAAMB", forDate);

    // NCAAMB is intentionally spread-only. Remove pre-model moneyline snapshots
    // instead of leaving unsupported picks visible when no spread is available.
    await client.query(`
      DELETE FROM chine_daily_pick
      WHERE pick_date = $1::date
        AND sport = 'NCAAMB'
        AND market_key <> 'spreads'
    `, [forDate]);

    await client.query(`
      DELETE FROM chine_daily_pick
      WHERE pick_date = $1::date
        AND sport = 'NCAAMB'
        AND NOT (game_key = ANY($2::text[]))
    `, [forDate, [...ncaambScheduleKeys]]);

    const existingCollegePicks = await client.query<{
      id: string; awayTeam: string; homeTeam: string; startsAt: Date; confidence: string;
    }>(`
      SELECT id, away_team AS "awayTeam", home_team AS "homeTeam",
        starts_at AS "startsAt", confidence::text
      FROM chine_daily_pick
      WHERE pick_date = $1::date AND sport = 'NCAAMB'
      ORDER BY confidence DESC, recorded_at ASC
    `, [forDate]);
    const existingByGame = new Map<string, typeof existingCollegePicks.rows>();
    for (const pick of existingCollegePicks.rows) {
      const teams = [
        collegeTeamKey("NCAAMB", pick.awayTeam),
        collegeTeamKey("NCAAMB", pick.homeTeam)
      ].sort();
      const key = `NCAAMB:${centralDate(pick.startsAt)}:${teams.join(":")}`;
      existingByGame.set(key, [...(existingByGame.get(key) ?? []), pick]);
    }
    for (const [key, picks] of existingByGame) {
      const [keeper, ...duplicates] = picks;
      if (!keeper) continue;
      if (duplicates.length) {
        await client.query(`DELETE FROM chine_daily_pick WHERE id = ANY($1::uuid[])`, [duplicates.map((pick) => pick.id)]);
      }
      await client.query(`UPDATE chine_daily_pick SET game_key = $1 WHERE id = $2 AND game_key <> $1`, [key, keeper.id]);
    }

    const activeModelVersion = modelVersionForDate(forDate);
    const lines = await client.query<CandidateLine>(
      `
        SELECT
          id,
          provider_event_id,
          sport,
          starts_at,
          home_team,
          away_team,
          favorite_team AS selected_team,
          spread,
          odds_american,
          market_key
        FROM game_line
        WHERE is_active = true
          AND sport IN ('MLB', 'NHL', 'NFL', 'NBA', 'NCAAMB', 'NCAAF')
          AND starts_at > now()
          AND (starts_at AT TIME ZONE 'America/Chicago')::date = $1::date
          AND (
            (sport IN ('NFL', 'NCAAF', 'NBA') AND market_key = 'spreads')
            OR (sport = 'NCAAMB' AND market_key = 'spreads')
            OR (sport = 'NHL' AND market_key IN ('h2h', 'spreads'))
            OR (sport = 'MLB' AND market_key = 'h2h')
          )
        ORDER BY starts_at ASC, sport ASC
      `,
      [forDate]
    );

    const eligibleLines = lines.rows.filter((line) => (
      line.sport !== "NCAAMB" || ncaambScheduleKeys.has(eventKey(line))
    ));

    if (!eligibleLines.length) return { recorded: 0 };

    const eventMarketCounts = new Map<string, number>();
    for (const line of eligibleLines) {
      eventMarketCounts.set(eventKey(line), (eventMarketCounts.get(eventKey(line)) ?? 0) + 1);
    }

    const mlbLines = eligibleLines.filter((line) => line.sport === "MLB");
    const nhlLines = eligibleLines.filter((line) => line.sport === "NHL");
    const footballLines = eligibleLines.filter((line) => isFootballSpreadSport(line.sport));
    const mlbContexts = await buildMlbContexts(client, mlbLines);
    const nhlContexts = await buildNhlContexts(client, nhlLines);
    const footballContexts = await buildFootballContexts(client, footballLines);
    const basketballContexts = await buildBasketballContexts(client, eligibleLines);
    const ncaambContexts = await buildNcaambContexts(client, eligibleLines);
    const confidenceCalibration = activeModelVersion === modelVersion
      ? await buildConfidenceCalibration(client, forDate)
      : undefined;

    const scored = eligibleLines.map((line) => scoreLine(
      line,
      eventMarketCounts,
      isFootballSpreadSport(line.sport)
        ? footballContexts.get(line.id) ?? null
        : line.sport === "NHL"
          ? nhlContexts.get(line.id) ?? null
          : line.sport === "NBA"
            ? basketballContexts.get(line.id) ?? null
          : line.sport === "NCAAMB"
            ? ncaambContexts.get(line.id) ?? null
          : line.sport === "MLB"
            ? mlbContexts.get(line.id) ?? null
            : null,
      { modelVersion: activeModelVersion, confidenceCalibration }
    ));

    const bestByGame = new Map<string, ScoredCandidate>();
    for (const candidate of scored) {
      const key = eventKey(candidate);
      const current = bestByGame.get(key);
      const candidateLeads = candidate.sport === "NHL"
        ? !current || candidate.score > current.score || (candidate.score === current.score && candidate.confidence > current.confidence)
        : !current || candidate.confidence > current.confidence ||
          (candidate.confidence === current.confidence && candidate.score > current.score);
      if (candidateLeads) {
        bestByGame.set(key, candidate);
      }
    }

    let recorded = 0;
    for (const [gameKey, pick] of bestByGame) {
      const inserted = await client.query(
        `
          INSERT INTO chine_daily_pick (
            id, pick_date, sport, game_key, game_line_id, away_team, home_team,
            starts_at, selected_team, market_key, spread, odds_american,
            confidence, model_version
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
          ON CONFLICT (pick_date, sport, game_key) DO UPDATE SET
            game_line_id = EXCLUDED.game_line_id,
            away_team = EXCLUDED.away_team,
            home_team = EXCLUDED.home_team,
            starts_at = EXCLUDED.starts_at,
            selected_team = EXCLUDED.selected_team,
            market_key = EXCLUDED.market_key,
            spread = EXCLUDED.spread,
            odds_american = EXCLUDED.odds_american,
            confidence = EXCLUDED.confidence,
            model_version = EXCLUDED.model_version,
            recorded_at = now()
          WHERE chine_daily_pick.starts_at > now() + interval '10 minutes'
            AND NOT EXISTS (
              SELECT 1
              FROM live_game_state live
              WHERE live.sport = chine_daily_pick.sport
                AND (
                  (lower(live.away_team) = lower(chine_daily_pick.away_team)
                    AND lower(live.home_team) = lower(chine_daily_pick.home_team))
                  OR
                  (lower(live.away_team) = lower(chine_daily_pick.home_team)
                    AND lower(live.home_team) = lower(chine_daily_pick.away_team))
                )
                AND abs(extract(epoch FROM (live.starts_at - chine_daily_pick.starts_at))) <= 43200
                AND (
                  live.in_play = true
                  OR lower(coalesce(live.game_status, '')) NOT IN ('', 'scheduled', 'pre', 'pre-game', 'pregame')
                )
            )
          RETURNING id
        `,
        [
          randomUUID(), forDate, pick.sport, gameKey, pick.id, pick.away_team,
          pick.home_team, pick.starts_at, pick.selected_team, pick.market_key,
          pick.spread, pick.odds_american, pick.confidence, activeModelVersion
        ]
      );
      recorded += inserted.rowCount ?? 0;
    }

    return { recorded };
  });
};
