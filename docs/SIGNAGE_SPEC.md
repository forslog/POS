# Digital Signage — spécification produit et contrat technique

- Statut : M0–M5 implémentés dans le dépôt ; intégration du player au paquet Store Server en cours de validation ; console Web/PWA/Android, synchronisation cloud et recette matérielle restent ouvertes
- Cible : Windows natif React Native Windows + processus player natif séparé
- Stockage autoritaire : PostgreSQL local via POS Store Server
- Synchronisation cloud : serveur Rust uniquement ; médias dans le stockage objet Supabase
- Nombre d'écrans : tous les moniteurs physiques détectés par Windows, sans plafond produit à deux

## 1. Invariants

1. Le signage est séparé de la vente. Décodage, téléchargements et retries ne bloquent jamais le thread UI caisse.
2. Un moniteur est identifié par son chemin périphérique DISPLAYCONFIG stable, jamais par son index d'énumération seul.
3. Chaque écran possède son affectation, sa playlist, ses options et son état runtime. Playlists partagées ou indépendantes.
4. Les campagnes admissibles sont sélectionnées par priorité, dates, fenêtres locales et ciblage écran avec départage déterministe.
5. Désactiver le signage détruit uniquement les fenêtres appartenant au player POS ; aucune application externe n'est fermée, déplacée ou modifiée.
6. Les médias distants sont téléchargés, vérifiés SHA-256, mis en cache puis lus localement. Pas de streaming URL comme dépendance de lecture.
7. Les médias épinglés et en cache continuent hors ligne. Un média absent/corrompu provoque un fallback et un état observable.
8. Pas de mode exclusif, changement de résolution ou modification de la configuration d'affichage Windows.
9. Le serveur magasin est l'unique autorité des campagnes, playlists, médias et affectations.
10. Une mise à jour invalide ne remplace jamais la dernière configuration valide.

## 2. Multi-écrans

Découverte Windows via DisplayConfig et EnumDisplayMonitors : chemin device stable, nom, rectangle virtuel, résolution, orientation, DPI, principal/secondaire, disponibilité.

- Nombre dynamique : 1, 2, 3 ou davantage, selon matériel, pilotes et sorties exposées par Windows.
- Affectation par device path, écran principal ou écran secondaire disponible.
- Une instance de lecture isolée par écran ; une playlist par écran ou partagée entre plusieurs.
- Plein écran sans bordure, fenêtré ou maximisé ; positionnement dans le rectangle du moniteur sans changer le mode vidéo.
- Portrait/paysage, DPI et changement de résolution gérés.
- Hot-plug HDMI/DP/USB-C : détection, anti-flap, réconciliation et reprise sans redémarrer la caisse.
- Moniteur absent : affectation conservée en état display_missing ; jamais de bascule silencieuse sur l'écran caisse.
- Reconnexion : réattachement uniquement si l'identité correspond.
- Affectation en double : refus ou clonage explicite, jamais deux fenêtres accidentelles.
- Écran principal protégé par défaut ; diffusion sur celui-ci uniquement après activation explicite.
- « Libérer les écrans » ferme les fenêtres signage et restitue le bureau.

Le nombre réel est borné par Windows et le matériel, pas par le modèle métier.

## 3. Médias et cache

Formats initiaux : JPEG, PNG, WebP ; MP4/H.264 uniquement si le codec est décodable via Media Foundation sur le poste. Préflight codec avant publication.

- Import local et stockage objet distant ; MIME réel, extension, taille, durée, résolution, codec et SHA-256 vérifiés.
- Métadonnées, miniature, durée, taille, état cache, synchronisation et provenance.
- Cache adressé par contenu, déduplication SHA-256, écriture temporaire puis renommage atomique.
- Quota configurable et purge LRU des assets non référencés ; jamais de purge des médias actifs ou épinglés offline.
- Préchargement avant activation ; publication refusée si les médias requis ne satisfont pas la politique de disponibilité.
- Chemins générés côté serveur, confinement dans le répertoire autorisé.
- Nettoyage différé des assets orphelins, période de grâce et audit.

