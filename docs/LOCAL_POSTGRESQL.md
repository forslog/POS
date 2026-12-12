# PostgreSQL local — installation et architecture multiposte

## Objectif

Le mode POS local fonctionne avec PostgreSQL, sans SQLite. Il doit fonctionner en monoposte avec le même moteur et le même schéma qu'en multiposte. Le site Web/PWA/e-commerce reste exclusivement connecté à Supabase, y compris lorsque le POS local est activé.

## Topologie

### Poste hôte Windows

- PostgreSQL Server est installé comme service Windows avec un compte de service dédié.
- Le service Rust POS est installé comme service Windows ou processus supervisé par le shell Tauri.
- Le service Rust est le seul composant applicatif autorisé à ouvrir une connexion PostgreSQL.
- Le pare-feu autorise l'API Rust sur le réseau local ; le port PostgreSQL reste lié à localhost et n'est pas ouvert au LAN.
- Le service réalise migrations, health checks, sauvegardes, restauration vérifiée et journalisation.

### Postes clients Windows et Android

- Les clients se connectent à l'adresse LAN du poste hôte via l'API Rust.
- Les clients ne reçoivent ni URL PostgreSQL, ni utilisateur SQL, ni mot de passe SQL.
- Le service authentifie le poste et l'utilisateur, vérifie organisation et permissions, puis exécute les opérations métier transactionnelles.
- Si le poste hôte est indisponible, les clients affichent une indisponibilité explicite ; ils ne basculent pas silencieusement vers une base secondaire.

### Monoposte

Le client Tauri appelle la même API Rust sur loopback. Le serveur PostgreSQL local reste le stockage durable. Aucun second chemin de persistance spécifique au monoposte.

## Séparation Supabase

- Web/PWA/e-commerce : Supabase Auth + PostgreSQL + RLS + Storage + Realtime. Pas d'accès au LAN.
- POS local : PostgreSQL local via le service Rust.
- Une éventuelle réplication POS local → Supabase doit être explicite, transactionnelle, idempotente et auditée.
- La réplication doit définir le système propriétaire de chaque agrégat et les conflits pour commandes, ventes, paiements, stock, clients et catalogue.
- La perte d'Internet ne doit pas empêcher les opérations locales autorisées ; elle suspend uniquement les opérations nécessitant réellement Supabase.

## Exigences PostgreSQL

- Version PostgreSQL supportée et épinglée dans le programme d'installation.
- UTF-8, timezone UTC côté stockage, dates métier explicites et montants DZD en entiers.
- Rôles SQL distincts : propriétaire/migrations et runtime à privilèges minimaux.
- Connexions via pool borné, timeouts, transactions explicites et prepared statements.
- Index sur organization_id, foreign keys, contraintes d'unicité et contraintes métier.
- Sauvegardes automatiques chiffrées, rétention configurée, restauration testée et contrôle d'intégrité.
- Migrations versionnées, checksum, verrouillage d'exécution et stratégie de rollback/forward-fix.
- Monitoring de l'espace disque, connexions, latence, verrous et état du service.

## Sécurité LAN

- Ne jamais exposer PostgreSQL directement aux postes clients ou au Wi-Fi invité.
- API Rust authentifiée avec jetons à durée limitée et révocation des appareils.
- TLS lorsque le LAN n'est pas un réseau administré de confiance.
- Contrôle d'accès côté service à chaque requête ; aucune permission n'est déduite d'un champ transmis par le client.
- Rate limiting, taille maximale des payloads, validation stricte, journal d'audit et protection contre les replays.

## Plan d'implémentation

1. Fixer et intégrer la version PostgreSQL Server Windows, son installation silencieuse et son désinstalleur sans perte de données.
2. Définir le schéma local par migrations SQL versionnées, indépendant du schéma Supabase uniquement si une différence est justifiée et documentée.
3. Implémenter le service Rust : configuration, secrets OS, pool PostgreSQL, migrations, health/readiness, sauvegardes et arrêt propre.
4. Implémenter les API LAN et les transactions des domaines POS avant de connecter les écrans métier.
5. Ajouter découverte/configuration LAN, appairage d'appareils, TLS et gestion des sessions.
6. Implémenter les tests multi-postes de concurrence, panne hôte, redémarrage, sauvegarde/restauration et absence de perte.
7. Concevoir séparément la réplication vers Supabase ; ne jamais synchroniser avant validation des invariants.

## Statut

Décision validée. Le dépôt contient actuellement le shell Tauri/Rust mais pas encore le serveur PostgreSQL local, son provisionnement Windows ni l'API LAN complète. Ne pas présenter le mode POS local multiposte comme opérationnel avant ces livrables et leurs tests.