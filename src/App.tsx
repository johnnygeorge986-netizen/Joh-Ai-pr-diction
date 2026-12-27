import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  BarChart3,
  Calendar,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  Moon,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Sun,
  X,
} from 'lucide-react';
import { onAuthStateChanged } from 'firebase/auth';
import { DEFAULT_LEAGUES } from './data/leagues';
import { BASELINE_FIXTURES, BASELINE_HISTORICAL_RECORDS } from './data/matches';
import { runWalkForwardBacktest } from './engine/backtestEngine';
import { DEFAULT_MODEL_WEIGHTS, predictMatch } from './engine/mathEngine';
import type {
  HistoricalMatchRecord,
  League,
  MatchFixture,
  MatchPrediction,
  ModelWeights,
} from './engine/types';
import {
  auth,
  logOut,
  signInWithGoogle,
  testFirestoreConnection,
  type User,
} from './lib/firebase';
import {
  deleteMatchResultFromCloud,
  loadCustomLeaguesFromCloud,
  loadMatchResultsFromCloud,
  saveCustomLeagueToCloud,
  saveMatchResultToCloud,
  savePredictionToCloud,
  saveVerifiedReportToCloud,
  syncUserProfile,
} from './lib/firestoreStore';
import { mergeUpcomingFixtures } from './lib/liveFixtures';
import { AddLeagueModal } from './components/AddLeagueModal';
import { AddMatchModal } from './components/AddMatchModal';
import { InjuriesTrackerView } from './components/InjuriesTrackerView';
import { MatchDetailView } from './components/MatchDetailView';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import { ResultsHistoryView } from './components/ResultsHistoryView';

type ViewKey = 'dashboard' | 'matches' | 'injuries' | 'history';

