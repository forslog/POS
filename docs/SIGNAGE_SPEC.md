# Digital Signage — spécification produit et contrat technique

- Statut : M0 contrat fonctionnel et domaine initial ; première tranche M2 API de configuration locale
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

## 8. Sécurité

- Modifications réservées aux rôles Owner/Admin autorisés par le serveur.
- Le serveur valide chaque commande ; masquer un bouton n'est pas une autorisation.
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

- **M0 — Contrat et domaine :** modèles, validation, sélection déterministe des campagnes et tests Rust présents.
- **M1 — Moteur de règles :** sélection campagne/playlist côté Rust et tests unitaires présents ; l'intégration complète de toutes les règles temporelles reste à éprouver sur des fuseaux et changements d'heure réels.
- **M2 — Persistance et API locale :** configuration JSONB PostgreSQL, révision optimiste, audit, routes de lecture/écriture et import média présents. La migration `20261216190000_digital_signage_config.sql` doit encore être appliquée et vérifiée dans l'installation cible ; le serveur ne l'applique pas automatiquement.
- **M3 — Découverte native :** DisplayConfig résout les noms GDI vers les chemins périphériques stables ; le player publie l'inventaire Windows au store-server local, qui l'expose à la console via une route admin protégée. RNW affiche les moniteurs détectés et permet d'affecter une playlist par chemin périphérique stable. Le player évite les doubles affectations et filtre l'inventaire après expiration du heartbeat. Il reste à exposer les détails EDID/DPI/orientation, les états runtime et à réaliser la recette hot-plug.
- **M4 — Player natif :** processus WPF .NET 8 séparé, fenêtres sans bordure par écran, images, MP4 via MediaElement, transitions fade, cache local SHA-256, bannières et journal borné. Le préflight Media Foundation, les codecs garantis, le préchargement, le fallback de décodage et l'isolation des décodeurs restent à faire.
- **M5 — Console RNW :** édition des playlists, ordre, durée, répétition, shuffle, affectations génériques primary/secondary, inventaire des moniteurs Windows et affectation par chemin physique, médiathèque locale et éditeur de bannières présents. Les campagnes/calendrier, la simulation, les états détaillés, la supervision et les diagnostics d'installation restent à développer.
- **M6 — Offline et synchronisation :** cache média local content-addressed avec vérification SHA-256 et snapshots JSON atomiques du dernier état écran/playlist présents ; le player peut redémarrer hors ligne avec le dernier état connu. La synchronisation Supabase Storage/PostgreSQL, le pinning, les quotas LRU, le préchargement transactionnel et les politiques de reprise restent à implémenter.
- **M7 — Packaging et recette :** ZIP WPF autonome, scripts d'installation/désinstallation par utilisateur, tâche planifiée au logon, raccourci d'arrêt global Ctrl+Shift+F12 et journal local ajoutés. Ce paquet n'est pas intégré à l'installateur POS ; aucun binaire n'est signé Authenticode ; la migration et la recette matérielle ne sont pas réalisées.

### Bloqueurs avant statut production

1. Migration PostgreSQL appliquée et vérifiée sur un environnement d'installation propre, sans modifier les données existantes.
2. Inventaire Windows exposé à la console RNW : chemin stable, nom convivial, résolution, orientation, DPI, état connecté/déconnecté.
3. Affectations par écran avec prévention des doublons, protection de l'écran caisse et simulation avant publication.
4. Gestion hot-plug événementielle ou polling robuste avec anti-flap et états runtime observables.
5. Préflight de codec/format/durée, Media Foundation, préchargement, fallback, récupération après crash.
6. Synchronisation Supabase des configurations et objets, cache offline épinglé, quota et nettoyage sûr.
7. Intégration du player au cycle de vie et au packaging POS, avec installation, mise à jour, démarrage et arrêt coordonnés.
8. Signature Authenticode et chaîne de confiance de l'installateur.
9. Tests automatisés supplémentaires, installation sur poste propre et recette avec 1, 2, 3 et au moins 4 écrans physiques ou virtuels contrôlés.
10. Vérification des permissions locales et des rôles Owner/Admin sur toutes les opérations de configuration et de publication.

**Statut actuel :** `NATIVE_PLAYER_AND_LOCAL_PLAYLISTS_IMPLEMENTED / WINDOWS_BUILD_PENDING / NOT_PRODUCTION_READY`.

La compilation d'un ZIP autonome ne prouve ni le bon fonctionnement des codecs sur les postes clients, ni la fiabilité du hot-plug, ni l'intégration avec l'installateur POS. Aucun test matériel n'est revendiqué tant qu'il n'a pas été exécuté et documenté.
