# Activation locale et licences POS — spécification

## Objectif
Une installation POS doit pouvoir démarrer et être testée sans accès Internet ni licence commerciale. À la première ouverture, l'écran propose deux parcours visibles : activation par QR code + PIN, ou « Commencer à tester » en mode Démo. Le mode Démo autorise l'utilisation locale de test ainsi que l'import et l'export des données. Cette spécification complète le modèle multi-clients ; elle ne signifie pas que le parcours est déjà livré.

## Principe produit prioritaire : local-first, licence obligatoire, Google facultatif

Le POS Caisse est d'abord un logiciel local autonome. **Une licence valide est nécessaire pour l'exploitation sous licence ; elle n'est pas nécessaire pour commencer un essai en mode Démo.** En Démo, les fonctions locales de test et l'import/export de données sont accessibles sans connexion cloud. Une connexion Google/Supabase n'est jamais exigée pour démarrer ou utiliser les fonctions locales.

### Parcours au premier démarrage — essai de démonstration de 15 jours
1. Au premier lancement effectif d'une nouvelle installation, le moteur local crée et persiste une date de début d'essai et une identité d'installation. L'écran initial présente « Activer par QR code + PIN » et « Commencer à tester ». Le logiciel ne dépend pas d'Internet pour démarrer ce compteur.
2. En l'absence de licence commerciale, le bouton « Commencer à tester » ouvre le **mode Démo pendant 15 jours calendaires**. Le mode Démo est utilisable localement et hors ligne ; l'interface affiche clairement le temps restant et propose en permanence « Activer par QR code ». Le mode Démo autorise les opérations locales nécessaires à l'essai et l'import/export des données.
3. L'essai est lié à l'installation/appareil et protégé contre la réinitialisation triviale (suppression des fichiers, réinstallation, recul de l'horloge ou copie du dossier). Le temps fiable maximal observé est conservé de façon protégée ; les limites de protection TPM/stockage sécurisé sont explicites. Une réinstallation ne doit pas accorder automatiquement un nouvel essai.
4. À l'expiration des 15 jours, le logiciel passe en état `demo_expired` et bloque les opérations métier de démonstration. L'écran permet toujours l'activation et conserve un **espace de récupération des données** autorisant l'export des données locales ainsi que l'import d'une sauvegarde/données à restaurer. L'import/export de récupération ne doit jamais être bloqué par l'expiration de la Démo. Les données restent conservées localement sans suppression ni chiffrement automatique. La reprise des opérations métier normales nécessite une licence valide.
5. À tout moment pendant l'essai, et après son expiration, l'utilisateur peut activer le logiciel par le parcours QR + PIN émis par l'application Android du rôle Owner (voir ci-dessous).
6. Après activation valide, le mode Démo est remplacé par la licence attribuée et la caisse fonctionne localement, même sans Internet, selon les droits et la fenêtre offline de cette licence.
7. Si une licence valide est déjà présente, POS ouvre directement la caisse en mode local sans repasser en Démo et sans attendre réseau.

### Modèle de compte, organisation et boutiques

- Un acheteur possède un seul compte commercial et une seule organisation métier.
- L'Owner est créé par le Founder au provisioning du compte acheteur ; il n'est pas un rôle Founder et ne peut pas créer une deuxième organisation.
- L'Owner crée plusieurs boutiques sous l'organisation unique, puis les caisses POS et les membres.
- Chaque caisse est rattachée à une boutique ; chaque serveur local est rattaché à une boutique et peut desservir plusieurs caisses de cette boutique.
- Online/Offline est un état de connectivité, pas un type de boutique : une boutique et son serveur local restent utilisables sans Internet, avec synchronisation différée.

### Navigation par rôle et entrée « Espace établissement »

- Le bouton « Espace établissement » ne doit jamais apparaître dans l'en-tête global, la navigation persistante ou les pages métier. Il est présenté uniquement dans la page/panneau « Mon compte », après authentification.
- Après authentification, le système résout le rôle et l'organisation actifs côté serveur, puis ouvre l'interface autorisée correspondant à ce rôle. Le changement de rôle ou d'organisation ne doit jamais être pilotable par une simple valeur frontend ; les droits sont revalidés par les policies/RPC/API.
- **Owner** : propriétaire du compte acheteur, lié à une organisation unique ; contrôle les boutiques, les membres, les licences déléguées et les paramètres autorisés. Le site e-commerce est disponible dans un onglet distinct.
- **Admin général** : accès à l'application de gestion générale selon ses permissions de plateforme ; site e-commerce dans un onglet distinct. Ce rôle global doit être distingué du rôle Admin d'une organisation.
- **Admin Organisation** : accès à la gestion de son organisation selon les permissions Admin organisation ; site e-commerce dans un onglet distinct.
- **Caissier** : accès à l'application Caisse POS uniquement ; aucun accès aux outils de gestion non autorisés.
- **Livreur** : accès à l'application Livraison, avec les fonctions de suivi et de réception/prise en charge qui lui sont attribuées ; aucun accès au backoffice ni à la caisse.
- **Visiteur e-commerce** : accès au site e-commerce public uniquement ; aucune interface d'établissement ni outil staff. L'authentification client éventuelle ne lui confère pas de rôle staff.
- Les onglets/espaces non autorisés sont absents de l'interface et également refusés côté serveur. L'URL directe, un état React modifié ou une requête manuelle ne doit pas contourner l'autorisation.
- Le rôle technique actuel `admin` ne suffit pas à lui seul à représenter les deux niveaux « Admin général » et « Admin Organisation » : l'audit doit identifier les claims/rôles réels existants et ajouter une distinction explicite sans élargir les privilèges par défaut.
- Pour Owner, Admin général et Admin Organisation : onglet de gestion autorisé + onglet « Site e-commerce ». Pour Caissier et Livreur : interface métier dédiée uniquement. Pour Visiteur : site e-commerce uniquement.

## Détection d'Internet et onglet Google
- La détection réseau est asynchrone et ne bloque jamais le démarrage ni les fonctions locales.
- Lorsqu'une connexion Internet est disponible, l'interface fait apparaître un onglet ou une entrée distincte « Compte Google / Services en ligne » permettant à l'utilisateur de lancer volontairement Google Sign-In.
- Cet onglet est masqué ou indiqué indisponible lorsqu'Internet n'est pas détecté ; sa disparition ne doit jamais fermer la caisse ni invalider la licence.
- Google Sign-In sert uniquement aux fonctions en ligne explicitement prévues (compte cloud, synchronisation/backup ou services distants selon droits). Il ne crée pas, ne renouvelle pas et ne remplace pas la licence locale.
- L'utilisateur peut ignorer ou fermer le parcours Google et continuer à utiliser POS localement. L'annulation, l'échec OAuth, l'absence de navigateur ou une panne Supabase ne doivent pas laisser un spinner permanent ni bloquer la caisse.
- La reconnexion permet de synchroniser les données et, si le contrat le prévoit, de récupérer un renouvellement de licence signé ; le moteur local continue d'appliquer le cache de licence et sa fenêtre offline.
- Les états réseau (offline / online / synchronisation) sont distincts des états de licence (unlicensed / active / offline_grace / expired / suspended / revoked / invalid) et de l'état du compte Google (signed_out / signing_in / signed_in / error).

### Règle d'architecture non négociable
Le démarrage et le contrôle de licence sont locaux et prioritaires. Aucun écran, appel réseau, refresh de token, OAuth ou timeout Supabase ne doit être dans le chemin critique d'ouverture de la caisse. La détection d'Internet et l'auth Google sont des services secondaires, lancés après que l'interface locale est opérationnelle.

## Parcours d'activation hors ligne
1. Au premier démarrage, le poste crée un identifiant d'installation et une paire de clés d'appareil. La clé privée doit être non exportable et générée dans le TPM 2.0 (Windows) ou un stockage matériel sécurisé équivalent lorsqu'il est disponible. Le POS génère un défi aléatoire à usage unique (nonce), lié à l'identifiant, à l'empreinte de la clé publique d'appareil et à la version du protocole. Le QR de demande est donc propre à cette installation physique.
2. L'écran « Activation de votre POS » affiche un QR code de demande, le numéro d'installation et dix cases de saisie du PIN.
3. L'application Android POS, avec une session du rôle **Owner** (propriétaire de l'organisation), expose une fonction « Générateur de licences / Activer un POS ». Cette fonction est réservée au rôle Owner et doit contrôler l'autorisation côté serveur, pas uniquement masquer un bouton.
4. Le Owner scanne le QR de demande du poste POS. L'application affiche l'identifiant d'installation, l'empreinte de l'appareil, le client et les caractéristiques/quota demandés ; le Owner choisit ou attribue la licence autorisée.
5. Le générateur admin de l'application Android produit un PIN de 10 chiffres à usage unique et un paquet de licence signé numériquement, lié au défi, à l'identifiant d'installation et à l'empreinte de la clé publique matérielle. Il affiche le PIN et le QR de réponse à présenter au poste POS. La clé privée de signature reste dans le service backend/KMS ; elle n'est jamais embarquée dans l'APK.
6. Sur le poste POS, l'opérateur saisit le PIN dans les dix cases puis importe le QR de réponse (scan par caméra du poste ou transfert local sécurisé). Le PIN confirme l'approbation humaine ; le paquet signé apporte la preuve cryptographique vérifiable hors ligne.
6. Le POS vérifie localement la signature, le nonce, l'identifiant d'installation, l'empreinte de la clé matérielle, les quotas, le type de licence et les dates. Il exige également une preuve de possession de la clé privée d'appareil via le TPM/stockage matériel. Il consomme le défi et le PIN, enregistre la licence et ouvre l'application si tout est valide.
7. Le paquet de licence et son statut sont conservés localement. Aucun appel à Supabase n'est nécessaire pour cette vérification initiale.

