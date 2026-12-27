export type LeagueTier = 'top' | 'continental' | 'international' | 'custom';

export interface League {
  id: string;
  name: string;
  country: string;
  code: string;
  tier: LeagueTier;
  avgGoals: number;
  homeAdvantage: number;
  isCustom?: boolean;
}

export type PlayerStatus = 'injured' | 'suspended' | 'doubtful' | 'returning';

export interface PlayerAbsence {
  id: string;
  name: string;
  position: 'GK' | 'DEF' | 'MID' | 'FWD';
  status: PlayerStatus;
  reason: string;
  /** Estimated xG + xA per 90 contribution lost if absent */
  attackContribution: number;
  /** Estimated defensive xGA prevention per 90 lost if absent */
  defenseContribution: number;
  /** Overall tactical importance 0..100 */
  importanceScore: number;
  /** Bench replacement quality ratio 0..1 (0.8 = strong backup, 0.2 = steep drop-off) */
  benchReplacementRatio: number;
  /** Whether the player is officially confirmed unavailable */
  confirmed: boolean;
  /** ISO date or YYYY-MM-DD of last check */
  lastVerified: string;
  /** Data source attribution */
  sourceLabel: string;
  sourceUrl?: string;
}

export interface PlayerTransfer {
  name: string;
  club: string;
  period: string;
  type: 'sold' | 'loan' | 'free' | 'arrival';
  confirmed: boolean;
}

export interface RecentMatchResult {
  date: string;
  opponent: string;
  score: string;
  result: 'V' | 'N' | 'D';
  competition: string;
  venue: 'Dom.' | 'Ext.';
}

export interface WindowStats {
  matches: number;
  goalsFor: number;
  goalsAgainst: number;
  xgFor: number;
  xgAgainst: number;
  wins: number;
  draws: number;
  losses: number;
  cleanSheets: number;
  shots: number;
  shotsOnTarget: number;
  possession: number;
  bigChances: number;
  finishingEfficiency: number; // Goals / xG ratio
}

export interface TeamProfile {
  name: string;
  shortName: string;
  elo: number;
  coach: string;
  coachChangedRecently: boolean;
  formation: string;
  tacticalStyle: string;
  benchDepthScore: number; // 0..100
  /** Home split (per match) */
  homeGoalsFor: number;
  homeGoalsAgainst: number;
  homeXgFor: number;
  homeXgAgainst: number;
  /** Away split (per match) */
  awayGoalsFor: number;
  awayGoalsAgainst: number;
  awayXgFor: number;
  awayXgAgainst: number;
  /** Strength against similar-tier opposition (-0.25 to +0.25 goal delta) */
  similarTierDelta: number;
  /** Rolling windows */
  last5: WindowStats;
  last10: WindowStats;
  last15: WindowStats;
  /** Recent results sequence e.g. ['W', 'D', 'W', 'L', 'W'] */
  formSequence: ('W' | 'D' | 'L')[];
  absences: PlayerAbsence[];
  probableXI: string[];
  departures?: PlayerTransfer[];
  arrivals?: PlayerTransfer[];
  recentResults?: RecentMatchResult[];
}

export interface MatchContextFactors {
  restDaysHome: number;
  restDaysAway: number;
  matchesLast14DaysHome: number;
  matchesLast14DaysAway: number;
  travelKmAway: number;
  stakesHome: number; // 0..1
  stakesAway: number; // 0..1
  stakesNote: string;
  tacticalEdgeHome: number; // -0.18 to +0.18
  tacticalNote: string;
  weather: 'clear' | 'rain' | 'heavy_rain' | 'wind' | 'snow' | 'hot' | 'unknown';
  temperatureC: number | null;
  windKmh: number | null;
  weatherNote: string;
}

export interface HeadToHeadSummary {
  matches: number;
  homeWins: number;
  draws: number;
  awayWins: number;
  avgHomeGoals: number;
  avgAwayGoals: number;
  lastMeetings: Array<{ date: string; score: string; venue: string }>;
}

export interface MatchFixture {
  id: string;
  leagueId: string;
  date: string; // YYYY-MM-DD
  kickoff: string; // HH:mm
  venue: string;
  status: 'upcoming' | 'finished';
  dataOrigin: 'baseline_historical' | 'live_verified';
  lastVerifiedAt: string;
  home: TeamProfile;
  away: TeamProfile;
  context: MatchContextFactors;
  h2h: HeadToHeadSummary;
  actualHomeGoals?: number;
  actualAwayGoals?: number;
  actualHomeXg?: number;
  actualAwayXg?: number;
  liveReport?: LiveGroundedReport;
}

