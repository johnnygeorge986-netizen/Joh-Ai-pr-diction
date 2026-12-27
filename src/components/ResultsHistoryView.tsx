import React, { useMemo, useState } from 'react';
import { Globe, Loader2, Plus, Trash2 } from 'lucide-react';
import { runWalkForwardBacktest } from '../engine/backtestEngine';
import type { HistoricalMatchRecord, League, ModelWeights } from '../engine/types';

interface Props {
  records: HistoricalMatchRecord[];
  leagues: League[];
  weights: ModelWeights;
  onAddResult: (record: HistoricalMatchRecord) => void;
  onDeleteResult: (id: string) => void;
}

export const ResultsHistoryView: React.FC<Props> = ({
  records,
  leagues,
  weights,
  onAddResult,
  onDeleteResult,
}) => {
  const [leagueFilter, setLeagueFilter] = useState('all');
  const [showAdd, setShowAdd] = useState(false);
  const [rLeague, setRLeague] = useState(leagues[0]?.id || 'epl');
  const [rDate, setRDate] = useState(new Date().toISOString().slice(0, 10));
  const [rHome, setRHome] = useState('');
  const [rAway, setRAway] = useState('');
  const [rHG, setRHG] = useState('2');
  const [rAG, setRAG] = useState('1');
  const [verifyingScore, setVerifyingScore] = useState(false);
  const [scoreNotice, setScoreNotice] = useState('');

  const scopedRecords = useMemo(
    () => (leagueFilter === 'all' ? records : records.filter((r) => r.leagueId === leagueFilter)),
    [records, leagueFilter]
  );

  const report = useMemo(
    () => runWalkForwardBacktest(scopedRecords, weights, leagueFilter === 'all' ? 12 : 8),
    [scopedRecords, weights, leagueFilter]
  );

  const handleVerifyScoreWeb = async () => {
    if (!rHome.trim() || !rAway.trim()) return;
    setVerifyingScore(true);
    setScoreNotice('');
    try {
      const res = await fetch('/api/gemini/verify-result', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          homeTeam: rHome.trim(),
          awayTeam: rAway.trim(),
          matchDate: rDate,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setScoreNotice(data.error || 'Vérification indisponible.');
      } else if (data.found && data.homeGoals !== null && data.awayGoals !== null) {
        setRHG(String(data.homeGoals));
        setRAG(String(data.awayGoals));
        setScoreNotice(`Score vérifié : ${data.homeGoals}-${data.awayGoals}. ${data.note}`);
      } else {
        setScoreNotice(data.note || 'Score final non confirmé sur le web.');
      }
    } catch {
      setScoreNotice('Erreur réseau lors de la vérification du score.');
    } finally {
      setVerifyingScore(false);
    }
  };

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (rHome.trim().length < 2 || rAway.trim().length < 2) return;
    const hg = Math.max(0, Math.min(20, Number(rHG) || 0));
    const ag = Math.max(0, Math.min(20, Number(rAG) || 0));
    onAddResult({
      id: `res-${Date.now().toString(36)}`,
      leagueId: rLeague,
      date: rDate,
      homeTeam: rHome.trim(),
      awayTeam: rAway.trim(),
      homeGoals: hg,
      awayGoals: ag,
      homeXg: Number((hg * 0.85 + 0.3).toFixed(2)),
      awayXg: Number((ag * 0.85 + 0.25).toFixed(2)),
      verified: true,
    });
    setRHome('');
    setRAway('');
    setScoreNotice('');
    setShowAdd(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Historique &amp; résultats réels
          </h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Comparaison simple entre les scores prédits et les scores finaux sur les matchs récents.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowAdd((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 px-3.5 py-2 text-xs font-medium text-white cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Ajouter un score réel</span>
        </button>
      </div>

      {showAdd && (
        <form
          onSubmit={handleAddSubmit}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121A26] p-5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Enregistrer un résultat final 2025/2026
            </h3>
            <button
              type="button"
              onClick={handleVerifyScoreWeb}
              disabled={verifyingScore || !rHome.trim() || !rAway.trim()}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline disabled:opacity-50 cursor-pointer"
            >
              {verifyingScore ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Globe className="w-3.5 h-3.5" />}
              <span>Vérifier le score sur le web</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-6 gap-2.5">
            <select
              aria-label="Championnat du résultat"
              value={rLeague}
              onChange={(e) => setRLeague(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2 text-xs"
            >
              {leagues.map((l) => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </select>
            <input
              type="date"
              value={rDate}
              onChange={(e) => setRDate(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2 text-xs font-mono"
            />
            <input
              type="text"
              placeholder="Équipe domicile"
              value={rHome}
              onChange={(e) => setRHome(e.target.value)}
              className="sm:col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2 text-xs"
            />
            <input
              type="text"
              placeholder="Équipe extérieur"
              value={rAway}
              onChange={(e) => setRAway(e.target.value)}
              className="sm:col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2 text-xs"
            />
          </div>
          <div className="grid grid-cols-3 gap-2.5 max-w-md">
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Buts Dom.</label>
              <input type="number" min={0} max={20} value={rHG} onChange={(e) => setRHG(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-mono" />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Buts Ext.</label>
              <input type="number" min={0} max={20} value={rAG} onChange={(e) => setRAG(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-mono" />
            </div>
            <div className="flex items-end">
              <button type="submit" className="w-full rounded-lg bg-slate-900 dark:bg-emerald-600 px-3 py-2 text-xs font-medium text-white cursor-pointer">
                Enregistrer
              </button>
            </div>
          </div>
          {scoreNotice && <p className="text-xs text-slate-600 dark:text-slate-300">{scoreNotice}</p>}
        </form>
      )}

      {/* Simple Accuracy Strip (no math jargon!) */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-px overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-200 dark:bg-slate-800">
        {[
          { label: 'Bon résultat (1N2)', value: `${(report.outcome1N2Rate * 100).toFixed(1)}%`, sub: `${report.totalEvaluated} matchs suivis` },
          { label: 'Score dans le Top 3', value: `${(report.top3ScoreRate * 100).toFixed(1)}%`, sub: 'Parmi les 3 scores annoncés' },
          { label: 'Score exact', value: `${(report.exactScoreRate * 100).toFixed(1)}%`, sub: 'Pronostic principal exact' },
          { label: 'Plus / Moins 2,5 buts', value: `${(report.over25Rate * 100).toFixed(1)}%`, sub: `BTTS : ${(report.bttsRate * 100).toFixed(1)}%` },
        ].map((kpi) => (
          <div key={kpi.label} className="bg-white dark:bg-[#121A26] p-4 sm:p-5">
            <p className="text-xs text-slate-500 dark:text-slate-400">{kpi.label}</p>
            <p className="mt-1 font-mono text-2xl sm:text-3xl font-semibold text-slate-900 dark:text-white tabular-nums">
              {kpi.value}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {kpi.sub}
            </p>
          </div>
        ))}
      </section>

      {/* League Filter */}
      <div className="flex items-center gap-2 overflow-x-auto">
        <span className="text-xs text-slate-500 whitespace-nowrap">Championnat :</span>
        <button
          type="button"
          onClick={() => setLeagueFilter('all')}
          className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap cursor-pointer ${
            leagueFilter === 'all'
              ? 'bg-slate-900 text-white dark:bg-emerald-600'
              : 'bg-white dark:bg-[#121A26] border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
          }`}
        >
          Toutes ligues ({records.length})
        </button>
        {['epl', 'laliga', 'ligue1'].map((id) => {
          const lg = leagues.find((l) => l.id === id);
          if (!lg) return null;
          const cnt = records.filter((r) => r.leagueId === id).length;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setLeagueFilter(id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap cursor-pointer ${
                leagueFilter === id
                  ? 'bg-slate-900 text-white dark:bg-emerald-600'
                  : 'bg-white dark:bg-[#121A26] border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              {lg.name} ({cnt})
            </button>
          );
        })}
      </div>

      {/* Results Table */}
      <section className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121A26]">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 font-medium">Date</th>
                <th className="py-3 px-3 font-medium">Rencontre</th>
                <th className="py-3 px-3 text-center font-medium">Score prédit</th>
                <th className="py-3 px-3 text-center font-medium">Top 3</th>
                <th className="py-3 px-3 text-center font-medium">Score réel</th>
                <th className="py-3 px-3 text-center font-medium">Verdict</th>
                <th className="py-3 px-4 text-right font-medium">Suppr.</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
              {report.evaluations.slice(0, 30).map((ev) => (
                <tr key={ev.matchId} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="py-2.5 px-4 text-slate-500 whitespace-nowrap">{ev.date}</td>
                  <td className="py-2.5 px-3 font-sans font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {ev.homeTeam} – {ev.awayTeam}
                  </td>
                  <td className="py-2.5 px-3 text-center">{ev.predictedPrimary}</td>
                  <td className="py-2.5 px-3 text-center text-slate-500">{ev.predictedTop3.join(' / ')}</td>
                  <td className="py-2.5 px-3 text-center font-semibold text-slate-900 dark:text-white">
                    {ev.actualScore}
                  </td>
                  <td className="py-2.5 px-3 text-center font-sans">
                    <span
                      className={
                        ev.hitExact
                          ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                          : ev.hitTop3 || ev.hit1N2
                          ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                          : 'text-slate-400'
                      }
                    >
                      {ev.hitExact ? 'Score exact' : ev.hitTop3 ? 'Dans le Top 3' : ev.hit1N2 ? 'Bon résultat' : 'Manqué'}
                    </span>
                  </td>
                  <td className="py-2.5 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => onDeleteResult(ev.matchId)}
                      aria-label={`Supprimer ${ev.homeTeam} contre ${ev.awayTeam}`}
                      className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