## 4. Playlists et rendu

Une playlist définit ordre, répétition, lecture aléatoire, durée image, transition cut/fade, cadrage contain/cover/stretch et état de chaque item.

- Images : durée par item puis fallback playlist.
- Vidéos : Media Foundation, muet par défaut, boucle, gestion fin/erreur/fichier absent.
- Audio désactivé par défaut ; activation explicite par écran et arbitrage de sortie audio.
- Préchargement du prochain item ; horloge monotone pour les durées et transitions.
- Veille/verrouillage Windows selon politique configurable ; aucune modification système implicite.
- Réduction des animations et mode performance ; fallback média local puis écran neutre avec diagnostic.

## 5. Campagnes

Campagne : nom, brouillon/publiée/archivée, priorité, dates, fuseau IANA magasin, fenêtres hebdomadaires, exceptions, ciblage écran, historique de versions.

- Simulation du planning et des chevauchements avant publication.
- Ordre : admissibilité, périmètre écran, priorité décroissante, identifiant stable.
- Pause, activation immédiate, programmation et arrêt à date.
- Publication atomique d'une version validée ; écran absent reste manquant, les autres continuent.
- Arrêt d'urgence avec confirmation et audit.
- Aucun last-write-wins.

## 6. Console d'administration RNW

- Vue d'ensemble : état moniteurs, campagne active, média, prochaine transition, cache, synchronisation et erreurs.
- Écrans : moniteurs détectés, aperçu, nommage, affectation, mode fenêtre, playlist, audio, activation.
- Médiathèque : import, recherche, filtres, miniatures, durée, taille, codec, état local/cloud, suppression protégée.
- Playlists : ordre drag/drop, aperçu, durée, transitions, répétition, shuffle, duplication et test.
- Campagnes : calendrier, priorité, fenêtres, ciblage, simulation, publication et historique.
- Cache/sync : capacité, médias épinglés, erreurs, reprise et nettoyage contrôlé.
- Journal : événement, écran, campagne, média, acteur, cause et résultat.
- Paramètres : activation globale, lancement avec POS, veille, audio, performance, cache, diagnostics.

Les actions longues exposent progression et erreurs ; actions destructives demandent confirmation.

## 7. Runtime et supervision

États écran : unassigned, ready, playing, paused, display_missing, media_missing, decoder_error, stopping, stopped, degraded.

Événements : écran détecté/disparu/reconnecté, affectation, campagne, playlist, média, cache, espace disque, player relancé.

Le superviseur redémarre un player isolé avec backoff ; il ne redémarre jamais la caisse. Le crash d'un décodeur ne doit pas fermer les autres écrans.

## 8. Sécurité et autorisations par rôle

| Rôle | Signage | Autorisation |
|---|---|---|
| Owner | Consultation + administration | `signage.view` + `signage.manage` |
| Admin | Consultation + administration | `signage.view` + `signage.manage` |
| Gérant | Vue d'ensemble en lecture seule | `signage.view` |
| Vendeur / Caissier | Aucun accès | Aucune |
| Livreur | Aucun accès | Aucune |
| Client / Invité | Aucun accès | Aucune |

- Chaque route est contrôlée côté serveur : GET et simulation exigent `signage.view` ; toute écriture, suppression, purge ou libération exige `signage.manage`.
- Les sessions du personnel doivent fournir le poste appairé, l'organisation et le magasin actifs ; le serveur vérifie la permission dans ce périmètre précis.
- Le jeton local `POS_LOCAL_ADMIN_TOKEN` reste une voie d'administration de secours, réservée à l'environnement local de confiance.
- Masquer un bouton n'est jamais une autorisation : le serveur valide chaque commande.
- Chemins média générés côté serveur ; pas de chemins Windows libres.
- Origines et objets de téléchargement autorisés, limites de taille et formats validés.
- Aucune clé service_role dans le client ; secrets cloud uniquement côté serveur.
- Audit des créations, publications, suppressions, affectations et politiques.

## 9. Architecture

