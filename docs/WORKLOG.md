# Worklog — POS

> Mise à jour : 2026-12-12. Référence de travail : branche `main` uniquement.
> Les statuts ci-dessous distinguent les écrans présents du fonctionnement réellement validé en production.

## État réel des chantiers

### Terminé et vérifié
- [x] Correction de la dépendance esbuild incompatible avec Vite 8.
- [x] Déclaration de `@supabase/supabase-js` dans les dépendances.
- [x] Compatibilité de la clé publique Supabase avec `VITE_SUPABASE_PUBLISHABLE_KEY` et `VITE_SUPABASE_ANON_KEY`.
- [x] Activation du garde d'authentification dans le point d'entrée React.
- [x] CI TypeScript, tests métier et build web validés sur le commit `411f02005eb53b77eafa5783bf595d836bfb6c03`.
- [x] Déploiement GitHub Pages validé sur ce même commit.
- [x] Migration additive `0002_supabase_auth_memberships.sql` : liaison UUID Supabase Auth sans supprimer les identifiants Firebase historiques, lecture RLS des memberships et création atomique de l'organisation Owner.
- [x] AuthGate raccordé directement à Supabase Auth, à la table `organization_members` et à la RPC `bootstrap_organization` ; le parcours ne dépend plus de routes API absentes de GitHub Pages.
- [x] Désactivation fail-closed de `/api/sync/push` : aucun événement n'est acquitté tant qu'une écriture transactionnelle durable n'est pas implémentée.
- [x] Désactivation fail-closed de `PUT /api/integrations/config` : le serveur ne fait plus confiance au champ `actorRole` fourni par le client.

### Présent dans le dépôt, mais non validé comme production
- [ ] Écrans POS, back-office, e-commerce, livraison et rôles : les composants existent, mais plusieurs écrans s'appuient encore sur `src/domain/seed.ts` et des données de démonstration.
- [ ] Schéma PostgreSQL initial : il conserve des hypothèses Firebase historiques ; la migration 0002 amorce la transition, mais les politiques RLS des autres tables doivent encore être auditées et migrées vers `auth.uid()`.
- [ ] API Express : les routes d'intégration et de configuration ne disposent pas encore d'un contrôle d'accès serveur complet. Ne pas exposer ce serveur sur Internet avant correction.
- [ ] Synchronisation Outbox : pas encore de pipeline cloud transactionnel complet (validation JWT, contrôle d'appartenance, payload intégral, idempotence, reprise, conflits et ACK après commit).
- [ ] Stockage local durable SQLite et moteur métier Rust : absents à ce stade.
- [ ] Application Windows : le workflow actuel produit un wrapper Electron ; ce n'est pas la cible native Rust demandée.
- [ ] APK Android : le workflow génère un wrapper Capacitor à la volée ; l'intégration native Google Sign-In et le partage du noyau Rust ne sont pas réalisés.
- [ ] Releases GitHub versionnées : workflow configuré, mais aucune Release publiée à la date de cette mise à jour.
- [ ] Configuration réelle des buckets Storage, politiques d'accès et tables Realtime : à vérifier dans le projet Supabase connecté ; la présence d'une migration locale ne prouve pas le déploiement distant.

## Décisions techniques à respecter
- Branche `main` uniquement ; aucun travail sur branche secondaire.
- React + Vite pour l'interface Web/PWA.
- Rust comme noyau métier et backend local Windows, avec SQLite transactionnel ; ne pas présenter Electron comme application native Rust.
- Supabase Auth (Google), PostgreSQL/RLS, Storage et Realtime comme backend cloud.
- Ne jamais transformer des données de démonstration en données métier, ni acquitter un événement non persisté.
- Toute migration doit être additive et préserver les données existantes ; pas de DROP/DELETE destructif sans plan de migration et sauvegarde vérifiée.
- Une Release GitHub avec binaires versionnés est la livraison ; un artefact Actions seul ne constitue pas une publication.

## Prochaines actions prioritaires
1. Faire passer CI et Pages sur le dernier commit `50fbf15f6cb0daa42d3fb5113e8a6bcc389cf563`.
2. Ajouter des tests SQL/RLS pour le bootstrap Owner, la lecture multi-organisation et les accès croisés interdits ; appliquer la migration sur une base de test avant production.
3. Migrer progressivement les politiques RLS de toutes les tables vers `auth.uid()`, sans supprimer les colonnes historiques.
4. Sécuriser ou retirer les routes Express de configuration : identité vérifiée côté serveur, rôle Owner/Admin lu en base, aucune confiance dans `actorRole` fourni par le client.
5. Concevoir les repositories réels et remplacer les imports `DEMO_*` par des lectures/écritures persistées.
6. Implémenter l'Outbox transactionnelle avec ACK après commit et tests de rejeu/idempotence.
7. Introduire le noyau Rust + SQLite, puis intégrer le client Windows natif et le build Android.
8. Corriger le workflow de release pour produire les vrais binaires cibles et publier automatiquement les assets dans une GitHub Release.

## Derniers commits de cette session
- `034b838c` — migration additive Supabase Auth et bootstrap Owner.
- `5945d1b5` — AuthGate utilisant Supabase RLS et RPC de bootstrap.
- `50fbf15f` — arrêt des faux ACK de synchronisation.
- `f8b4d3e5` — blocage des écritures de configuration non authentifiées.
