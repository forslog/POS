# Décisions d'architecture & questions ouvertes (`docs/DECISIONS.md`)

## Décisions actées (11 décembre 2026)
- **ADR-001 — Devise et unités monétaires** : Tous les montants sont stockés en entiers mineurs (centimes de DZD, `1 DZD = 100 centimes` ou affichage formaté en DZD entier pour lisibilité) sans nombres à virgule flottante.
- **ADR-002 — Immutabilité des ventes finalisées** : Aucun rôle (`Owner`, `Admin`, `Gérant`, `Vendeur`) ne peut modifier ni supprimer une vente finalisée. Toute correction passe par un document de retour / remboursement compensatoire lié à la vente d'origine.
- **ADR-003 — Séparation des statuts e-commerce** : Chaque commande web sépare explicitement `order_status`, `delivery_status` et `payment_status` (jamais `paid` avant confirmation d'encaissement COD).
- **ADR-004 — Authentification & Données** : Firebase Auth pour l'identité (`sub` UID en texte, custom claim `role: 'authenticated'`), Supabase PostgreSQL + Storage + Realtime pour les données cloud. Aucune clé `service_role` ou clé privée Admin SDK côté client.
- **ADR-005 — Langues** : Français par défaut, support Arabe RTL (`dir="rtl"`) et Anglais.
- **ADR-006 — Panel Admin Firebase & Supabase** : Configuration des identifiants publics de projet (Firebase `projectId`, `authDomain`, `appId`, fournisseurs Auth ; Supabase `url`, `projectRef`, `storageBucket`, paramètres Realtime/Outbox) persistée via l'API serveur `/api/integrations/*`, avec vérification d'état des secrets serveur via `process.env` sans exposer ni saisir de clé `service_role` dans le navigateur.


## ADR-007 — Stack applicatif multiplateforme (11 décembre 2026)
- Interface unique : React + TypeScript + Vite, réutilisée sur Web et PWA.
- Cœur métier et services natifs : Rust. Les règles métier critiques, la persistance locale et les opérations sensibles ne doivent pas dépendre exclusivement de l'état React.
- Android : conserver l'interface React/Vite dans un hôte Android compatible et appeler les capacités natives via un pont explicitement défini. Aucune migration Flutter.
- Windows : hôte desktop natif Rust ; ne pas introduire Electron comme architecture cible. Le packaging Electron actuellement présent est un héritage à remplacer après mise en place et validation de l'hôte Rust.
- Firebase Authentication fournit l'identité commune ; le backend vérifie les ID tokens Firebase. Supabase reste la base cloud et le système d'autorisation par organisation.
- Une cible n'est considérée supportée qu'après présence de son hôte, configuration OAuth réelle, build reproductible et test de connexion sur appareil/environnement cible.

## ADR-008 — Connexion Google multiplateforme
- Web : Firebase JS SDK avec GoogleAuthProvider, flux popup lorsque le navigateur le permet et flux redirect pour PWA/standalone lorsque nécessaire.
- Android natif : fournisseur Google natif de l'hôte Android (Credential Manager / Google Identity), récupération d'un ID token Google pour le projet Firebase, puis création d'une credential Firebase côté application. Ne pas embarquer de secret OAuth confidentiel dans l'APK.
- Windows/Rust : OAuth 2.0 Authorization Code + PKCE via navigateur système et redirect loopback local éphémère, avec client OAuth de type Desktop. Le résultat OpenID Connect (ID token) est remis à l'interface via un canal IPC local sécurisé, puis échangé contre une session Firebase avec signInWithCredential.
- PWA installée sur Android : utiliser le flux Web Firebase tant qu'aucun hôte Android natif n'est intégré ; ne pas prétendre qu'un plugin natif existe.
- Tous les flux doivent aboutir à une session Firebase Auth et un ID token vérifiable par Firebase Admin. L'adresse e-mail Google ne confère aucun rôle métier : les rôles et accès proviennent exclusivement de organization_members.
- Les tokens ne sont jamais écrits dans localStorage, les logs, les URLs persistées ou les fichiers de configuration. Utiliser la persistance Firebase adaptée au runtime et un transport IPC à durée de vie courte pour les flux natifs.
- Les identifiants publics Firebase Web (apiKey, authDomain, projectId, appId) sont de la configuration client, pas des secrets. Les clés privées Firebase Admin et SUPABASE_SERVICE_ROLE_KEY restent côté serveur.
- Bloquants d'implémentation : le dépôt courant ne contient ni projet Android/hôte Capacitor, ni crate Rust/Cargo, ni hôte Windows Rust. Le seul packaging desktop présent est Electron ; il ne constitue pas la cible Rust actée. Les implémentations natives ne peuvent pas être déclarées disponibles avant ajout de ces hôtes et validation CI.

## ADR-009 — Environnements Démo et Production (11 décembre 2026)

- Les données de démonstration sont autorisées et doivent être générées par une action explicite « Activer la démo » / « Charger les données de démonstration ». Aucune fixture ne doit être injectée silencieusement à l'inscription, au démarrage ou dans une organisation de production.
- Le mode Démo utilise un tenant/espace de démonstration distinct, marqué explicitement `is_demo`, et des données identifiées comme synthétiques. Il peut utiliser le même schéma et les mêmes workflows métier que la production afin de tester les vraies règles, sans partager les enregistrements avec une organisation réelle.
- Le seed de démonstration doit être cohérent et idempotent : relancer l'action ne doit pas dupliquer produits, ventes, stocks, commandes ou mouvements. Les écritures du seed doivent être atomiques et respecter les contraintes et relations métier.
- Une organisation réelle ne peut pas être convertie en tenant Démo ni recevoir des fixtures par simple bascule d'un bouton. Le passage Démo → Production se fait par création/sélection d'une organisation réelle vide ; aucun transfert implicite des données synthétiques.
- Le mode Production n'affiche aucun seed synthétique et ne propose pas de suppression globale de la base. Les données réelles sont supprimées uniquement via des opérations métier autorisées, des procédures de rétention ou une procédure administrative contrôlée et auditée.
- Un éventuel « Réinitialiser la démo » est disponible uniquement dans un tenant `is_demo=true`, après confirmation explicite, et ne touche jamais les comptes/organisations de production. Ne pas exposer de bouton « Clear DB » générique.
- Le bandeau et l'indicateur de mode doivent rester visibles dans toute l'application, y compris POS, backoffice et storefront. Les API vérifient le statut Démo côté serveur ; une valeur envoyée par le navigateur ne suffit jamais à autoriser le seed ou le reset.
- Le seed doit être composé de données clairement fictives (noms, téléphones, adresses, références) et ne doit déclencher aucun paiement, SMS, e-mail, livraison ou intégration externe réelle.

## ADR-010 — Démonstration provisionnée côté serveur (11 décembre 2026)

- Chaque utilisateur authentifié peut disposer d'un tenant Démo personnel, distinct de toutes ses organisations réelles. Il peut donc tester la démo sans que la présence d'une membership de production ne transforme ou ne bloque cette organisation.
- L'identité propriétaire est liée à l'UID Firebase dans `organizations.demo_owner_uid`. Une contrainte unique partielle et un verrou transactionnel par UID garantissent une activation unique, y compris lors de requêtes concurrentes.
- Le client appelle uniquement `POST /api/demo/activate` avec son Firebase ID token. Le serveur vérifie le token et appelle la RPC avec la clé `service_role` ; la fonction SQL n'est exécutable que par `service_role`.
- La première tranche seed uniquement les entités prises en charge par le schéma réellement présent (organisation, Owner, boutique, dépôt, produits et mouvements de stock). Les autres agrégats attendent leur modèle SQL et leurs invariants.
- Aucun reset n'est autorisé tant qu'une procédure transactionnelle et exhaustive, respectant les FK, l'immutabilité et l'audit, n'a pas été définie et testée. Aucune migration ne doit être appliquée à un projet Supabase non dédié au POS.


## ADR-011 — Identité Google via Supabase Auth, sans Firebase (12 décembre 2026)

Cette décision remplace les choix Firebase des ADR-004, ADR-007, ADR-008 et ADR-010 lorsqu'ils concernent l'identité et l'authentification.

- **Fournisseur d'identité** : Google OAuth 2.0 / OpenID Connect, configuré comme provider Google dans Supabase Auth. Aucun Firebase Authentication, Firebase Admin SDK, Firebase ID token, Firebase project ou Firebase Third-Party Auth ne doit être requis.
- **Gestion des sessions** : Supabase Auth est l'unique gestionnaire de session. Le client React/Vite utilise @supabase/supabase-js, PKCE, signInWithOAuth avec provider google, persistance et renouvellement de session Supabase.
- **Autorisation** : le serveur vérifie chaque access token Supabase auprès de Supabase Auth, puis charge les memberships depuis PostgreSQL. Les rôles ne proviennent jamais des claims modifiables par l'utilisateur ni du navigateur. RLS demeure la seconde barrière.
- **Plateformes** : Web/PWA utilise le flux OAuth Supabase navigateur. Windows et Android doivent utiliser des redirections OAuth adaptées à leurs hôtes et revenir vers la même session Supabase ; aucune intégration native n'est déclarée prête tant que les hôtes Rust/Android et les tests de callback ne sont pas présents.
- **Identifiants historiques** : les colonnes firebase_uid et demo_owner_uid présentes dans le schéma sont des noms historiques. Elles contiennent l'identifiant utilisateur Supabase (auth.users.id, claim sub) sous forme texte. Aucun renommage n'est autorisé avant une migration rétrocompatible couvrant contraintes, index, fonctions, politiques RLS et clients.
- **Secrets** : le Client ID/Secret Google est configuré dans Supabase Auth. La clé Supabase publishable/anon peut être publique ; service_role reste exclusivement serveur. Aucun secret OAuth confidentiel dans le bundle, l'APK ou l'EXE.
- **Bootstrap** : la création initiale de l'organisation/Owner est déclenchée uniquement par un access token Supabase validé et exécutée transactionnellement côté serveur. Les fonctions SQL doivent limiter strictement les droits d'exécution et vérifier l'identité appelante.
- **Conséquence** : supprimer progressivement toutes les références de configuration Firebase des types, interfaces, variables d'environnement, procédures et documentation. Ne pas supprimer les colonnes historiques sans migration de compatibilité.