### Générateur admin dans l'application Android Owner\n- Entrée de menu visible uniquement pour le rôle Owner : « Licences » / « Générer une activation POS ». Les rôles Admin, manager et vendeur n'y accèdent pas, sauf délégation future spécifiée explicitement.\n- Le générateur permet de scanner/importer une demande, sélectionner le client et la licence, vérifier les quotas disponibles, confirmer l'attribution, puis afficher le PIN et le QR signé.\n- Chaque émission est auditée (acteur Owner, organisation, installation cible, licence, date, nonce, résultat) et les PIN sont à usage unique, expirables et soumis à une limite d'essais. Une réémission invalide l'ancien défi/PIN.\n- L'émission nécessite une connexion de l'application Owner au service de contrôle ; l'activation du poste POS reste hors ligne après transfert du QR/PIN. Aucun secret de signature n'est stocké dans l'application Android.\n\n### Association d'un serveur local à l'organisation par QR Code — cible fonctionnelle

1. Le serveur POS Offline affiche un QR Code de demande temporaire contenant uniquement un identifiant d'installation, un identifiant de serveur, l'empreinte de sa clé publique et un défi à usage unique.
2. L'Owner authentifié scanne le QR Code depuis son application POS.
3. Le service de contrôle vérifie le rôle `account_owner`, l'organisation unique, la boutique cible, la licence active et les quotas de serveurs.
4. Le service délivre un paquet d'association signé, limité à ce serveur et à cette boutique. Le QR Code ne contient aucun secret permanent.
5. Le serveur local vérifie la signature hors ligne avec la clé publique embarquée, consomme le défi et enregistre l'identité Owner/compte/organisation/boutique ainsi que les permissions locales minimales.
6. Le serveur peut ensuite authentifier les caisses du LAN et continuer en mode Offline. À la reconnexion, il synchronise les événements idempotents avec le Cloud.
7. La révocation Cloud prend effet lors de la prochaine synchronisation ; un serveur déconnecté applique la date d'expiration et la politique de grâce du dernier paquet signé.

