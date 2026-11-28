const ESPN_SCOREBOARD = "https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/scoreboard";

type EspnStat = { name?: string; displayValue?: string };
type EspnCompetitor = {
  score?: string;
  homeAway?: "home" | "away";
  team?: { id?: string; displayName?: string; shortDisplayName?: string };
  statistics?: EspnStat[];
};
type EspnEvent = {
  id?: string;
  date?: string;
  name?: string;
  status?: { type?: { completed?: boolean; state?: string; detail?: string } };
  competitions?: Array<{ competitors?: EspnCompetitor[] }>;
};

type TeamAggregate = {
  teamId: string;
  team: string;
  games: number;
  pointsFor: number;
  pointsAgainst: number;
  fieldGoalsMade: number;
  fieldGoalsAttempted: number;
  opponentFieldGoalsMade: number;
  opponentFieldGoalsAttempted: number;
};

export type NcaambMatchupComparison = {
  eventId: string;
  startsAt: string;
  matchup: string;
  team: string;
  opponent: string;
  games: number;
  opponentGames: number;
  offensivePpg: number;
  opponentDefensivePpg: number;
  scoringGap: number;
  blendedPoints: number;
  offensiveFgPct: number;
  opponentDefensiveFgPct: number;
  fieldGoalGap: number;
  blendedFgPct: number;
  comparisonIndex: number;
};

export type NcaambMatchupAnalysis = {
  date: string;
  throughDate: string;
  generatedAt: string;
  games: number;
  comparisons: NcaambMatchupComparison[];
};

const eventCache = new Map<string, { fetchedAt: number; events: EspnEvent[] }>();
const analysisCache = new Map<string, { fetchedAt: number; value: NcaambMatchupAnalysis }>();