const STADIUM_BANNER = '/src/assets/images/stadium_pitch_banner_1798320129773.jpg';
const STORAGE_KEY_CUSTOM_LEAGUES = 'johai_custom_leagues_v1';
const STORAGE_KEY_FIXTURES = 'johai_fixtures_v3';
const STORAGE_KEY_FIXTURES_SYNC = 'johai_fixtures_sync_v1';
const STORAGE_KEY_RECORDS = 'johai_records_v1';
const STORAGE_KEY_WEIGHTS = 'johai_weights_v1';
const STORAGE_KEY_SAVED = 'johai_saved_preds_v1';
const STORAGE_KEY_THEME = 'johai_theme_v1';

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [view, setView] = useState<ViewKey>('dashboard');
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
  const [selectedLeagueId, setSelectedLeagueId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showAddLeague, setShowAddLeague] = useState(false);
  const [showAddMatch, setShowAddMatch] = useState(false);
  const [bannerFailed, setBannerFailed] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Theme (Light-first clean editorial with full Dark Mode parity)
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    readStorage<'light' | 'dark'>(STORAGE_KEY_THEME, 'light')
  );

  // Auth & Firestore sync
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  // Domain state backed by localStorage cache + Firestore when signed in
  const [customLeagues, setCustomLeagues] = useState<League[]>(() =>
    readStorage<League[]>(STORAGE_KEY_CUSTOM_LEAGUES, [])
  );
  const [fixtures, setFixtures] = useState<MatchFixture[]>(() =>
    readStorage<MatchFixture[]>(STORAGE_KEY_FIXTURES, BASELINE_FIXTURES)
  );
  const [historicalRecords, setHistoricalRecords] = useState<HistoricalMatchRecord[]>(() =>
    readStorage<HistoricalMatchRecord[]>(STORAGE_KEY_RECORDS, BASELINE_HISTORICAL_RECORDS)
  );
  const [weights] = useState<ModelWeights>(() =>
    readStorage<ModelWeights>(STORAGE_KEY_WEIGHTS, DEFAULT_MODEL_WEIGHTS)
  );
  const [savedMatchIds, setSavedMatchIds] = useState<string[]>(() =>
    readStorage<string[]>(STORAGE_KEY_SAVED, [])
  );
  const [refreshingMatches, setRefreshingMatches] = useState(false);
  const [lastMatchesSyncAt, setLastMatchesSyncAt] = useState<string | null>(() =>
    readStorage<string | null>(STORAGE_KEY_FIXTURES_SYNC, null)
  );

  const notify = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((curr) => (curr === msg ? null : curr)), 3500);
  };

  const refreshUpcomingMatches = async (leagueScope: string = 'all', manual = false) => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      if (manual) notify('Mode hors ligne — calendrier en cache affiché.');
      return;
    }
    setRefreshingMatches(true);
    try {
      const qs = new URLSearchParams({
        leagueId: leagueScope || 'all',
        ...(manual ? { refresh: '1' } : {}),
      });
      const res = await fetch(`/api/matches/upcoming?${qs.toString()}`);
      if (!res.ok) throw new Error('HTTP error');
      const data = (await res.json()) as {
        fixtures?: MatchFixture[];
        refreshedLeagueIds?: string[];
        updatedAt?: string;
      };
      const incoming = Array.isArray(data.fixtures) ? data.fixtures : [];
      if (incoming.length > 0) {
        setFixtures((prev) =>
          mergeUpcomingFixtures(
            prev,
            incoming,
            BASELINE_FIXTURES,
            Array.isArray(data.refreshedLeagueIds) ? data.refreshedLeagueIds : undefined
          )
        );
        const stamp = data.updatedAt || new Date().toISOString();
        setLastMatchesSyncAt(stamp);
        localStorage.setItem(STORAGE_KEY_FIXTURES_SYNC, JSON.stringify(stamp));
        if (manual) {
          notify(`${incoming.length} prochains matchs réels actualisés.`);
        }
      } else if (manual) {
        notify('Aucun nouveau match à venir disponible pour ce championnat.');
      }
    } catch {
      if (manual) {
        notify("Impossible d'actualiser les prochains matchs pour le moment.");
      }
    } finally {
      setRefreshingMatches(false);
    }
  };

  // Sync dark class on documentElement
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    localStorage.setItem(STORAGE_KEY_THEME, JSON.stringify(theme));
  }, [theme]);

  // Reset scroll to top when switching views or opening a match detail sheet
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [view, selectedMatchId]);

  // Persist local cache for offline PWA resilience
  useEffect(() => {
    localStorage.setItem(STORAGE_KEY_CUSTOM_LEAGUES, JSON.stringify(customLeagues));
  }, [customLeagues]);
  useEffect(() => {
    localStorage.setItem(STORAGE_KEY_FIXTURES, JSON.stringify(fixtures));
  }, [fixtures]);
  useEffect(() => {
    localStorage.setItem(STORAGE_KEY_RECORDS, JSON.stringify(historicalRecords));
  }, [historicalRecords]);
  useEffect(() => {
    localStorage.setItem(STORAGE_KEY_WEIGHTS, JSON.stringify(weights));
  }, [weights]);
  useEffect(() => {
    localStorage.setItem(STORAGE_KEY_SAVED, JSON.stringify(savedMatchIds));
  }, [savedMatchIds]);

  // Automatically refresh real upcoming fixtures when online on app startup
  useEffect(() => {
    refreshUpcomingMatches('all', false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Firebase Auth & connection probe
  useEffect(() => {
    testFirestoreConnection().catch(() => {});
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        try {
          await syncUserProfile(
            nextUser.uid,
            nextUser.displayName || nextUser.email?.split('@')[0] || 'Analyste',
            nextUser.email,
            theme
          );
          const [cloudLeagues, cloudResults] = await Promise.all([
            loadCustomLeaguesFromCloud(nextUser.uid),
            loadMatchResultsFromCloud(nextUser.uid),
          ]);
          if (cloudLeagues.length > 0) {
            setCustomLeagues((prev) => {
              const map = new Map(prev.map((l) => [l.id, l]));
              cloudLeagues.forEach((cl) => map.set(cl.id, cl));
              return Array.from(map.values());
            });
          }
          if (cloudResults.length > 0) {
            setHistoricalRecords((prev) => {
              const map = new Map(prev.map((r) => [r.id, r]));
              cloudResults.forEach((cr) => map.set(cr.id, cr));
              return Array.from(map.values());
            });
          }
        } catch {
          // Non-fatal: continue smoothly with local cache
        }
      }
    });
    return unsub;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const leagues = useMemo(() => [...DEFAULT_LEAGUES, ...customLeagues], [customLeagues]);
  const leagueMap = useMemo(() => new Map(leagues.map((l) => [l.id, l])), [leagues]);

  // Compute deterministic predictions for all fixtures
  const predictionsByMatch = useMemo(() => {
    const map = new Map<string, MatchPrediction>();
    for (const m of fixtures) {
      const lg = leagueMap.get(m.leagueId) ?? DEFAULT_LEAGUES[0];
      map.set(m.id, predictMatch(m, lg, weights));
    }
    return map;
  }, [fixtures, leagueMap, weights]);

  // Global backtest summary for dashboard KPIs
  const backtestSummary = useMemo(
    () => runWalkForwardBacktest(historicalRecords, weights, 12),
    [historicalRecords, weights]
  );

  const filteredFixtures = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return fixtures.filter((m) => {
      if (selectedLeagueId !== 'all' && m.leagueId !== selectedLeagueId) return false;
      if (!q) return true;
      const lgName = (leagueMap.get(m.leagueId)?.name ?? '').toLowerCase();
      return (
        m.home.name.toLowerCase().includes(q) ||
        m.away.name.toLowerCase().includes(q) ||
        m.home.shortName.toLowerCase().includes(q) ||
        m.away.shortName.toLowerCase().includes(q) ||
        lgName.includes(q)
      );
    });
  }, [fixtures, selectedLeagueId, searchQuery, leagueMap]);

  const selectedMatch = useMemo(
    () => fixtures.find((m) => m.id === selectedMatchId) ?? null,
    [fixtures, selectedMatchId]
  );

  const featuredMatch = filteredFixtures[0] ?? fixtures[0] ?? null;
  const featuredPred = featuredMatch ? predictionsByMatch.get(featuredMatch.id) ?? null : null;

  const handleAddLeague = async (league: League) => {
    setCustomLeagues((prev) => [...prev, league]);
    setSelectedLeagueId(league.id);
    notify(`Championnat « ${league.name} » ajouté.`);
    if (user) {
      try {
        await saveCustomLeagueToCloud(user.uid, league);
      } catch {
        notify('Enregistré localement (synchronisation cloud en attente).');
      }
    }
  };

  const handleAddMatch = (match: MatchFixture) => {
    setFixtures((prev) => [match, ...prev]);
    setSelectedMatchId(match.id);
    notify(`Match « ${match.home.name} – ${match.away.name} » ajouté pour analyse.`);
  };

  const handleUpdateMatch = async (updated: MatchFixture) => {
    setFixtures((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
    if (user && updated.liveReport) {
      try {
        await saveVerifiedReportToCloud(user.uid, updated.id, {
          summary: updated.liveReport.summary,
          injuriesSummary: updated.liveReport.injuriesSummary,
          sourcesCount: updated.liveReport.sources.length,
          verifiedAt: updated.liveReport.verifiedAt,
        });
      } catch {
        // Already cached locally
      }
    }
  };

  const handleSavePrediction = async (match: MatchFixture, prediction: MatchPrediction) => {
    setSavedMatchIds((prev) => (prev.includes(match.id) ? prev : [...prev, match.id]));
    notify(`Prédiction ${prediction.primaryScore.label} sauvegardée pour ${match.home.shortName} – ${match.away.shortName}.`);
    if (user) {
      try {
        await savePredictionToCloud(
          user.uid,
          {
            matchId: match.id,
            leagueId: match.leagueId,
            homeTeam: match.home.name,
            awayTeam: match.away.name,
            matchDate: match.date,
          },
          prediction
        );
      } catch {
        notify('Sauvegardée localement (synchronisation cloud en attente).');
      }
    }
  };

  const handleAddResult = async (record: HistoricalMatchRecord) => {
    setHistoricalRecords((prev) => [...prev, record]);
    notify(`Résultat réel ${record.homeTeam} ${record.homeGoals}-${record.awayGoals} ${record.awayTeam} enregistré.`);
    if (user) {
      try {
        await saveMatchResultToCloud(user.uid, record);
      } catch {
        // local cache preserved
      }
    }
  };

  const handleDeleteResult = async (id: string) => {
    setHistoricalRecords((prev) => prev.filter((r) => r.id !== id));
    notify('Résultat retiré de l’historique.');
    if (user) {
      try {
        await deleteMatchResultFromCloud(user.uid, id);
      } catch {
        // ignore if baseline record not in cloud
      }
    }
  };

  const handleAuthAction = async () => {
    if (user) {
      await logOut();
      notify('Session déconnectée.');
    } else {
      try {
        await signInWithGoogle();
        notify('Connecté — synchronisation cloud activée.');
      } catch {
        notify('Connexion annulée ou bloquée par le navigateur.');
      }
    }
  };

  const navItems: Array<{ key: ViewKey; label: string; icon: React.ReactNode }> = [
    { key: 'dashboard', label: 'Prédictions', icon: <LayoutDashboard className="w-4 h-4" /> },
    { key: 'matches', label: 'Calendrier', icon: <Calendar className="w-4 h-4" /> },
    { key: 'injuries', label: 'Effectifs & Blessures', icon: <ShieldAlert className="w-4 h-4" /> },
    { key: 'history', label: 'Historique & Résultats', icon: <BarChart3 className="w-4 h-4" /> },
  ];

  const openView = (next: ViewKey) => {
    setView(next);
    setSelectedMatchId(null);
    setMobileMenuOpen(false);
  };

  const breadcrumbLabel = selectedMatch
    ? `${selectedMatch.home.name} – ${selectedMatch.away.name}`
    : navItems.find((n) => n.key === view)?.label || 'Prédictions';

  return (
    <div className="min-h-screen bg-[#F6F7F9] dark:bg-[#0B111B] text-slate-900 dark:text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-[248px] lg:shrink-0 lg:flex-col border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1622] sticky top-0 h-screen">
        <div className="px-5 h-16 flex items-center gap-2.5 border-b border-slate-100 dark:border-slate-800/80">
          <img
            src="/icon.svg"
            alt="Logo Joh AI"
            className="w-7 h-7 rounded-md shrink-0"
          />
          <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
            Joh AI PREDICTOR
          </span>
        </div>

        <nav className="p-3 space-y-1" aria-label="Navigation principale">
          {navItems.map((item) => {
            const active = view === item.key && !selectedMatchId;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => openView(item.key)}
                className={`w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-emerald-600/90 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="mt-2 px-4 pt-3 border-t border-slate-100 dark:border-slate-800/80 flex-1 overflow-y-auto">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Championnats ({leagues.length})
            </span>
            <button
              type="button"
              onClick={() => setShowAddLeague(true)}
              aria-label="Ajouter un championnat"
              className="text-emerald-700 dark:text-emerald-400 hover:underline text-[11px] font-medium cursor-pointer"
            >
              + Ajouter
            </button>
          </div>
          <ul className="space-y-0.5 text-xs pb-4">
            <li>
              <button
                type="button"
                onClick={() => {
                  setSelectedLeagueId('all');
                  if (selectedMatchId) setSelectedMatchId(null);
                }}
                className={`w-full text-left rounded-md px-2.5 py-1.5 transition-colors truncate cursor-pointer ${
                  selectedLeagueId === 'all'
                    ? 'font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/30'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/50'
                }`}
              >
                Toutes les compétitions
              </button>
            </li>
            {leagues.map((lg) => (
              <li key={lg.id}>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedLeagueId(lg.id);
                    if (view !== 'dashboard' && view !== 'matches') setView('matches');
                    setSelectedMatchId(null);
                  }}
                  className={`w-full flex items-center justify-between rounded-md px-2.5 py-1.5 transition-colors cursor-pointer ${
                    selectedLeagueId === lg.id
                      ? 'font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/30'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <span className="truncate">{lg.name}</span>
                  <span className="font-mono text-[10px] text-slate-400 ml-2 shrink-0">
                    {lg.code}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>

        <div className="p-3 border-t border-slate-100 dark:border-slate-800/80 space-y-2">
          <PWAInstallButton />
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
              aria-label="Basculer le thème clair ou sombre"
              className="flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={handleAuthAction}
              disabled={!authReady}
              className="flex-1 flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 truncate cursor-pointer"
            >
              {user ? <LogOut className="w-3.5 h-3.5 shrink-0" /> : <LogIn className="w-3.5 h-3.5 shrink-0" />}
              <span className="truncate">{user ? user.displayName || 'Compte' : 'Synchroniser'}</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative z-10 w-72 max-w-[85vw] bg-white dark:bg-[#0F1622] h-full flex flex-col border-r border-slate-200 dark:border-slate-800">
            <div className="px-4 h-14 flex items-center justify-between border-b border-slate-100 dark:border-slate-800">
              <span className="font-display text-sm font-bold">Joh AI PREDICTOR</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Fermer le menu"
                className="p-1.5 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="p-3 space-y-1">
              {navItems.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => openView(item.key)}
                  className={`w-full flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium cursor-pointer ${
                    view === item.key && !selectedMatchId
                      ? 'bg-slate-900 text-white dark:bg-emerald-600'
                      : 'text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              ))}
            </nav>
            <div className="mt-auto p-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
              <PWAInstallButton />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs flex items-center gap-1.5 cursor-pointer"
                >
                  {theme === 'light' ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
                  <span>{theme === 'light' ? 'Sombre' : 'Clair'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleAuthAction}
                  className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium cursor-pointer"
                >
                  {user ? 'Déconnexion' : 'Connexion Google'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Compact Top Bar (strictly <= 56px on mobile, 64px on desktop) */}
        <header className="sticky top-0 z-30 h-14 lg:h-16 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0F1622]/95 backdrop-blur-sm px-4 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Ouvrir la navigation"
              className="lg:hidden rounded-lg p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden sm:inline text-slate-400 dark:text-slate-500 whitespace-nowrap">
                Joh AI
              </span>
              <span className="hidden sm:inline text-slate-300 dark:text-slate-700">/</span>
              <h1 className="font-display font-semibold text-slate-900 dark:text-white truncate">
                {breadcrumbLabel}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="lg:hidden">
              <PWAInstallButton compact />
            </div>
            <button
              type="button"
              onClick={() => setShowAddMatch(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-emerald-600 hover:bg-slate-800 dark:hover:bg-emerald-500 px-3.5 py-2 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Analyser un match</span>
              <span className="sm:hidden">Match</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1320px] w-full mx-auto">
          {selectedMatch ? (
            <MatchDetailView
              match={selectedMatch}
              league={leagueMap.get(selectedMatch.leagueId) ?? DEFAULT_LEAGUES[0]}
              weights={weights}
              isSaved={savedMatchIds.includes(selectedMatch.id)}
              onBack={() => setSelectedMatchId(null)}
              onSavePrediction={handleSavePrediction}
              onUpdateMatch={handleUpdateMatch}
            />
          ) : view === 'dashboard' || view === 'matches' ? (
            <div className="space-y-6">
              {/* Executive KPI Strip on Dashboard */}
              {view === 'dashboard' && (
                <section className="grid grid-cols-2 lg:grid-cols-4 gap-px overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-200 dark:bg-slate-800">
                  <div className="bg-white dark:bg-[#121A26] p-4 sm:p-5">
                    <p className="text-xs text-slate-500 dark:text-slate-400">Matchs analysés</p>
                    <p className="mt-1 font-mono text-2xl sm:text-3xl font-semibold tabular-nums text-slate-900 dark:text-white">
                      {fixtures.length}
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      {leagues.length} championnats couverts
                    </p>
                  </div>
                  <div className="bg-white dark:bg-[#121A26] p-4 sm:p-5">
                    <p className="text-xs text-slate-500 dark:text-slate-400">Précision 1N2</p>
                    <p className="mt-1 font-mono text-2xl sm:text-3xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {(backtestSummary.outcome1N2Rate * 100).toFixed(1)}%
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      {backtestSummary.totalEvaluated} matchs testés
                    </p>
                  </div>
                  <div className="bg-white dark:bg-[#121A26] p-4 sm:p-5">
                    <p className="text-xs text-slate-500 dark:text-slate-400">Score Top 3</p>
                    <p className="mt-1 font-mono text-2xl sm:text-3xl font-semibold tabular-nums text-slate-900 dark:text-white">
                      {(backtestSummary.top3ScoreRate * 100).toFixed(1)}%
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      Exact : {(backtestSummary.exactScoreRate * 100).toFixed(1)}%
                    </p>
                  </div>
                  <div className="bg-white dark:bg-[#121A26] p-4 sm:p-5">
                    <p className="text-xs text-slate-500 dark:text-slate-400">Plus / Moins 2,5</p>
                    <p className="mt-1 font-mono text-2xl sm:text-3xl font-semibold tabular-nums text-slate-900 dark:text-white">
                      {(backtestSummary.over25Rate * 100).toFixed(1)}%
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      BTTS : {(backtestSummary.bttsRate * 100).toFixed(1)}%
                    </p>
                  </div>
                </section>
              )}

              {/* Featured Match Spotlight on Dashboard */}
              {view === 'dashboard' && featuredMatch && featuredPred && (
                <section className="relative overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-900">
                  {!bannerFailed && (
                    <img
                      src={STADIUM_BANNER}
                      alt="Stade de football européen éclairé"
                      referrerPolicy="no-referrer"
                      onError={() => setBannerFailed(true)}
                      className="absolute inset-0 h-full w-full object-cover opacity-50"
                    />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-r from-slate-950/95 via-slate-950/80 to-slate-950/55" />

                  <div className="relative z-10 p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6 text-white">
                    <div className="max-w-xl">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
                        <span className="text-emerald-300 font-medium">Affiche analysée</span>
                        <span aria-hidden="true">·</span>
                        <span>{leagueMap.get(featuredMatch.leagueId)?.name}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{featuredMatch.date} {featuredMatch.kickoff}</span>
                      </div>
                      <h2 className="mt-2 font-display text-2xl sm:text-3xl font-bold tracking-tight text-balance">
                        {featuredMatch.home.name} – {featuredMatch.away.name}
                      </h2>
                      <p className="mt-2 text-sm text-slate-300 leading-relaxed">
                        {featuredPred.narrativeSummary}
                      </p>
                      <button
                        type="button"
                        onClick={() => setSelectedMatchId(featuredMatch.id)}
                        className="mt-5 inline-flex items-center gap-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-xs font-medium text-white transition-colors cursor-pointer"
                      >
                        <span>Ouvrir la fiche détaillée</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="lg:min-w-[290px] rounded-xl bg-white/10 backdrop-blur-sm border border-white/15 p-5">
                      <div className="flex items-baseline justify-between">
                        <span className="text-xs text-slate-300">Score principal</span>
                        <span className="font-mono text-xs text-emerald-300 tabular-nums">
                          {(featuredPred.primaryScore.probability * 100).toFixed(1)}%
                        </span>
                      </div>
                      <div className="mt-1 font-mono text-4xl font-semibold tabular-nums">
                        {featuredPred.primaryScore.label}
                      </div>
                      <div className="mt-3 pt-3 border-t border-white/15 space-y-1.5 font-mono text-xs tabular-nums">
                        {featuredPred.alternatives.map((alt, idx) => (
                          <div key={alt.label} className="flex items-center justify-between text-slate-200">
                            <span>Alternative {idx + 1}</span>
                            <span>
                              <strong>{alt.label}</strong> ({(alt.probability * 100).toFixed(1)}%)
                            </span>
                          </div>
                        ))}
                      </div>
                      <div className="mt-3 pt-3 border-t border-white/15 flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-300">
                        <span>1 : {(featuredPred.probHome * 100).toFixed(0)}%</span>
                        <span>N : {(featuredPred.probDraw * 100).toFixed(0)}%</span>
                        <span>2 : {(featuredPred.probAway * 100).toFixed(0)}%</span>
                      </div>
                    </div>
                  </div>
                </section>
              )}

              {/* Filters & Search Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="relative flex-1 min-w-[220px] max-w-sm">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Rechercher une équipe ou ligue..."
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121A26] pl-9 pr-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Filtrer par championnat"
                    value={selectedLeagueId}
                    onChange={(e) => setSelectedLeagueId(e.target.value)}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121A26] px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-200"
                  >
                    <option value="all">Tous les championnats ({leagues.length})</option>
                    {leagues.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name} ({l.country})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setShowAddLeague(true)}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121A26] px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                  >
                    + Championnat
                  </button>
                </div>
              </div>

              {/* Fixtures & Predictions Table */}
              <section className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121A26]">
                <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                      {view === 'dashboard' ? 'Prochaines rencontres & scores probables' : 'Calendrier complet des matchs'}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Scores exacts probables basés sur le classement, la forme récente et les absences.
                      {lastMatchesSyncAt && (
                        <>
                          {' '}· Actualisé à{' '}
                          <span className="font-mono tabular-nums">
                            {new Date(lastMatchesSyncAt).toLocaleTimeString('fr-FR', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </>
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => refreshUpcomingMatches(selectedLeagueId, true)}
                      disabled={refreshingMatches}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${refreshingMatches ? 'animate-spin' : ''}`} />
                      <span>{refreshingMatches ? 'Actualisation...' : 'Actualiser les matchs'}</span>
                    </button>
                    <span className="font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                      {filteredFixtures.length} match(s)
                    </span>
                  </div>
                </div>

                {filteredFixtures.length === 0 ? (
                  <div className="p-10 text-center">
                    <Activity className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto mb-2" />
                    <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                      Aucun match affiché pour ce filtre.
                    </p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      Recherchez les prochains matchs réels de ce championnat ou ajoutez une rencontre manuellement.
                    </p>
                    <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => refreshUpcomingMatches(selectedLeagueId, true)}
                        disabled={refreshingMatches}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 cursor-pointer"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${refreshingMatches ? 'animate-spin' : ''}`} />
                        <span>Actualiser ce championnat</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowAddMatch(true)}
                        className="rounded-lg bg-emerald-700 hover:bg-emerald-800 px-4 py-2 text-xs font-medium text-white cursor-pointer"
                      >
                        Ajouter ou chercher un match
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                          <th className="py-3 px-5 font-medium">Rencontre</th>
                          <th className="py-3 px-3 font-medium">Date</th>
                          <th className="py-3 px-3 text-center font-medium">Score principal</th>
                          <th className="py-3 px-3 text-center font-medium">Alternatives (Top 3)</th>
                          <th className="py-3 px-3 text-right font-medium">1 · N · 2</th>
                          <th className="py-3 px-3 text-right font-medium">+2,5 / BTTS</th>
                          <th className="py-3 px-5 text-right font-medium">Fiche</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {filteredFixtures.map((match) => {
                          const pred = predictionsByMatch.get(match.id);
                          const lg = leagueMap.get(match.leagueId);
                          if (!pred) return null;
                          const absCount = match.home.absences.length + match.away.absences.length;

                          return (
                            <tr
                              key={match.id}
                              onClick={() => setSelectedMatchId(match.id)}
                              className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                            >
                              <td className="py-3.5 px-5">
                                <div className="font-semibold text-slate-900 dark:text-slate-100 text-[13px] whitespace-nowrap">
                                  {match.home.name} – {match.away.name}
                                </div>
                                <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                  {lg?.name ?? match.leagueId}
                                  {absCount > 0 && ` · ${absCount} absence(s)`}
                                  {match.dataOrigin === 'live_verified' ? ' · Mis à jour 2026' : ''}
                                </div>
                              </td>
                              <td className="py-3.5 px-3 font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                                <div>{match.date}</div>
                                <div className="text-[11px] text-slate-400">{match.kickoff}</div>
                              </td>
                              <td className="py-3.5 px-3 text-center whitespace-nowrap">
                                <div className="font-mono text-base font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                                  {pred.primaryScore.label}
                                </div>
                                <div className="font-mono text-[10px] text-slate-500 tabular-nums">
                                  {(pred.primaryScore.probability * 100).toFixed(1)}%
                                </div>
                              </td>
                              <td className="py-3.5 px-3 text-center font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                                {pred.alternatives.map((a) => a.label).join(' · ')}
                              </td>
                              <td className="py-3.5 px-3 text-right font-mono tabular-nums whitespace-nowrap text-slate-800 dark:text-slate-200">
                                {(pred.probHome * 100).toFixed(0)}% / {(pred.probDraw * 100).toFixed(0)}% /{' '}
                                {(pred.probAway * 100).toFixed(0)}%
                              </td>
                              <td className="py-3.5 px-3 text-right font-mono tabular-nums whitespace-nowrap text-slate-600 dark:text-slate-400">
                                {(pred.over25 * 100).toFixed(0)}% / {(pred.bttsYes * 100).toFixed(0)}%
                              </td>
                              <td className="py-3.5 px-5 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSelectedMatchId(match.id);
                                  }}
                                  aria-label={`Analyser ${match.home.name} contre ${match.away.name}`}
                                  className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                                >
                                  <span>Détails</span>
                                  <ArrowRight className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          ) : view === 'injuries' ? (
            <InjuriesTrackerView
              fixtures={fixtures}
              leagues={leagues}
              onSelectMatch={(id) => setSelectedMatchId(id)}
            />
          ) : (
            <ResultsHistoryView
              records={historicalRecords}
              leagues={leagues}
              weights={weights}
              onAddResult={handleAddResult}
              onDeleteResult={handleDeleteResult}
            />
          )}

          {/* Honest Analytical Disclaimer Footer */}
          <footer className="mt-10 pt-5 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
            <span>Joh AI PREDICTOR · Prédictions football 2025–2026</span>
            <span>
              Les prédictions indiquent des probabilités et ne constituent jamais une certitude.
            </span>
          </footer>
        </main>
      </div>

      {/* Modals & Offline Indicator */}
      <AddLeagueModal
        open={showAddLeague}
        onClose={() => setShowAddLeague(false)}
        onAdd={handleAddLeague}
      />
      <AddMatchModal
        open={showAddMatch}
        leagues={leagues}
        defaultLeagueId={selectedLeagueId}
        onClose={() => setShowAddMatch(false)}
        onAddMatch={handleAddMatch}
      />
      <OfflineIndicator />

      {toastMsg && (
        <div
          role="status"
          className="fixed bottom-4 right-4 z-50 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-900 dark:bg-slate-800 px-4 py-2.5 text-xs font-medium text-white shadow-lg"
        >
          {toastMsg}
        </div>
      )}
    </div>
  );
}
