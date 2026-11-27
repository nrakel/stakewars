import assert from "node:assert/strict";
import test from "node:test";
import { wagerIntentMatchesLine } from "../src/server/wagerValidation.js";

const footballLine = {
  sport: "NCAAF" as const,
  starts_at: new Date("2026-11-21T20:30:00Z"),
  away_team: "UCLA",
  home_team: "Michigan",
  market_key: "spreads" as const
};

test("wager intent must match the exact sport and matchup", () => {
  const intent = {
    sport: "NCAAF" as const,
    startsAt: "2026-11-21T20:30:00.000Z",
    awayTeam: "UCLA",
    homeTeam: "Michigan",
    marketKey: "spreads" as const
  };

  assert.equal(wagerIntentMatchesLine(intent, footballLine), true);
  assert.equal(wagerIntentMatchesLine({ ...intent, sport: "NCAAMB" }, footballLine), false);
  assert.equal(wagerIntentMatchesLine({ ...intent, awayTeam: "Fairfield", homeTeam: "Oregon" }, footballLine), false);
  assert.equal(wagerIntentMatchesLine({ ...intent, startsAt: "2026-11-21T21:30:00.000Z" }, footballLine), false);
});
