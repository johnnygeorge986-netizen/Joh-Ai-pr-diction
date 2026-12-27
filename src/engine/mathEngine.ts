import type {
  AbsenceImpactBreakdown,
  ExactScoreOutcome,
  League,
  MatchFixture,
  MatchPrediction,
  ModelWeights,
  MonteCarloSummary,
  PlayerAbsence,
  PredictionExplanationItem,
  SubModelComparison,
} from './types';

export const DEFAULT_MODEL_WEIGHTS: ModelWeights = {
  homeAdvantage: 1.21,
  dixonColesRho: -0.09,
  xgWeight: 0.64,
  eloWeight: 0.34,
  recencyDecay: 0.06,
  injurySensitivity: 1.0,
  mcIterations: 10000,
};

const MAX_GOALS = 8;

/** Clamp helper */
export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

/** Deterministic PRNG (Mulberry32) so Monte-Carlo simulations are reproducible */
export function createSeededRng(seedInput: string): () => number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedInput.length; i++) {
    h ^= seedInput.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let a = h >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Exact factorial for small integers */
const FACTORIAL_CACHE: number[] = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880];
function factorial(n: number): number {
  if (n < FACTORIAL_CACHE.length) return FACTORIAL_CACHE[n];
  let r = FACTORIAL_CACHE[FACTORIAL_CACHE.length - 1];
  for (let i = FACTORIAL_CACHE.length; i <= n; i++) r *= i;
  return r;
}

/** Poisson Probability Mass Function: P(X = k) */
export function poissonPmf(k: number, lambda: number): number {
  const safeLambda = Math.max(0.05, lambda);
  return (Math.pow(safeLambda, k) * Math.exp(-safeLambda)) / factorial(k);
}

/** Dixon-Coles low-score dependence adjustment tau(x, y; lambda, mu, rho) */
export function dixonColesTau(
  x: number,
  y: number,
  lambda: number,
  mu: number,
  rho: number
): number {
  // Constrain rho so probabilities remain strictly non-negative
  const minRho = Math.max(-1 / (lambda * mu + 1e-6), -0.35);
  const maxRho = Math.min(1 / Math.max(lambda, 0.25), 1 / Math.max(mu, 0.25), 0.25);
  const safeRho = clamp(rho, minRho, maxRho);

  if (x === 0 && y === 0) return Math.max(0.01, 1 - lambda * mu * safeRho);
  if (x === 0 && y === 1) return Math.max(0.01, 1 + lambda * safeRho);
  if (x === 1 && y === 0) return Math.max(0.01, 1 + mu * safeRho);
  if (x === 1 && y === 1) return Math.max(0.01, 1 - safeRho);
  return 1.0;
}

/** Build normalized 9x9 score probability matrix */
export function buildScoreMatrix(
  lambdaHome: number,
  lambdaAway: number,
  rho: number
): number[][] {
  const matrix: number[][] = [];
  let sum = 0;

  for (let h = 0; h <= MAX_GOALS; h++) {
    const row: number[] = [];
    const ph = poissonPmf(h, lambdaHome);
    for (let a = 0; a <= MAX_GOALS; a++) {
      const pa = poissonPmf(a, lambdaAway);
      const tau = rho === 0 ? 1 : dixonColesTau(h, a, lambdaHome, lambdaAway, rho);
      const p = Math.max(0, ph * pa * tau);
      row.push(p);
      sum += p;
    }
    matrix.push(row);
  }

  // Strictly normalize so sum(P) === 1
  if (sum > 0) {
    for (let h = 0; h <= MAX_GOALS; h++) {
      for (let a = 0; a <= MAX_GOALS; a++) {
        matrix[h][a] /= sum;
      }
    }
  }
  return matrix;
}