export interface HistoricalMatchRecord {
  id: string;
  leagueId: string;
  date: string; // YYYY-MM-DD
  homeTeam: string;
  awayTeam: string;
  homeGoals: number;
  awayGoals: number;
  homeXg: number;
  awayXg: number;
  homeInjuryDelta?: number; // negative = weakened home attack
  awayInjuryDelta?: number;
  verified: boolean;
}

export interface ModelWeights {
  homeAdvantage: number; // multiplier around 1.15 - 1.32
  dixonColesRho: number; // low-score correlation around -0.18 to +0.05
  xgWeight: number; // 0..1 blend xG vs raw goals
  eloWeight: number; // 0..1 weight of Elo differential prior
  recencyDecay: number; // exponential weighting for recent matches
  injurySensitivity: number; // multiplier 0..1.8 for absence impact
  mcIterations: number; // Monte Carlo simulations
}

export interface ExactScoreOutcome {
  home: number;
  away: number;
  label: string;
  probability: number;
}

export interface SubModelComparison {
  modelName: string;
  probHome: number;
  probDraw: number;
  probAway: number;
  lambdaHome: number;
  lambdaAway: number;
  topScore: string;
}

export interface AbsenceImpactBreakdown {
  side: 'home' | 'away';
  teamName: string;
  attackLossXg: number;
  defensePenaltyXga: number;
  activeAbsenceCount: number;
  unconfirmedCount: number;
  keyAbsentPlayers: string[];
  netGoalImpact: number;
}

export interface PredictionExplanationItem {
  factor: string;
  impact: 'home' | 'away' | 'neutral';
  magnitude: string;
  detail: string;
}

export interface MonteCarloSummary {
  iterations: number;
  probHome: number;
  probDraw: number;
  probAway: number;
  probOver25: number;
  probBtts: number;
  avgTotalGoals: number;
  topScoreLabel: string;
  topScorePct: number;
  goalDistribution: Array<{ totalGoals: string; probability: number }>;
}

export interface MatchPrediction {
  matchId: string;
  lambdaHome: number;
  lambdaAway: number;
  baseLambdaHome: number;
  baseLambdaAway: number;
  matrix: number[][]; // 9x9 normalized score probabilities
  probHome: number;
  probDraw: number;
  probAway: number;
  over15: number;
  under15: number;
  over25: number;
  under25: number;
  over35: number;
  under35: number;
  bttsYes: number;
  bttsNo: number;
  primaryScore: ExactScoreOutcome;
  alternatives: ExactScoreOutcome[]; // 3 alternative exact scores
  topScores: ExactScoreOutcome[]; // top 8 scores
  confidence: number; // 0..100 calibrated sharpness/data completeness score
  dataCompleteness: number; // 0..100
  absenceImpact: {
    home: AbsenceImpactBreakdown;
    away: AbsenceImpactBreakdown;
  };
  subModels: SubModelComparison[];
  monteCarlo: MonteCarloSummary;
  explanations: PredictionExplanationItem[];
  narrativeSummary: string;
}

export interface GroundedSource {
  url: string;
  title?: string;
}

export interface LiveGroundedReport {
  summary: string;
  injuriesSummary: string;
  transfersSummary?: string;
  tacticalSummary: string;
  weatherSummary: string;
  formSummary: string;
  verifiedAt: string;
  sources: GroundedSource[];
}

export interface BacktestItemEvaluation {
  matchId: string;
  date: string;
  leagueId: string;
  homeTeam: string;
  awayTeam: string;
  actualScore: string;
  predictedPrimary: string;
  predictedTop3: string[];
  probHome: number;
  probDraw: number;
  probAway: number;
  probOver25: number;
  probBtts: number;
  actualOutcome: 'H' | 'D' | 'A';
  hit1N2: boolean;
  hitExact: boolean;
  hitTop3: boolean;
  hitOver25: boolean;
  hitBtts: boolean;
  brierScore: number;
  logLoss: number;
  priorMatchCount: number;
}

export interface CalibrationBin {
  label: string;
  avgPredicted: number;
  empiricalFrequency: number;
  count: number;
}

export interface BacktestReport {
  totalEvaluated: number;
  warmupSkipped: number;
  exactScoreRate: number;
  top3ScoreRate: number;
  outcome1N2Rate: number;
  over15Rate: number;
  over25Rate: number;
  bttsRate: number;
  brierScore: number;
  logLoss: number;
  expectedCalibrationError: number;
  calibrationBins: CalibrationBin[];
  evaluations: BacktestItemEvaluation[];
  weightsUsed: ModelWeights;
  baselineComparison?: {
    brierBefore: number;
    brierAfter: number;
    logLossBefore: number;
    logLossAfter: number;
    outcome1N2Before: number;
    outcome1N2After: number;
  };
}