**État de livraison :** le moteur local sait générer un défi et vérifier un paquet de licence Ed25519 lié à l'installation. Les quotas de boutiques et de caisses sont appliqués dans les opérations locales de création. L'association QR serveur↔boutique, l'enregistrement de l'identité Owner dans la session locale, le registre Cloud des serveurs/terminaux et l'autorisation des caisses via l'API LAN ne sont pas encore livrés. L'ancien endpoint de liaison Cloud qui acceptait une simple chaîne `verification_proof` est désormais fermé (`501 cloud_link_verification_not_configured`) : aucune identité Cloud n'est liée sans preuve cryptographique vérifiable hors ligne. Ne pas considérer ce parcours comme opérationnel avant implémentation des routes Rust, de l'émetteur de paquets signé, des migrations de registre serveur et des tests offline/online.

### Pourquoi deux éléments (PIN + paquet signé)
Dix chiffres ne peuvent pas contenir une licence complète ni une signature numérique robuste. Un PIN seul ne doit donc jamais être traité comme une preuve de licence. La clé privée de signature reste exclusivement dans le service de contrôle Founder ; le logiciel POS embarque uniquement la clé publique de vérification. Le PIN est à usage unique, limité en tentatives et lié au défi de l'installation.

## Types de licence
Chaque licence contient au minimum :
- license_id, customer_account_id et produit ;
- license_term : subscription ou lifetime ;
- deployment_mode : single_post ou multi_post ;
- max_stores, max_servers, max_registers, max_terminals et modules activés ; max_organizations est un champ de compatibilité fixé à 1 ;
- issued_at, not_before, expires_at (null pour lifetime), offline_valid_until et politique de grâce ;
- installation_id, server_id et empreinte de la clé publique matérielle de l'appareil lorsque l'activation est liée à un poste ;
- version du format, key_id, nonce consommé et signature.