const dateText = (date: Date) => date.toISOString().slice(0, 10);
const compactDate = (date: string) => date.replaceAll("-", "");
const round = (value: number, digits = 1) => Number(value.toFixed(digits));
const statNumber = (competitor: EspnCompetitor, name: string) => {
  const value = competitor.statistics?.find((stat) => stat.name === name)?.displayValue;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const fetchEvents = async (date: string, mutable: boolean) => {
  const cached = eventCache.get(date);
  const ttl = mutable ? 10 * 60_000 : 24 * 60 * 60_000;
  if (cached && Date.now() - cached.fetchedAt < ttl) return cached.events;
  const url = new URL(ESPN_SCOREBOARD);
  url.searchParams.set("dates", compactDate(date));
  url.searchParams.set("groups", "50");
  url.searchParams.set("limit", "500");
  const response = await fetch(url, { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`ESPN NCAAB scoreboard returned ${response.status}`);
  const payload = await response.json() as { events?: EspnEvent[] };
  const events = payload.events ?? [];
  eventCache.set(date, { fetchedAt: Date.now(), events });
  return events;
};

const seasonStartFor = (date: string) => {
  const selected = new Date(`${date}T12:00:00Z`);
  const year = selected.getUTCMonth() >= 6 ? selected.getUTCFullYear() : selected.getUTCFullYear() - 1;
  return `${year}-11-01`;
};

const datesBefore = (start: string, endExclusive: string) => {
  const dates: string[] = [];
  const cursor = new Date(`${start}T12:00:00Z`);
  const end = new Date(`${endExclusive}T12:00:00Z`);
  while (cursor < end) {
    dates.push(dateText(cursor));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
};

const addCompletedEvent = (aggregates: Map<string, TeamAggregate>, event: EspnEvent) => {
  if (!event.status?.type?.completed) return;
  const competitors = event.competitions?.[0]?.competitors ?? [];
  if (competitors.length !== 2) return;
  for (const competitor of competitors) {
    const opponent = competitors.find((candidate) => candidate !== competitor);
    const teamId = competitor.team?.id;
    const team = competitor.team?.displayName;
    if (!opponent || !teamId || !team) continue;
    const pointsFor = Number(competitor.score);
    const pointsAgainst = Number(opponent.score);
    const fieldGoalsMade = statNumber(competitor, "fieldGoalsMade");
    const fieldGoalsAttempted = statNumber(competitor, "fieldGoalsAttempted");
    const opponentFieldGoalsMade = statNumber(opponent, "fieldGoalsMade");
    const opponentFieldGoalsAttempted = statNumber(opponent, "fieldGoalsAttempted");
    if (![pointsFor, pointsAgainst].every(Number.isFinite) || fieldGoalsAttempted <= 0 || opponentFieldGoalsAttempted <= 0) continue;
    const aggregate = aggregates.get(teamId) ?? {
      teamId,
      team,
      games: 0,
      pointsFor: 0,
      pointsAgainst: 0,
      fieldGoalsMade: 0,
      fieldGoalsAttempted: 0,
      opponentFieldGoalsMade: 0,
      opponentFieldGoalsAttempted: 0
    };
    aggregate.games += 1;
    aggregate.pointsFor += pointsFor;
    aggregate.pointsAgainst += pointsAgainst;
    aggregate.fieldGoalsMade += fieldGoalsMade;
    aggregate.fieldGoalsAttempted += fieldGoalsAttempted;
    aggregate.opponentFieldGoalsMade += opponentFieldGoalsMade;
    aggregate.opponentFieldGoalsAttempted += opponentFieldGoalsAttempted;
    aggregates.set(teamId, aggregate);
  }
};

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
const standardDeviation = (values: number[]) => {
  const average = mean(values);
  return Math.sqrt(mean(values.map((value) => (value - average) ** 2)));
};

export const buildNcaambMatchupComparisons = (
  date: string,
  historicalEvents: EspnEvent[],
  scheduledEvents: EspnEvent[]
): NcaambMatchupAnalysis => {
  const aggregates = new Map<string, TeamAggregate>();
  historicalEvents.forEach((event) => addCompletedEvent(aggregates, event));
  const rows: NcaambMatchupComparison[] = [];
  for (const event of scheduledEvents) {
    const competitors = event.competitions?.[0]?.competitors ?? [];
    if (competitors.length !== 2 || !event.id || !event.date) continue;
    for (const competitor of competitors) {
      const opponent = competitors.find((candidate) => candidate !== competitor);
      const teamId = competitor.team?.id;
      const opponentId = opponent?.team?.id;
      const teamStats = teamId ? aggregates.get(teamId) : undefined;
      const opponentStats = opponentId ? aggregates.get(opponentId) : undefined;
      if (!opponent || !teamStats || !opponentStats || teamStats.games < 1 || opponentStats.games < 1) continue;
      const offensivePpg = teamStats.pointsFor / teamStats.games;
      const opponentDefensivePpg = opponentStats.pointsAgainst / opponentStats.games;
      const offensiveFgPct = teamStats.fieldGoalsMade / teamStats.fieldGoalsAttempted * 100;
      const opponentDefensiveFgPct = opponentStats.opponentFieldGoalsMade / opponentStats.opponentFieldGoalsAttempted * 100;
      rows.push({
        eventId: event.id,
        startsAt: event.date,
        matchup: event.name ?? `${competitor.team?.displayName} vs ${opponent.team?.displayName}`,
        team: competitor.team?.displayName ?? teamStats.team,
        opponent: opponent.team?.displayName ?? opponentStats.team,
        games: teamStats.games,
        opponentGames: opponentStats.games,
        offensivePpg: round(offensivePpg),
        opponentDefensivePpg: round(opponentDefensivePpg),
        scoringGap: round(offensivePpg - opponentDefensivePpg),
        blendedPoints: round((offensivePpg + opponentDefensivePpg) / 2),
        offensiveFgPct: round(offensiveFgPct),
        opponentDefensiveFgPct: round(opponentDefensiveFgPct),
        fieldGoalGap: round(offensiveFgPct - opponentDefensiveFgPct),
        blendedFgPct: round((offensiveFgPct + opponentDefensiveFgPct) / 2),
        comparisonIndex: 0
      });
    }
  }
  const scoringValues = rows.map((row) => row.scoringGap);
  const shootingValues = rows.map((row) => row.fieldGoalGap);
  const scoringMean = mean(scoringValues);
  const shootingMean = mean(shootingValues);
  const scoringDeviation = standardDeviation(scoringValues) || 1;
  const shootingDeviation = standardDeviation(shootingValues) || 1;
  rows.forEach((row) => {
    row.comparisonIndex = round(
      ((row.scoringGap - scoringMean) / scoringDeviation + (row.fieldGoalGap - shootingMean) / shootingDeviation) / 2,
      2
    );
  });
  rows.sort((left, right) => right.comparisonIndex - left.comparisonIndex || right.scoringGap - left.scoringGap);
  const through = new Date(`${date}T12:00:00Z`);
  through.setUTCDate(through.getUTCDate() - 1);
  return {
    date,
    throughDate: dateText(through),
    generatedAt: new Date().toISOString(),
    games: scheduledEvents.length,
    comparisons: rows
  };
};

export const getNcaambMatchupAnalysis = async (date: string) => {
  const cached = analysisCache.get(date);
  if (cached && Date.now() - cached.fetchedAt < 10 * 60_000) return cached.value;
  const historyDates = datesBefore(seasonStartFor(date), date);
  const history: EspnEvent[] = [];
  for (let index = 0; index < historyDates.length; index += 6) {
    const batch = historyDates.slice(index, index + 6);
    const events = await Promise.all(batch.map((day) => fetchEvents(day, false)));
    history.push(...events.flat());
  }
  const scheduled = await fetchEvents(date, true);
  const value = buildNcaambMatchupComparisons(date, history, scheduled);
  analysisCache.set(date, { fetchedAt: Date.now(), value });
  return value;
};
