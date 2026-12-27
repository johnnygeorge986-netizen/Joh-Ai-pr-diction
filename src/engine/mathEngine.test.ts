import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildScoreMatrix,
  computeAbsenceImpact,
  DEFAULT_MODEL_WEIGHTS,
  dixonColesTau,
  extractMarketProbabilities,
  poissonPmf,
  predictMatch,
  runMonteCarloSimulation,
} from './mathEngine';
import { optimizeModelWeights, runWalkForwardBacktest } from './backtestEngine';
import type { HistoricalMatchRecord, League, MatchFixture, PlayerAbsence } from './types';

const TEST_LEAGUE: League = {
  id: 'epl',
  name: 'Premier League',
  country: 'Angleterre',
  code: 'EPL',
  tier: 'top',
  avgGoals: 2.85,
  homeAdvantage: 1.21,
};

const makeStats = (gf: number, ga: number, xgf: number, xga: number, matches: number) => ({
  matches,
  goalsFor: gf,
  goalsAgainst: ga,
  xgFor: xgf,
  xgAgainst: xga,
  wins: Math.round(matches * 0.6),
  draws: Math.round(matches * 0.2),
  losses: Math.round(matches * 0.2),
  cleanSheets: Math.round(matches * 0.35),
  shots: 14.5,
  shotsOnTarget: 5.3,
  possession: 56,
  bigChances: 2.6,
  finishingEfficiency: gf / xgf,
});

const SAMPLE_ABSENCE: PlayerAbsence = {
  id: 'abs-1',
  name: 'Buteur Clé Test',
  position: 'FWD',
  status: 'injured',
  reason: 'Lésion musculaire',
  attackContribution: 0.55,
  defenseContribution: 0.05,
  importanceScore: 90,
  benchReplacementRatio: 0.3,
  confirmed: true,
  lastVerified: '2026-12-26',
  sourceLabel: 'Test',
};

const SAMPLE_MATCH: MatchFixture = {
  id: 'test-ars-che',
  leagueId: 'epl',
  date: '2026-12-28',
  kickoff: '20:45',
  venue: 'Emirates Stadium',
  status: 'upcoming',
  dataOrigin: 'baseline_historical',
  lastVerifiedAt: '2026-12-26',
  home: {
    name: 'Arsenal',
    shortName: 'ARS',
    elo: 1985,
    coach: 'Mikel Arteta',
    coachChangedRecently: false,
    formation: '4-3-3',
    tacticalStyle: 'Pressing haut',
    benchDepthScore: 84,
    homeGoalsFor: 2.1,
    homeGoalsAgainst: 0.75,
    homeXgFor: 2.05,
    homeXgAgainst: 0.8,
    awayGoalsFor: 1.7,
    awayGoalsAgainst: 0.95,
    awayXgFor: 1.65,
    awayXgAgainst: 1.0,
    similarTierDelta: 0.08,
    last5: makeStats(2.0, 0.8, 1.95, 0.85, 5),
    last10: makeStats(1.9, 0.85, 1.88, 0.9, 10),
    last15: makeStats(1.85, 0.9, 1.82, 0.95, 15),
    formSequence: ['W', 'W', 'D', 'W', 'L'],
    absences: [],
    probableXI: ['Raya', 'White', 'Saliba', 'Gabriel', 'Calafiori', 'Rice', 'Odegaard', 'Merino', 'Saka', 'Havertz', 'Martinelli'],
  },
  away: {
    name: 'Chelsea',
    shortName: 'CHE',
    elo: 1870,
    coach: 'Enzo Maresca',
    coachChangedRecently: false,
    formation: '4-2-3-1',
    tacticalStyle: 'Jeu de position',
    benchDepthScore: 82,
    homeGoalsFor: 1.9,
    homeGoalsAgainst: 1.1,
    homeXgFor: 1.85,
    homeXgAgainst: 1.15,
    awayGoalsFor: 1.45,
    awayGoalsAgainst: 1.35,
    awayXgFor: 1.4,
    awayXgAgainst: 1.3,
    similarTierDelta: -0.05,
    last5: makeStats(1.6, 1.2, 1.55, 1.25, 5),
    last10: makeStats(1.5, 1.25, 1.52, 1.28, 10),
    last15: makeStats(1.48, 1.3, 1.48, 1.32, 15),
    formSequence: ['W', 'D', 'L', 'W', 'D'],
    absences: [],
    probableXI: ['Sanchez', 'Gusto', 'Fofana', 'Colwill', 'Cucurella', 'Caicedo', 'Enzo', 'Madueke', 'Palmer', 'Neto', 'Jackson'],
  },
  context: {
    restDaysHome: 5,
    restDaysAway: 4,
    matchesLast14DaysHome: 3,
    matchesLast14DaysAway: 3,
    travelKmAway: 18,
    stakesHome: 0.9,
    stakesAway: 0.8,
    stakesNote: 'Lutte pour le podium',
    tacticalEdgeHome: 0.05,
    tacticalNote: 'Avantage sur transitions rapides',
    weather: 'clear',
    temperatureC: 11,
    windKmh: 12,
    weatherNote: 'Temps sec',
  },
  h2h: {
    matches: 6,
    homeWins: 3,
    draws: 2,
    awayWins: 1,
    avgHomeGoals: 2.0,
    avgAwayGoals: 1.0,
    lastMeetings: [],
  },
};

