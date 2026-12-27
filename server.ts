import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '64kb' }));

// Shared Gemini client (server-side only, key injected via Secrets)
function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

// Lightweight in-memory TTL cache to avoid duplicate grounding calls
interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}
const responseCache = new Map<string, CacheEntry<unknown>>();
const CACHE_TTL_MS = 15 * 60 * 1000;

function readCache<T>(key: string): T | null {
  const hit = responseCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    responseCache.delete(key);
    return null;
  }
  return hit.data as T;
}

function writeCache<T>(key: string, data: T): void {
  if (responseCache.size > 120) {
    const oldestKey = responseCache.keys().next().value;
    if (oldestKey) responseCache.delete(oldestKey);
  }
  responseCache.set(key, { data, expiresAt: Date.now() + CACHE_TTL_MS });
}

interface Citation {
  url: string;
  title?: string;
}

function extractCitations(interaction: unknown): Citation[] {
  const seen = new Set<string>();
  const citations: Citation[] = [];
  const steps = (interaction as { steps?: unknown[] })?.steps;
  if (!Array.isArray(steps)) return citations;

  for (const step of steps) {
    const s = step as { type?: string; content?: unknown[] };
    if (s?.type === 'model_output' && Array.isArray(s.content)) {
      for (const block of s.content) {
        const b = block as { type?: string; annotations?: unknown[] };
        if (b?.type === 'text' && Array.isArray(b.annotations)) {
          for (const ann of b.annotations) {
            const a = ann as { type?: string; url?: string; title?: string };
            if (
              a?.type === 'url_citation' &&
              typeof a.url === 'string' &&
              /^https?:\/\//i.test(a.url) &&
              !seen.has(a.url)
            ) {
              seen.add(a.url);
              citations.push({ url: a.url, title: typeof a.title === 'string' ? a.title : undefined });
            }
          }
        }
      }
    }
  }
  return citations.slice(0, 12);
}

function extractJsonBlock<T>(rawText: string): T | null {
  const fenced = rawText.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : rawText.trim();
  const startObj = candidate.indexOf('{');
  const endObj = candidate.lastIndexOf('}');
  if (startObj === -1 || endObj === -1 || endObj <= startObj) return null;
  try {
    return JSON.parse(candidate.slice(startObj, endObj + 1)) as T;
  } catch {
    return null;
  }
}

const AnalyzeMatchSchema = z.object({
  homeTeam: z.string().trim().min(2).max(80),
  awayTeam: z.string().trim().min(2).max(80),
  leagueName: z.string().trim().min(2).max(80),
  matchDate: z.string().trim().min(4).max(32),
  forceRefresh: z.boolean().optional(),
});

const DiscoverMatchesSchema = z.object({
  leagueName: z.string().trim().min(2).max(80),
  leagueId: z.string().trim().min(2).max(64),
  forceRefresh: z.boolean().optional(),
});

const VerifyResultSchema = z.object({
  homeTeam: z.string().trim().min(2).max(80),
  awayTeam: z.string().trim().min(2).max(80),
  matchDate: z.string().trim().min(4).max(32),
});

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    timestamp: new Date().toISOString(),
    liveSearchAvailable: Boolean(process.env.GEMINI_API_KEY?.trim()),
    liveFixturesAvailable: true,
    cacheEntries: responseCache.size,
  });
});

// Strict allowlist of official public ESPN soccer league slugs (prevents any SSRF).
const ESPN_LEAGUES: Record<string, { slug: string; avgGoals: number; homeAdv: number; label: string }> = {
  epl: { slug: 'eng.1', avgGoals: 2.9, homeAdv: 1.21, label: 'Premier League' },
  laliga: { slug: 'esp.1', avgGoals: 2.6, homeAdv: 1.25, label: 'La Liga' },
  bundesliga: { slug: 'ger.1', avgGoals: 3.15, homeAdv: 1.22, label: 'Bundesliga' },
  seriea: { slug: 'ita.1', avgGoals: 2.64, homeAdv: 1.2, label: 'Serie A' },
  ligue1: { slug: 'fra.1', avgGoals: 2.74, homeAdv: 1.22, label: 'Ligue 1' },
  ucl: { slug: 'uefa.champions', avgGoals: 2.98, homeAdv: 1.19, label: 'UEFA Champions League' },
  uel: { slug: 'uefa.europa', avgGoals: 2.86, homeAdv: 1.2, label: 'UEFA Europa League' },
  uecl: { slug: 'uefa.europa.conf', avgGoals: 2.8, homeAdv: 1.21, label: 'UEFA Conference League' },
  spl: { slug: 'ksa.1', avgGoals: 2.95, homeAdv: 1.23, label: 'Saudi Pro League' },
  brasileirao: { slug: 'bra.1', avgGoals: 2.48, homeAdv: 1.28, label: 'Brasileirão Série A' },
  mls: { slug: 'usa.1', avgGoals: 2.96, homeAdv: 1.26, label: 'MLS' },
};