### Abonnement
La licence d'abonnement a une échéance contractuelle. Elle peut continuer à fonctionner hors ligne jusqu'à offline_valid_until, avec une période de grâce explicite. Une reconnexion est nécessaire pour renouveler le cache signé. À l'expiration, le logiciel ne supprime ni ne chiffre automatiquement les données du client. En état `demo_expired`, les opérations métier sont bloquées mais l'import/export de récupération reste accessible afin que le client puisse récupérer ou restaurer ses données. L'exploitation normale reprend après activation d'une licence valide.

### À vie
La licence à vie n'a pas d'échéance de droit d'utilisation (expires_at = null). Elle reste soumise au périmètre matériel et aux quotas achetés. La maintenance, les mises à jour majeures, le support et les services cloud peuvent rester des contrats séparés et limités dans le temps. « À vie » ne signifie pas mises à jour et cloud illimités.

### Monoposte
Un seul poste physique hôte/installation est autorisé. La licence est liée à l'identifiant d'installation ET à une clé privée non exportable créée dans le TPM/élément sécurisé de ce poste. Le POS doit prouver la possession de cette clé lors de l'activation et lors des contrôles locaux sensibles. Copier le dossier, l'image disque, le QR, le PIN ou la base locale vers un autre poste ne suffit donc pas à activer ce clone : la clé matérielle correspondante lui manque. Une réinstallation sur le même matériel peut conserver la clé selon la politique de récupération ; un remplacement matériel passe par une procédure Founder de transfert/révocation de l'ancien poste.

### Multipostes
Un poste hôte exécute PostgreSQL local et l'API Rust. Les terminaux Windows/Android du LAN se connectent à ce serveur via l'API authentifiée ; ils ne reçoivent pas une copie du secret de licence et ne se connectent jamais directement à PostgreSQL. La licence définit max_stores, max_servers, max_registers et max_terminals ; chaque compte conserve une seule organisation. Le serveur local applique hors ligne les quotas signés de boutiques et de caisses. Les quotas multi-serveurs et terminaux doivent encore être appliqués par le registre Cloud d'appairage ; ils ne sont pas considérés comme actifs tant que ce registre et le pairing QR ne sont pas livrés. Plusieurs serveurs locaux sont prévus, chacun associé à une boutique. Un serveur local connecté au Cloud doit continuer d'assurer le service LAN si Internet tombe.

