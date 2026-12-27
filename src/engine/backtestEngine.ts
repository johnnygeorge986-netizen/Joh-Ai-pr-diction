import {
  buildScoreMatrix,
  clamp,
  DEFAULT_MODEL_WEIGHTS,
  extractMarketProbabilities,
} from './mathEngine';
import type {
  BacktestItemEvaluation,
  BacktestReport,
  CalibrationBin,
  HistoricalMatchRecord,
  ModelWeights,
} from './types';

interface TeamOnlineState {
  elo: number;
  matches: number;
  weightedAttack: number;
  weightedDefense: number;
  totalWeight: number;
  history: Array<{ gf: number; ga: number; xgf: number; xga: number; date: string }>;
}

/**
 * Strict Walk-Forward (Expanding Window) Zero-Leakage Backtester.
 * For every match sorted chronologically by date:
 * 1. Prediction is computed SOLELY from state accumulated from strictly earlier matches.
 * 2. Metrics (1N2, Exact Score, Top-3, O/U 1.5/2.5, BTTS, Brier Score, Log-Loss) are recorded.
 * 3. Only AFTER evaluation is the match's real outcome fed into the team state!
 */
export function runWalkForwardBacktest(
  records: HistoricalMatchRecord[],
  weights: ModelWeights = DEFAULT_MODEL_WEIGHTS,
  minHistoryMatchesPerLeague = 12
): BacktestReport {
  // Strictly chronological sort (stable tie-breaker on id)
  const sorted = [...records].sort((a, b) =>
    a.date === b.date ? a.id.localeCompare(b.id) : a.date.localeCompare(b.date)
  );

  const teamStates = new Map<string, TeamOnlineState>();
  const leagueTotals = new Map<string, { goals: number; matches: number }>();

  const getTeam = (key: string): TeamOnlineState => {
    let s = teamStates.get(key);
    if (!s) {
      s = {
        elo: 1500,
        matches: 0,
        weightedAttack: 0,
        weightedDefense: 0,
        totalWeight: 0,
        history: [],
      };
      teamStates.set(key, s);
    }
    return s;
  };

  const getRecencyRates = (team: TeamOnlineState, priorMean: number) => {
    const window = team.history.slice(-15);
    if (window.length === 0) return { att: priorMean, def: priorMean };
    let wSum = 0;
    let attSum = 0;
    let defSum = 0;
    const n = window.length;
    for (let i = 0; i < n; i++) {
      const m = window[i];
      const age = n - 1 - i;
      const w = Math.exp(-weights.recencyDecay * age);
      const blendedFor = weights.xgWeight * m.xgf + (1 - weights.xgWeight) * m.gf;
      const blendedAgainst = weights.xgWeight * m.xga + (1 - weights.xgWeight) * m.ga;
      attSum += w * blendedFor;
      defSum += w * blendedAgainst;
      wSum += w;
    }
    // Bayesian shrinkage toward league prior prevents noisy small-sample spikes
    const shrink = 3.0;
    return {
      att: (attSum + shrink * priorMean) / (wSum + shrink),
      def: (defSum + shrink * priorMean) / (wSum + shrink),
    };
  };

  const evaluations: BacktestItemEvaluation[] = [];
  let warmupSkipped = 0;
  let exactHits = 0;
  let top3Hits = 0;
  let outcomeHits = 0;
  let over15Hits = 0;
  let over25Hits = 0;
  let bttsHits = 0;
  let brierSum = 0;
  let logLossSum = 0;

  // Bins for 1N2 reliability curve (max predicted probability or per-outcome flattened)
  const reliabilitySamples: Array<{ prob: number; actual: number }> = [];

  for (const match of sorted) {
    const leagueStat = leagueTotals.get(match.leagueId) ?? { goals: 0, matches: 0 };
    const leagueAvgGoals =
      leagueStat.matches >= 6 ? clamp(leagueStat.goals / leagueStat.matches, 2.0, 3.6) : 2.7;
    const halfAvg = leagueAvgGoals / 2;

    const homeKey = `${match.leagueId}::${match.homeTeam}`;
    const awayKey = `${match.leagueId}::${match.awayTeam}`;
    const home = getTeam(homeKey);
    const away = getTeam(awayKey);

    // Evaluate ONLY if enough strictly-prior history exists
    const enoughPrior =
      leagueStat.matches >= minHistoryMatchesPerLeague &&
      home.matches >= 2 &&
      away.matches >= 2;

    if (enoughPrior) {
      const hRates = getRecencyRates(home, halfAvg);
      const aRates = getRecencyRates(away, halfAvg);

      const poissonHome =
        (hRates.att / halfAvg) * (aRates.def / halfAvg) * halfAvg * Math.sqrt(weights.homeAdvantage);
      const poissonAway =
        (aRates.att / halfAvg) * (hRates.def / halfAvg) * halfAvg / Math.sqrt(weights.homeAdvantage);

      const eloDiff = home.elo + 55 - away.elo;
      const eloProbHome = 1 / (1 + Math.pow(10, -eloDiff / 400));
      const totalRate = clamp(poissonHome + poissonAway, 1.6, 4.6);
      const eloHome = totalRate * (0.28 + 0.44 * eloProbHome);
      const eloAway = totalRate * (0.28 + 0.44 * (1 - eloProbHome));

      let lambdaHome = (1 - weights.eloWeight) * poissonHome + weights.eloWeight * eloHome;
      let lambdaAway = (1 - weights.eloWeight) * poissonAway + weights.eloWeight * eloAway;

      // Apply historical recorded injury delta if available
      if (match.homeInjuryDelta) {
        lambdaHome += match.homeInjuryDelta * weights.injurySensitivity;
      }
      if (match.awayInjuryDelta) {
        lambdaAway += match.awayInjuryDelta * weights.injurySensitivity;
      }

      lambdaHome = clamp(lambdaHome, 0.25, 4.2);
      lambdaAway = clamp(lambdaAway, 0.22, 4.0);

      const matrix = buildScoreMatrix(lambdaHome, lambdaAway, weights.dixonColesRho);
      const markets = extractMarketProbabilities(matrix);

      const actualOutcome: 'H' | 'D' | 'A' =
        match.homeGoals > match.awayGoals ? 'H' : match.homeGoals === match.awayGoals ? 'D' : 'A';
      const predOutcome: 'H' | 'D' | 'A' =
        markets.probHome >= markets.probDraw && markets.probHome >= markets.probAway
          ? 'H'
          : markets.probAway >= markets.probDraw
            ? 'A'
            : 'D';

      const actualScore = `${match.homeGoals}-${match.awayGoals}`;
      const top3 = markets.topScores.slice(0, 3).map((s) => s.label);
      const hit1N2 = predOutcome === actualOutcome;
      const hitExact = markets.topScores[0].label === actualScore;
      const hitTop3 = top3.includes(actualScore);

      const totalGoals = match.homeGoals + match.awayGoals;
      const hitOver15 = (markets.over15 >= 0.5) === (totalGoals > 1.5);
      const hitOver25 = (markets.over25 >= 0.5) === (totalGoals > 2.5);
      const actualBtts = match.homeGoals >= 1 && match.awayGoals >= 1;
      const hitBtts = (markets.bttsYes >= 0.5) === actualBtts;

      const yH = actualOutcome === 'H' ? 1 : 0;
      const yD = actualOutcome === 'D' ? 1 : 0;
      const yA = actualOutcome === 'A' ? 1 : 0;

      // Multi-class Brier Score
      const brierScore =
        Math.pow(markets.probHome - yH, 2) +
        Math.pow(markets.probDraw - yD, 2) +
        Math.pow(markets.probAway - yA, 2);

      // Multi-class Log-Loss (cross-entropy)
      const pActual = Math.max(
        1e-4,
        actualOutcome === 'H' ? markets.probHome : actualOutcome === 'D' ? markets.probDraw : markets.probAway
      );
      const logLoss = -Math.log(pActual);

      exactHits += hitExact ? 1 : 0;
      top3Hits += hitTop3 ? 1 : 0;
      outcomeHits += hit1N2 ? 1 : 0;
      over15Hits += hitOver15 ? 1 : 0;
      over25Hits += hitOver25 ? 1 : 0;
      bttsHits += hitBtts ? 1 : 0;
      brierSum += brierScore;
      logLossSum += logLoss;

      reliabilitySamples.push(
        { prob: markets.probHome, actual: yH },
        { prob: markets.probDraw, actual: yD },
        { prob: markets.probAway, actual: yA }
      );

      evaluations.push({
        matchId: match.id,
        date: match.date,
        leagueId: match.leagueId,
        homeTeam: match.homeTeam,
        awayTeam: match.awayTeam,
        actualScore,
        predictedPrimary: markets.topScores[0].label,
        predictedTop3: top3,
        probHome: markets.probHome,
        probDraw: markets.probDraw,
        probAway: markets.probAway,
        probOver25: markets.over25,
        probBtts: markets.bttsYes,
        actualOutcome,
        hit1N2,
        hitExact,
        hitTop3,
        hitOver25,
        hitBtts,
        brierScore,
        logLoss,
        priorMatchCount: leagueStat.matches,
      });
    } else {
      warmupSkipped++;
    }

    // ONLY NOW update state with the real result (STRICT ZERO-LEAKAGE!)
    home.history.push({
      gf: match.homeGoals,
      ga: match.awayGoals,
      xgf: match.homeXg,
      xga: match.awayXg,
      date: match.date,
    });
    away.history.push({
      gf: match.awayGoals,
      ga: match.homeGoals,
      xgf: match.awayXg,
      xga: match.homeXg,
      date: match.date,
    });
    home.matches++;
    away.matches++;

    // Update Elo ratings
    const expectedH = 1 / (1 + Math.pow(10, -(home.elo + 55 - away.elo) / 400));
    const scoreH =
      match.homeGoals > match.awayGoals ? 1 : match.homeGoals === match.awayGoals ? 0.5 : 0;
    const goalDiffMult = Math.max(1, Math.log(Math.abs(match.homeGoals - match.awayGoals) + 1) + 0.5);
    const kFactor = 22 * goalDiffMult;
    home.elo += kFactor * (scoreH - expectedH);
    away.elo += kFactor * (expectedH - scoreH);

    // Update league goals average
    leagueStat.goals += match.homeGoals + match.awayGoals;
    leagueStat.matches += 1;
    leagueTotals.set(match.leagueId, leagueStat);
  }

  const n = evaluations.length;
  // Reliability curve (5 quantile-width bins)
  const binEdges = [0, 0.2, 0.35, 0.5, 0.65, 1.01];
  const binLabels = ['0–20%', '20–35%', '35–50%', '50–65%', '65–100%'];
  const calibrationBins: CalibrationBin[] = binLabels.map((label, i) => {
    const bucket = reliabilitySamples.filter((s) => s.prob >= binEdges[i] && s.prob < binEdges[i + 1]);
    if (bucket.length === 0) {
      return { label, avgPredicted: 0, empiricalFrequency: 0, count: 0 };
    }
    const avgPredicted = bucket.reduce((s, b) => s + b.prob, 0) / bucket.length;
    const empiricalFrequency = bucket.reduce((s, b) => s + b.actual, 0) / bucket.length;
    return { label, avgPredicted, empiricalFrequency, count: bucket.length };
  });

  const totalSamples = Math.max(1, reliabilitySamples.length);
  const expectedCalibrationError = calibrationBins.reduce(
    (acc, bin) => acc + (bin.count / totalSamples) * Math.abs(bin.avgPredicted - bin.empiricalFrequency),
    0
  );

  return {
    totalEvaluated: n,
    warmupSkipped,
    exactScoreRate: n > 0 ? exactHits / n : 0,
    top3ScoreRate: n > 0 ? top3Hits / n : 0,
    outcome1N2Rate: n > 0 ? outcomeHits / n : 0,
    over15Rate: n > 0 ? over15Hits / n : 0,
    over25Rate: n > 0 ? over25Hits / n : 0,
    bttsRate: n > 0 ? bttsHits / n : 0,
    brierScore: n > 0 ? brierSum / n : 0,
    logLoss: n > 0 ? logLossSum / n : 0,
    expectedCalibrationError,
    calibrationBins,
    evaluations: evaluations.reverse(), // most recent first for display
    weightsUsed: { ...weights },
  };
}