/** Derive coherent market & scoreline probabilities from a normalized score matrix */
export function extractMarketProbabilities(matrix: number[][]) {
  let probHome = 0;
  let probDraw = 0;
  let probAway = 0;
  let over15 = 0;
  let over25 = 0;
  let over35 = 0;
  let bttsYes = 0;
  const scores: ExactScoreOutcome[] = [];

  for (let h = 0; h <= MAX_GOALS; h++) {
    for (let a = 0; a <= MAX_GOALS; a++) {
      const p = matrix[h][a];
      if (h > a) probHome += p;
      else if (h === a) probDraw += p;
      else probAway += p;

      const total = h + a;
      if (total > 1.5) over15 += p;
      if (total > 2.5) over25 += p;
      if (total > 3.5) over35 += p;
      if (h >= 1 && a >= 1) bttsYes += p;

      scores.push({
        home: h,
        away: a,
        label: `${h}-${a}`,
        probability: p,
      });
    }
  }

  scores.sort((a, b) => b.probability - a.probability);

  return {
    probHome,
    probDraw,
    probAway,
    over15,
    under15: 1 - over15,
    over25,
    under25: 1 - over25,
    over35,
    under35: 1 - over35,
    bttsYes,
    bttsNo: 1 - bttsYes,
    topScores: scores.slice(0, 8),
  };
}

/** Quantify real team impact of absent/suspended/doubtful/returning players */
export function computeAbsenceImpact(
  side: 'home' | 'away',
  teamName: string,
  absences: PlayerAbsence[],
  injurySensitivity: number,
  disabledAbsenceIds: Set<string> = new Set()
): AbsenceImpactBreakdown {
  let attackLossXg = 0;
  let defensePenaltyXga = 0;
  let activeAbsenceCount = 0;
  let unconfirmedCount = 0;
  const keyAbsentPlayers: string[] = [];

  for (const player of absences) {
    if (disabledAbsenceIds.has(player.id)) continue;

    // Probability weight the player misses or is significantly hampered
    const statusWeight =
      player.status === 'injured' || player.status === 'suspended'
        ? 1.0
        : player.status === 'doubtful'
          ? 0.55
          : 0.25; // returning

    const dropOffFactor = clamp(1 - player.benchReplacementRatio, 0.15, 0.95);
    const attDelta = player.attackContribution * statusWeight * dropOffFactor * injurySensitivity;
    const defDelta = player.defenseContribution * statusWeight * dropOffFactor * injurySensitivity;

    attackLossXg += attDelta;
    defensePenaltyXga += defDelta;
    activeAbsenceCount += 1;
    if (!player.confirmed) unconfirmedCount += 1;
    if (player.importanceScore >= 72 && keyAbsentPlayers.length < 4) {
      keyAbsentPlayers.push(player.name);
    }
  }

  // Realistic diminishing-return caps per match
  attackLossXg = clamp(attackLossXg, 0, 0.85);
  defensePenaltyXga = clamp(defensePenaltyXga, 0, 0.75);

  return {
    side,
    teamName,
    attackLossXg,
    defensePenaltyXga,
    activeAbsenceCount,
    unconfirmedCount,
    keyAbsentPlayers,
    netGoalImpact: -(attackLossXg + defensePenaltyXga),
  };
}

/** Knuth Poisson variate generator */
function samplePoisson(lambda: number, rng: () => number): number {
  const L = Math.exp(-Math.max(0.05, lambda));
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= rng();
  } while (p > L && k < 15);
  return k - 1;
}