## Règles de sécurité
- Signature asymétrique Ed25519 (ou algorithme versionné équivalent) : clé privée uniquement côté Founder/Control Plane ; clé publique embarquée côté POS.
- Aucun secret de signature, clé service-role ou secret de contrôle n'est inclus dans le Web bundle, APK, EXE ou dépôt public.
- QR de demande : données minimales, nonce cryptographiquement aléatoire, empreinte de clé publique matérielle, version de protocole et expiration courte. Il ne contient aucun secret et ne vaut jamais licence.
- Anti-clonage : la clé privée de l'appareil est créée non exportable dans le TPM 2.0 ou un élément sécurisé équivalent ; le paquet signé Founder lie le droit à son empreinte. Le POS vérifie la possession de cette clé, pas seulement un UUID ou un identifiant de disque facilement copiable.
- Vérifier l'attestation matérielle lorsque la plateforme la prend en charge. Si aucun TPM/élément sécurisé fiable n'est disponible, refuser le niveau de protection « monoposte anti-clonage renforcé » ou afficher explicitement un niveau de sécurité réduit et exiger une validation Founder. Ne pas prétendre qu'un identifiant logiciel seul empêche le clonage.
- PIN : 10 chiffres, aléatoire, usage unique, durée courte, limite stricte d'essais et stockage sous forme dérivée côté émetteur. Ne pas utiliser un PIN déterministe dérivé d'un secret embarqué.
- QR de réponse : paquet de licence signé, encodage versionné et taille limitée. Vérifier la signature avant d'interpréter les champs.
- L'installation refuse les défis déjà consommés, les réponses destinées à une autre installation ou clé matérielle, les versions inconnues, les quotas incohérents et les licences expirées.
- Durcir le binaire : signature Authenticode des exécutables et mises à jour, contrôle d'intégrité des composants, builds reproductibles lorsque possible, symboles de débogage non distribués, réduction des informations de diagnostic en production et secrets absents du client. L'obfuscation peut ralentir l'analyse mais n'est pas une barrière cryptographique.
- Les clés publiques sont identifiées par key_id afin de permettre une rotation.
- L'horloge locale peut être reculée : conserver le dernier temps observé de façon protégée, détecter les retours arrière et demander une validation Founder en cas d'anomalie. Une licence d'abonnement totalement déconnectée ne peut pas être révoquée instantanément.
- La révocation d'un poste déconnecté prend effet à sa prochaine synchronisation ou à la fin de sa fenêtre hors ligne. Cette limite est affichée et contractualisée.
- Toute activation, tentative échouée, renouvellement, transfert et révocation est journalisé localement et côté contrôle lorsqu'une connexion existe.
- Les données métier ne sont jamais supprimées à la suite d'une expiration ou révocation de licence.

## Architecture des composants

### POS local (Rust)
- installation_identity : identifiant stable déjà présent.
- license_request : génération du défi et du QR de demande.
- license_verifier : validation Ed25519, règles de licence hors ligne et liaison à la clé d'appareil.
- device_key_provider : création et preuve de possession de la clé non exportable TPM/élément sécurisé ; pas de fallback silencieux vers un secret copiable.
- license_store : stockage atomique et protégé de la licence, des défis consommés et du dernier temps fiable.
- device_registry : enrôlement et révocation des terminaux LAN.
- Endpoint local d'activation limité au loopback pendant l'installation ; aucun endpoint d'activation ouvert sans authentification sur le LAN.

### Application Founder / Control Plane
- Vue « Licences » : client/compte, produit, abonnement ou à vie, monoposte ou multipostes, quotas, modules, dates et état.
- Scanner de QR de demande et affichage des informations d'installation.
- Émission du PIN à usage unique et du paquet signé.
- Historique des émissions, renouvellements, transferts, réinitialisations et révocations.
- Clés privées gérées dans un coffre de secrets/KMS ; aucune clé privée dans le frontend Founder.
- Émission en ligne nécessaire côté Founder, mais activation du POS possible hors ligne par échange QR/PIN.

