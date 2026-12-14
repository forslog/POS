# Activation locale et licences POS — spécification

## Objectif
Une installation POS doit pouvoir être activée sans accès Internet. L'écran d'accueil reste verrouillé tant qu'une licence valide n'a pas été installée, mais l'écran d'activation, l'identité de l'installation et les opérations locales de vérification restent disponibles hors ligne. Cette spécification complète le modèle multi-clients ; elle ne signifie pas que le parcours est déjà livré.

## Parcours d'activation hors ligne
1. Au premier démarrage, le poste crée et conserve son identifiant d'installation stable. Il génère un défi aléatoire à usage unique (nonce), lié à cet identifiant et à la version du protocole.
2. L'écran « Activation de votre POS » affiche un QR code de demande, le numéro d'installation et dix cases de saisie du PIN.
3. L'application mobile Founder, authentifiée comme Founder, scanne le QR code. Elle affiche les caractéristiques de la demande et permet d'attribuer une licence.
4. Founder génère un PIN de 10 chiffres à usage unique et un paquet de licence signé numériquement, lié au défi et à l'installation. Le paquet de réponse est présenté sous forme de QR code.
5. Sur le poste POS, l'opérateur saisit le PIN dans les dix cases puis importe le QR de réponse (scan par caméra du poste ou transfert local sécurisé). Le PIN confirme l'approbation humaine ; le paquet signé apporte la preuve cryptographique vérifiable hors ligne.
6. Le POS vérifie localement la signature, le nonce, l'identifiant d'installation, les quotas, le type de licence et les dates. Il consomme le défi et le PIN, enregistre la licence et ouvre l'application si tout est valide.
7. Le paquet de licence et son statut sont conservés localement. Aucun appel à Supabase n'est nécessaire pour cette vérification initiale.

### Pourquoi deux éléments (PIN + paquet signé)
Dix chiffres ne peuvent pas contenir une licence complète ni une signature numérique robuste. Un PIN seul ne doit donc jamais être traité comme une preuve de licence. La clé privée de signature reste exclusivement dans le service de contrôle Founder ; le logiciel POS embarque uniquement la clé publique de vérification. Le PIN est à usage unique, limité en tentatives et lié au défi de l'installation.

## Types de licence
Chaque licence contient au minimum :
- license_id, customer_account_id et produit ;
- license_term : subscription ou lifetime ;
- deployment_mode : single_post ou multi_post ;
- max_servers, max_terminals, max_organizations et modules activés ;
- issued_at, not_before, expires_at (null pour lifetime), offline_valid_until et politique de grâce ;
- installation_id et/ou server_id lorsque l'activation est liée à un poste ;
- version du format, key_id, nonce consommé et signature.

### Abonnement
La licence d'abonnement a une échéance contractuelle. Elle peut continuer à fonctionner hors ligne jusqu'à offline_valid_until, avec une période de grâce explicite. Une reconnexion est nécessaire pour renouveler le cache signé. À l'expiration, le logiciel ne supprime et ne chiffre jamais les données du client : il applique uniquement les restrictions prévues au contrat et conserve l'accès en lecture/export.

### À vie
La licence à vie n'a pas d'échéance de droit d'utilisation (expires_at = null). Elle reste soumise au périmètre matériel et aux quotas achetés. La maintenance, les mises à jour majeures, le support et les services cloud peuvent rester des contrats séparés et limités dans le temps. « À vie » ne signifie pas mises à jour et cloud illimités.

### Monoposte
Un seul poste hôte/installation est autorisé. La licence lie le droit à l'identité d'installation et au serveur local. Une réinstallation ou un remplacement matériel passe par une procédure Founder de transfert/réinitialisation ; il n'y a pas de clonage libre de la licence.

### Multipostes
Un poste hôte exécute PostgreSQL local et l'API Rust. Les terminaux Windows/Android du LAN se connectent à ce serveur via l'API authentifiée ; ils ne reçoivent pas une copie du secret de licence et ne se connectent jamais directement à PostgreSQL. La licence définit max_terminals, max_servers et, si nécessaire, max_organizations. Le serveur hôte applique le quota aux appareils enrôlés. Une licence multipostes n'autorise pas automatiquement plusieurs serveurs indépendants.

