import assert from "node:assert/strict";
import test from "node:test";
import { buildNcaambMatchupComparisons } from "../src/server/ncaambMatchupAnalysis.js";

const competitor = (id: string, name: string, score: number, made: number, attempted: number) => ({
  score: String(score),
  team: { id, displayName: name },
  statistics: [
    { name: "fieldGoalsMade", displayValue: String(made) },
    { name: "fieldGoalsAttempted", displayValue: String(attempted) }
  ]
});

test("NCAAB matchup analysis compares each team's independent net profile", () => {
  const history = [
    { id: "old-1", date: "2026-11-20T20:00:00Z", status: { type: { completed: true } }, competitions: [{ competitors: [competitor("a", "Alpha", 80, 30, 60), competitor("x", "X", 70, 25, 60)] }] },
    { id: "old-2", date: "2026-11-21T20:00:00Z", status: { type: { completed: true } }, competitions: [{ competitors: [competitor("b", "Beta", 60, 20, 50), competitor("y", "Y", 75, 30, 60)] }] }
  ];
  const schedule = [{ id: "today", date: "2026-11-28T20:00:00Z", name: "Beta at Alpha", competitions: [{ competitors: [competitor("a", "Alpha", 0, 0, 0), competitor("b", "Beta", 0, 0, 0)] }] }];
  const result = buildNcaambMatchupComparisons("2026-11-28", history, schedule);
  const alpha = result.comparisons.find((row) => row.team === "Alpha");
  assert.ok(alpha);
  assert.equal(alpha.offensivePpg, 80);
  assert.equal(alpha.defensivePpg, 70);
  assert.equal(alpha.scoringMargin, 10);
  assert.equal(alpha.opponentOffensivePpg, 60);
  assert.equal(alpha.opponentDefensivePpg, 75);
  assert.equal(alpha.opponentScoringMargin, -15);
  assert.equal(alpha.scoringComparison, 25);
  assert.equal(alpha.offensiveFgPct, 50);
  assert.equal(alpha.defensiveFgPct, 41.7);
  assert.equal(alpha.shootingMargin, 8.3);
  assert.equal(alpha.opponentOffensiveFgPct, 40);
  assert.equal(alpha.opponentDefensiveFgPct, 50);
  assert.equal(alpha.opponentShootingMargin, -10);
  assert.equal(alpha.shootingComparison, 18.3);
});