## États de licence
unlicensed, demo_active, demo_expired, activation_pending, active, offline_grace, expired, suspended, revoked, invalid. Les états ne doivent jamais être déduits d'un simple booléen frontend. Le moteur Rust est l'autorité locale pour l'application de la licence.

### Matrice d'accès Démo
- `unlicensed` : l'écran de première ouverture propose l'activation QR/PIN et « Commencer à tester ».
- `demo_active` : fonctions locales de test autorisées ; import et export des données autorisés ; l'interface indique clairement le statut Démo et le temps restant.
- `demo_expired` : opérations métier de test bloquées ; activation et import/export de récupération toujours autorisés ; aucune donnée n'est supprimée.
- `active` / `offline_grace` : fonctions selon les droits et quotas du paquet de licence.
- `suspended` / `revoked` / `invalid` : exploitation bloquée ; export de récupération des données locales maintenu, sous contrôle local, afin d'éviter toute prise d'otage des données.

## Critères d'acceptation
- Première installation sans Internet : écran proposant QR/PIN et bouton « Commencer à tester », sans écran blanc ni blocage sur Supabase.
- Le bouton Démo ouvre les fonctions locales de test sans licence ; import/export des données fonctionnent pendant l'essai.
- Après expiration de la Démo, les opérations métier sont bloquées mais l'import/export de récupération reste accessible.
- Activation réussie par QR/PIN sans réseau sur le poste POS.
- Mauvais PIN, PIN expiré, PIN rejoué, nonce rejoué et paquet altéré refusés.
- Paquet signé pour une autre installation ou empreinte de clé matérielle refusé.
- Copie du dossier, du disque ou de l'image système vers un autre appareil refusée faute de clé matérielle non exportable.
- L'absence de TPM/élément sécurisé n'est jamais présentée comme une protection anti-clonage maximale.
- Abonnement, licence à vie, monoposte et multipostes appliquent les bons quotas.
- Un poste monoposte ne peut pas enrôler un deuxième terminal.
- Un serveur multipostes refuse le terminal au-delà du quota.
- Copie du dossier de licence vers une autre installation refusée.
- Recul de l'horloge détecté et traité sans perte de données.
- Renouvellement signé fonctionne après reconnexion ; le fonctionnement local autorisé ne dépend pas d'un appel cloud par vente.
- Les builds Web/PWA, Windows et Android présentent des capacités conformes à leur runtime réel.

## Ordre d'implémentation
1. Définir le format versionné de demande et de licence signée, la liaison à la clé d'appareil TPM/élément sécurisé et les tests cryptographiques.
2. Implémenter le vérificateur Rust et le stockage local avant toute UI.
3. Implémenter l'écran d'activation Windows (QR + dix cases + import du QR signé).
4. Implémenter le Control Plane et l'application Founder pour scanner, attribuer, signer et tracer les licences.
5. Ajouter le registre et les quotas de terminaux LAN multipostes.
6. Ajouter renouvellement, transfert, réinitialisation, révocation différée et rotation des clés.
7. Ajouter les parcours Android compatibles avec l'architecture LAN et certifier chaque plateforme.
8. Exécuter les tests négatifs, les tests sans Internet, les builds et une recette de réinstallation.

## Exigence confirmée — licence attachée au poste physique — 16/12/2026