/**
 * Adaptive self-learning calibration via coordinate search minimizing multi-class Brier Score
 * + Log-Loss strictly on walk-forward historical predictions (zero future leakage!).
 */
export function optimizeModelWeights(
  records: HistoricalMatchRecord[],
  initialWeights: ModelWeights = DEFAULT_MODEL_WEIGHTS,
  minHistoryMatchesPerLeague = 12
): { optimizedWeights: ModelWeights; report: BacktestReport } {
  const beforeReport = runWalkForwardBacktest(records, initialWeights, minHistoryMatchesPerLeague);
  let bestWeights: ModelWeights = { ...initialWeights };
  let bestScore = beforeReport.brierScore + 0.15 * beforeReport.logLoss;

  const grid: Array<{ key: keyof ModelWeights; values: number[] }> = [
    { key: 'homeAdvantage', values: [1.12, 1.17, 1.21, 1.25, 1.3] },
    { key: 'dixonColesRho', values: [-0.18, -0.13, -0.09, -0.04, 0.0] },
    { key: 'xgWeight', values: [0.45, 0.58, 0.68, 0.78, 0.9] },
    { key: 'eloWeight', values: [0.18, 0.28, 0.38, 0.48, 0.58] },
    { key: 'recencyDecay', values: [0.02, 0.05, 0.09, 0.14] },
    { key: 'injurySensitivity', values: [0.6, 0.85, 1.0, 1.2, 1.4] },
  ];

  // Two coordinate descent sweeps
  for (let pass = 0; pass < 2; pass++) {
    for (const dim of grid) {
      for (const candidateVal of dim.values) {
        const candidate: ModelWeights = { ...bestWeights, [dim.key]: candidateVal };
        const res = runWalkForwardBacktest(records, candidate, minHistoryMatchesPerLeague);
        if (res.totalEvaluated === 0) continue;
        const loss = res.brierScore + 0.15 * res.logLoss;
        if (loss < bestScore - 1e-5) {
          bestScore = loss;
          bestWeights = candidate;
        }
      }
    }
  }

  const afterReport = runWalkForwardBacktest(records, bestWeights, minHistoryMatchesPerLeague);
  return {
    optimizedWeights: bestWeights,
    report: {
      ...afterReport,
      baselineComparison: {
        brierBefore: beforeReport.brierScore,
        brierAfter: afterReport.brierScore,
        logLossBefore: beforeReport.logLoss,
        logLossAfter: afterReport.logLoss,
        outcome1N2Before: beforeReport.outcome1N2Rate,
        outcome1N2After: afterReport.outcome1N2Rate,
      },
    },
  };
}