test('poissonPmf probabilities sum close to 1 across 0..8 goals', () => {
  let sum = 0;
  for (let k = 0; k <= 8; k++) sum += poissonPmf(k, 1.65);
  assert.ok(Math.abs(sum - 1) < 0.001, `Expected ~1, got ${sum}`);
});

test('dixonColesTau adjusts low-score correlation as expected when rho < 0', () => {
  assert.ok(dixonColesTau(0, 0, 1.4, 1.1, -0.1) > 1);
  assert.ok(dixonColesTau(1, 1, 1.4, 1.1, -0.1) > 1);
  assert.ok(dixonColesTau(1, 0, 1.4, 1.1, -0.1) < 1);
  assert.equal(dixonColesTau(2, 1, 1.4, 1.1, -0.1), 1);
});

test('normalized score matrix yields coherent 1N2, O/U and BTTS probabilities summing to 1', () => {
  const matrix = buildScoreMatrix(1.85, 1.05, -0.09);
  let total = 0;
  for (const row of matrix) for (const cell of row) total += cell;
  assert.ok(Math.abs(total - 1) < 1e-9);

  const m = extractMarketProbabilities(matrix);
  assert.ok(Math.abs(m.probHome + m.probDraw + m.probAway - 1) < 1e-9);
  assert.ok(Math.abs(m.over15 + m.under15 - 1) < 1e-9);
  assert.ok(Math.abs(m.over25 + m.under25 - 1) < 1e-9);
  assert.ok(Math.abs(m.over35 + m.under35 - 1) < 1e-9);
  assert.ok(Math.abs(m.bttsYes + m.bttsNo - 1) < 1e-9);
  assert.ok(m.over15 > m.over25 && m.over25 > m.over35);
});

test('key striker injury strictly lowers expected goals and win probability', () => {
  const healthyPred = predictMatch(SAMPLE_MATCH, TEST_LEAGUE, DEFAULT_MODEL_WEIGHTS);
  const injuredMatch: MatchFixture = {
    ...SAMPLE_MATCH,
    home: { ...SAMPLE_MATCH.home, absences: [SAMPLE_ABSENCE] },
  };
  const injuredPred = predictMatch(injuredMatch, TEST_LEAGUE, DEFAULT_MODEL_WEIGHTS);
  assert.ok(injuredPred.lambdaHome < healthyPred.lambdaHome);
  assert.ok(injuredPred.probHome < healthyPred.probHome);
  assert.ok(injuredPred.absenceImpact.home.attackLossXg > 0.3);

  // Disabling the absence in what-if mode restores baseline lambda
  const whatIf = predictMatch(
    injuredMatch,
    TEST_LEAGUE,
    DEFAULT_MODEL_WEIGHTS,
    new Set([SAMPLE_ABSENCE.id])
  );
  assert.ok(Math.abs(whatIf.lambdaHome - healthyPred.lambdaHome) < 1e-9);
});

