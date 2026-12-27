import React, { useState } from 'react';
import { Globe, Loader2, X } from 'lucide-react';
import type { League, MatchFixture, WindowStats } from '../engine/types';

interface Props {
  open: boolean;
  leagues: League[];
  defaultLeagueId: string;
  onClose: () => void;
  onAddMatch: (match: MatchFixture) => void;
}

interface DiscoveredFixture {
  homeTeam: string;
  awayTeam: string;
  date: string;
  kickoff: string;
  venue: string;
}

function buildQuickWindow(gf: number, ga: number, xgf: number, xga: number, n: number): WindowStats {
  return {
    matches: n,
    goalsFor: gf,
    goalsAgainst: ga,
    xgFor: xgf,
    xgAgainst: xga,
    wins: Math.round(n * 0.45),
    draws: Math.round(n * 0.25),
    losses: Math.round(n * 0.3),
    cleanSheets: Math.round(n * 0.25),
    shots: 13.0,
    shotsOnTarget: 4.5,
    possession: 50,
    bigChances: 1.9,
    finishingEfficiency: Number((gf / Math.max(0.1, xgf)).toFixed(2)),
  };
}

function toShort(name: string): string {
  return name
    .replace(/^(FC|AC|AS|Olympique de|Real|Borussia|Inter)\s+/i, '')
    .slice(0, 3)
    .toUpperCase();
}