interface StandingStats {
  gamesPlayed: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  points: number;
  rank: number;
}

interface EspnCompetitor {
  homeAway?: string;
  form?: string;
  score?: string;
  records?: Array<{ type?: string; summary?: string }>;
  team?: {
    id?: string;
    displayName?: string;
    shortDisplayName?: string;
    abbreviation?: string;
  };
}

interface EspnEvent {
  id?: string;
  date?: string;
  status?: { type?: { state?: string; description?: string } };
  competitions?: Array<{
    venue?: { fullName?: string; address?: { city?: string } };
    competitors?: EspnCompetitor[];
  }>;
}

interface EspnScoreboard {
  events?: EspnEvent[];
  leagues?: Array<{ calendar?: unknown[] }>;
}

function parseFormSequence(formStr: string | undefined): Array<'W' | 'D' | 'L'> {
  if (!formStr) return [];
  return formStr
    .toUpperCase()
    .split('')
    .filter((c): c is 'W' | 'D' | 'L' => c === 'W' || c === 'D' || c === 'L')
    .slice(-5);
}

function parseRecordSummary(summary: string | undefined): { w: number; d: number; l: number } | null {
  if (!summary) return null;
  const parts = summary.split('-').map((p) => Number(p));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  return { w: parts[0], d: parts[1], l: parts[2] };
}

async function fetchEspnJson<T>(pathname: string): Promise<T | null> {
  try {
    const url = new URL(pathname, 'https://site.api.espn.com');
    const resp = await fetch(url.toString(), {
      headers: { Accept: 'application/json', 'User-Agent': 'JohAIPredictor/1.0' },
      signal: AbortSignal.timeout(7000),
    });
    if (!resp.ok) return null;
    return (await resp.json()) as T;
  } catch {
    return null;
  }
}

async function fetchLeagueStandingsMap(leagueId: string, forceRefresh = false): Promise<Map<string, StandingStats>> {
  const cfg = ESPN_LEAGUES[leagueId];
  if (!cfg) return new Map();
  const cacheKey = `standings:${leagueId}`;
  if (!forceRefresh) {
    const hit = readCache<Array<[string, StandingStats]>>(cacheKey);
    if (hit) return new Map(hit);
  }

  const data = await fetchEspnJson<{
    children?: Array<{
      standings?: {
        entries?: Array<{
          team?: { id?: string; displayName?: string };
          stats?: Array<{ name?: string; value?: number }>;
        }>;
      };
    }>;
  }>(`/apis/v2/sports/soccer/${cfg.slug}/standings`);

  const map = new Map<string, StandingStats>();
  const entries = data?.children?.flatMap((ch) => ch.standings?.entries ?? []) ?? [];
  for (const entry of entries) {
    const teamId = entry.team?.id;
    const teamName = entry.team?.displayName?.toLowerCase().trim();
    if (!teamId && !teamName) continue;
    const getStat = (name: string) =>
      Number(entry.stats?.find((s) => s.name === name)?.value ?? 0) || 0;
    const stat: StandingStats = {
      gamesPlayed: Math.max(0, getStat('gamesPlayed')),
      wins: Math.max(0, getStat('wins')),
      draws: Math.max(0, getStat('ties')),
      losses: Math.max(0, getStat('losses')),
      goalsFor: Math.max(0, getStat('pointsFor')),
      goalsAgainst: Math.max(0, getStat('pointsAgainst')),
      points: Math.max(0, getStat('points')),
      rank: Math.max(1, getStat('rank') || 10),
    };
    if (teamId) map.set(`id:${teamId}`, stat);
    if (teamName) map.set(`name:${teamName}`, stat);
  }

  if (map.size > 0) writeCache(cacheKey, Array.from(map.entries()));
  return map;
}

function buildWindowFromStanding(
  avgFor: number,
  avgAgainst: number,
  form: Array<'W' | 'D' | 'L'>,
  totalWins: number,
  totalDraws: number,
  totalLosses: number,
  totalGames: number,
  n: number
) {
  const fLen = form.length || 5;
  const fWins = form.filter((r) => r === 'W').length;
  const fDraws = form.filter((r) => r === 'D').length;
  const fLosses = form.filter((r) => r === 'L').length;
  const ratioW = totalGames > 0 ? totalWins / totalGames : fWins / fLen;
  const ratioD = totalGames > 0 ? totalDraws / totalGames : fDraws / fLen;
  const ratioL = totalGames > 0 ? totalLosses / totalGames : fLosses / fLen;

  const w = n === 5 && form.length >= 5 ? fWins : Math.round(n * ratioW);
  const d = n === 5 && form.length >= 5 ? fDraws : Math.round(n * ratioD);
  const l = Math.max(0, n - w - d || Math.round(n * ratioL));
  const gf = Number(avgFor.toFixed(2));
  const ga = Number(avgAgainst.toFixed(2));

  return {
    matches: n,
    goalsFor: gf,
    goalsAgainst: ga,
    xgFor: gf,
    xgAgainst: ga,
    wins: w,
    draws: d,
    losses: l,
    cleanSheets: Math.max(0, Math.round(n * Math.max(0.1, 0.55 - ga * 0.2))),
    shots: Number((10.5 + gf * 2.3).toFixed(1)),
    shotsOnTarget: Number((3.4 + gf * 1.15).toFixed(1)),
    possession: Number(Math.max(38, Math.min(64, 50 + (gf - ga) * 5.2)).toFixed(1)),
    bigChances: Number(Math.max(0.9, gf * 1.15).toFixed(1)),
    finishingEfficiency: 1.0,
  };
}

