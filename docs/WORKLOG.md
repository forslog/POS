# Worklog — POS

> Mise à jour : 2026-12-12. Référence de travail : branche `main` uniquement.
> Les statuts ci-dessous distinguent les écrans présents du fonctionnement réellement validé en production.

## État réel des chantiers

### Terminé et vérifié
- [x] Correction de la dépendance esbuild incompatible avec Vite 8.
- [x] Déclaration de `@supabase/supabase-js` dans les dépendances.
- [x] Compatibilité de la clé publique Supabase avec `VITE_SUPABASE_PUBLISHABLE_KEY` et `VITE_SUPABASE_ANON_KEY`.
- [x] Activation du garde d'authentification dans le point d'entrée React.
- [x] CI TypeScript, tests métier et build web validés jusqu'au commit `50fbf15f6cb0daa42d3fb5113e8a6bcc389cf563`.
- [x] Déploiement GitHub Pages validé jusqu'au commit `50fbf15f6cb0daa42d3fb5113e8a6bcc389cf563`.
- [ ] Validation du dernier lot (types Supabase générés, Edge Function exclue du tsconfig web et routes serveur nettoyées) en cours sur `36947958a56d493a4a0414f47c0128bcf5e4f1d4`.
- [x] Audit de la base Supabase réelle : 62 tables publiques, 198 policies RLS, 5 buckets Storage ; 7 migrations distantes déjà appliquées. Organisations et memberships sont actuellement vides.
- [x] Déploiement de l'Edge Function `bootstrap-organization` avec `verify_jwt=true` ; elle vérifie l'utilisateur Supabase puis appelle le RPC Owner existant avec la clé service-role côté serveur.
- [x] Génération de `src/lib/database.types.ts` directement depuis le schéma Supabase réel et typage du client Supabase.
- [x] AuthGate raccordé à Supabase Auth, memberships `firebase_uid` (UUID Supabase stocké en texte) + `status='active'`, et Edge Function de bootstrap ; le parcours ne dépend plus de routes API absentes de GitHub Pages.
- [x] Désactivation fail-closed de `/api/sync/push` : aucun événement n'est acquitté tant qu'une écriture transactionnelle durable n'est pas implémentée.
- [x] Désactivation fail-closed de `PUT /api/integrations/config` : le serveur ne fait plus confiance au champ `actorRole` fourni par le client.

### Présent dans le dépôt, mais non validé comme production
- [ ] Écrans POS, back-office, e-commerce, livraison et rôles : les composants existent, mais plusieurs écrans s'appuient encore sur `src/domain/seed.ts` et des données de démonstration.
- [ ] Le schéma distant réel conserve `firebase_uid` text comme identifiant `auth.uid()` en représentation texte. L'ancien `0001_initial_schema.sql` a été archivé sous `supabase/legacy/` ; il ne doit pas être appliqué. Les sources des 7 migrations distantes doivent être récupérées avec `supabase db pull`.
- [ ] Audit RLS : 4 tables (`cloud_outbox`, `mutation_receipts`, `schema_versions`, `sync_cursors`) ont RLS sans policy ; confirmer leur usage backend-only. 3 avertissements RLS de performance et 1 cas de policies permissives multiples sont signalés par les advisors.
- [ ] API Express : les routes d'intégration et de configuration ne disposent pas encore d'un contrôle d'accès serveur complet. Ne pas exposer ce serveur sur Internet avant correction.
- [ ] Synchronisation Outbox : pas encore de pipeline cloud transactionnel complet (validation JWT, contrôle d'appartenance, payload intégral, idempotence, reprise, conflits et ACK après commit).
- [ ] Stockage local durable SQLite et moteur métier Rust : absents à ce stade.
- [ ] Application Windows : le workflow actuel produit un wrapper Electron ; ce n'est pas la cible native Rust demandée.
- [ ] APK Android : le workflow génère un wrapper Capacitor à la volée ; l'intégration native Google Sign-In et le partage du noyau Rust ne sont pas réalisés.
- [ ] Releases GitHub versionnées : workflow configuré, mais aucune Release publiée à la date de cette mise à jour.
- [x] Présence des 5 buckets Storage confirmée ; 20 policies `storage.objects` sont définies pour les accès par organisation et rôle. Les tests d'accès négatifs restent à effectuer.

## Décisions techniques à respecter
- Branche `main` uniquement ; aucun travail sur branche secondaire.
- React + Vite pour l'interface Web/PWA.
- Rust comme noyau métier et backend local Windows, avec SQLite transactionnel ; ne pas présenter Electron comme application native Rust.
- Supabase Auth (Google), PostgreSQL/RLS, Storage et Realtime comme backend cloud.
- Ne jamais transformer des données de démonstration en données métier, ni acquitter un événement non persisté.
- Toute migration doit être additive et préserver les données existantes ; pas de DROP/DELETE destructif sans plan de migration et sauvegarde vérifiée.
- Une Release GitHub avec binaires versionnés est la livraison ; un artefact Actions seul ne constitue pas une publication.

## Prochaines actions prioritaires
1. Valider CI et Pages sur le dernier commit `36947958a56d493a4a0414f47c0128bcf5e4f1d4`.
2. Récupérer les 7 migrations distantes dans le dépôt avec `supabase db pull`, puis ajouter des tests SQL/RLS pour le bootstrap Owner, la lecture multi-organisation et les accès croisés interdits.
3. Optimiser les 3 policies RLS signalées et examiner la policy multiple de `devices` sans élargir les accès.
4. Sécuriser ou retirer les routes Express de configuration : identité vérifiée côté serveur, rôle Owner/Admin lu en base, aucune confiance dans `actorRole` fourni par le client.
5. Concevoir les repositories réels et remplacer les imports `DEMO_*` par des lectures/écritures persistées.
6. Implémenter l'Outbox transactionnelle avec ACK après commit et tests de rejeu/idempotence.
7. Introduire le noyau Rust + SQLite, puis intégrer le client Windows natif et le build Android.
8. Corriger le workflow de release pour produire les vrais binaires cibles et publier automatiquement les assets dans une GitHub Release.

## Derniers commits de cette session
- `b60a6b4d` — source Edge Function bootstrap Owner ajoutée au dépôt.
- `f4f1a98e` — AuthGate aligné sur le schéma Supabase réel et l'Edge Function.
- `89d6aa41` — suppression de la migration incompatible avec le schéma distant.
- `ba19ee9f` — types TypeScript générés depuis la base Supabase.
- `ac445efc` — client Supabase typé avec le schéma distant.
- `f1a2eee1` — retrait de la migration obsolète du chemin actif.
- `506c9e9b` — retrait du endpoint SQL historique.
- `5f15d3b1` — documentation de la baseline Supabase distante.
- `7306c9b5` — suppression du code d'écriture d'intégration non sécurisé.
- `36947958` — exclusion des Edge Functions Deno du tsconfig Web.
- `f8b4d3e5` — blocage des écritures de configuration non authentifiées.
