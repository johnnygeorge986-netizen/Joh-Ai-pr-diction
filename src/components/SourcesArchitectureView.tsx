import React from 'react';
import { Database, Layers, ShieldCheck, Sigma } from 'lucide-react';

export const SourcesArchitectureView: React.FC = () => {
  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          Architecture &amp; méthodologie transparente
        </h2>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400 max-w-3xl">
          Joh AI PREDICTOR sépare strictement la collecte des données, le moteur mathématique probabiliste, le stockage persistant et l’interface utilisateur.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121A26] p-5">
          <div className="flex items-center gap-2 mb-3">
            <Sigma className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Pipeline mathématique multi-modèles
            </h3>
          </div>
          <ul className="space-y-2.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            <li>
              <strong className="text-slate-900 dark:text-white">1. Mélange xG/xGA &amp; forme pondérée :</strong> combinaison exponentielle des fenêtres 5, 10 et 15 matchs, ventilée domicile / extérieur et qualité de l’adversaire.
            </li>
            <li>
              <strong className="text-slate-900 dark:text-white">2. Régression Elo ajustée :</strong> ancrage bayésien via le différentiel de force intrinsèque et avantage du terrain.
            </li>
            <li>
              <strong className="text-slate-900 dark:text-white">3. Impact joueur-par-joueur :</strong> chaque absence pondère le xG offensif perdu et le xGA concédé selon le poste, la probabilité d’absence (blessé/incertain/retour) et la qualité de remplacement du banc.
            </li>
            <li>
              <strong className="text-slate-900 dark:text-white">4. Dixon-Coles bivarié :</strong> correction de corrélation ρ sur les petits scores (0-0, 1-0, 0-1, 1-1) puis normalisation stricte de la matrice 9×9 garantissant une somme exacte à 100%.
            </li>
            <li>
              <strong className="text-slate-900 dark:text-white">5. Simulation Monte-Carlo (10 000 tirages) :</strong> générateur déterministe reproductible validant les marchés 1N2, Over/Under et BTTS avec dispersion de rythme.
            </li>
          </ul>
        </section>

        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121A26] p-5">
          <div className="flex items-center gap-2 mb-3">
            <Database className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Sources, cache &amp; synchronisation
            </h3>
          </div>
          <ul className="space-y-2.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            <li>
              <strong className="text-slate-900 dark:text-white">Vérification en direct (serveur) :</strong> interrogation web structurée côté serveur pour les blessures récentes, suspensions, prochains matchs et scores finaux, avec liens sources cliquables.
            </li>
            <li>
              <strong className="text-slate-900 dark:text-white">Cache intelligent (15 min) :</strong> évite les requêtes redondantes tout en permettant un rafraîchissement forcé avant le coup d’envoi.
            </li>
            <li>
              <strong className="text-slate-900 dark:text-white">Principe de transparence :</strong> les données historiques de base sont explicitement signalées comme non vérifiées en direct tant qu’aucune recherche n’a confirmé le statut des joueurs.
            </li>
            <li>
              <strong className="text-slate-900 dark:text-white">Synchronisation hors ligne :</strong> PWA installable avec mise en cache locale et sauvegarde cloud sécurisée dans votre espace privé dès la connexion Google.
            </li>
          </ul>
        </section>

        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121A26] p-5">
          <div className="flex items-center gap-2 mb-3">
            <ShieldCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Zéro fuite de données (Walk-Forward)
            </h3>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            Lors de l’évaluation historique et de l’auto-calibration, chaque match est prédit exclusivement à partir des rencontres strictement antérieures. Le résultat réel n’est injecté dans les classements Elo et moyennes offensives/défensives qu’après calcul du score de Brier et de la Log-Loss.
          </p>
        </section>

        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121A26] p-5">
          <div className="flex items-center gap-2 mb-3">
            <Layers className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Séparation claire de l’architecture
            </h3>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            Le moteur statistique (modèles mathématiques et backtesting) est découplé de l’interface graphique et vérifié par des tests unitaires automatisés. Le serveur Express isole les requêtes externes et la recherche web. Les clés restent côté serveur et vos données enregistrées sont strictement isolées par compte utilisateur.
          </p>
        </section>
      </div>
    </div>
  );
};