- Une licence émise pour une installation est utilisable uniquement sur le poste physique qui a présenté le QR de demande et dont la clé privée d'appareil correspond à l'empreinte inscrite dans le paquet signé.
- Le PIN, le QR de réponse, le dossier d'installation, la base locale, une sauvegarde ou une image disque copiés vers un autre PC ne transfèrent aucun droit. Un autre PC doit être refusé, même s'il est isolé d'Internet et du réseau LAN : l'absence de réseau ne doit jamais désactiver la vérification cryptographique locale.
- Déplacer l'installation vers un autre PC ou remplacer le poste nécessite une procédure explicite de transfert/réémission par Founder. L'ancienne liaison doit être révoquée lorsque le service de contrôle peut l'enregistrer ; une machine hors ligne ne peut pas recevoir instantanément une révocation distante.
- Le poste autorisé doit pouvoir démarrer et exploiter les fonctions permises hors ligne pendant la fenêtre de validité inscrite dans la licence. Il ne doit pas appeler Supabase à chaque démarrage ou vente.
- Pour une licence multipostes, le serveur hôte reste lié à son matériel ; les terminaux LAN supplémentaires ne sont admis que par enrôlement individuel auprès de ce serveur et dans la limite du quota signé. Ils ne peuvent pas réutiliser la licence du serveur comme une licence autonome.
- Critère négatif obligatoire : installer/copier la même licence sur un second PC sans réseau doit échouer avant l'ouverture des fonctions métier ; le test doit aussi échouer après copie complète du disque ou restauration d'une image.
- Cette clarification confirme la règle de monoposte déjà décrite ci-dessus ; elle ne constitue pas une preuve que le contrôle matériel est déjà implémenté dans le binaire Windows distribué.

## Exigence confirmée — Démo multiposte LAN limitée et blocage total à expiration — 16/12/2026

- Pendant les 15 jours de Démo, le serveur local peut accepter des postes POS sur le réseau LAN, dans une limite stricte de **3 postes**. Le serveur Rust doit faire respecter le quota côté API ; le frontend ne constitue pas une barrière.
- À l'expiration de l'essai, l'installation passe à `demo_expired` et **tout le logiciel est verrouillé** : caisse, gestion, opérations métier, accès des clients LAN et import/export depuis l'application. Aucun poste client ne peut continuer à utiliser le serveur en contournant l'état du poste hôte.
- Seul l'écran/parcours d'activation d'une licence reste accessible. Une licence valide rétablit l'accès selon ses propres droits et quotas.
- Les données locales restent conservées intactes ; le verrouillage n'entraîne ni suppression ni chiffrement automatique. Leur accès applicatif reprend après activation valide.
- Le quota de 3 postes est confirmé ; le comptage exact (serveur hôte inclus ou trois terminaux clients en plus du serveur) reste à préciser avant de figer le contrôle de capacité.
- Critères de test : autoriser au plus trois postes selon la règle de comptage validée ; refuser le poste suivant ; à l'expiration, refuser toutes les requêtes métier et LAN, y compris depuis des sessions déjà ouvertes ; conserver uniquement l'activation ; vérifier qu'aucune donnée n'est supprimée.

## Précision finale — quota Démo de trois appareils, serveur inclus — 16/12/2026

- Le quota Démo est fixé à **3 appareils au total, serveur hôte compris** : le serveur compte comme un appareil ; deux postes clients LAN au maximum peuvent donc s'y connecter.
- Le quatrième appareil est refusé. Les appareils doivent être identifiés et enrôlés individuellement ; une simple valeur envoyée par le client ne constitue pas une identité fiable.
- Cette règle remplace toute interprétation antérieure laissant le comptage serveur/clients indéterminé.
- À expiration des 15 jours, toutes les fonctions métier sont bloquées sur le serveur et les terminaux LAN, y compris import/export depuis l'application. Seul le parcours d'activation et les endpoints techniques minimaux de santé restent accessibles. Les données restent stockées intactes.
- Le quota commercial d'une licence active est indépendant du quota fixe de Démo.
- Une première politique Rust pure et testée est ajoutée dans `apps/store-server/src/demo_policy.rs` : durée, fenêtre active/expirée, classes de requêtes et limite de trois appareils. Elle n'est pas encore branchée à une persistance, à un registre matériel ou au middleware HTTP ; elle ne constitue donc pas encore un verrouillage runtime.

## Correction impérative — horloge de Démo indépendante du PC — 16/12/2026