function buildTeamProfileFromLive(
  comp: EspnCompetitor,
  isHome: boolean,
  standing: StandingStats | undefined,
  leagueAvgGoals: number,
  verifiedLabel: string
) {
  const name = String(comp.team?.displayName || comp.team?.shortDisplayName || 'Équipe').slice(0, 60);
  const shortName = String(
    comp.team?.abbreviation || name.replace(/[^A-Za-z]/g, '').slice(0, 3)
  )
    .toUpperCase()
    .slice(0, 4);

  const form = parseFormSequence(comp.form);
  const rec = parseRecordSummary(comp.records?.[0]?.summary);
  const gamesPlayed = standing?.gamesPlayed || (rec ? rec.w + rec.d + rec.l : 0);
  const wins = standing?.wins ?? rec?.w ?? form.filter((c) => c === 'W').length;
  const draws = standing?.draws ?? rec?.d ?? form.filter((c) => c === 'D').length;
  const losses = standing?.losses ?? rec?.l ?? form.filter((c) => c === 'L').length;

  const basePerTeam = leagueAvgGoals / 2;
  const gfPerGame =
    standing && standing.gamesPlayed >= 3
      ? Math.max(0.55, Math.min(3.1, standing.goalsFor / standing.gamesPlayed))
      : gamesPlayed > 0
      ? Math.max(0.65, Math.min(2.6, basePerTeam * (0.78 + (wins / gamesPlayed) * 0.52)))
      : basePerTeam;
  const gaPerGame =
    standing && standing.gamesPlayed >= 3
      ? Math.max(0.45, Math.min(2.8, standing.goalsAgainst / standing.gamesPlayed))
      : gamesPlayed > 0
      ? Math.max(0.65, Math.min(2.5, basePerTeam * (1.22 - (wins / gamesPlayed) * 0.45)))
      : basePerTeam;

  const ppg = gamesPlayed > 0 ? (wins * 3 + draws) / gamesPlayed : 1.35;
  const elo = Math.round(Math.max(1520, Math.min(2040, 1560 + ppg * 165)));
  const homeFactor = isHome ? 1.07 : 1.06;
  const awayFactor = isHome ? 0.93 : 0.94;
  const rankNote = standing ? `${standing.rank}e · ${standing.points} pts (${gamesPlayed} j.)` : `${wins}V-${draws}N-${losses}D`;

  return {
    name,
    shortName,
    elo,
    coach: 'À confirmer en direct',
    coachChangedRecently: false,
    formation: '4-3-3',
    tacticalStyle: `Classement actuel : ${rankNote}`,
    benchDepthScore: Math.round(Math.max(55, Math.min(88, 60 + ppg * 11))),
    homeGoalsFor: Number((gfPerGame * homeFactor).toFixed(2)),
    homeGoalsAgainst: Number((gaPerGame * awayFactor).toFixed(2)),
    homeXgFor: Number((gfPerGame * homeFactor).toFixed(2)),
    homeXgAgainst: Number((gaPerGame * awayFactor).toFixed(2)),
    awayGoalsFor: Number((gfPerGame * awayFactor).toFixed(2)),
    awayGoalsAgainst: Number((gaPerGame * homeFactor).toFixed(2)),
    awayXgFor: Number((gfPerGame * awayFactor).toFixed(2)),
    awayXgAgainst: Number((gaPerGame * homeFactor).toFixed(2)),
    similarTierDelta: Number(Math.max(-0.18, Math.min(0.18, (ppg - 1.4) * 0.12)).toFixed(2)),
    last5: buildWindowFromStanding(gfPerGame, gaPerGame, form, wins, draws, losses, gamesPlayed, 5),
    last10: buildWindowFromStanding(gfPerGame, gaPerGame, form, wins, draws, losses, gamesPlayed, 10),
    last15: buildWindowFromStanding(gfPerGame, gaPerGame, form, wins, draws, losses, gamesPlayed, 15),
    formSequence: form.length > 0 ? form : (['D', 'W', 'L', 'D', 'W'] as Array<'W' | 'D' | 'L'>),
    absences: [],
    probableXI: [],
    recentResults: [],
    lastVerifiedAt: verifiedLabel,
  };
}

