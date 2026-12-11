import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { apiBaseUrl, firebaseAuth, firebaseConfigured } from './firebase';

interface Membership {
  organizationId: string;
  role: 'owner' | 'admin' | 'manager' | 'cashier' | 'courier';
}

type AuthState =
  | { status: 'configuration_error' }
  | { status: 'loading' }
  | { status: 'signed_out' }
  | { status: 'checking_session'; user: User }
  | { status: 'no_membership'; user: User }
  | { status: 'ready'; user: User; memberships: Membership[] }
  | { status: 'error'; message: string; user?: User };

async function requestSession(user: User): Promise<Membership[]> {
  const token = await user.getIdToken();
  const response = await fetch(`${apiBaseUrl}/api/session`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(body.error || `Service de session indisponible (HTTP ${response.status}).`);
  }
  const body = await response.json() as { uid?: string; memberships?: Membership[] };
  if (body.uid !== user.uid || !Array.isArray(body.memberships)) {
    throw new Error('Réponse de session invalide.');
  }
  return body.memberships;
}

function Panel({ children }: { children: ReactNode }) {
  return (
    <main className="min-h-screen flex items-center justify-center bg-[#F3EFE5] dark:bg-[#151A17] p-5">
      <section className="w-full max-w-md rounded-2xl border border-[#E2DDD0] dark:border-[#354239] bg-white dark:bg-[#202923] p-7 shadow-xl">
        {children}
      </section>
    </main>
  );
}