test('computeAbsenceImpact weighs doubtful lower than confirmed injured', () => {
  const injured = computeAbsenceImpact('home', 'A', [SAMPLE_ABSENCE], 1);
  const doubtful = computeAbsenceImpact(
    'home',
    'A',
    [{ ...SAMPLE_ABSENCE, status: 'doubtful', confirmed: false }],
    1
  );
  assert.ok(doubtful.attackLossXg < injured.attackLossXg);
  assert.equal(doubtful.unconfirmedCount, 1);
});

test('Monte-Carlo simulation is reproducible and aligns with analytical matrix', () => {
  const mc1 = runMonteCarloSimulation(1.8, 1.1, -0.09, 12000, 'seed-abc');
  const mc2 = runMonteCarloSimulation(1.8, 1.1, -0.09, 12000, 'seed-abc');
  assert.equal(mc1.probHome, mc2.probHome);
  assert.ok(Math.abs(mc1.probHome + mc1.probDraw + mc1.probAway - 1) < 1e-9);
  const m = extractMarketProbabilities(buildScoreMatrix(1.8, 1.1, -0.09));
  assert.ok(Math.abs(mc1.probHome - m.probHome) < 0.03);
});

test('walk-forward backtester enforces strict zero future data leakage', () => {
  const teams = ['A', 'B', 'C', 'D', 'E', 'F'];
  const baseRecords: HistoricalMatchRecord[] = [];
  let idx = 0;
  for (let round = 0; round < 10; round++) {
    for (let i = 0; i < teams.length; i += 2) {
      idx++;
      const day = String(idx).padStart(2, '0');
      const month = String(Math.floor(idx / 28) + 1).padStart(2, '0');
      const domDay = String((idx % 28) + 1).padStart(2, '0');
      baseRecords.push({
        id: `m-${day}`,
        leagueId: 'epl',
        date: `2026-${month}-${domDay}`,
        homeTeam: teams[(i + round) % teams.length],
        awayTeam: teams[(i + 1 + round) % teams.length],
        homeGoals: (idx % 3) + 1,
        awayGoals: idx % 2,
        homeXg: 1.5 + (idx % 3) * 0.25,
        awayXg: 0.9 + (idx % 2) * 0.35,
        verified: true,
      });
    }
  }

  const reportA = runWalkForwardBacktest(baseRecords, DEFAULT_MODEL_WEIGHTS, 6);
  assert.ok(reportA.totalEvaluated > 10);

  // Mutate the VERY LAST match dramatically and confirm ALL earlier evaluations are byte-identical!
  const mutated = baseRecords.map((r, i) =>
    i === baseRecords.length - 1 ? { ...r, homeGoals: 9, awayGoals: 0, homeXg: 5.5, awayXg: 0.1 } : r
  );
  const reportB = runWalkForwardBacktest(mutated, DEFAULT_MODEL_WEIGHTS, 6);

  const lastId = baseRecords[baseRecords.length - 1].id;
  const evalsA = reportA.evaluations.filter((e) => e.matchId !== lastId);
  const evalsB = reportB.evaluations.filter((e) => e.matchId !== lastId);
  assert.deepEqual(evalsA, evalsB, 'Mutating a future match must never alter prior predictions!');

  const opt = optimizeModelWeights(baseRecords, DEFAULT_MODEL_WEIGHTS, 6);
  assert.ok(opt.report.brierScore <= reportA.brierScore + 1e-6);
  const rechecked = runWalkForwardBacktest(baseRecords, opt.optimizedWeights, 6);
  assert.equal(opt.report.brierScore, rechecked.brierScore);
  assert.equal(opt.report.logLoss, rechecked.logLoss);
  assert.equal(opt.report.totalEvaluated, rechecked.totalEvaluated);
});
