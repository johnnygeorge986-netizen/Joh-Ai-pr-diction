import React, { useMemo, useState } from 'react';
import { Globe, Loader2, Plus, RotateCcw, SlidersHorizontal, Trash2 } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { optimizeModelWeights, runWalkForwardBacktest } from '../engine/backtestEngine';
import { DEFAULT_MODEL_WEIGHTS } from '../engine/mathEngine';
import type { HistoricalMatchRecord, League, ModelWeights } from '../engine/types';

interface Props {
  records: HistoricalMatchRecord[];
  leagues: League[];
  weights: ModelWeights;
  onUpdateWeights: (next: ModelWeights, metrics?: { brierScore: number; logLoss: number; sampleSize: number }) => void;
  onAddResult: (record: HistoricalMatchRecord) => void;
  onDeleteResult: (id: string) => void;
}

export const BacktestView: React.FC<Props> = ({
  records,
  leagues,
  weights,
  onUpdateWeights,
  onAddResult,
  onDeleteResult,
}) => {
  const [leagueFilter, setLeagueFilter] = useState('all');
  const [calibrating, setCalibrating] = useState(false);
  const [lastOptDelta, setLastOptDelta] = useState<{
    brierBefore: number;
    brierAfter: number;
    logLossBefore: number;
    logLossAfter: number;
  } | null>(null);

  // Add real match result state
  const [showAdd, setShowAdd] = useState(false);
  const [rLeague, setRLeague] = useState(leagues[0]?.id || 'epl');
  const [rDate, setRDate] = useState(new Date().toISOString().slice(0, 10));
  const [rHome, setRHome] = useState('');
  const [rAway, setRAway] = useState('');
  const [rHG, setRHG] = useState('2');
  const [rAG, setRAG] = useState('1');
  const [rHXg, setRHXg] = useState('1.8');
  const [rAXg, setRAXg] = useState('1.0');
  const [verifyingScore, setVerifyingScore] = useState(false);
  const [scoreNotice, setScoreNotice] = useState('');

  const scopedRecords = useMemo(
    () =>
      leagueFilter === 'all' ? records : records.filter((r) => r.leagueId === leagueFilter),
    [records, leagueFilter]
  );

  const minHistory = leagueFilter === 'all' ? 12 : 8;

  const report = useMemo(
    () => runWalkForwardBacktest(scopedRecords, weights, minHistory),
    [scopedRecords, weights, minHistory]
  );

  const handleChangeLeagueFilter = (next: string) => {
    setLeagueFilter(next);
    setLastOptDelta(null);
  };

  const handleAutoCalibrate = () => {
    setCalibrating(true);
    setTimeout(() => {
      const { optimizedWeights, report: optReport } = optimizeModelWeights(
        scopedRecords,
        weights,
        minHistory
      );
      onUpdateWeights(optimizedWeights, {
        brierScore: optReport.brierScore,
        logLoss: optReport.logLoss,
        sampleSize: optReport.totalEvaluated,
      });
      if (optReport.baselineComparison) {
        setLastOptDelta(optReport.baselineComparison);
      }
      setCalibrating(false);
    }, 60);
  };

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
    onAddResult({
      id: `res-${Date.now().toString(36)}`,
      leagueId: rLeague,
      date: rDate,
      homeTeam: rHome.trim(),
      awayTeam: rAway.trim(),
      homeGoals: Math.max(0, Math.min(20, Number(rHG) || 0)),
      awayGoals: Math.max(0, Math.min(20, Number(rAG) || 0)),
      homeXg: Math.max(0, Math.min(10, Number(rHXg) || 1.2)),
      awayXg: Math.max(0, Math.min(10, Number(rAXg) || 1.0)),
      verified: true,
    });
    setRHome('');
    setRAway('');
    setScoreNotice('');
    setShowAdd(false);
  };

  const reliabilityData = report.calibrationBins.map((b) => ({
    tranche: b.label,
    Prédit: Number((b.avgPredicted * 100).toFixed(1)),
    Réel: Number((b.empiricalFrequency * 100).toFixed(1)),
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Backtesting strict &amp; calibration IA
          </h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Validation chronologique progressive (walk-forward) : aucune fuite de données futures.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Enregistrer un résultat réel</span>
          </button>
          <button
            type="button"
            onClick={handleAutoCalibrate}
            disabled={calibrating}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 px-3.5 py-2 text-xs font-medium text-white disabled:opacity-60 cursor-pointer"
          >
            {calibrating ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <SlidersHorizontal className="w-3.5 h-3.5" />
            )}
            <span>Auto-calibrer le modèle</span>
          </button>
        </div>
      </div>

      {lastOptDelta && (
        <div className="rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 px-4 py-3 text-xs text-emerald-900 dark:text-emerald-200 font-mono tabular-nums">
          Calibration effectuée sur l’historique : Brier {lastOptDelta.brierBefore.toFixed(4)} →{' '}
          <strong>{lastOptDelta.brierAfter.toFixed(4)}</strong> · Log-Loss{' '}
          {lastOptDelta.logLossBefore.toFixed(4)} →{' '}
          <strong>{lastOptDelta.logLossAfter.toFixed(4)}</strong>
        </div>
      )}

      {showAdd && (
        <form
          onSubmit={handleAddSubmit}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121A26] p-5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Ajouter un résultat réel à l’historique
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
              placeholder="Domicile"
              value={rHome}
              onChange={(e) => setRHome(e.target.value)}
              className="sm:col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2 text-xs"
            />
            <input
              type="text"
              placeholder="Extérieur"
              value={rAway}
              onChange={(e) => setRAway(e.target.value)}
              className="sm:col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2 text-xs"
            />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Buts Dom.</label>
              <input type="number" min={0} max={20} value={rHG} onChange={(e) => setRHG(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-mono" />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Buts Ext.</label>
              <input type="number" min={0} max={20} value={rAG} onChange={(e) => setRAG(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-mono" />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">xG Dom.</label>
              <input type="number" step="0.1" value={rHXg} onChange={(e) => setRHXg(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-mono" />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">xG Ext.</label>
              <input type="number" step="0.1" value={rAXg} onChange={(e) => setRAXg(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-mono" />
            </div>
            <div className="flex items-end">
              <button type="submit" className="w-full rounded-lg bg-slate-900 dark:bg-emerald-600 px-3 py-2 text-xs font-medium text-white cursor-pointer">
                Valider
              </button>
            </div>
          </div>
          {scoreNotice && <p className="text-xs text-slate-600 dark:text-slate-300">{scoreNotice}</p>}
        </form>
      )}

      {/* League Filter */}
      <div className="flex items-center gap-2 overflow-x-auto">
        <span className="text-xs text-slate-500 whitespace-nowrap">Périmètre :</span>
        <button
          type="button"
          onClick={() => handleChangeLeagueFilter('all')}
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
              onClick={() => handleChangeLeagueFilter(id)}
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

      {/* KPI Strip */}
      <section className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-px overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-200 dark:bg-slate-800">
        {[
          { label: 'Score exact', value: `${(report.exactScoreRate * 100).toFixed(1)}%`, sub: `${report.totalEvaluated} matchs testés` },
          { label: 'Score dans le Top 3', value: `${(report.top3ScoreRate * 100).toFixed(1)}%`, sub: 'Parmi 3 scores majeurs' },
          { label: 'Réussite 1N2', value: `${(report.outcome1N2Rate * 100).toFixed(1)}%`, sub: 'Résultat final' },
          { label: 'Over/Under 2,5', value: `${(report.over25Rate * 100).toFixed(1)}%`, sub: `O/U 1,5 : ${(report.over15Rate * 100).toFixed(0)}%` },
          { label: 'BTTS', value: `${(report.bttsRate * 100).toFixed(1)}%`, sub: '2 équipes marquent' },
          { label: 'Brier / Log-Loss', value: report.brierScore.toFixed(3), sub: `LL: ${report.logLoss.toFixed(3)} · ECE: ${(report.expectedCalibrationError * 100).toFixed(1)}%` },
        ].map((kpi) => (
          <div key={kpi.label} className="bg-white dark:bg-[#121A26] p-4">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">{kpi.label}</p>
            <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 dark:text-white tabular-nums">
              {kpi.value}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {kpi.sub}
            </p>
          </div>
        ))}
      </section>

      {/* Calibration Curve + Hyperparameter Controls */}
      <section className="grid grid-cols-1 xl:grid-cols-5 gap-6">
        <div className="xl:col-span-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121A26] p-5">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Courbe de fiabilité probabiliste
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
            Comparaison entre les probabilités prédites et les fréquences observées sur {report.totalEvaluated} matchs hors-échantillon.
          </p>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={reliabilityData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.18} vertical={false} />
                <XAxis dataKey="tranche" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} unit="%" />
                <Tooltip formatter={(v: unknown) => `${v}%`} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="Prédit" fill="#64748b" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Réel" fill="#047857" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="xl:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121A26] p-5">
          <div className="flex items-center justify-between gap-2 mb-4">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Paramètres actifs du moteur
            </h3>
            <button
              type="button"
              onClick={() => {
                setLastOptDelta(null);
                onUpdateWeights(DEFAULT_MODEL_WEIGHTS);
              }}
              className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Réinitialiser</span>
            </button>
          </div>

          <div className="space-y-3.5 text-xs">
            {[
              { label: 'Avantage domicile', key: 'homeAdvantage' as const, min: 1.0, max: 1.4, step: 0.01, fmt: (v: number) => `${v.toFixed(2)}x` },
              { label: 'Corrélation Dixon-Coles (ρ)', key: 'dixonColesRho' as const, min: -0.2, max: 0.05, step: 0.01, fmt: (v: number) => v.toFixed(2) },
              { label: 'Poids Expected Goals (xG)', key: 'xgWeight' as const, min: 0.2, max: 0.95, step: 0.02, fmt: (v: number) => `${Math.round(v * 100)}%` },
              { label: 'Poids régression Elo', key: 'eloWeight' as const, min: 0.05, max: 0.7, step: 0.02, fmt: (v: number) => `${Math.round(v * 100)}%` },
              { label: 'Décroissance forme récente', key: 'recencyDecay' as const, min: 0.01, max: 0.2, step: 0.01, fmt: (v: number) => v.toFixed(2) },
              { label: 'Sensibilité aux blessures', key: 'injurySensitivity' as const, min: 0.4, max: 1.6, step: 0.05, fmt: (v: number) => `${v.toFixed(2)}x` },
            ].map((ctrl) => (
              <div key={ctrl.key}>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor={`w-${ctrl.key}`} className="text-slate-700 dark:text-slate-300">
                    {ctrl.label}
                  </label>
                  <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                    {ctrl.fmt(weights[ctrl.key])}
                  </span>
                </div>
                <input
                  id={`w-${ctrl.key}`}
                  type="range"
                  min={ctrl.min}
                  max={ctrl.max}
                  step={ctrl.step}
                  value={weights[ctrl.key]}
                  onChange={(e) => {
                    setLastOptDelta(null);
                    onUpdateWeights({ ...weights, [ctrl.key]: Number(e.target.value) });
                  }}
                  className="w-full accent-emerald-700"
                />
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Historical Predictions vs Actual Results */}
      <section className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121A26]">
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-4 border-b border-slate-100 dark:border-slate-800">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Historique des prédictions vs résultats réels
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {report.warmupSkipped} matchs initiaux utilisés uniquement pour l’amorçage sans fuite.
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-4 font-medium">Date</th>
                <th className="py-2.5 px-3 font-medium">Rencontre</th>
                <th className="py-2.5 px-3 text-center font-medium">Prédit</th>
                <th className="py-2.5 px-3 text-center font-medium">Top 3</th>
                <th className="py-2.5 px-3 text-center font-medium">Réel</th>
                <th className="py-2.5 px-3 text-center font-medium">1N2</th>
                <th className="py-2.5 px-3 text-right font-medium">Brier</th>
                <th className="py-2.5 px-4 text-right font-medium">Action</th>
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
                        ev.hit1N2
                          ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                          : 'text-slate-400'
                      }
                    >
                      {ev.hitExact ? 'Exact' : ev.hitTop3 ? 'Top 3' : ev.hit1N2 ? 'Juste' : 'Manqué'}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-right text-slate-600 dark:text-slate-400">
                    {ev.brierScore.toFixed(3)}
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
