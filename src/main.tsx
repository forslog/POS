import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { AuthGate } from './auth/AuthGate';
import {
  consumePendingOAuthReturnHash,
  extractOAuthUrlFeedback,
  reconcileOAuthCallback,
  resolveReturnHashAfterOAuth,
} from './auth/googleOAuth';
import { PublicStorefrontPage } from './PublicStorefrontPage';
import { CustomerAccountPage } from './CustomerAccountPage';
import { initServiceWorkerRegistration } from './lib/pwaRegistration';
import './index.css';

initServiceWorkerRegistration();

function RootRouter() {
  const [hash, setHash] = useState(() => window.location.hash);
  const [popupClosing, setPopupClosing] = useState(false);

  useEffect(() => {
    const onHashChange = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    const feedback = extractOAuthUrlFeedback(window.location.href);
    if (!feedback.hasCallbackPayload && !feedback.isPopup) return;

    // Restore target hash if the OAuth provider or Supabase stripped it back to '/'.
    const restored = resolveReturnHashAfterOAuth({
      currentHash: window.location.hash,
      storedReturnHash: consumePendingOAuthReturnHash(),
      hadOAuthCallback: feedback.hasCallbackPayload,
    });
    if (restored) {
      window.location.hash = restored;
      setHash(restored);
    }

    // Complete PKCE exchange and notify opener if this window is an OAuth popup.
    void reconcileOAuthCallback().then((outcome) => {
      if (outcome.isPopupHandled) {
        setPopupClosing(true);
      }
    });
  }, []);

  if (popupClosing) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-[#F9F7F2] p-6 text-slate-900">
        <div className="max-w-sm rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-lg">
          <p className="text-base font-semibold text-[#082F56]">Connexion Google confirmée</p>
          <p className="mt-2 text-sm text-slate-600">Vous pouvez fermer cette fenêtre et revenir à l’application.</p>
          <button
            type="button"
            onClick={() => window.close()}
            className="mt-4 min-h-[42px] rounded-xl bg-[#082F56] px-4 py-2 text-sm font-semibold text-white"
          >
            Fermer cette fenêtre
          </button>
        </div>
      </main>
    );
  }

  if (hash.startsWith('#/account')) {
    const returnMatch = hash.match(/[?&]return=([^&]+)/);
    let returnHash = '#/';
    if (returnMatch) {
      try {
        const route = decodeURIComponent(returnMatch[1]);
        if (/^\/shop\/[a-zA-Z0-9-]+$/.test(route)) returnHash = '#' + route;
      } catch { /* Ignore malformed return route. */ }
    }
    return <CustomerAccountPage onBack={() => { window.location.hash = returnHash; }} />;
  }
  const match = hash.match(/^#\/shop\/([^/?#]+)/);
  if (!hash || hash === '#' || hash === '#/') {
    return <PublicStorefrontPage slug={null} onOpenStaff={() => { window.location.hash = '#/staff'; }} onOpenAccount={() => { window.location.hash = '#/account'; }} />;
  }
  if (match) {
    let slug = match[1];
    try { slug = decodeURIComponent(slug); } catch { /* Invalid encoding remains a non-matching slug. */ }
    return <PublicStorefrontPage slug={slug} onOpenStaff={() => { window.location.hash = '#/staff'; }} onOpenAccount={() => { window.location.hash = `#/account?return=${encodeURIComponent('/shop/' + slug)}`; }} />;
  }
  return <AuthGate><App /></AuthGate>;
}

createRoot(document.getElementById('root')!).render(<RootRouter />);
