import React, { useMemo, useState } from 'react';
import { ArrowRight, Search } from 'lucide-react';
import type { League, MatchFixture, PlayerAbsence } from '../engine/types';

interface Props {
  fixtures: MatchFixture[];
  leagues: League[];
  onSelectMatch: (matchId: string) => void;
}

interface Row extends PlayerAbsence {
  teamName: string;
  matchId: string;
  matchLabel: string;
  leagueName: string;
}

const STATUS_LABEL: Record<PlayerAbsence['status'], string> = {
  injured: 'Blessé',
  suspended: 'Suspendu',
  doubtful: 'Incertain',
  returning: 'Retour récent',
};

export const InjuriesTrackerView: React.FC<Props> = ({
  fixtures,
  leagues,
  onSelectMatch,
}) => {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  const leagueMap = useMemo(() => new Map(leagues.map((l) => [l.id, l.name])), [leagues]);

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    for (const m of fixtures) {
      const leagueName = leagueMap.get(m.leagueId) ?? m.leagueId;
      const matchLabel = `${m.home.shortName} – ${m.away.shortName}`;
      for (const a of m.home.absences) {
        out.push({ ...a, teamName: m.home.name, matchId: m.id, matchLabel, leagueName });
      }
      for (const a of m.away.absences) {
        out.push({ ...a, teamName: m.away.name, matchId: m.id, matchLabel, leagueName });
      }
    }
    return out.sort((a, b) => b.importanceScore - a.importanceScore);
  }, [fixtures, leagueMap]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.teamName.toLowerCase().includes(q) ||
        r.leagueName.toLowerCase().includes(q)
      );
    });
  }, [rows, query, statusFilter]);

  const unconfirmedCount = rows.filter((r) => !r.confirmed).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Joueurs, blessures &amp; suspensions
          </h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {rows.length} absence(s) suivie(s) · {unconfirmedCount} en attente de vérification en direct.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Rechercher un joueur ou une équipe..."
            className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121A26] pl-9 pr-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />
        </div>

        <div className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1 overflow-x-auto">
          {[
            ['all', 'Tous'],
            ['injured', 'Blessés'],
            ['suspended', 'Suspendus'],
            ['doubtful', 'Incertains'],
            ['returning', 'Retours'],
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setStatusFilter(key)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                statusFilter === key
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121A26]">
        {filtered.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            Aucun joueur ne correspond à ce filtre. Ouvrez une fiche match pour lancer une vérification en direct.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4 font-medium">Joueur</th>
                  <th className="py-3 px-3 font-medium">Équipe · Match</th>
                  <th className="py-3 px-3 font-medium">Statut</th>
                  <th className="py-3 px-3 text-right font-medium">Impact xG / xGA</th>
                  <th className="py-3 px-3 text-right font-medium">Importance</th>
                  <th className="py-3 px-3 font-medium">Vérification</th>
                  <th className="py-3 px-4 text-right font-medium">Fiche</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filtered.map((row) => (
                  <tr
                    key={`${row.matchId}-${row.id}`}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {row.name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {row.position} · {row.reason}
                      </div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="text-slate-800 dark:text-slate-200 font-medium">
                        {row.teamName}
                      </div>
                      <div className="text-[11px] text-slate-500">{row.matchLabel} · {row.leagueName}</div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span
                        className={
                          row.status === 'injured' || row.status === 'suspended'
                            ? 'text-red-700 dark:text-red-400 font-medium'
                            : 'text-amber-700 dark:text-amber-400 font-medium'
                        }
                      >
                        {STATUS_LABEL[row.status]}
                      </span>
                      <div className="text-[11px] text-slate-500">
                        {row.confirmed ? 'Confirmé' : 'Non confirmé'}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-300">
                      -{row.attackContribution.toFixed(2)} / +{row.defenseContribution.toFixed(2)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                      {row.importanceScore}/100
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap text-slate-500 dark:text-slate-400">
                      <div>{row.lastVerified}</div>
                      <div className="text-[11px]">{row.sourceLabel}</div>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => onSelectMatch(row.matchId)}
                        className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium hover:underline whitespace-nowrap cursor-pointer"
                      >
                        <span>Voir</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