/** Run deterministic Monte-Carlo simulation with slight match-level variance (overdispersion / team form uncertainty) */
export function runMonteCarloSimulation(
  lambdaHome: number,
  lambdaAway: number,
  rho: number,
  iterations: number,
  seed: string
): MonteCarloSummary {
  const rng = createSeededRng(seed);
  const safeIter = clamp(Math.round(iterations), 500, 25000);
  let winsHome = 0;
  let draws = 0;
  let winsAway = 0;
  let over25 = 0;
  let btts = 0;
  let totalGoalsSum = 0;

  const scoreCounts = new Map<string, number>();
  const totalDist = new Array(8).fill(0); // 0,1,2,3,4,5,6,7+

  for (let i = 0; i < safeIter; i++) {
    // Small correlated latent match tempo factor reflecting shared game state (red cards, tactical openness)
    const u1 = Math.max(1e-6, rng());
    const u2 = rng();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    const tempo = clamp(1 + z * 0.08, 0.78, 1.24);

    let hg = samplePoisson(lambdaHome * tempo, rng);
    let ag = samplePoisson(lambdaAway * tempo, rng);

    // Apply low-score Dixon-Coles rejection nudge for realism in Monte Carlo
    if (hg <= 1 && ag <= 1 && rho < 0 && rng() < Math.abs(rho) * 0.35) {
      if (hg === 1 && ag === 0) {
        hg = 0;
      } else if (hg === 0 && ag === 1) {
        ag = 0;
      } else if (hg === 0 && ag === 0 && rng() < 0.45) {
        hg = 1;
        ag = 1;
      }
    }

    if (hg > ag) winsHome++;
    else if (hg === ag) draws++;
    else winsAway++;

    const total = hg + ag;
    totalGoalsSum += total;
    if (total > 2.5) over25++;
    if (hg >= 1 && ag >= 1) btts++;
    totalDist[Math.min(7, total)]++;

    const key = `${Math.min(6, hg)}-${Math.min(6, ag)}`;
    scoreCounts.set(key, (scoreCounts.get(key) ?? 0) + 1);
  }

  let topScoreLabel = '1-1';
  let topScoreCount = 0;
  for (const [label, count] of scoreCounts.entries()) {
    if (count > topScoreCount) {
      topScoreCount = count;
      topScoreLabel = label;
    }
  }

  const goalDistribution = totalDist.map((count, idx) => ({
    totalGoals: idx === 7 ? '7+' : `${idx}`,
    probability: count / safeIter,
  }));

  return {
    iterations: safeIter,
    probHome: winsHome / safeIter,
    probDraw: draws / safeIter,
    probAway: winsAway / safeIter,
    probOver25: over25 / safeIter,
    probBtts: btts / safeIter,
    avgTotalGoals: totalGoalsSum / safeIter,
    topScoreLabel,
    topScorePct: topScoreCount / safeIter,
    goalDistribution,
  };
}

/** Recency-weighted attack & defense rating combining 5, 10 and 15 match windows */
function computeWindowBlend(
  last5: { matches: number; goalsFor: number; goalsAgainst: number; xgFor: number; xgAgainst: number },
  last10: { matches: number; goalsFor: number; goalsAgainst: number; xgFor: number; xgAgainst: number },
  last15: { matches: number; goalsFor: number; goalsAgainst: number; xgFor: number; xgAgainst: number },
  xgWeight: number,
  recencyDecay: number
) {
  // Exponential window weights: stronger recencyDecay shifts more mass to last 5 matches
  const w5 = 0.35 + clamp(recencyDecay * 2.5, 0, 0.3);
  const w10 = 0.35;
  const w15 = Math.max(0.15, 1 - w5 - w10);
  const norm = w5 + w10 + w15;

  const att5 = xgWeight * last5.xgFor + (1 - xgWeight) * last5.goalsFor;
  const att10 = xgWeight * last10.xgFor + (1 - xgWeight) * last10.goalsFor;
  const att15 = xgWeight * last15.xgFor + (1 - xgWeight) * last15.goalsFor;

  const def5 = xgWeight * last5.xgAgainst + (1 - xgWeight) * last5.goalsAgainst;
  const def10 = xgWeight * last10.xgAgainst + (1 - xgWeight) * last10.goalsAgainst;
  const def15 = xgWeight * last15.xgAgainst + (1 - xgWeight) * last15.goalsAgainst;

  return {
    attack: (w5 * att5 + w10 * att10 + w15 * att15) / norm,
    defense: (w5 * def5 + w10 * def10 + w15 * def15) / norm,
  };
}