function mapEventToFixture(
  ev: EspnEvent,
  leagueId: string,
  standings: Map<string, StandingStats>,
  verifiedAtIso: string
) {
  const cfg = ESPN_LEAGUES[leagueId];
  const comp = ev.competitions?.[0];
  if (!cfg || !comp || !ev.date || !ev.id) return null;

  const homeComp = comp.competitors?.find((c) => c.homeAway === 'home');
  const awayComp = comp.competitors?.find((c) => c.homeAway === 'away');
  if (!homeComp || !awayComp) return null;

  const dt = new Date(ev.date);
  if (Number.isNaN(dt.getTime())) return null;
  const dateStr = dt.toISOString().slice(0, 10);
  const kickoffStr = dt.toISOString().slice(11, 16);

  const homeStanding =
    standings.get(`id:${homeComp.team?.id ?? ''}`) ??
    standings.get(`name:${homeComp.team?.displayName?.toLowerCase().trim() ?? ''}`);
  const awayStanding =
    standings.get(`id:${awayComp.team?.id ?? ''}`) ??
    standings.get(`name:${awayComp.team?.displayName?.toLowerCase().trim() ?? ''}`);

  const venueParts = [comp.venue?.fullName, comp.venue?.address?.city].filter(Boolean);
  const venue = venueParts.length > 0 ? venueParts.join(', ').slice(0, 80) : 'Stade à confirmer';
  const verifiedLabel = `Calendrier actualisé le ${verifiedAtIso.slice(0, 10)} à ${verifiedAtIso.slice(11, 16)} UTC`;

  const homeProfile = buildTeamProfileFromLive(homeComp, true, homeStanding, cfg.avgGoals, verifiedLabel);
  const awayProfile = buildTeamProfileFromLive(awayComp, false, awayStanding, cfg.avgGoals, verifiedLabel);

  const stakesNote =
    homeStanding && awayStanding
      ? `${homeProfile.name} (${homeStanding.rank}e, ${homeStanding.points} pts) face à ${awayProfile.name} (${awayStanding.rank}e, ${awayStanding.points} pts).`
      : `Rencontre officielle ${cfg.label} actualisée en direct.`;

  return {
    id: `live-${leagueId}-${ev.id}`,
    leagueId,
    date: dateStr,
    kickoff: kickoffStr,
    venue,
    status: 'upcoming' as const,
    dataOrigin: 'live_verified' as const,
    lastVerifiedAt: verifiedLabel,
    home: homeProfile,
    away: awayProfile,
    context: {
      restDaysHome: 5,
      restDaysAway: 5,
      matchesLast14DaysHome: 3,
      matchesLast14DaysAway: 3,
      travelKmAway: 220,
      stakesHome: 0.78,
      stakesAway: 0.78,
      stakesNote,
      tacticalEdgeHome: 0,
      tacticalNote: 'Données issues du classement et de la forme 2026 en cours.',
      weather: 'unknown' as const,
      temperatureC: null,
      windKmh: null,
      weatherNote: 'Non disponible avant le coup d’envoi.',
    },
    h2h: {
      matches: 0,
      homeWins: 0,
      draws: 0,
      awayWins: 0,
      avgHomeGoals: 0,
      avgAwayGoals: 0,
      lastMeetings: [],
    },
  };
}

type MappedLiveFixture = NonNullable<ReturnType<typeof mapEventToFixture>>;

