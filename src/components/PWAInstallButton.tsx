import React, { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  const handleClick = async () => {
    if (isInstallable) {
      await install();
    } else {
      setShowGuide(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        aria-label="Installer l'application Joh AI PREDICTOR"
        className={`flex items-center justify-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          compact ? 'px-2.5 py-1.5 text-xs font-medium' : 'w-full px-3 py-2 text-xs font-medium'
        }`}
      >
        <Download className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
        <span>{compact ? 'Installer' : "Installer l'application"}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-guide-title"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 shadow-xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3
                  id="pwa-guide-title"
                  className="font-display text-lg font-semibold text-slate-900 dark:text-white"
                >
                  Installer Joh AI PREDICTOR
                </h3>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  Application légère avec accès rapide et cache hors ligne.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Fermer le guide d'installation"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="mt-4 space-y-2.5 text-sm text-slate-700 dark:text-slate-300">
                <li className="flex items-start gap-2.5">
                  <span className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-400 mt-0.5">01</span>
                  <span>
                    Appuyez sur le bouton <Share className="inline w-3.5 h-3.5 mx-0.5" /> <strong>Partager</strong> dans la barre Safari.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-400 mt-0.5">02</span>
                  <span>Faites défiler puis sélectionnez <strong>Sur l’écran d’accueil</strong>.</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-400 mt-0.5">03</span>
                  <span>Confirmez en appuyant sur <strong>Ajouter</strong>.</span>
                </li>
              </ol>
            ) : (
              <ol className="mt-4 space-y-2.5 text-sm text-slate-700 dark:text-slate-300">
                <li className="flex items-start gap-2.5">
                  <span className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-400 mt-0.5">01</span>
                  <span>Ouvrez le menu de votre navigateur (Chrome, Edge, Brave ou Safari).</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-400 mt-0.5">02</span>
                  <span>Choisissez <strong>Installer Joh AI PREDICTOR</strong> ou <strong>Ajouter à l’écran d’accueil</strong>.</span>
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 w-full rounded-lg bg-slate-900 dark:bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 dark:hover:bg-emerald-500 transition-colors cursor-pointer"
            >
              Compris
            </button>
          </div>
        </div>
      )}
    </>
  );
};
