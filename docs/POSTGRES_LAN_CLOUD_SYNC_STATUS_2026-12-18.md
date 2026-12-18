# Audit PostgreSQL, pairing LAN et synchronisation Cloud — 18/12/2026

## Synthèse de statut

| Chantier | État | Preuve / blocage principal |
|---|---|---|
| PostgreSQL local Store Server | Validé sur PostgreSQL 17 | Replay de migrations sur base vierge, rôles migrateur/runtime séparés, readiness et tests Rust/SQL. |
| Historique migrations Supabase Cloud | Non reproductible intégralement | 168 versions distantes, 154 fichiers locaux, 144 correspondances exactes, 10 écarts timestamp/nom et 14 versions distantes sans source locale de même nom. |
| Pairing local | Durci, mais non LAN-ready | Jetons hashés et révocables ; bind loopback uniquement ; TLS/mTLS et découverte authentifiée absents. |
| Synchronisation locale Outbox | Primitives validées | Lease, claim token, idempotence, reçu distant et interdiction de fabriquer un ACK testés. |
| Synchronisation Supabase Cloud | Non implémentée bout-en-bout | Aucun worker Edge Function ni RPC push/pull identifié ; aucun mapping métier, cursor/pull, tombstone ou résolution de conflit complet. |

## 1. Reproductibilité des migrations PostgreSQL

### Store Server local

- Le runner vérifie que `POS_STORE_DATABASE_URL` et `POS_STORE_MIGRATION_DATABASE_URL` ciblent le même hôte, port et base, mais utilisent deux logins distincts.
- Le rôle applicatif `pos_app` est `NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`.
- Le login runtime est non privilégié et reçoit l'appartenance à `pos_app`.
- Le runner refuse les comptes runtime superuser/BYPASSRLS et une configuration où le login migrateur est identique au login runtime.
- La readiness vérifie le registre SQLx : une version inconnue ou une migration attendue manquante bloque `/ready`.
- La CI Store Server a validé le replay complet sur PostgreSQL 17 vierge. La CI RC5 a également passé les tests Rust et le build ; le smoke test de l'installateur confirme la présence du binaire et du dossier migrations après installation.
- Le test SQL `apps/store-server/tests/outbox_claim_leases.sql` passe en transaction rollback-only.

### Supabase Cloud

Inventaire de réconciliation relevé le 18/12/2026 :

- 168 entrées dans l'historique distant.
- 154 fichiers de migration locaux.
- 144 correspondances exactes nom/version.
- 10 écarts de timestamp ou de nom.
- 14 versions distantes sans source locale de même nom ; elles incluent des migrations fondatrices historiques dont les sources ne doivent pas être inventées.
- Aucun `db reset`, `db push`, `migration repair` ou reconstruction artificielle n'a été effectué.
- La migration `20261218120523_web_order_optional_invoice_vat.sql` est appliquée et sa suite SQL rollback-only passe.

**Conclusion :** la chaîne PostgreSQL locale est reproductible ; l'historique Supabase Cloud ne l'est pas encore. Il faut récupérer les sources historiques originales ou documenter leur équivalence objet par objet avant toute opération de réconciliation.

## 2. Sécurité pairing, identités et accès LAN

- La registry locale conserve le hash du jeton, pas le secret en clair, et prend en charge la révocation.
- Les routes d'administration locale sont protégées par `POS_LOCAL_ADMIN_TOKEN` et une comparaison en temps constant.
- Les tests vérifient le rejet des binds non-loopback tant que TLS LAN n'est pas disponible.
- Le Store Server reste lié à `127.0.0.1:8765`.

**Non terminé :**
- Pas de TLS/mTLS entre postes.
- Pas de découverte réseau authentifiée.
- Pas de challenge pairing réseau complet.
- Pas de rotation/récupération durable des identités de terminaux multi-serveurs.
- Pas de recette de coupure/réémission sur un LAN réel.

**Décision de sécurité :** ne pas ouvrir le port 8765 sur le LAN. Ne pas contourner le garde-fou loopback.

## 3. Synchronisation entre postes et Cloud

### Ce qui est validé localement

- Le claim Outbox utilise un lease de 120 secondes et un claim token UUID.
- Un lease expiré est reprenable ; un lease actif ne peut pas être volé.
- Toute transition exige le token courant et un lease valide.
- Les événements `conflict` ne sont pas renvoyés automatiquement.
- L'acquittement persiste le reçu distant et `acked_at`.
- Le test `outbox_claim_leases.sql` passe en rollback-only.
- Le test Rust `outbox_flush_never_fabricates_ack` passe : aucun ACK n'est fabriqué en l'absence de preuve distante.

### Surface Cloud constatée

- Aucun Edge Function de synchronisation push/pull n'a été identifié dans le projet.
- Aucune RPC de synchronisation complète push/pull/cursor n'a été identifiée.
- `cloud_outbox`, `mutation_receipts` et `sync_cursors` sont protégées par RLS et réservées aux accès d'infrastructure.
- `sync_devices` et `sync_conflicts` ne donnent pas aux utilisateurs authentifiés les droits d'écriture nécessaires à un protocole complet.

**Non terminé :**
- Authentification/autorisation durable d'un Store Server auprès du Cloud.
- Mapping des événements locaux vers des transactions métier Supabase.
- Push idempotent avec reçu Cloud.
- Pull Cloud → poste avec cursor.
- Tombstones, déduplication et résolution des conflits métier.
- Reprise LAN/Cloud après coupure et tests multi-postes de bout-en-bout.

**Règle de cohérence :** aucun événement local ne doit être marqué ACK avant réception et persistance d'un reçu Cloud réel. Les primitives Outbox actuelles ne doivent pas être présentées comme une synchronisation Cloud opérationnelle.

## 4. Release physique RC5

- Release publiée : [POS v1.0.22-rc.5](https://github.com/forslog/POS/releases/tag/v1.0.22-rc.5).
- Web/PWA, APK Android signé, MSIX Windows, portable Windows, installateur unifié et Store Server sont publiés avec `SHA256SUMS.txt`.
- Le smoke test Windows automatisé a installé l'application silencieusement, vérifié le binaire POS, le Store Server et ses migrations, puis désinstallé l'application et vérifié le retrait de l'exécutable.
- Les paquets Web, Android et portable Windows ne contiennent plus les anciens fichiers de logo Brico.
- Le branding de plateforme est FORSLOG. Brico Yaïci est forcé sur le logo du fondateur ; les autres organisations conservent leur logo personnalisé.

**RC5 est une candidate de recette physique, pas une release commerciale.** L'installation mono-machine et les interfaces sont testables. La réplication Cloud et le pairing LAN restent bloquants pour le multi-poste de production.
