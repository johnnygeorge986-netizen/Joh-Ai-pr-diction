import React, { useState } from 'react';
import { X } from 'lucide-react';
import type { League, LeagueTier } from '../engine/types';

interface Props {
  open: boolean;
  onClose: () => void;
  onAdd: (league: League) => void;
}

export const AddLeagueModal: React.FC<Props> = ({ open, onClose, onAdd }) => {
  const [name, setName] = useState('');
  const [country, setCountry] = useState('');
  const [code, setCode] = useState('');
  const [avgGoals, setAvgGoals] = useState('2.72');
  const [homeAdvantage, setHomeAdvantage] = useState('1.21');
  const [tier, setTier] = useState<LeagueTier>('custom');
  const [error, setError] = useState('');

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    const cleanCountry = country.trim();
    const cleanCode = code.trim().toUpperCase();
    const parsedAvg = Number(avgGoals);
    const parsedHomeAdv = Number(homeAdvantage);

    if (cleanName.length < 2 || cleanCountry.length < 2 || cleanCode.length < 2) {
      setError('Veuillez renseigner le nom, le pays et le code (2 caractères min.).');
      return;
    }
    if (Number.isNaN(parsedAvg) || parsedAvg < 1.2 || parsedAvg > 5.5) {
      setError('La moyenne de buts doit être comprise entre 1,2 et 5,5.');
      return;
    }
    if (Number.isNaN(parsedHomeAdv) || parsedHomeAdv < 0.9 || parsedHomeAdv > 1.6) {
      setError("L'avantage domicile doit être compris entre 0,90 et 1,60.");
      return;
    }

    const slug = `${cleanCode.toLowerCase().replace(/[^a-z0-9]/g, '')}-${Date.now().toString(36)}`;
    onAdd({
      id: slug,
      name: cleanName,
      country: cleanCountry,
      code: cleanCode.slice(0, 6),
      tier,
      avgGoals: parsedAvg,
      homeAdvantage: parsedHomeAdv,
      isCustom: true,
    });

    setName('');
    setCountry('');
    setCode('');
    setAvgGoals('2.72');
    setHomeAdvantage('1.21');
    setError('');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-league-title"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3
              id="add-league-title"
              className="font-display text-lg font-semibold text-slate-900 dark:text-white"
            >
              Ajouter un championnat
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Paramétrez une nouvelle ligue pour l’intégrer au moteur prédictif.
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

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          <div>
            <label htmlFor="league-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Nom de la compétition
            </label>
            <input
              id="league-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="ex. Eredivisie, Liga Portugal, Botola Pro..."
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="league-country" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Pays / Zone
              </label>
              <input
                id="league-country"
                type="text"
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                placeholder="ex. Pays-Bas"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
            <div>
              <label htmlFor="league-code" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Code court
              </label>
              <input
                id="league-code"
                type="text"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="ex. ERE"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm font-mono uppercase text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="league-avg" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Buts / match moyen
              </label>
              <input
                id="league-avg"
                type="number"
                step="0.05"
                value={avgGoals}
                onChange={(e) => setAvgGoals(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
            <div>
              <label htmlFor="league-homeadv" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Avantage domicile
              </label>
              <input
                id="league-homeadv"
                type="number"
                step="0.01"
                value={homeAdvantage}
                onChange={(e) => setHomeAdvantage(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
          </div>

          <div>
            <label htmlFor="league-tier" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Catégorie
            </label>
            <select
              id="league-tier"
              value={tier}
              onChange={(e) => setTier(e.target.value as LeagueTier)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
            >
              <option value="top">Grand championnat national</option>
              <option value="continental">Compétition continentale</option>
              <option value="international">Compétition internationale</option>
              <option value="custom">Personnalisé</option>
            </select>
          </div>

          {error && (
            <p className="text-xs text-red-700 dark:text-red-400">{error}</p>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              className="rounded-lg bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 px-4 py-2 text-xs font-medium text-white cursor-pointer"
            >
              Ajouter le championnat
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