export const AddMatchModal: React.FC<Props> = ({
  open,
  leagues,
  defaultLeagueId,
  onClose,
  onAddMatch,
}) => {
  const [leagueId, setLeagueId] = useState(defaultLeagueId === 'all' ? leagues[0]?.id || 'epl' : defaultLeagueId);
  const [homeTeam, setHomeTeam] = useState('');
  const [awayTeam, setAwayTeam] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [kickoff, setKickoff] = useState('20:45');
  const [venue, setVenue] = useState('');
  const [homeXg, setHomeXg] = useState('1.65');
  const [awayXg, setAwayXg] = useState('1.25');
  const [homeElo, setHomeElo] = useState('1780');
  const [awayElo, setAwayElo] = useState('1720');
  const [discovering, setDiscovering] = useState(false);
  const [discovered, setDiscovered] = useState<DiscoveredFixture[]>([]);
  const [discoverError, setDiscoverError] = useState('');
  const [formError, setFormError] = useState('');

  if (!open) return null;

  const selectedLeague = leagues.find((l) => l.id === leagueId) ?? leagues[0];

  const handleDiscover = async () => {
    setDiscovering(true);
    setDiscoverError('');
    try {
      const res = await fetch('/api/gemini/discover-matches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          leagueId: selectedLeague.id,
          leagueName: selectedLeague.name,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setDiscoverError(data.error || 'Recherche indisponible.');
      } else {
        setDiscovered(data.matches || []);
        if ((data.matches || []).length === 0) {
          setDiscoverError('Aucun prochain match confirmé trouvé pour cette ligue.');
        }
      }
    } catch {
      setDiscoverError('Erreur réseau lors de la découverte des matchs.');
    } finally {
      setDiscovering(false);
    }
  };

  const applyDiscovered = (f: DiscoveredFixture) => {
    setHomeTeam(f.homeTeam);
    setAwayTeam(f.awayTeam);
    setDate(f.date);
    setKickoff(f.kickoff);
    setVenue(f.venue);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (homeTeam.trim().length < 2 || awayTeam.trim().length < 2) {
      setFormError('Veuillez renseigner les deux équipes.');
      return;
    }
    const hXg = Math.max(0.4, Math.min(3.8, Number(homeXg) || 1.5));
    const aXg = Math.max(0.4, Math.min(3.8, Number(awayXg) || 1.2));
    const hElo = Math.max(1200, Math.min(2200, Number(homeElo) || 1750));
    const aElo = Math.max(1200, Math.min(2200, Number(awayElo) || 1720));

    const match: MatchFixture = {
      id: `custom-${leagueId}-${Date.now().toString(36)}`,
      leagueId,
      date,
      kickoff,
      venue: venue.trim() || 'Stade à confirmer',
      status: 'upcoming',
      dataOrigin: 'baseline_historical',
      lastVerifiedAt: 'Ajout manuel — lancez une analyse en direct',
      home: {
        name: homeTeam.trim(),
        shortName: toShort(homeTeam.trim()),
        elo: hElo,
        coach: 'Non renseigné',
        coachChangedRecently: false,
        formation: '4-3-3',
        tacticalStyle: 'Équilibré',
        benchDepthScore: 70,
        homeGoalsFor: hXg * 1.06,
        homeGoalsAgainst: Math.max(0.65, aXg * 0.9),
        homeXgFor: hXg * 1.04,
        homeXgAgainst: Math.max(0.65, aXg * 0.92),
        awayGoalsFor: hXg * 0.9,
        awayGoalsAgainst: aXg * 1.05,
        awayXgFor: hXg * 0.92,
        awayXgAgainst: aXg * 1.02,
        similarTierDelta: 0,
        last5: buildQuickWindow(hXg, aXg * 0.95, hXg, aXg * 0.95, 5),
        last10: buildQuickWindow(hXg, aXg * 0.95, hXg, aXg * 0.95, 10),
        last15: buildQuickWindow(hXg, aXg * 0.95, hXg, aXg * 0.95, 15),
        formSequence: ['W', 'D', 'W', 'L', 'D'],
        absences: [],
        probableXI: [],
      },
      away: {
        name: awayTeam.trim(),
        shortName: toShort(awayTeam.trim()),
        elo: aElo,
        coach: 'Non renseigné',
        coachChangedRecently: false,
        formation: '4-2-3-1',
        tacticalStyle: 'Équilibré',
        benchDepthScore: 70,
        homeGoalsFor: aXg * 1.1,
        homeGoalsAgainst: Math.max(0.75, hXg * 0.85),
        homeXgFor: aXg * 1.08,
        homeXgAgainst: Math.max(0.75, hXg * 0.88),
        awayGoalsFor: aXg * 0.95,
        awayGoalsAgainst: hXg * 0.95,
        awayXgFor: aXg * 0.95,
        awayXgAgainst: hXg * 0.95,
        similarTierDelta: 0,
        last5: buildQuickWindow(aXg, hXg * 0.95, aXg, hXg * 0.95, 5),
        last10: buildQuickWindow(aXg, hXg * 0.95, aXg, hXg * 0.95, 10),
        last15: buildQuickWindow(aXg, hXg * 0.95, aXg, hXg * 0.95, 15),
        formSequence: ['D', 'W', 'L', 'D', 'W'],
        absences: [],
        probableXI: [],
      },
      context: {
        restDaysHome: 5,
        restDaysAway: 5,
        matchesLast14DaysHome: 3,
        matchesLast14DaysAway: 3,
        travelKmAway: 250,
        stakesHome: 0.75,
        stakesAway: 0.75,
        stakesNote: 'Rencontre ajoutée pour analyse.',
        tacticalEdgeHome: 0,
        tacticalNote: 'En attente de vérification tactique en direct.',
        weather: 'unknown',
        temperatureC: null,
        windKmh: null,
        weatherNote: 'Conditions météo non vérifiées.',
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

    onAddMatch(match);
    setHomeTeam('');
    setAwayTeam('');
    setVenue('');
    setDiscovered([]);
    setFormError('');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-match-title"
    >
      <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3
              id="add-match-title"
              className="font-display text-lg font-semibold text-slate-900 dark:text-white"
            >
              Ajouter ou rechercher un match réel
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Découvrez les affiches à venir sur le web ou saisissez les paramètres d’un match.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer la fenêtre"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="mt-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <select
              aria-label="Championnat à rechercher"
              value={leagueId}
              onChange={(e) => setLeagueId(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-900 dark:text-slate-100"
            >
              {leagues.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} ({l.country})
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleDiscover}
              disabled={discovering}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
            >
              {discovering ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Globe className="w-3.5 h-3.5" />
              )}
              <span>Chercher les prochains matchs</span>
            </button>
          </div>

          {discoverError && (
            <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">{discoverError}</p>
          )}

          {discovered.length > 0 && (
            <div className="mt-3 space-y-1.5">
              {discovered.map((f, i) => (
                <button
                  key={`${f.homeTeam}-${f.awayTeam}-${i}`}
                  type="button"
                  onClick={() => applyDiscovered(f)}
                  className="flex w-full items-center justify-between rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-left text-xs hover:border-emerald-600 transition-colors cursor-pointer"
                >
                  <span className="font-medium text-slate-900 dark:text-slate-100">
                    {f.homeTeam} – {f.awayTeam}
                  </span>
                  <span className="font-mono text-[11px] text-slate-500">
                    {f.date} · {f.kickoff}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="m-home" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Équipe à domicile
              </label>
              <input
                id="m-home"
                type="text"
                value={homeTeam}
                onChange={(e) => setHomeTeam(e.target.value)}
                placeholder="ex. AS Monaco"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="m-away" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Équipe à l’extérieur
              </label>
              <input
                id="m-away"
                type="text"
                value={awayTeam}
                onChange={(e) => setAwayTeam(e.target.value)}
                placeholder="ex. Lille OSC"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="m-date" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Date
              </label>
              <input
                id="m-date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="m-ko" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Coup d’envoi
              </label>
              <input
                id="m-ko"
                type="time"
                value={kickoff}
                onChange={(e) => setKickoff(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label htmlFor="m-venue" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Stade
              </label>
              <input
                id="m-venue"
                type="text"
                value={venue}
                onChange={(e) => setVenue(e.target.value)}
                placeholder="Stade"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label htmlFor="m-hxg" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                xG Dom.
              </label>
              <input
                id="m-hxg"
                type="number"
                step="0.05"
                value={homeXg}
                onChange={(e) => setHomeXg(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="m-axg" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                xG Ext.
              </label>
              <input
                id="m-axg"
                type="number"
                step="0.05"
                value={awayXg}
                onChange={(e) => setAwayXg(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="m-helo" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Elo Dom.
              </label>
              <input
                id="m-helo"
                type="number"
                value={homeElo}
                onChange={(e) => setHomeElo(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="m-aelo" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Elo Ext.
              </label>
              <input
                id="m-aelo"
                type="number"
                value={awayElo}
                onChange={(e) => setAwayElo(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          {formError && <p className="text-xs text-red-700 dark:text-red-400">{formError}</p>}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              className="rounded-lg bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 px-4 py-2 text-xs font-medium text-white cursor-pointer"
            >
              Ajouter et analyser
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