async function fetchUpcomingForLeague(
  leagueId: string,
  maxMatches: number,
  forceRefresh = false
): Promise<MappedLiveFixture[]> {
  const cfg = ESPN_LEAGUES[leagueId];
  if (!cfg) return [];

  const cacheKey = `upcoming:${leagueId}:${maxMatches}`;
  if (!forceRefresh) {
    const cached = readCache<MappedLiveFixture[]>(cacheKey);
    if (cached) return cached;
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  const [board, standings] = await Promise.all([
    fetchEspnJson<EspnScoreboard>(`/apis/site/v2/sports/soccer/${cfg.slug}/scoreboard`),
    fetchLeagueStandingsMap(leagueId, forceRefresh),
  ]);

  if (!board) return [];

  const collected = new Map<string, EspnEvent>();
  const addUpcoming = (events: EspnEvent[] | undefined) => {
    for (const ev of events ?? []) {
      const state = ev.status?.type?.state;
      if ((state === 'pre' || state === 'in') && ev.id && ev.date) {
        collected.set(ev.id, ev);
      }
    }
  };

  addUpcoming(board.events);

  // If the default scoreboard holds only past/postponed fixtures (e.g. winter break),
  // consult the official league calendar for the next upcoming matchdays.
  if (collected.size < maxMatches && Array.isArray(board.leagues?.[0]?.calendar)) {
    const nextDates: string[] = [];
    for (const entry of board.leagues[0].calendar) {
      if (typeof entry === 'string' && entry.slice(0, 10) >= todayIso) {
        const ymd = entry.slice(0, 10).replace(/-/g, '');
        if (!nextDates.includes(ymd)) nextDates.push(ymd);
      }
      if (nextDates.length >= 2) break;
    }
    if (nextDates.length > 0) {
      const extraBoards = await Promise.all(
        nextDates.map((ymd) =>
          fetchEspnJson<EspnScoreboard>(
            `/apis/site/v2/sports/soccer/${cfg.slug}/scoreboard?dates=${ymd}`
          )
        )
      );
      for (const eb of extraBoards) {
        if (eb) addUpcoming(eb.events);
      }
    }
  }

  const verifiedAtIso = new Date().toISOString();
  const sorted = Array.from(collected.values())
    .sort((a, b) => String(a.date ?? '').localeCompare(String(b.date ?? '')))
    .slice(0, maxMatches);

  const fixtures = sorted
    .map((ev) => mapEventToFixture(ev, leagueId, standings, verifiedAtIso))
    .filter((m): m is NonNullable<typeof m> => m !== null);

  if (fixtures.length > 0) {
    writeCache(cacheKey, fixtures);
  }
  return fixtures;
}

app.get('/api/matches/upcoming', async (req: Request, res: Response) => {
  const rawLeague = typeof req.query.leagueId === 'string' ? req.query.leagueId.trim().toLowerCase() : 'all';
  const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';

  const targetIds =
    rawLeague === 'all'
      ? Object.keys(ESPN_LEAGUES)
      : ESPN_LEAGUES[rawLeague]
      ? [rawLeague]
      : [];

  if (targetIds.length === 0) {
    res.json({
      fixtures: [],
      refreshedLeagueIds: [],
      updatedAt: new Date().toISOString(),
      source: 'espn_live',
    });
    return;
  }

  const perLeagueLimit = rawLeague === 'all' ? 4 : 10;
  const results = await Promise.all(
    targetIds.map(async (id) => ({
      id,
      matches: await fetchUpcomingForLeague(id, perLeagueLimit, forceRefresh),
    }))
  );

  const refreshedLeagueIds = results.filter((r) => r.matches.length > 0).map((r) => r.id);
  const fixtures = results
    .flatMap((r) => r.matches)
    .sort((a, b) => `${a.date}T${a.kickoff}`.localeCompare(`${b.date}T${b.kickoff}`));

  res.json({
    fixtures,
    refreshedLeagueIds,
    totalCount: fixtures.length,
    updatedAt: new Date().toISOString(),
    source: 'espn_live',
  });
});

/**
 * Real-time match context & injury intelligence via server-side Google Search Grounding.
 * Strictly forbids inventing unavailable facts.
 */
app.post('/api/gemini/analyze-match', async (req: Request, res: Response) => {
  const parsed = AnalyzeMatchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Paramètres du match invalides.' });
    return;
  }

  const { homeTeam, awayTeam, leagueName, matchDate, forceRefresh } = parsed.data;
  const cacheKey = `analyze:${leagueName}:${homeTeam}:${awayTeam}:${matchDate}`.toLowerCase();

  if (!forceRefresh) {
    const cached = readCache(cacheKey);
    if (cached) {
      res.json({ ...(cached as Record<string, unknown>), fromCache: true });
      return;
    }
  }

  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error:
        "La vérification en direct nécessite une clé API Gemini configurée dans Settings > Secrets.",
    });
    return;
  }

  try {
    const todayIso = new Date().toISOString().slice(0, 10);
    const prompt = `Aujourd'hui nous sommes le ${todayIso}. Recherche sur le web les informations RÉELLES et les plus récentes (saisons 2025-2026 et 2026-2027) pour le match suivant :
Match : ${homeTeam} vs ${awayTeam} (${leagueName})
Date cible : ${matchDate}

VÉRIFIE IMPÉRATIVEMENT :
1. L'entraîneur ACTUEL de chaque club en ${todayIso.slice(0, 4)}.
2. Les joueurs CLÉS qui ont QUITTÉ / été VENDUS / prêtés par chaque club en 2025 ou 2026 (pour ne JAMAIS afficher un joueur parti comme blessé ou titulaire !).
3. Les principales recrues actuelles de chaque club en 2025-2026.
4. Les blessés / suspendus / incertains ACTUELS (uniquement des joueurs encore sous contrat au club !).
5. Les 3 à 5 derniers matchs réels joués en 2025/2026 par chaque équipe et leurs dernières confrontations directes (2025/2026).

RÈGLE ABSOLUE : N'invente JAMAIS un transfert, une blessure ou un score. Si une donnée n'est pas confirmée par les sources récentes, laisse la liste vide ou indique "Non confirmé".

Réponds en JSON strict (entouré de \`\`\`json ... \`\`\`) avec exactement cette structure :
{
  "summary": "Synthèse claire et directe du pronostic en français (2-3 phrases max, sans jargon mathématique)",
  "injuriesSummary": "État actuel des blessures/suspensions vérifiées en français",
  "transfersSummary": "Résumé des principaux départs, ventes et changements d'entraîneur 2025-2026 en français",
  "formSummary": "Forme récente vérifiée sur les derniers matchs 2025-2026 en français",
  "tacticalSummary": "Entraîneurs actuels, style de jeu et enjeux en français",
  "weatherSummary": "Météo ou lieu connu si disponible, sinon 'Non disponible'",
  "homeCoach": "Nom de l'entraîneur actuel",
  "awayCoach": "Nom de l'entraîneur actuel",
  "homeDepartures": [
    { "name": "Joueur parti", "club": "Nouveau club", "period": "2025/2026", "type": "sold|loan|free", "confirmed": true }
  ],
  "awayDepartures": [],
  "homeArrivals": [
    { "name": "Recrue", "club": "Ancien club", "period": "2025/2026", "type": "arrival", "confirmed": true }
  ],
  "awayArrivals": [],
  "homeRecentResults": [
    { "date": "YYYY-MM-DD", "opponent": "Adversaire", "score": "2-1", "result": "V|N|D", "competition": "Compétition", "venue": "Dom.|Ext." }
  ],
  "awayRecentResults": [],
  "recentH2H": [
    { "date": "YYYY-MM-DD", "score": "2-1", "venue": "Stade" }
  ],
  "homeAbsences": [
    {
      "name": "Nom joueur ENCORE au club",
      "position": "GK|DEF|MID|FWD",
      "status": "injured|suspended|doubtful|returning",
      "reason": "Motif court en français",
      "confirmed": true,
      "attackContribution": 0.18,
      "defenseContribution": 0.12,
      "importanceScore": 75,
      "benchReplacementRatio": 0.62
    }
  ],
  "awayAbsences": []
}`;

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: prompt,
      system_instruction:
        'Tu es un journaliste et analyste football factuel. Tu vérifies systématiquement les effectifs actuels 2025-2026, les joueurs vendus ou partis, les entraîneurs en place, les blessures récentes et les derniers scores réels via Google Search. Tu ne fabriques jamais aucune information et tu retires tout joueur qui a quitté le club.',
      tools: [{ type: 'google_search' }],
      generation_config: { thinking_level: 'low' },
      store: false,
    });

    const text = interaction.output_text?.trim() ?? '';
    const sources = extractCitations(interaction);
    const jsonPayload = extractJsonBlock<{
      summary?: string;
      injuriesSummary?: string;
      transfersSummary?: string;
      formSummary?: string;
      tacticalSummary?: string;
      weatherSummary?: string;
      homeCoach?: string;
      awayCoach?: string;
      homeDepartures?: Array<Record<string, unknown>>;
      awayDepartures?: Array<Record<string, unknown>>;
      homeArrivals?: Array<Record<string, unknown>>;
      awayArrivals?: Array<Record<string, unknown>>;
      homeRecentResults?: Array<Record<string, unknown>>;
      awayRecentResults?: Array<Record<string, unknown>>;
      recentH2H?: Array<Record<string, unknown>>;
      homeAbsences?: Array<Record<string, unknown>>;
      awayAbsences?: Array<Record<string, unknown>>;
    }>(text);

    const verifiedAt = new Date().toISOString();

    const sanitizeTransfers = (arr: unknown, defaultType: 'sold' | 'arrival') => {
      if (!Array.isArray(arr)) return [];
      return arr
        .slice(0, 8)
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && item.name))
        .map((item) => {
          const rawType = String(item.type ?? defaultType);
          const type = ['sold', 'loan', 'free', 'arrival'].includes(rawType) ? rawType : defaultType;
          return {
            name: String(item.name).slice(0, 60),
            club: String(item.club ?? 'Club non précisé').slice(0, 60),
            period: String(item.period ?? '2025/2026').slice(0, 24),
            type,
            confirmed: Boolean(item.confirmed),
          };
        });
    };

    const sanitizeRecentResults = (arr: unknown) => {
      if (!Array.isArray(arr)) return [];
      return arr
        .slice(0, 5)
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && item.opponent && item.score))
        .map((item) => {
          const rawRes = String(item.result ?? 'N').toUpperCase();
          const result = ['V', 'N', 'D'].includes(rawRes) ? rawRes : 'N';
          const rawVenue = String(item.venue ?? 'Dom.');
          const venue = rawVenue.toLowerCase().startsWith('e') ? 'Ext.' : 'Dom.';
          return {
            date: String(item.date ?? '').slice(0, 16),
            opponent: String(item.opponent).slice(0, 50),
            score: String(item.score).slice(0, 12),
            result,
            competition: String(item.competition ?? leagueName).slice(0, 40),
            venue,
          };
        });
    };

    const sanitizeH2H = (arr: unknown) => {
      if (!Array.isArray(arr)) return [];
      return arr
        .slice(0, 5)
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && item.score))
        .map((item) => ({
          date: String(item.date ?? '').slice(0, 16),
          score: String(item.score).slice(0, 12),
          venue: String(item.venue ?? '').slice(0, 60),
        }));
    };

    const sanitizeAbsences = (arr: unknown, prefix: string) => {
      if (!Array.isArray(arr)) return [];
      return arr
        .slice(0, 6)
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item, idx) => {
          const rawStatus = String(item.status ?? 'doubtful');
          const status = ['injured', 'suspended', 'doubtful', 'returning'].includes(rawStatus)
            ? rawStatus
            : 'doubtful';
          const rawPos = String(item.position ?? 'MID');
          const position = ['GK', 'DEF', 'MID', 'FWD'].includes(rawPos) ? rawPos : 'MID';
          return {
            id: `${prefix}-live-${Date.now()}-${idx}`,
            name: String(item.name ?? 'Joueur non précisé').slice(0, 60),
            position,
            status,
            reason: String(item.reason ?? 'Statut à suivre').slice(0, 120),
            confirmed: Boolean(item.confirmed),
            attackContribution: Math.max(0, Math.min(0.65, Number(item.attackContribution ?? 0.08))),
            defenseContribution: Math.max(0, Math.min(0.45, Number(item.defenseContribution ?? 0.08))),
            importanceScore: Math.max(30, Math.min(98, Number(item.importanceScore ?? 65))),
            benchReplacementRatio: Math.max(0.2, Math.min(0.9, Number(item.benchReplacementRatio ?? 0.6))),
            lastVerified: verifiedAt.slice(0, 10),
            sourceLabel: sources[0]?.title || 'Recherche Web vérifiée',
            sourceUrl: sources[0]?.url,
          };
        });
    };

    const result = {
      summary: jsonPayload?.summary || text.slice(0, 800) || 'Aucune synthèse disponible.',
      injuriesSummary:
        jsonPayload?.injuriesSummary || 'Aucune nouvelle blessure confirmée trouvée.',
      transfersSummary:
        jsonPayload?.transfersSummary || 'Aucun nouveau transfert majeur confirmé lors de cette vérification.',
      formSummary: jsonPayload?.formSummary || 'Forme récente non confirmée par les sources.',
      tacticalSummary: jsonPayload?.tacticalSummary || 'Notes tactiques non disponibles.',
      weatherSummary: jsonPayload?.weatherSummary || 'Non disponible',
      homeCoach: typeof jsonPayload?.homeCoach === 'string' && jsonPayload.homeCoach.trim().length >= 3 ? jsonPayload.homeCoach.trim().slice(0, 60) : undefined,
      awayCoach: typeof jsonPayload?.awayCoach === 'string' && jsonPayload.awayCoach.trim().length >= 3 ? jsonPayload.awayCoach.trim().slice(0, 60) : undefined,
      homeDepartures: sanitizeTransfers(jsonPayload?.homeDepartures, 'sold'),
      awayDepartures: sanitizeTransfers(jsonPayload?.awayDepartures, 'sold'),
      homeArrivals: sanitizeTransfers(jsonPayload?.homeArrivals, 'arrival'),
      awayArrivals: sanitizeTransfers(jsonPayload?.awayArrivals, 'arrival'),
      homeRecentResults: sanitizeRecentResults(jsonPayload?.homeRecentResults),
      awayRecentResults: sanitizeRecentResults(jsonPayload?.awayRecentResults),
      recentH2H: sanitizeH2H(jsonPayload?.recentH2H),
      homeAbsences: sanitizeAbsences(jsonPayload?.homeAbsences, 'home'),
      awayAbsences: sanitizeAbsences(jsonPayload?.awayAbsences, 'away'),
      verifiedAt,
      sources,
    };

    writeCache(cacheKey, result);
    res.json({ ...result, fromCache: false });
  } catch (error) {
    console.error('Gemini analyze-match error:', error);
    const status = (error as { status?: number })?.status;
    if (status === 429) {
      res.status(429).json({
        error: 'Quota temporairement atteint. Réessayez dans quelques instants.',
      });
      return;
    }
    res.status(502).json({
      error:
        "La recherche en direct n'a pas abouti. Veuillez vérifier votre connexion et réessayer.",
    });
  }
});

