import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  BookmarkCheck,
  ExternalLink,
  Globe,
  Loader2,
  Plus,
  ShieldAlert,
  Trash2,
  UserMinus,
  UserPlus,
} from 'lucide-react';
import { predictMatch } from '../engine/mathEngine';
import type {
  League,
  LiveGroundedReport,
  MatchFixture,
  ModelWeights,
  PlayerAbsence,
  PlayerStatus,
  PlayerTransfer,
} from '../engine/types';

const STADIUM_BANNER = '/src/assets/images/stadium_pitch_banner_1798320129773.jpg';

const STATUS_LABEL: Record<PlayerStatus, string> = {
  injured: 'Blessé',
  suspended: 'Suspendu',
  doubtful: 'Incertain',
  returning: 'Retour récent',
};

const TRANSFER_TYPE_LABEL: Record<PlayerTransfer['type'], string> = {
  sold: 'Vendu',
  loan: 'Prêté',
  free: 'Départ',
  arrival: 'Recrue',
};

interface Props {
  match: MatchFixture;
  league: League;
  weights: ModelWeights;
  isSaved: boolean;
  onBack: () => void;
  onSavePrediction: (match: MatchFixture, prediction: ReturnType<typeof predictMatch>) => void;
  onUpdateMatch: (updated: MatchFixture) => void;
}

