import { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="inline-flex items-center gap-1.5 rounded-lg bg-[#2F684E] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#25543E] transition-colors whitespace-nowrap shrink-0"
      >
        <Download className="h-3.5 w-3.5" />
        <span>Installer l’app</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#1B221E] px-2.5 py-1 text-xs font-medium hover:bg-[#EFECE4] dark:hover:bg-[#232B26] whitespace-nowrap shrink-0"
        >
          <Smartphone className="h-3.5 w-3.5 text-[#2F684E]" />
          <span>Installer (iOS)</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
            <div className="w-full max-w-sm rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-4 shadow-xl">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold">Installer Maison Selsebil sur iPhone / iPad</h3>
                <button type="button" aria-label="Fermer" onClick={() => setShowIOSGuide(false)}>
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="text-sm text-[#4E5A53] dark:text-[#A9B5AE] leading-relaxed">
                1. Touchez le bouton <strong>Partager</strong> dans la barre Safari.
                <br />
                2. Faites défiler et sélectionnez <strong>Sur l’écran d’accueil</strong>.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full rounded-xl bg-[#2F684E] py-2.5 text-xs font-semibold text-white"
              >
                Compris
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