/**
 * Discover real upcoming matches for a specific league via Google Search Grounding.
 */
app.post('/api/gemini/discover-matches', async (req: Request, res: Response) => {
  const parsed = DiscoverMatchesSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Championnat invalide.' });
    return;
  }

  const { leagueName, leagueId, forceRefresh } = parsed.data;
  const cacheKey = `discover:${leagueId}:${leagueName}`.toLowerCase();

  if (!forceRefresh) {
    const cached = readCache(cacheKey);
    if (cached) {
      res.json({ ...(cached as Record<string, unknown>), fromCache: true });
      return;
    }
  }

  // Primary live source: official public ESPN scoreboard + standings (fast, no search quota)
  if (ESPN_LEAGUES[leagueId]) {
    const liveFixtures = await fetchUpcomingForLeague(leagueId, 6, Boolean(forceRefresh));
    if (liveFixtures.length > 0) {
      const payload = {
        leagueId,
        leagueName,
        matches: liveFixtures.map((f) => ({
          id: f.id,
          homeTeam: f.home.name,
          awayTeam: f.away.name,
          date: f.date,
          kickoff: f.kickoff,
          venue: f.venue,
          fixture: f,
        })),
        sources: [{ url: 'https://www.espn.com/soccer/schedule', title: 'Calendrier live' }],
        verifiedAt: new Date().toISOString(),
        source: 'espn_live',
      };
      writeCache(cacheKey, payload);
      res.json({ ...payload, fromCache: false });
      return;
    }
  }

  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error:
        "Aucun match en direct trouvé pour ce championnat et aucune clé API Gemini n'est configurée.",
    });
    return;
  }

  try {
    const todayIso = new Date().toISOString().slice(0, 10);
    const prompt = `Aujourd'hui nous sommes le ${todayIso}. Recherche les 4 prochains matchs réels à venir en ${leagueName}.
Ne fabrique AUCUN match. Si les dates exactes ne sont pas confirmées, laisse la liste vide.

Réponds en JSON strict (entouré de \`\`\`json ... \`\`\`) :
{
  "matches": [
    {
      "homeTeam": "Nom équipe domicile",
      "awayTeam": "Nom équipe extérieur",
      "date": "YYYY-MM-DD",
      "kickoff": "HH:mm",
      "venue": "Stade"
    }
  ]
}`;

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: prompt,
      system_instruction:
        'Tu retournes uniquement de vrais matchs de football à venir vérifiés via la recherche web.',
      tools: [{ type: 'google_search' }],
      generation_config: { thinking_level: 'low' },
      store: false,
    });

    const text = interaction.output_text?.trim() ?? '';
    const sources = extractCitations(interaction);
    const parsedJson = extractJsonBlock<{
      matches?: Array<{
        homeTeam?: string;
        awayTeam?: string;
        date?: string;
        kickoff?: string;
        venue?: string;
      }>;
    }>(text);

    const matches = Array.isArray(parsedJson?.matches)
      ? parsedJson.matches
          .filter((m) => m.homeTeam && m.awayTeam)
          .slice(0, 6)
          .map((m) => ({
            homeTeam: String(m.homeTeam).slice(0, 60),
            awayTeam: String(m.awayTeam).slice(0, 60),
            date: /^\d{4}-\d{2}-\d{2}$/.test(String(m.date ?? ''))
              ? String(m.date)
              : todayIso,
            kickoff: String(m.kickoff ?? '20:45').slice(0, 8),
            venue: String(m.venue ?? 'Stade à confirmer').slice(0, 80),
          }))
      : [];

    const payload = {
      leagueId,
      leagueName,
      matches,
      sources,
      verifiedAt: new Date().toISOString(),
    };
    writeCache(cacheKey, payload);
    res.json({ ...payload, fromCache: false });
  } catch (error) {
    console.error('Gemini discover-matches error:', error);
    const status = (error as { status?: number })?.status;
    if (status === 429) {
      res.status(429).json({
        error:
          'Quota de recherche web temporairement atteint. Utilisez les grands championnats couverts en direct ou réessayez plus tard.',
      });
      return;
    }
    res.status(502).json({ error: 'Impossible de récupérer le calendrier en direct pour le moment.' });
  }
});

