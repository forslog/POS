import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { AuthGate } from './auth/AuthGate';
import { PublicStorefrontPage } from './PublicStorefrontPage';
import { CustomerAccountPage } from './CustomerAccountPage';
import './index.css';

function RootRouter() {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const onHashChange = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  if (hash === '#/account') return <CustomerAccountPage onBack={() => { window.location.hash = '#/'; }} />;
  const match = hash.match(/^#\/shop\/([^/?#]+)/);
  if (!hash || hash === '#' || hash === '#/') {
    return <PublicStorefrontPage slug={null} onOpenStaff={() => { window.location.hash = '#/staff'; }} onOpenAccount={() => { window.location.hash = '#/account'; }} />;
  }
  if (match) {
    let slug = match[1];
    try { slug = decodeURIComponent(slug); } catch { /* Invalid encoding remains a non-matching slug. */ }
    return <PublicStorefrontPage slug={slug} onOpenStaff={() => { window.location.hash = '#/staff'; }} onOpenAccount={() => { window.location.hash = '#/account'; }} />;
  }
  return <AuthGate><App /></AuthGate>;
}

createRoot(document.getElementById('root')!).render(<RootRouter />);