- crates/pos-signage : contrats, validation et sélection déterministe.
- apps/store-server : API, PostgreSQL local, audit, snapshots et synchronisation cloud.
- apps/signage-player : processus Windows natif séparé, propriétaire des fenêtres et décodeurs.
- React Native Windows : console d'administration et commandes ; pas de lecture vidéo lourde dans l'arbre React caisse.
- Windows DisplayConfig : découverte et hot-plug.
- Win32 : fenêtres indépendantes borderless.
- Windows Imaging Component / Media Foundation : décodage image/vidéo ; aucune WebView.
- Supabase Storage : distribution des médias vers cache local content-addressed.

## 10. Critères de clôture

1. Recette sur 1, 2, 3 et au moins 4 écrans physiques ou virtuels contrôlés.
2. Trois écrans diffusent simultanément trois playlists différentes.
3. Débranchement/rebranchement sans redémarrage POS et sans fenêtre sur la caisse.
4. Coupure Internet : médias épinglés continuent.
5. Média corrompu/codec absent : fallback visible, aucun crash en boucle.
6. Fuseau horaire, changement de jour, chevauchement et limites de campagne testés.
7. Désactivation : fenêtres POS fermées, applications externes intactes.
8. Crash player : reprise supervisée sans crash caisse.
9. Tests permissions et isolation organisation/magasin.
10. Build Windows, paquet installable, tests et recette interactive documentés.

## 11. État d'implémentation et critères de clôture

- **M0 — Contrat et domaine :** modèles complets (`CampaignStatus`, `CampaignException`, `WindowMode`, `clone_from_display_id`, `pinned`, `max_cache_bytes`, `autostart_with_pos`, `prevent_sleep`, `reduced_motion`, `performance_mode`), validation anti-cycle de clonage, simulation (`simulate_at`), purge protégée des actifs épinglés (`auto_purgeable_media_ids`), quota LRU `MediaCache::enforce_lru_quota` et tests unitaires Rust présents dans `crates/pos-signage`.
- **M1 — Moteur de règles :** sélection campagne/playlist tenant compte de `CampaignStatus::Published`, exceptions calendaires, fenêtres hebdomadaires, priorité décroissante et clonage d'écran ; intégration PostgreSQL complète à exécuter sur runner CI/PostgreSQL cible.
- **M2 — Persistance et API locale :** configuration JSONB PostgreSQL, révision optimiste, audit filtrable (`GET /api/v1/signage/audit?action=...`), simulation (`/api/v1/signage/simulate`), arrêt d'urgence (`/api/v1/signage/release`), télémétrie enrichie (`/api/v1/signage/status`, `/api/v1/signage/player/status`), ingestion d'événements player (`POST /api/v1/signage/player/events`), statistiques cache (`/api/v1/signage/cache/stats`), épinglage (`POST /api/v1/signage/media/{id}/pin`), téléversement HTTP base64 avec extraction codec/dimensions et préflight MP4 `ftyp`/`moov`, et purge du cache respectant les actifs épinglés. La migration `20261216190000_digital_signage_config.sql` doit être appliquée via `--migrate`.
- **M3 — Découverte native :** `DisplayConfig` résout les chemins périphériques stables (`device_path`), le nom convivial, le fabricant/produit EDID, la technologie de sortie (`HDMI`, `DisplayPort`, `eDP`…), l'orientation, la fréquence Hz et le DPI/échelle par moniteur via `shcore.dll`. Le player écoute `SystemEvents.DisplaySettingsChanged` avec anti-rebond (1,5 s) et journalise connexions/déconnexions vers le store-server.
- **M4 — Player natif :** processus WPF .NET 8 séparé avec superviseur isolé (`--supervisor`, backoff exponentiel `2s..30s`, arrêt propre `code 0` via `Ctrl+Shift+F12`), modes fenêtre (`borderless_fullscreen`, `maximized`, `windowed`), garde anti-veille (`SetThreadExecutionState`), préchargement en arrière-plan, quota LRU local, préflight ISO BMFF (`ftyp`/`moov`), quarantaine par SHA et écran neutre de repli (`media_fallback`), ainsi que respect de `reduced_motion` et `performance_mode`.
- **M5 — Console RNW :** interface modulaire en 7 onglets (`Vue d’ensemble`, `Playlists`, `Écrans`, `Médiathèque`, `Campagnes`, `Cache & Hors-ligne`, `Paramètres & Audit`), création et duplication de playlists, éditeur de bandeaux avec interpolation `{heure}`/`{date}`, affectation par chemin stable + validation anti-cycle de clonage, filtres/recherche médiathèque, épinglage hors-ligne, brouillon/publication/archivage + exceptions de campagnes avec saisie tamponnée des dates/priorités, simulateur pré-publication, purge cache et journal filtrable.
- **M6 — Offline et synchronisation :** cache local content-addressed SHA-256 côté serveur et lecteur, snapshots JSON atomiques du dernier état connu, épinglage explicite protégé des purges/évictions et quotas LRU ; synchronisation distante des objets Supabase Storage à raccorder côté `store-server` lorsqu'activée en environnement cloud cible.
- **M7 — Packaging et recette :** ZIP WPF autonome, tâche planifiée logon `--supervisor`, arrêt d'urgence `Ctrl+Shift+F12` et scripts d'installation/désinstallation par utilisateur livrés. Intégration dans l'installateur POS global, signature Authenticode et recette multi-écrans physique (1 à 4 écrans) à exécuter sur poste Windows cible.