export function AuthGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>(
    firebaseConfigured ? { status: 'loading' } : { status: 'configuration_error' },
  );
  const [busy, setBusy] = useState(false);
  const [organizationName, setOrganizationName] = useState('');
  const [error, setError] = useState('');
  const [demoMessage, setDemoMessage] = useState('');

  const refreshSession = useCallback(async (user: User) => {
    setState({ status: 'checking_session', user });
    try {
      const memberships = await requestSession(user);
      setState(memberships.length
        ? { status: 'ready', user, memberships }
        : { status: 'no_membership', user });
    } catch (cause) {
      setState({
        status: 'error',
        user,
        message: cause instanceof Error ? cause.message : 'Erreur de session inconnue.',
      });
    }
  }, []);

  useEffect(() => {
    if (!firebaseAuth) return;
    return onAuthStateChanged(firebaseAuth, (user) => {
      if (user) void refreshSession(user);
      else setState({ status: 'signed_out' });
    }, (cause) => setState({ status: 'error', message: cause.message }));
  }, [refreshSession]);

  async function handleGoogleSignIn() {
    if (!firebaseAuth) return;
    setBusy(true);
    setError('');
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      await signInWithPopup(firebaseAuth, provider);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Connexion Google impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleBootstrap() {
    if (!firebaseAuth || state.status !== 'no_membership') return;
    const name = organizationName.trim();
    if (name.length < 2 || name.length > 120) {
      setError('Le nom de l’organisation doit contenir entre 2 et 120 caractères.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const token = await state.user.getIdToken();
      const response = await fetch(`${apiBaseUrl}/api/bootstrap`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ organizationName: name }),
      });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(body.error || `Création impossible (HTTP ${response.status}).`);
      await refreshSession(state.user);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Création de l’organisation impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleActivateDemo() {
    if (!firebaseAuth || !('user' in state) || !state.user) return;
    setBusy(true);
    setError('');
    try {
      const token = await state.user.getIdToken();
      const response = await fetch(`${apiBaseUrl}/api/demo/activate`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
      });
      const body = await response.json().catch(() => ({})) as {
        error?: string;
        organizationId?: string;
        created?: boolean;
        isDemo?: boolean;
      };
      if (!response.ok) throw new Error(body.error || `Activation démo impossible (HTTP ${response.status}).`);
      if (!body.organizationId || body.isDemo !== true) {
        throw new Error('Réponse invalide du service de démonstration.');
      }
      setDemoMessage(body.created
        ? `Mode DÉMO activé. Tenant : ${body.organizationId}`
        : `Votre tenant DÉMO existe déjà. Tenant : ${body.organizationId}`);
      await refreshSession(state.user);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Activation de la démonstration impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSignOut() {
    if (firebaseAuth) await signOut(firebaseAuth);
  }

  if (state.status === 'ready') {
    return <Panel>
      <p className="text-xs font-semibold tracking-widest text-[#2F684E] uppercase">Accès vérifié</p>
      <h1 className="text-2xl font-semibold mt-2 text-[#202923] dark:text-white">Compte autorisé</h1>
      <p className="text-sm mt-3 text-[#5F6C64] dark:text-[#B6C1B9]">
        Membership confirmée côté serveur ({state.memberships.length} organisation(s)).
        Les écrans métier restent verrouillés tant que les repositories réels ne remplacent pas les données de démonstration.
        Aucune donnée fictive ne sera présentée comme une donnée de production.
      </p>
      <button onClick={() => void handleActivateDemo()} disabled={busy}
        className="mt-5 w-full rounded-lg border border-[#2F684E] p-3 disabled:opacity-50">
        {busy ? 'Activation…' : 'Activer un espace de démonstration'}
      </button>
      {demoMessage && <p role="status" className="mt-3 text-sm text-[#2F684E] break-all">{demoMessage}</p>}
      {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
      <button onClick={() => void handleSignOut()} className="mt-3 w-full rounded-lg border p-3">Se déconnecter</button>
    </Panel>;
  }

  if (state.status === 'loading' || state.status === 'checking_session') {
    return <Panel><p className="text-sm text-[#5F6C64]">Vérification sécurisée de la session…</p></Panel>;
  }

  if (state.status === 'configuration_error') {
    return <Panel>
      <h1 className="text-xl font-semibold mb-3">Configuration requise</h1>
      <p className="text-sm text-[#5F6C64]">Firebase Web n’est pas configuré. Définissez VITE_FIREBASE_API_KEY, VITE_FIREBASE_AUTH_DOMAIN, VITE_FIREBASE_PROJECT_ID et VITE_FIREBASE_APP_ID dans l’environnement de build.</p>
    </Panel>;
  }

  return <Panel>
    <div className="mb-6">
      <p className="text-xs font-semibold tracking-widest text-[#2F684E] uppercase">POS · Compte sécurisé</p>
      <h1 className="text-2xl font-semibold mt-2 text-[#202923] dark:text-white">
        {state.status === 'no_membership' ? 'Créer votre organisation' : 'Connexion'}
      </h1>
      <p className="text-sm mt-2 text-[#5F6C64] dark:text-[#B6C1B9]">
        {state.status === 'no_membership'
          ? `Compte connecté : ${state.user.email || state.user.uid}. Aucun accès métier n’est accordé avant la création d’une organisation.`
          : 'Connectez-vous avec Google. Vos droits seront chargés depuis les memberships du serveur.'}
      </p>
    </div>

    {state.status === 'no_membership' ? (
      <div className="space-y-3">
        <label className="block text-sm font-medium">Nom de l’organisation
          <input value={organizationName} onChange={(event) => setOrganizationName(event.target.value)}
            maxLength={120} className="mt-1 w-full rounded-lg border p-3 bg-transparent" placeholder="Nom de votre entreprise" />
        </label>
        <button onClick={() => void handleBootstrap()} disabled={busy}
          className="w-full rounded-lg bg-[#2F684E] text-white p-3 disabled:opacity-50">
          {busy ? 'Création…' : 'Créer l’organisation et devenir Owner'}
        </button>
        <button onClick={() => void handleActivateDemo()} disabled={busy}
          className="w-full rounded-lg border border-[#2F684E] p-3 disabled:opacity-50">
          {busy ? 'Activation…' : 'Activer la démonstration'}
        </button>
        {demoMessage && <p role="status" className="text-sm text-[#2F684E] break-all">{demoMessage}</p>}
        <button onClick={() => void handleSignOut()} className="w-full p-2 text-sm underline">Changer de compte</button>
      </div>
    ) : (
      <button onClick={() => void handleGoogleSignIn()} disabled={busy}
        className="w-full rounded-lg border border-[#D8D3C7] p-3 font-medium disabled:opacity-50">
        {busy ? 'Connexion…' : 'Continuer avec Google'}
      </button>
    )}

    {(state.status === 'error' ? state.message : error) && (
      <p role="alert" className="mt-4 text-sm text-red-600">{state.status === 'error' ? state.message : error}</p>
    )}
    {state.status === 'error' && state.user && (
      <button onClick={() => void refreshSession(state.user!)} className="mt-3 text-sm underline">Réessayer</button>
    )}
  </Panel>;
}