/**
 * Verify a real final match result via Google Search Grounding.
 */
app.post('/api/gemini/verify-result', async (req: Request, res: Response) => {
  const parsed = VerifyResultSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Paramètres invalides.' });
    return;
  }

  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error: "Clé API Gemini requise pour vérifier les scores en direct.",
    });
    return;
  }

  try {
    const { homeTeam, awayTeam, matchDate } = parsed.data;
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: `Quel est le score final vérifié du match ${homeTeam} vs ${awayTeam} autour du ${matchDate} ? S'il n'est pas encore joué ou introuvable, indique "found": false.
Réponds en JSON strict (\`\`\`json ... \`\`\`):
{ "found": true, "homeGoals": 2, "awayGoals": 1, "note": "Court résumé factuel en français" }`,
      tools: [{ type: 'google_search' }],
      generation_config: { thinking_level: 'low' },
      store: false,
    });

    const text = interaction.output_text?.trim() ?? '';
    const sources = extractCitations(interaction);
    const data = extractJsonBlock<{
      found?: boolean;
      homeGoals?: number;
      awayGoals?: number;
      note?: string;
    }>(text);

    res.json({
      found: Boolean(data?.found),
      homeGoals: typeof data?.homeGoals === 'number' ? Math.max(0, Math.min(20, Math.round(data.homeGoals))) : null,
      awayGoals: typeof data?.awayGoals === 'number' ? Math.max(0, Math.min(20, Math.round(data.awayGoals))) : null,
      note: data?.note || 'Résultat non confirmé.',
      sources,
      verifiedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Gemini verify-result error:', error);
    const status = (error as { status?: number })?.status;
    if (status === 429) {
      res.status(429).json({
        error: 'Quota de recherche web temporairement atteint. Réessayez dans un instant.',
      });
      return;
    }
    res.status(502).json({ error: 'Vérification du résultat indisponible.' });
  }
});

async function startServer() {
  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Joh AI PREDICTOR server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