## Règles de sécurité
- Signature asymétrique Ed25519 (ou algorithme versionné équivalent) : clé privée uniquement côté Founder/Control Plane ; clé publique embarquée côté POS.
- Aucun secret de signature, clé service-role ou secret de contrôle n'est inclus dans le Web bundle, APK, EXE ou dépôt public.
- QR de demande : données minimales, nonce cryptographiquement aléatoire, version de protocole et expiration courte. Il ne contient aucun secret.
- PIN : 10 chiffres, aléatoire, usage unique, durée courte, limite stricte d'essais et stockage sous forme dérivée côté émetteur. Ne pas utiliser un PIN déterministe dérivé d'un secret embarqué.
- QR de réponse : paquet de licence signé, encodage versionné et taille limitée. Vérifier la signature avant d'interpréter les champs.
- L'installation refuse les défis déjà consommés, les réponses destinées à une autre installation, les versions inconnues, les quotas incohérents et les licences expirées.
- Les clés publiques sont identifiées par key_id afin de permettre une rotation.
- L'horloge locale peut être reculée : conserver le dernier temps observé de façon protégée, détecter les retours arrière et demander une validation Founder en cas d'anomalie. Une licence d'abonnement totalement déconnectée ne peut pas être révoquée instantanément.
- La révocation d'un poste déconnecté prend effet à sa prochaine synchronisation ou à la fin de sa fenêtre hors ligne. Cette limite est affichée et contractualisée.
- Toute activation, tentative échouée, renouvellement, transfert et révocation est journalisé localement et côté contrôle lorsqu'une connexion existe.
- Les données métier ne sont jamais supprimées à la suite d'une expiration ou révocation de licence.

## Architecture des composants

### POS local (Rust)
- installation_identity : identifiant stable déjà présent.
- license_request : génération du défi et du QR de demande.
- license_verifier : validation Ed25519 et règles de licence hors ligne.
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
unlicensed, activation_pending, active, offline_grace, expired, suspended, revoked, invalid. Les états ne doivent jamais être déduits d'un simple booléen frontend. Le moteur Rust est l'autorité locale pour l'application de la licence.

## Critères d'acceptation
- Première installation sans Internet : écran QR + dix cases visible, sans écran blanc ni blocage sur Supabase.
- Activation réussie par QR/PIN sans réseau sur le poste POS.
- Mauvais PIN, PIN expiré, PIN rejoué, nonce rejoué et paquet altéré refusés.
- Paquet signé pour une autre installation refusé.
- Abonnement, licence à vie, monoposte et multipostes appliquent les bons quotas.
- Un poste monoposte ne peut pas enrôler un deuxième terminal.
- Un serveur multipostes refuse le terminal au-delà du quota.
- Copie du dossier de licence vers une autre installation refusée.
- Recul de l'horloge détecté et traité sans perte de données.
- Renouvellement signé fonctionne après reconnexion ; le fonctionnement local autorisé ne dépend pas d'un appel cloud par vente.
- Les builds Web/PWA, Windows et Android présentent des capacités conformes à leur runtime réel.

## Ordre d'implémentation
1. Définir le format versionné de demande et de licence signée ainsi que les tests cryptographiques.
2. Implémenter le vérificateur Rust et le stockage local avant toute UI.
3. Implémenter l'écran d'activation Windows (QR + dix cases + import du QR signé).
4. Implémenter le Control Plane et l'application Founder pour scanner, attribuer, signer et tracer les licences.
5. Ajouter le registre et les quotas de terminaux LAN multipostes.
6. Ajouter renouvellement, transfert, réinitialisation, révocation différée et rotation des clés.
7. Ajouter les parcours Android compatibles avec l'architecture LAN et certifier chaque plateforme.
8. Exécuter les tests négatifs, les tests sans Internet, les builds et une recette de réinstallation.
