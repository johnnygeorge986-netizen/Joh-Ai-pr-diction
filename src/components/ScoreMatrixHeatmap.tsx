import React, { useState } from 'react';

interface Props {
  matrix: number[][];
  homeShort: string;
  awayShort: string;
  topLabels: string[];
}

export const ScoreMatrixHeatmap: React.FC<Props> = ({
  matrix,
  homeShort,
  awayShort,
  topLabels,
}) => {
  const [hovered, setHovered] = useState<{ h: number; a: number; p: number } | null>(null);
  const maxShow = 5; // 0..5 goals grid

  let maxProb = 0.01;
  for (let h = 0; h <= maxShow; h++) {
    for (let a = 0; a <= maxShow; a++) {
      if (matrix[h]?.[a] > maxProb) maxProb = matrix[h][a];
    }
  }

  return (
    <div>
      <div className="flex items-center justify-between gap-4 mb-3">
        <div>
          <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Matrice Dixon-Coles des scores exacts
          </h4>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Lignes : buts {homeShort} · Colonnes : buts {awayShort}
          </p>
        </div>
        {hovered ? (
          <div className="font-mono text-xs tabular-nums text-slate-800 dark:text-slate-200">
            Score {hovered.h}-{hovered.a} :{' '}
            <span className="font-semibold text-emerald-700 dark:text-emerald-400">
              {(hovered.p * 100).toFixed(2)}%
            </span>
          </div>
        ) : (
          <div className="text-xs text-slate-400 dark:text-slate-500">
            Survolez une cellule
          </div>
        )}
      </div>

      <div className="overflow-x-auto">
        <div className="min-w-[320px]">
          <div className="grid grid-cols-7 gap-1 mb-1">
            <div className="text-[11px] font-mono text-slate-400 flex items-center justify-center">
              {homeShort}\{awayShort}
            </div>
            {[0, 1, 2, 3, 4, 5].map((a) => (
              <div
                key={a}
                className="text-[11px] font-mono text-slate-500 dark:text-slate-400 text-center py-1"
              >
                {a}
              </div>
            ))}
          </div>

          {[0, 1, 2, 3, 4, 5].map((h) => (
            <div key={h} className="grid grid-cols-7 gap-1 mb-1">
              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 flex items-center justify-center">
                {h}
              </div>
              {[0, 1, 2, 3, 4, 5].map((a) => {
                const p = matrix[h]?.[a] ?? 0;
                const intensity = Math.min(1, p / maxProb);
                const label = `${h}-${a}`;
                const rankIdx = topLabels.indexOf(label);
                const isPrimary = rankIdx === 0;
                const isTop4 = rankIdx >= 0 && rankIdx < 4;

                const bgClass =
                  intensity > 0.72
                    ? 'bg-emerald-700 text-white dark:bg-emerald-600'
                    : intensity > 0.48
                      ? 'bg-emerald-600/80 text-white dark:bg-emerald-600/70'
                      : intensity > 0.28
                        ? 'bg-emerald-500/28 text-slate-900 dark:bg-emerald-500/35 dark:text-slate-100'
                        : intensity > 0.12
                          ? 'bg-emerald-500/12 text-slate-800 dark:bg-emerald-500/18 dark:text-slate-200'
                          : 'bg-slate-100 text-slate-500 dark:bg-slate-800/70 dark:text-slate-400';

                return (
                  <button
                    key={label}
                    type="button"
                    onMouseEnter={() => setHovered({ h, a, p })}
                    onMouseLeave={() => setHovered(null)}
                    onFocus={() => setHovered({ h, a, p })}
                    aria-label={`Score ${label} : ${(p * 100).toFixed(1)} pour cent`}
                    className={`rounded-md py-2 text-center font-mono text-xs tabular-nums transition-transform hover:scale-[1.03] cursor-pointer ${bgClass} ${
                      isPrimary
                        ? 'ring-2 ring-slate-900 dark:ring-white font-semibold'
                        : isTop4
                          ? 'ring-1 ring-emerald-700/60 dark:ring-emerald-300/60 font-medium'
                          : ''
                    }`}
                  >
                    {(p * 100).toFixed(1)}%
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      <div className="mt-2.5 flex items-center gap-4 text-[11px] text-slate-500 dark:text-slate-400">
        <span>Contour fort : score principal</span>
        <span aria-hidden="true">·</span>
        <span>Contour fin : alternatives 1 à 3</span>
      </div>
    </div>
  );
};