- La durée de 15 jours ne doit jamais être calculée à partir de l'horloge Windows/Android, de `SystemTime`, d'une date envoyée par le client, ni d'un timestamp local modifiable. Recul/avance de l'horloge, changement de fuseau et réglage manuel ne doivent pas prolonger ou raccourcir l'essai.
- La référence temporelle doit être une attestation de temps émise par une autorité de licence (backend) et vérifiée cryptographiquement. Le serveur fixe le début d'essai avec cette heure attestée ; les réponses doivent être signées et liées à l'installation/appareil et protégées contre le rejeu.
- Le moteur doit mémoriser de façon anti-rollback le dernier temps attesté et utiliser une horloge monotone uniquement pour mesurer le temps écoulé pendant une session d'exécution. Il ne doit jamais substituer l'heure murale du PC à l'heure de l'autorité.
- **Limite technique à traiter explicitement :** après extinction complète et redémarrage hors ligne, un PC standard/TPM 2.0 ne fournit pas à lui seul une heure UTC fiable permettant de mesurer le temps passé éteint. Pour garantir exactement 15 jours calendaires sans faire confiance à l'horloge PC, il faut soit obtenir une nouvelle attestation auprès de l'autorité au redémarrage, soit disposer d'une source d'horloge sécurisée avec RTC attestable. Si aucune preuve temporelle fiable n'est disponible, le système doit refuser les opérations métier jusqu'à une nouvelle attestation ; il ne doit pas supposer que l'essai est encore valide.
- L'interface peut afficher un décompte estimé basé sur la dernière attestation et l'horloge monotone de la session, mais cet affichage n'est jamais une preuve d'autorisation.
- Les périodes hors ligne et la Démo locale restent des exigences à concilier : ne pas prétendre garantir le temps calendaire hors ligne après extinction tant qu'une source de temps sécurisée n'a pas été choisie et testée.
- Le module `apps/store-server/src/demo_policy.rs` reçoit désormais explicitement un paramètre `trusted_now` documenté comme temps attesté par l'autorité ; il ne lit pas l'horloge système. Cette fonction reste une politique pure : la vérification de signature, le stockage anti-rollback, l'attestation au redémarrage et l'enforcement HTTP ne sont pas encore implémentés.


## Décision finale — essai de 15 jours d'utilisation effective — 16/12/2026

Cette décision remplace les passages antérieurs qui définissaient l'essai comme une durée de 15 jours calendaires ou exigeaient une attestation de temps au redémarrage.

- La Démo dure **15 jours cumulés pendant lesquels le service POS local fonctionne**. Le temps ne s'écoule pas lorsque le PC est éteint ; l'utilisateur peut donc disposer de plus de 15 jours calendaires.
- Au redémarrage, le compteur reprend à la dernière durée d'utilisation enregistrée. Aucune connexion Internet, attestation horaire distante ou horloge murale Windows n'est nécessaire pour reprendre l'essai.
- Le compteur doit être alimenté par une horloge monotone pendant l'exécution du service local. Les durées cumulées doivent être persistées de manière atomique et protégées contre le rollback, avec liaison à l'identité et à la clé matérielle de l'installation. Une simple date système, un timestamp client ou un fichier librement modifiable ne constitue pas une preuve acceptable.
- La politique pure Rust reçoit désormais une durée cumulée d'exécution (secondes) et non une date de début/heure courante. Les tests couvrent l'expiration exacte à 15 jours d'exécution, la suspension pendant arrêt et la reprise.
- Cette modification ne signifie pas que le compteur persistant anti-rollback ou le verrouillage runtime sont déjà livrés. Il reste à implémenter le service de mesure, la persistance sécurisée, la reprise après arrêt brutal et l'application du verrouillage à toutes les routes et sessions LAN.
- L'arrêt brutal peut faire perdre au plus le temps écoulé depuis le dernier point de sauvegarde. Le composant de persistance devra réduire cette fenêtre par des checkpoints fréquents et ne jamais ajouter de temps à partir de l'horloge système.