function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\(.*?\)/g, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export const MatchDetailView: React.FC<Props> = ({
  match,
  league,
  weights,
  isSaved,
  onBack,
  onSavePrediction,
  onUpdateMatch,
}) => {
  const [disabledAbsences, setDisabledAbsences] = useState<Set<string>>(new Set());
  const [windowKey, setWindowKey] = useState<'last5' | 'last10' | 'last15'>('last5');
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState('');
  const [verifyNotice, setVerifyNotice] = useState('');
  const [bannerError, setBannerError] = useState(false);

  // Add manual absence state
  const [showAddAbs, setShowAddAbs] = useState(false);
  const [absSide, setAbsSide] = useState<'home' | 'away'>('home');
  const [absName, setAbsName] = useState('');
  const [absPos, setAbsPos] = useState<PlayerAbsence['position']>('FWD');
  const [absStatus, setAbsStatus] = useState<PlayerStatus>('injured');
  const [absReason, setAbsReason] = useState('');
  const [absImportance, setAbsImportance] = useState('80');

  const prediction = useMemo(
    () => predictMatch(match, league, weights, disabledAbsences),
    [match, league, weights, disabledAbsences]
  );

  const toggleAbsence = (id: string) => {
    setDisabledAbsences((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleAddAbsence = (e: React.FormEvent) => {
    e.preventDefault();
    if (!absName.trim()) return;
    const imp = Math.max(30, Math.min(98, Number(absImportance) || 75));
    const attackContribution =
      absPos === 'FWD' ? (imp / 100) * 0.48 : absPos === 'MID' ? (imp / 100) * 0.2 : 0.04;
    const defenseContribution =
      absPos === 'GK'
        ? (imp / 100) * 0.32
        : absPos === 'DEF'
          ? (imp / 100) * 0.24
          : absPos === 'MID'
            ? (imp / 100) * 0.14
            : 0.02;

    const newAbs: PlayerAbsence = {
      id: `manual-${absSide}-${Date.now().toString(36)}`,
      name: absName.trim(),
      position: absPos,
      status: absStatus,
      reason: absReason.trim() || 'Absence signalée manuellement',
      attackContribution: Number(attackContribution.toFixed(2)),
      defenseContribution: Number(defenseContribution.toFixed(2)),
      importanceScore: imp,
      benchReplacementRatio: 0.55,
      confirmed: true,
      lastVerified: new Date().toISOString().slice(0, 10),
      sourceLabel: 'Saisie utilisateur',
    };

    const updated: MatchFixture = {
      ...match,
      home:
        absSide === 'home'
          ? { ...match.home, absences: [...match.home.absences, newAbs] }
          : match.home,
      away:
        absSide === 'away'
          ? { ...match.away, absences: [...match.away.absences, newAbs] }
          : match.away,
    };
    onUpdateMatch(updated);
    setAbsName('');
    setAbsReason('');
    setShowAddAbs(false);
  };

  const handleRemoveAbsence = (side: 'home' | 'away', absId: string) => {
    const updated: MatchFixture = {
      ...match,
      home:
        side === 'home'
          ? { ...match.home, absences: match.home.absences.filter((a) => a.id !== absId) }
          : match.home,
      away:
        side === 'away'
          ? { ...match.away, absences: match.away.absences.filter((a) => a.id !== absId) }
          : match.away,
    };
    onUpdateMatch(updated);
  };

  const filterOutDeparted = (
    absences: PlayerAbsence[],
    probableXI: string[],
    departures: PlayerTransfer[]
  ) => {
    const departedKeys = departures
      .map((d) => normalizeName(d.name))
      .filter((k) => k.length >= 3);
    const isGone = (name: string) => {
      const norm = normalizeName(name);
      return departedKeys.some((dep) => norm.includes(dep) || dep.includes(norm));
    };
    return {
      absences: absences.filter((a) => !isGone(a.name)),
      probableXI: probableXI.filter((p) => !isGone(p)),
    };
  };

  const handleLiveVerify = async (forceRefresh = false) => {
    setVerifying(true);
    setVerifyError('');
    setVerifyNotice('');
    try {
      const res = await fetch('/api/gemini/analyze-match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          homeTeam: match.home.name,
          awayTeam: match.away.name,
          leagueName: league.name,
          matchDate: match.date,
          forceRefresh,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setVerifyError(data.error || 'Actualisation en direct indisponible.');
      } else {
        const liveReport: LiveGroundedReport = {
          summary: data.summary,
          injuriesSummary: data.injuriesSummary,
          transfersSummary: data.transfersSummary,
          tacticalSummary: data.tacticalSummary,
          weatherSummary: data.weatherSummary,
          formSummary: data.formSummary,
          verifiedAt: data.verifiedAt,
          sources: Array.isArray(data.sources) ? data.sources : [],
        };

        const homeDepartures: PlayerTransfer[] =
          Array.isArray(data.homeDepartures) && data.homeDepartures.length > 0
            ? data.homeDepartures
            : match.home.departures ?? [];
        const awayDepartures: PlayerTransfer[] =
          Array.isArray(data.awayDepartures) && data.awayDepartures.length > 0
            ? data.awayDepartures
            : match.away.departures ?? [];

        const rawHomeAbs =
          Array.isArray(data.homeAbsences) && data.homeAbsences.length > 0
            ? data.homeAbsences
            : match.home.absences;
        const rawAwayAbs =
          Array.isArray(data.awayAbsences) && data.awayAbsences.length > 0
            ? data.awayAbsences
            : match.away.absences;

        const cleanHome = filterOutDeparted(rawHomeAbs, match.home.probableXI, homeDepartures);
        const cleanAway = filterOutDeparted(rawAwayAbs, match.away.probableXI, awayDepartures);

        const updated: MatchFixture = {
          ...match,
          dataOrigin: 'live_verified',
          lastVerifiedAt: new Date(data.verifiedAt).toLocaleString('fr-FR'),
          liveReport,
          home: {
            ...match.home,
            coach: data.homeCoach || match.home.coach,
            absences: cleanHome.absences,
            probableXI: cleanHome.probableXI,
            departures: homeDepartures,
            arrivals:
              Array.isArray(data.homeArrivals) && data.homeArrivals.length > 0
                ? data.homeArrivals
                : match.home.arrivals,
            recentResults:
              Array.isArray(data.homeRecentResults) && data.homeRecentResults.length > 0
                ? data.homeRecentResults
                : match.home.recentResults,
          },
          away: {
            ...match.away,
            coach: data.awayCoach || match.away.coach,
            absences: cleanAway.absences,
            probableXI: cleanAway.probableXI,
            departures: awayDepartures,
            arrivals:
              Array.isArray(data.awayArrivals) && data.awayArrivals.length > 0
                ? data.awayArrivals
                : match.away.arrivals,
            recentResults:
              Array.isArray(data.awayRecentResults) && data.awayRecentResults.length > 0
                ? data.awayRecentResults
                : match.away.recentResults,
          },
          h2h:
            Array.isArray(data.recentH2H) && data.recentH2H.length > 0
              ? { ...match.h2h, lastMeetings: data.recentH2H }
              : match.h2h,
        };
        onUpdateMatch(updated);
        setDisabledAbsences(new Set());
        setVerifyNotice(
          data.fromCache
            ? 'Données récupérées depuis le cache récent.'
            : `Effectifs, transferts et résultats 2025/2026 actualisés (${liveReport.sources.length} source(s) vérifiée(s)).`
        );
      }
    } catch {
      setVerifyError('Erreur réseau lors de l’actualisation en direct.');
    } finally {
      setVerifying(false);
    }
  };

  const homeWindow = match.home[windowKey];
  const awayWindow = match.away[windowKey];

  return (
    <div className="space-y-6">
      {/* Action Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Retour aux prédictions</span>
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleLiveVerify(true)}
            disabled={verifying}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 px-3.5 py-2 text-xs font-medium text-white transition-colors disabled:opacity-60 whitespace-nowrap cursor-pointer"
          >
            {verifying ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Globe className="w-3.5 h-3.5" />
            )}
            <span>{verifying ? 'Mise à jour 2026...' : 'Actualiser (transferts, blessures & 2026)'}</span>
          </button>

          <button
            type="button"
            onClick={() => onSavePrediction(match, prediction)}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap cursor-pointer"
          >
            <BookmarkCheck className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
            <span>{isSaved ? 'Sauvegardé' : 'Sauvegarder'}</span>
          </button>
        </div>
      </div>

      {verifyError && (
        <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
          {verifyError}
        </div>
      )}
      {verifyNotice && (
        <div className="rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-3 text-xs text-emerald-900 dark:text-emerald-200">
          {verifyNotice}
        </div>
      )}

      {/* Hero Prediction Card */}
      <section className="relative overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-900">
        {!bannerError && (
          <img
            src={STADIUM_BANNER}
            alt="Terrain de football moderne au crépuscule"
            referrerPolicy="no-referrer"
            onError={() => setBannerError(true)}
            className="absolute inset-0 h-full w-full object-cover opacity-55"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950/95 via-slate-950/75 to-slate-950/45" />

        <div className="relative z-10 p-6 sm:p-8 text-white">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-emerald-300">{league.name}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{match.date} {match.kickoff}</span>
              <span aria-hidden="true">·</span>
              <span>{match.venue}</span>
            </div>
            <div className="text-slate-300">
              {match.dataOrigin === 'live_verified'
                ? `Mis à jour en direct · ${match.lastVerifiedAt}`
                : 'Référence 2025/2026 · cliquez Actualiser pour confirmer'}
            </div>
          </div>

          <div className="mt-6 grid grid-cols-1 lg:grid-cols-3 gap-6 items-center">
            {/* Home */}
            <div>
              <p className="text-xs text-slate-300">Domicile · Coach : {match.home.coach}</p>
              <h2 className="mt-1 font-display text-2xl sm:text-3xl font-bold tracking-tight">
                {match.home.name}
              </h2>
              <p className="mt-1 text-xs text-slate-300">
                Buts attendus :{' '}
                <span className="font-mono font-semibold text-white tabular-nums">
                  {prediction.lambdaHome.toFixed(1)}
                </span>
              </p>
            </div>

            {/* Primary Score Center */}
            <div className="lg:text-center border-y lg:border-y-0 lg:border-x border-white/15 py-4 lg:py-0 lg:px-6">
              <p className="text-xs text-emerald-300 font-medium">
                Score exact le plus probable
              </p>
              <div className="mt-1 font-mono text-4xl sm:text-5xl font-semibold tracking-tight tabular-nums">
                {prediction.primaryScore.label}
              </div>
              <p className="mt-1 font-mono text-xs text-slate-300 tabular-nums">
                {(prediction.primaryScore.probability * 100).toFixed(1)}% de probabilité
              </p>
              <div className="mt-3 flex flex-wrap lg:justify-center gap-x-4 gap-y-1 text-xs text-slate-200 font-mono tabular-nums">
                {prediction.alternatives.map((alt, i) => (
                  <span key={alt.label}>
                    Alt.{i + 1} : <strong>{alt.label}</strong> ({(alt.probability * 100).toFixed(1)}%)
                  </span>
                ))}
              </div>
            </div>

            {/* Away */}
            <div className="lg:text-right">
              <p className="text-xs text-slate-300">Extérieur · Coach : {match.away.coach}</p>
              <h2 className="mt-1 font-display text-2xl sm:text-3xl font-bold tracking-tight">
                {match.away.name}
              </h2>
              <p className="mt-1 text-xs text-slate-300">
                Buts attendus :{' '}
                <span className="font-mono font-semibold text-white tabular-nums">
                  {prediction.lambdaAway.toFixed(1)}
                </span>
              </p>
            </div>
          </div>

          {/* 1N2 Probability Bar */}
          <div className="mt-7">
            <div className="flex items-center justify-between text-xs font-mono tabular-nums mb-1.5">
              <span>Victoire {match.home.shortName} {(prediction.probHome * 100).toFixed(1)}%</span>
              <span>Match nul {(prediction.probDraw * 100).toFixed(1)}%</span>
              <span>Victoire {match.away.shortName} {(prediction.probAway * 100).toFixed(1)}%</span>
            </div>
            <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-white/10">
              <div
                style={{ width: `${prediction.probHome * 100}%` }}
                className="bg-emerald-500 transition-all duration-300"
              />
              <div
                style={{ width: `${prediction.probDraw * 100}%` }}
                className="bg-slate-400 transition-all duration-300"
              />
              <div
                style={{ width: `${prediction.probAway * 100}%` }}
                className="bg-sky-400 transition-all duration-300"
              />
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-300">
              <span>
                Indice de confiance :{' '}
                <strong className="font-mono text-white tabular-nums">{prediction.confidence}/100</strong>
              </span>
              <span>Aucune prédiction ne constitue une certitude.</span>
            </div>
          </div>
        </div>
      </section>

      {/* Prediction Markets: O/U 1.5, 2.5, 3.5 & BTTS */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-px overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-200 dark:bg-slate-800">
        {[
          {
            label: 'Plus / Moins 1,5 buts',
            primary: `${(prediction.over15 * 100).toFixed(1)}%`,
            sub: `Moins de 1,5 : ${(prediction.under15 * 100).toFixed(1)}%`,
            tag: 'Plus de 1,5',
          },
          {
            label: 'Plus / Moins 2,5 buts',
            primary: `${(prediction.over25 * 100).toFixed(1)}%`,
            sub: `Moins de 2,5 : ${(prediction.under25 * 100).toFixed(1)}%`,
            tag: 'Plus de 2,5',
          },
          {
            label: 'Plus / Moins 3,5 buts',
            primary: `${(prediction.over35 * 100).toFixed(1)}%`,
            sub: `Moins de 3,5 : ${(prediction.under35 * 100).toFixed(1)}%`,
            tag: 'Plus de 3,5',
          },
          {
            label: 'Les 2 équipes marquent',
            primary: `${(prediction.bttsYes * 100).toFixed(1)}%`,
            sub: `Non : ${(prediction.bttsNo * 100).toFixed(1)}%`,
            tag: 'Oui (BTTS)',
          },
        ].map((item) => (
          <div key={item.label} className="bg-white dark:bg-[#121A26] p-4">
            <p className="text-xs text-slate-500 dark:text-slate-400">{item.label}</p>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-semibold text-slate-900 dark:text-white tabular-nums">
                {item.primary}
              </span>
              <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
                {item.tag}
              </span>
            </div>
            <p className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {item.sub}
            </p>
          </div>
        ))}
      </section>

      {/* Live Verified Report 2025/2026 */}
      {match.liveReport && (
        <section className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-white dark:bg-[#121A26] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Point vérifié en direct (saison 2025/2026)
            </h3>
            <span className="font-mono text-[11px] text-slate-500">
              Vérifié le {new Date(match.liveReport.verifiedAt).toLocaleString('fr-FR')}
            </span>
          </div>
          <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
            <div>
              <p className="font-semibold text-slate-900 dark:text-white mb-1">Synthèse</p>
              <p>{match.liveReport.summary}</p>
            </div>
            <div>
              <p className="font-semibold text-slate-900 dark:text-white mb-1">Transferts &amp; départs 2025/2026</p>
              <p>{match.liveReport.transfersSummary || 'Aucun nouveau départ majeur signalé.'}</p>
            </div>
            <div>
              <p className="font-semibold text-slate-900 dark:text-white mb-1">Blessures &amp; suspensions</p>
              <p>{match.liveReport.injuriesSummary}</p>
            </div>
            <div>
              <p className="font-semibold text-slate-900 dark:text-white mb-1">Forme récente &amp; contexte</p>
              <p>{match.liveReport.formSummary} {match.liveReport.tacticalSummary}</p>
            </div>
          </div>
          {match.liveReport.sources.length > 0 && (
            <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap gap-x-4 gap-y-1.5">
              {match.liveReport.sources.slice(0, 6).map((s) => (
                <a
                  key={s.url}
                  href={s.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400 hover:underline"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span className="max-w-[220px] truncate">{s.title || s.url}</span>
                </a>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Transfers / Departed Players (2025-2026) */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121A26] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <ArrowLeftRight className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
              <span>Effectifs actualisés : départs &amp; recrues (2025–2026)</span>
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Les joueurs partis ou vendus sont exclus des compositions et de la liste des blessés. Cliquez sur Actualiser pour re-vérifier en direct.
            </p>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 lg:grid-cols-2 gap-6">
          {(['home', 'away'] as const).map((side) => {
            const team = match[side];
            const departures = team.departures ?? [];
            const arrivals = team.arrivals ?? [];
            return (
              <div key={side} className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    {team.name}
                  </h4>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Entraîneur : <strong className="text-slate-700 dark:text-slate-200">{team.coach}</strong>
                  </span>
                </div>

                {departures.length === 0 && arrivals.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Aucun mouvement enregistré — lancez une actualisation en direct pour vérifier le mercato 2025/2026.
                  </p>
                ) : (
                  <div className="space-y-2.5 text-xs">
                    {departures.length > 0 && (
                      <div>
                        <p className="text-[11px] font-medium text-red-700 dark:text-red-400 flex items-center gap-1 mb-1">
                          <UserMinus className="w-3.5 h-3.5" />
                          <span>Départs / vendus / prêtés</span>
                        </p>
                        <ul className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
                          {departures.map((d) => (
                            <li key={`${d.name}-${d.club}`} className="py-1.5 flex items-center justify-between gap-2">
                              <span className="font-medium text-slate-900 dark:text-slate-100">
                                {d.name}
                              </span>
                              <span className="text-slate-500 dark:text-slate-400 text-right">
                                {TRANSFER_TYPE_LABEL[d.type]} → {d.club} ({d.period})
                                {!d.confirmed ? ' · à confirmer' : ''}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {arrivals.length > 0 && (
                      <div>
                        <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 flex items-center gap-1 mb-1">
                          <UserPlus className="w-3.5 h-3.5" />
                          <span>Arrivées notables</span>
                        </p>
                        <ul className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
                          {arrivals.map((a) => (
                            <li key={`${a.name}-${a.club}`} className="py-1.5 flex items-center justify-between gap-2">
                              <span className="font-medium text-slate-900 dark:text-slate-100">
                                {a.name}
                              </span>
                              <span className="text-slate-500 dark:text-slate-400 text-right">
                                Depuis {a.club} ({a.period})
                                {!a.confirmed ? ' · à confirmer' : ''}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Player Injuries & Real Impact */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121A26] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              <span>Joueurs absents, blessés &amp; incertains</span>
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Décochez un joueur pour simuler son retour et mettre à jour instantanément le score probable.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowAddAbs((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Signaler une absence</span>
          </button>
        </div>

        {showAddAbs && (
          <form
            onSubmit={handleAddAbsence}
            className="mt-4 grid grid-cols-1 sm:grid-cols-6 gap-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 p-3.5"
          >
            <select
              aria-label="Équipe concernée"
              value={absSide}
              onChange={(e) => setAbsSide(e.target.value as 'home' | 'away')}
              className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs"
            >
              <option value="home">{match.home.shortName}</option>
              <option value="away">{match.away.shortName}</option>
            </select>
            <input
              type="text"
              placeholder="Nom du joueur"
              value={absName}
              onChange={(e) => setAbsName(e.target.value)}
              className="sm:col-span-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs"
            />
            <select
              aria-label="Poste"
              value={absPos}
              onChange={(e) => setAbsPos(e.target.value as PlayerAbsence['position'])}
              className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs"
            >
              <option value="FWD">Attaquant</option>
              <option value="MID">Milieu</option>
              <option value="DEF">Défenseur</option>
              <option value="GK">Gardien</option>
            </select>
            <select
              aria-label="Statut"
              value={absStatus}
              onChange={(e) => setAbsStatus(e.target.value as PlayerStatus)}
              className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs"
            >
              <option value="injured">Blessé</option>
              <option value="suspended">Suspendu</option>
              <option value="doubtful">Incertain</option>
              <option value="returning">Retour récent</option>
            </select>
            <button
              type="submit"
              className="rounded-md bg-emerald-700 hover:bg-emerald-800 px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
            >
              Ajouter
            </button>
            <input
              type="text"
              placeholder="Motif (ex. ischio-jambiers)"
              value={absReason}
              onChange={(e) => setAbsReason(e.target.value)}
              className="sm:col-span-4 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs"
            />
            <div className="sm:col-span-2 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <label htmlFor="abs-imp" className="whitespace-nowrap">Importance:</label>
              <input
                id="abs-imp"
                type="range"
                min={40}
                max={98}
                value={absImportance}
                onChange={(e) => setAbsImportance(e.target.value)}
                className="flex-1"
              />
              <span className="font-mono tabular-nums w-7 text-right">{absImportance}</span>
            </div>
          </form>
        )}

        <div className="mt-4 grid grid-cols-1 lg:grid-cols-2 gap-6">
          {(['home', 'away'] as const).map((side) => {
            const team = match[side];
            return (
              <div key={side}>
                <div className="flex items-center justify-between gap-2 mb-2.5">
                  <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    {team.name}
                  </h4>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    {team.absences.length} absence(s) enregistrée(s)
                  </span>
                </div>

                {team.absences.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-3 border-t border-slate-100 dark:border-slate-800">
                    Aucune absence enregistrée à ce stade.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
                    {team.absences.map((player) => {
                      const active = !disabledAbsences.has(player.id);
                      return (
                        <li
                          key={player.id}
                          className={`flex items-start justify-between gap-3 py-2.5 ${
                            active ? '' : 'opacity-50'
                          }`}
                        >
                          <label className="flex items-start gap-2.5 cursor-pointer flex-1">
                            <input
                              type="checkbox"
                              checked={active}
                              onChange={() => toggleAbsence(player.id)}
                              className="mt-0.5 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                            />
                            <div className="text-xs">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold text-slate-900 dark:text-slate-100">
                                  {player.name}
                                </span>
                                <span className="font-mono text-[11px] text-slate-500">
                                  {player.position}
                                </span>
                                <span aria-hidden="true" className="text-slate-300">·</span>
                                <span
                                  className={
                                    player.status === 'injured' || player.status === 'suspended'
                                      ? 'text-red-700 dark:text-red-400 font-medium'
                                      : 'text-amber-700 dark:text-amber-400 font-medium'
                                  }
                                >
                                  {STATUS_LABEL[player.status]}
                                </span>
                                {!player.confirmed && (
                                  <>
                                    <span aria-hidden="true" className="text-slate-300">·</span>
                                    <span className="text-slate-500 italic">À confirmer</span>
                                  </>
                                )}
                              </div>
                              <p className="mt-0.5 text-slate-500 dark:text-slate-400">
                                {player.reason} · Vérif. {player.lastVerified}
                              </p>
                            </div>
                          </label>
                          <button
                            type="button"
                            onClick={() => handleRemoveAbsence(side, player.id)}
                            aria-label={`Supprimer ${player.name}`}
                            className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Recent Form (2025/2026) + Clear Explanation */}
      <section className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121A26] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Forme récente &amp; résultats (2025–2026)
            </h3>
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
              {([
                ['last5', '5 matchs'],
                ['last10', '10 matchs'],
                ['last15', '15 matchs'],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setWindowKey(key)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    windowKey === key
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 text-left font-medium">{match.home.shortName}</th>
                  <th className="py-2 text-center font-medium">Moyenne par match</th>
                  <th className="py-2 text-right font-medium">{match.away.shortName}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                {[
                  ['Bilan (V-N-D)', `${homeWindow.wins}-${homeWindow.draws}-${homeWindow.losses}`, `${awayWindow.wins}-${awayWindow.draws}-${awayWindow.losses}`],
                  ['Buts marqués', homeWindow.goalsFor.toFixed(1), awayWindow.goalsFor.toFixed(1)],
                  ['Buts encaissés', homeWindow.goalsAgainst.toFixed(1), awayWindow.goalsAgainst.toFixed(1)],
                  ['Clean sheets', `${homeWindow.cleanSheets}/${homeWindow.matches}`, `${awayWindow.cleanSheets}/${awayWindow.matches}`],
                  ['Tirs cadrés', homeWindow.shotsOnTarget.toFixed(1), awayWindow.shotsOnTarget.toFixed(1)],
                  ['Possession', `${homeWindow.possession.toFixed(0)}%`, `${awayWindow.possession.toFixed(0)}%`],
                  ['Occasions franches', homeWindow.bigChances.toFixed(1), awayWindow.bigChances.toFixed(1)],
                ].map(([label, hVal, aVal]) => (
                  <tr key={label}>
                    <td className="py-2 text-left font-semibold text-slate-900 dark:text-slate-100">{hVal}</td>
                    <td className="py-2 text-center font-sans text-slate-500 dark:text-slate-400">{label}</td>
                    <td className="py-2 text-right font-semibold text-slate-900 dark:text-slate-100">{aVal}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {((match.home.recentResults?.length ?? 0) > 0 || (match.away.recentResults?.length ?? 0) > 0) && (
            <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 md:grid-cols-2 gap-4">
              {(['home', 'away'] as const).map((side) => {
                const list = match[side].recentResults ?? [];
                if (list.length === 0) return null;
                return (
                  <div key={side}>
                    <h4 className="font-display text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                      Derniers résultats vérifiés — {match[side].shortName}
                    </h4>
                    <ul className="space-y-1 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      {list.map((r, i) => (
                        <li key={`${r.date}-${r.opponent}-${i}`} className="flex items-center justify-between gap-2">
                          <span className="font-sans truncate">
                            {r.date} · {r.opponent} ({r.venue})
                          </span>
                          <span className="font-semibold text-slate-900 dark:text-white shrink-0">
                            {r.score} ({r.result})
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          )}

          {match.h2h.lastMeetings.length > 0 && (
            <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800">
              <h4 className="font-display text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                Confrontations directes récentes ({match.h2h.homeWins}V · {match.h2h.draws}N · {match.h2h.awayWins}D)
              </h4>
              <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
                {match.h2h.lastMeetings.map((m) => (
                  <span key={`${m.date}-${m.score}`}>
                    {m.date} : <strong className="text-slate-900 dark:text-white">{m.score}</strong> ({m.venue})
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Clear French Explanation */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121A26] p-5">
          <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white mb-2">
            Pourquoi cette prédiction ?
          </h3>
          <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300 mb-4">
            {prediction.narrativeSummary}
          </p>

          <ul className="space-y-3 border-t border-slate-100 dark:border-slate-800 pt-3">
            {prediction.explanations.map((item) => (
              <li key={item.factor} className="text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {item.factor}
                  </span>
                  <span
                    className={`text-[11px] font-medium whitespace-nowrap ${
                      item.impact === 'home'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : item.impact === 'away'
                          ? 'text-sky-700 dark:text-sky-400'
                          : 'text-slate-500'
                    }`}
                  >
                    {item.magnitude}
                  </span>
                </div>
                <p className="mt-0.5 text-slate-500 dark:text-slate-400 leading-relaxed">
                  {item.detail}
                </p>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  );
};