/** Main multi-model predictive engine */
export function predictMatch(
  match: MatchFixture,
  league: League,
  weights: ModelWeights = DEFAULT_MODEL_WEIGHTS,
  disabledAbsenceIds: Set<string> = new Set()
): MatchPrediction {
  const halfLeagueAvg = Math.max(0.95, league.avgGoals / 2);
  const homeAdv = weights.homeAdvantage * (league.homeAdvantage / 1.21);

  // 1. Blended rolling attack / defense (5/10/15 matches, xG vs goals)
  const homeRolling = computeWindowBlend(
    match.home.last5,
    match.home.last10,
    match.home.last15,
    weights.xgWeight,
    weights.recencyDecay
  );
  const awayRolling = computeWindowBlend(
    match.away.last5,
    match.away.last10,
    match.away.last15,
    weights.xgWeight,
    weights.recencyDecay
  );

  // 2. Home / Away venue split
  const homeVenueAtt =
    weights.xgWeight * match.home.homeXgFor + (1 - weights.xgWeight) * match.home.homeGoalsFor;
  const homeVenueDef =
    weights.xgWeight * match.home.homeXgAgainst +
    (1 - weights.xgWeight) * match.home.homeGoalsAgainst;
  const awayVenueAtt =
    weights.xgWeight * match.away.awayXgFor + (1 - weights.xgWeight) * match.away.awayGoalsFor;
  const awayVenueDef =
    weights.xgWeight * match.away.awayXgAgainst +
    (1 - weights.xgWeight) * match.away.awayGoalsAgainst;

  const homeAttRate = 0.55 * homeRolling.attack + 0.45 * homeVenueAtt;
  const homeDefRate = 0.55 * homeRolling.defense + 0.45 * homeVenueDef;
  const awayAttRate = 0.55 * awayRolling.attack + 0.45 * awayVenueAtt;
  const awayDefRate = 0.55 * awayRolling.defense + 0.45 * awayVenueDef;

  // 3. Base Poisson Attack x Defense rates
  const poissonBaseHome =
    (homeAttRate / halfLeagueAvg) * (awayDefRate / halfLeagueAvg) * halfLeagueAvg * Math.sqrt(homeAdv);
  const poissonBaseAway =
    (awayAttRate / halfLeagueAvg) * (homeDefRate / halfLeagueAvg) * halfLeagueAvg / Math.sqrt(homeAdv);

  // 4. Pure Poisson sub-model (raw goals only, no Dixon-Coles correlation)
  const rawGoalHome =
    ((match.home.last10.goalsFor + match.home.homeGoalsFor) / 2 / halfLeagueAvg) *
    ((match.away.last10.goalsAgainst + match.away.awayGoalsAgainst) / 2 / halfLeagueAvg) *
    halfLeagueAvg *
    Math.sqrt(homeAdv);
  const rawGoalAway =
    ((match.away.last10.goalsFor + match.away.awayGoalsFor) / 2 / halfLeagueAvg) *
    ((match.home.last10.goalsAgainst + match.home.homeGoalsAgainst) / 2 / halfLeagueAvg) *
    halfLeagueAvg /
    Math.sqrt(homeAdv);

  const purePoissonMatrix = buildScoreMatrix(
    clamp(rawGoalHome, 0.25, 4.5),
    clamp(rawGoalAway, 0.25, 4.5),
    0
  );
  const purePoissonMarkets = extractMarketProbabilities(purePoissonMatrix);

  // 5. Elo / Statistical Regression Prior
  const eloDiff = match.home.elo + 55 - match.away.elo; // +55 Elo home court
  const eloExpHome = 1 / (1 + Math.pow(10, -eloDiff / 400));
  const totalBaseGoals = clamp(poissonBaseHome + poissonBaseAway, 1.5, 4.8);
  const eloLambdaHome = clamp(totalBaseGoals * (0.28 + 0.44 * eloExpHome), 0.35, 4.2);
  const eloLambdaAway = clamp(totalBaseGoals * (0.28 + 0.44 * (1 - eloExpHome)), 0.3, 4.0);

  let lambdaHome =
    (1 - weights.eloWeight) * poissonBaseHome + weights.eloWeight * eloLambdaHome;
  let lambdaAway =
    (1 - weights.eloWeight) * poissonBaseAway + weights.eloWeight * eloLambdaAway;

  // Similar-tier opponent delta
  lambdaHome += match.home.similarTierDelta * 0.45;
  lambdaAway += match.away.similarTierDelta * 0.45;

  // Bayesian-shrunk H2H nudge (max ~10% weight only if sufficient H2H sample)
  if (match.h2h.matches >= 4) {
    const h2hShrink = Math.min(0.1, match.h2h.matches / 60);
    lambdaHome = (1 - h2hShrink) * lambdaHome + h2hShrink * match.h2h.avgHomeGoals;
    lambdaAway = (1 - h2hShrink) * lambdaAway + h2hShrink * match.h2h.avgAwayGoals;
  }

  const baseLambdaHome = clamp(lambdaHome, 0.25, 4.5);
  const baseLambdaAway = clamp(lambdaAway, 0.25, 4.5);

  // 6. Player-level Injury & Suspension Real Impact
  const homeAbsenceImpact = computeAbsenceImpact(
    'home',
    match.home.name,
    match.home.absences,
    weights.injurySensitivity,
    disabledAbsenceIds
  );
  const awayAbsenceImpact = computeAbsenceImpact(
    'away',
    match.away.name,
    match.away.absences,
    weights.injurySensitivity,
    disabledAbsenceIds
  );

  lambdaHome = lambdaHome - homeAbsenceImpact.attackLossXg + awayAbsenceImpact.defensePenaltyXga;
  lambdaAway = lambdaAway - awayAbsenceImpact.attackLossXg + homeAbsenceImpact.defensePenaltyXga;

  // 7. Contextual factors: Fatigue, Rest, Travel, Stakes, Tactics, Coach, Weather
  const explanations: PredictionExplanationItem[] = [];

  // Offense/defense strength driver (plain football language)
  const attackDefDiff = match.home.last10.xgFor - match.home.last10.xgAgainst - (match.away.last10.xgFor - match.away.last10.xgAgainst);
  explanations.push({
    factor: 'Dynamique offensive & solidité défensive',
    impact: attackDefDiff > 0.15 ? 'home' : attackDefDiff < -0.15 ? 'away' : 'neutral',
    magnitude: attackDefDiff > 0.15 ? `Avantage ${match.home.shortName}` : attackDefDiff < -0.15 ? `Avantage ${match.away.shortName}` : 'Équilibré',
    detail: `Sur les 10 derniers matchs, ${match.home.name} tourne à ${match.home.last10.goalsFor.toFixed(1)} but(s) marqué(s) pour ${match.home.last10.goalsAgainst.toFixed(1)} encaissé(s), contre ${match.away.last10.goalsFor.toFixed(1)} marqué(s) et ${match.away.last10.goalsAgainst.toFixed(1)} encaissé(s) pour ${match.away.name}.`,
  });

  if (Math.abs(match.home.elo - match.away.elo) >= 35) {
    explanations.push({
      factor: 'Niveau global des deux équipes',
      impact: match.home.elo > match.away.elo ? 'home' : 'away',
      magnitude: match.home.elo > match.away.elo ? `${match.home.shortName} supérieur` : `${match.away.shortName} supérieur`,
      detail: `${match.home.elo > match.away.elo ? match.home.name : match.away.name} présente des résultats plus réguliers sur la période récente face à des adversaires de haut niveau.`,
    });
  }

  // Absence driver
  const netInjuryEdge =
    (awayAbsenceImpact.attackLossXg + awayAbsenceImpact.defensePenaltyXga) -
    (homeAbsenceImpact.attackLossXg + homeAbsenceImpact.defensePenaltyXga);
  if (homeAbsenceImpact.activeAbsenceCount > 0 || awayAbsenceImpact.activeAbsenceCount > 0) {
    const impactedTeam =
      netInjuryEdge > 0.08
        ? `${match.away.name} est davantage pénalisé`
        : netInjuryEdge < -0.08
          ? `${match.home.name} est davantage pénalisé`
          : 'Impact comparable des deux côtés';
    explanations.push({
      factor: 'Poids des absences & blessures',
      impact: netInjuryEdge > 0.08 ? 'home' : netInjuryEdge < -0.08 ? 'away' : 'neutral',
      magnitude: impactedTeam,
      detail: `${homeAbsenceImpact.activeAbsenceCount} absence(s) prise(s) en compte pour ${match.home.name} et ${awayAbsenceImpact.activeAbsenceCount} pour ${match.away.name}, en tenant compte de la qualité du banc.`,
    });
  }

  // Fatigue & recovery
  let fatigueHome = 0;
  let fatigueAway = 0;
  if (match.context.restDaysHome <= 3) fatigueHome -= 0.09;
  else if (match.context.restDaysHome === 4) fatigueHome -= 0.04;
  if (match.context.restDaysAway <= 3) fatigueAway -= 0.09;
  else if (match.context.restDaysAway === 4) fatigueAway -= 0.04;
  if (match.context.matchesLast14DaysHome >= 4) fatigueHome -= 0.05;
  if (match.context.matchesLast14DaysAway >= 4) fatigueAway -= 0.05;

  // Travel penalty
  if (match.context.travelKmAway >= 1800) fatigueAway -= 0.09;
  else if (match.context.travelKmAway >= 800) fatigueAway -= 0.04;

  lambdaHome += fatigueHome;
  lambdaAway += fatigueAway;

  if (Math.abs(fatigueHome - fatigueAway) >= 0.04 || match.context.travelKmAway >= 800) {
    explanations.push({
      factor: 'Calendrier, récupération & déplacement',
      impact: fatigueHome > fatigueAway ? 'home' : fatigueHome < fatigueAway ? 'away' : 'neutral',
      magnitude: `${(fatigueHome - fatigueAway) >= 0 ? '+' : ''}${(fatigueHome - fatigueAway).toFixed(2)} but`,
      detail: `Repos : ${match.context.restDaysHome}j (${match.home.shortName}) vs ${match.context.restDaysAway}j (${match.away.shortName}) · Déplacement extérieur : ${match.context.travelKmAway} km.`,
    });
  }

  // Motivation & stakes
  const stakesDelta = (match.context.stakesHome - match.context.stakesAway) * 0.14;
  lambdaHome += stakesDelta;
  lambdaAway -= stakesDelta * 0.6;
  if (match.context.stakesNote) {
    explanations.push({
      factor: 'Enjeu sportif & motivation',
      impact: stakesDelta > 0.02 ? 'home' : stakesDelta < -0.02 ? 'away' : 'neutral',
      magnitude: `${stakesDelta >= 0 ? '+' : ''}${stakesDelta.toFixed(2)} coef`,
      detail: match.context.stakesNote,
    });
  }

  // Coach stability
  if (match.home.coachChangedRecently) lambdaHome -= 0.05;
  if (match.away.coachChangedRecently) lambdaAway -= 0.05;

  // Tactical matchup edge
  lambdaHome += match.context.tacticalEdgeHome;
  lambdaAway -= match.context.tacticalEdgeHome * 0.55;
  if (match.context.tacticalNote) {
    explanations.push({
      factor: 'Confrontation tactique',
      impact:
        match.context.tacticalEdgeHome > 0.03
          ? 'home'
          : match.context.tacticalEdgeHome < -0.03
            ? 'away'
            : 'neutral',
      magnitude: `${match.home.formation} vs ${match.away.formation}`,
      detail: match.context.tacticalNote,
    });
  }

  // Weather dampening
  let weatherMultiplier = 1.0;
  if (match.context.weather === 'heavy_rain' || match.context.weather === 'snow') {
    weatherMultiplier = 0.89;
  } else if (match.context.weather === 'wind') {
    weatherMultiplier = 0.92;
  } else if (match.context.weather === 'rain') {
    weatherMultiplier = 0.95;
  } else if (match.context.weather === 'hot') {
    weatherMultiplier = 0.94;
  }
  lambdaHome *= weatherMultiplier;
  lambdaAway *= weatherMultiplier;
  if (weatherMultiplier < 1) {
    explanations.push({
      factor: 'Conditions météorologiques',
      impact: 'neutral',
      magnitude: `${Math.round((weatherMultiplier - 1) * 100)}% buts`,
      detail: match.context.weatherNote || 'Conditions réduisant légèrement le rythme offensif.',
    });
  }

  lambdaHome = clamp(lambdaHome, 0.22, 4.4);
  lambdaAway = clamp(lambdaAway, 0.2, 4.2);

  // 8. Final Dixon-Coles Score Matrix & Coherent Markets
  const matrix = buildScoreMatrix(lambdaHome, lambdaAway, weights.dixonColesRho);
  const markets = extractMarketProbabilities(matrix);

  // 9. Monte-Carlo 10,000-iteration Simulation
  const monteCarlo = runMonteCarloSimulation(
    lambdaHome,
    lambdaAway,
    weights.dixonColesRho,
    weights.mcIterations,
    `${match.id}-${lambdaHome.toFixed(2)}-${lambdaAway.toFixed(2)}-${weights.dixonColesRho}`
  );

  // 10. Dixon-Coles (pure, without Elo blend) vs Elo regression sub-models for transparency
  const eloOnlyMatrix = buildScoreMatrix(eloLambdaHome, eloLambdaAway, weights.dixonColesRho);
  const eloMarkets = extractMarketProbabilities(eloOnlyMatrix);

  const subModels: SubModelComparison[] = [
    {
      modelName: 'Poisson classique (buts)',
      probHome: purePoissonMarkets.probHome,
      probDraw: purePoissonMarkets.probDraw,
      probAway: purePoissonMarkets.probAway,
      lambdaHome: clamp(rawGoalHome, 0.25, 4.5),
      lambdaAway: clamp(rawGoalAway, 0.25, 4.5),
      topScore: purePoissonMarkets.topScores[0].label,
    },
    {
      modelName: 'Régression Elo + terrain',
      probHome: eloMarkets.probHome,
      probDraw: eloMarkets.probDraw,
      probAway: eloMarkets.probAway,
      lambdaHome: eloLambdaHome,
      lambdaAway: eloLambdaAway,
      topScore: eloMarkets.topScores[0].label,
    },
    {
      modelName: 'Simulation Monte-Carlo',
      probHome: monteCarlo.probHome,
      probDraw: monteCarlo.probDraw,
      probAway: monteCarlo.probAway,
      lambdaHome,
      lambdaAway,
      topScore: monteCarlo.topScoreLabel,
    },
    {
      modelName: 'Ensemble Dixon-Coles (final)',
      probHome: markets.probHome,
      probDraw: markets.probDraw,
      probAway: markets.probAway,
      lambdaHome,
      lambdaAway,
      topScore: markets.topScores[0].label,
    },
  ];

  // 11. Calibrated Data Completeness & Prediction Confidence (entropy-based, never claims certainty!)
  const maxOutcome = Math.max(markets.probHome, markets.probDraw, markets.probAway);
  const unconfirmedTotal = homeAbsenceImpact.unconfirmedCount + awayAbsenceImpact.unconfirmedCount;
  const originBonus = match.dataOrigin === 'live_verified' ? 12 : 0;
  const dataCompleteness = clamp(
    86 + originBonus - unconfirmedTotal * 5 - (match.context.weather === 'unknown' ? 6 : 0),
    42,
    98
  );
  // Modest cap at 82 to reflect inherent football randomness
  const confidence = clamp(Math.round((maxOutcome * 85 + dataCompleteness * 0.25) - 6), 28, 82);

  const primaryScore = markets.topScores[0];
  const alternatives = markets.topScores.slice(1, 4);

  const favLabel =
    markets.probHome > markets.probAway + 0.06
      ? `${match.home.name} part favori (${(markets.probHome * 100).toFixed(1)}%)`
      : markets.probAway > markets.probHome + 0.06
        ? `${match.away.name} présente un léger avantage (${(markets.probAway * 100).toFixed(1)}%)`
        : `La rencontre s'annonce très équilibrée (${(markets.probHome * 100).toFixed(1)}% / ${(markets.probDraw * 100).toFixed(1)}% / ${(markets.probAway * 100).toFixed(1)}%)`;

  const narrativeSummary = `${favLabel}, avec environ ${lambdaHome.toFixed(1)} but(s) attendu(s) pour ${match.home.name} contre ${lambdaAway.toFixed(1)} pour ${match.away.name}. Le score exact le plus probable est ${primaryScore.label} (${(primaryScore.probability * 100).toFixed(1)}%), suivi de ${alternatives.map((s) => `${s.label} (${(s.probability * 100).toFixed(1)}%)`).join(', ')}. Le football reste imprévisible : aucune prédiction n'est une certitude.`;

  return {
    matchId: match.id,
    lambdaHome,
    lambdaAway,
    baseLambdaHome,
    baseLambdaAway,
    matrix,
    probHome: markets.probHome,
    probDraw: markets.probDraw,
    probAway: markets.probAway,
    over15: markets.over15,
    under15: markets.under15,
    over25: markets.over25,
    under25: markets.under25,
    over35: markets.over35,
    under35: markets.under35,
    bttsYes: markets.bttsYes,
    bttsNo: markets.bttsNo,
    primaryScore,
    alternatives,
    topScores: markets.topScores,
    confidence,
    dataCompleteness,
    absenceImpact: {
      home: homeAbsenceImpact,
      away: awayAbsenceImpact,
    },
    subModels,
    monteCarlo,
    explanations,
    narrativeSummary,
  };
}
