import type { MarketKey, SportKey } from "../shared/types.js";

export type WagerIntent = {
  sport: SportKey;
  startsAt: string;
  awayTeam: string;
  homeTeam: string;
  marketKey: MarketKey;
};

export type WagerLineIdentity = {
  sport: SportKey;
  starts_at: Date;
  away_team: string;
  home_team: string;
  market_key: MarketKey;
};

export const wagerIntentMatchesLine = (intent: WagerIntent, line: WagerLineIdentity) => {
  const expectedStart = new Date(intent.startsAt).getTime();
  return intent.sport === line.sport
    && intent.awayTeam === line.away_team
    && intent.homeTeam === line.home_team
    && intent.marketKey === line.market_key
    && Number.isFinite(expectedStart)
    && Math.abs(expectedStart - line.starts_at.getTime()) <= 1_000;
};
