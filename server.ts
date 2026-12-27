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
    cacheEntries: responseCache.size,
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

  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error:
        "La découverte des prochains matchs nécessite une clé API Gemini configurée dans Settings > Secrets.",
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