### Bloqueurs avant statut production

1. Exécution CI `cargo fmt --check`, `cargo test` (`pos-signage` et `apps/store-server`) et `dotnet publish` (`apps/signage-player`) sur les runners GitHub Actions.
2. Application et vérification de la migration PostgreSQL `20261216190000_digital_signage_config.sql` sur une base propre.
3. Validation physique Windows multi-écrans (1, 2, 3 et 4 écrans), hot-plug HDMI/DP/USB-C et décodage Media Foundation H.264/HEVC sur matériel cible.
4. Signature Authenticode du binaire player et raccordement dans l'installateur POS global.

**Statut actuel :** `SIGNAGE_END_TO_END_IMPLEMENTED / CARGO_AND_MSBUILD_CI_PENDING / HARDWARE_E2E_BLOCKED_EXTERNAL`.

Les suites TypeScript/domaine (`npm test`) et l'analyse syntaxique TSX sont vérifiées localement ; les builds/tests Rust et .NET ainsi que la recette physique Windows multi-écrans restent dépendants des runners CI et du matériel cible.


## 12. Intégration réellement disponible et limites restantes

- La console de gestion est intégrée à l'application React Native for Windows sous l'espace « Affichage ». L'accès UI tient compte de `signage.view` et `signage.manage` dans l'organisation et le magasin sélectionnés ; le Gérant est limité à la supervision en lecture seule.
- Le player natif WPF fonctionne comme processus séparé et lit uniquement le Store Server local sur loopback. Le pipeline de release assemble maintenant le player dans le ZIP Store Server ; son installateur enregistre le démarrage automatique et lance d'abord le Store Server, puis le player. La désinstallation retire les binaires et tâches du player, mais préserve les médias, le cache, l'état et les journaux.
- La PWA Web et l'application Android Capacitor ne contiennent pas encore la console Signage. Elles ne doivent pas appeler `127.0.0.1:8765` depuis un téléphone : cette adresse désigne le téléphone lui-même. Le Store Server refuse volontairement toute écoute LAN HTTP. Le pilotage mobile nécessite d'abord une API LAN TLS authentifiée et appairée, ou un véritable plan de contrôle cloud avec réplication autoritaire côté Store Server.
- Il n'existe pas encore de synchronisation cloud des configurations, campagnes et médias Signage. La configuration est un singleton PostgreSQL local, l'inventaire des écrans est en mémoire et les médias sont stockés localement. Ne pas présenter l'administration distante/mobile comme disponible.
- Les tests unitaires/domaines et les validations CI ne remplacent pas la recette physique : 2+ écrans, hot-plug, codecs Media Foundation, coupure Internet, redémarrage du serveur/player et désinstallation doivent encore être testés sur Windows cible.
