# Décisions d'architecture — POS

## Décisions actées

- **ADR-001 — Monnaie** : DZD, montants stockés en unités mineures entières ; aucun calcul financier en virgule flottante.
- **ADR-002 — Ventes finalisées** : une vente finalisée est immuable. Toute correction passe par un retour/remboursement compensatoire.
- **ADR-003 — E-commerce** : les statuts commande, livraison et paiement sont indépendants.
- **ADR-004 — Identité** : Supabase Auth est l'unique fournisseur d'identité. Google OAuth sur Web/PWA, Google Sign-In natif Android, OAuth PKCE via navigateur système pour Windows. Firebase Auth n'est pas une dépendance active.
- **ADR-005 — Données cloud** : Supabase PostgreSQL, RLS, Storage et Realtime. Les memberships et permissions sont lus en base ; jamais depuis un rôle transmis par le client.
- **ADR-006 — Windows** : Tauri 2 + Rust. Le frontend React/Vite est embarqué dans le shell natif. Electron est supprimé du dépôt et des workflows.
- **ADR-007 — Android** : Capacitor 8 et `@capgo/capacitor-social-login` v8 pour Google Credential Manager, avec échange ID token vers Supabase via `signInWithIdToken` et nonce SHA-256.
- **ADR-008 — Persistance locale** : SQLite n'est pas une obligation de la cible Rust. PostgreSQL est la source de vérité. Une base locale ne sera ajoutée que si une exigence offline-first précise, l'Outbox atomique et les règles de résolution des conflits sont spécifiées et testées.
- **ADR-009 — Données de démonstration** : aucune donnée métier de démonstration ne doit être codée dans le bundle React. Si un jeu d'exemple est activé, il doit être stocké dans Supabase, dans une organisation dédiée/isolée et sous RLS. Il ne doit jamais être fusionné silencieusement avec les données de production.
- **ADR-010 — Clés Supabase** : `VITE_SUPABASE_PUBLISHABLE_KEY` et `SUPABASE_PUBLISHABLE_KEY` sont des noms d'environnement par runtime qui peuvent porter la même clé publique. La clé service-role reste uniquement dans les Edge Functions.
- **ADR-011 — Livraison** : chaque version distribuable (stable, alpha, beta ou RC) doit être une GitHub Release contenant les binaires Web, Windows et Android, avec SHA-256.

## Contraintes de sécurité

- Les secrets ne sont jamais injectés dans une variable `VITE_*`.
- Les endpoints privilégiés valident le JWT Supabase et les permissions dans PostgreSQL.
- RLS doit empêcher tout accès inter-organisation.
- Aucun événement de synchronisation n'est acquitté avant commit durable.
- Aucune migration destructive sans sauvegarde vérifiée et plan de retour arrière.

## État de l'implémentation

- Web/PWA : React + Vite.
- AuthGate Supabase et Edge Function bootstrap Owner : présents.
- Windows Tauri/Rust : shell, deep link et OAuth PKCE présents ; build natif CI en cours de validation.
- Android Capacitor/Google natif : plugin, nonce, MainActivity patch et build CI présents ; build natif CI en cours de validation.
- Repositories métier Supabase et persistance transactionnelle : incomplets.
- Synchronisation Outbox : désactivée tant que l'implémentation transactionnelle n'est pas terminée.
