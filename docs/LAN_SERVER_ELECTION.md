# Découverte LAN et choix du serveur POS

Statut : exigences validées ; LAN non activé tant que TLS, identité de poste et pairing ne sont pas disponibles.

## Première installation
- Le poste effectue une découverte POS authentifiée sur le LAN.
- Si aucun serveur n’est détecté, proposer de configurer ce poste comme serveur principal.
- Si un serveur est détecté, afficher nom, identifiant d’installation, endpoint TLS, organisation/magasin et état ; proposer le rattachement client.
- Le client ne rejoint le serveur qu’après confirmation utilisateur et pairing approuvé côté serveur.

## Deux installations autonomes se rencontrent
- Afficher une alerte prioritaire bloquante avant synchronisation ou écriture croisée.
- Présenter les deux installations et indicateurs locaux : organisation/magasin, articles, ventes en attente, sessions de caisse, outbox et sauvegarde.
- L’administrateur choisit le serveur LAN de référence ; les autres ne deviennent clientes qu’après confirmation et résolution sûre des données.
- Aucune fusion, écrasement, changement d’ID ou bascule silencieuse.
- Si les données métier diffèrent, imposer une migration/import explicite, idempotente, sauvegardée et rapportant les conflits. Si la migration n’est pas sûre, conserver les deux magasins isolés.
- Un poste vierge détectant un serveur suit le pairing client, pas l’alerte de conflit entre serveurs.

## Machine d’état
- uninitialized : installation non configurée.
- server_candidate : aucun serveur trouvé, en attente de confirmation.
- server : serveur explicitement élu.
- client_pending_pairing : serveur découvert, pairing en attente.
- client : pairing validé et serveur épinglé.
- server_conflict : plusieurs installations autonomes détectées ; synchronisation inter-postes suspendue.
- migration_required : serveur choisi, données à migrer/réconcilier.
- isolated : découverte non concluante ; fonctionnement local sans conclure à l’absence de serveur.

## Sécurité
- Rust local est l’unique passerelle métier ; aucun accès direct client à PostgreSQL ou Supabase.
- Découverte LAN via mDNS ou UDP broadcast, sans secret ni donnée client.
- Annonce authentifiée/signée : ID d’installation stable, nonce/époque, version protocole, endpoint TLS.
- Pairing par code à usage unique ou approbation serveur ; certificat TLS épinglé, rotation et révocation.
- Protection spoofing, rejeu, serveur usurpé, split-brain ; fencing token persistant, pas de priorité IP.
- Perte serveur : pas d’auto-promotion ; clients en mode dégradé avec outbox durable, promotion manuelle contrôlée.
- Aucun bind LAN HTTP clair. Rester loopback-only jusqu’à livraison TLS, pairing, révocation et tests.
- « Aucun serveur détecté » n’est pas la preuve qu’il n’existe aucun serveur (VLAN, firewall, multicast filtré, isolation Wi-Fi).

## Tests
- Première installation sans serveur ; serveur créé après confirmation.
- Poste vierge détectant un serveur ; client après confirmation/pairing.
- Deux serveurs autonomes : alerte, synchronisation bloquée, choix explicite, aucun écrasement.
- Annonces spoofées/rejouées et plusieurs serveurs : aucune élection silencieuse.
- Réseau segmenté/multicast bloqué : état isolé.
- Coupure, redémarrage, changement IP, révocation client, certificat expiré.
- Deux candidats simultanés : un seul fencing token actif.
- Outbox rejouée une fois ; conflits métier explicitement rapportés.
## Validation simple et permanente des postes clients (décision utilisateur)

Principe : le serveur est toujours l'autorité qui autorise les postes clients, mais l'expérience doit rester simple. Ne pas demander une authentification complexe ni une confirmation à chaque connexion.

### Premier rattachement
1. Le client découvre le serveur et lui envoie une demande de rattachement avec un identifiant d'installation généré localement.
2. Le serveur affiche une demande claire à l'administrateur : « Autoriser ce poste ? », avec un nom de poste modifiable et les informations non sensibles nécessaires à l'identification.
3. L'administrateur accepte ou refuse depuis le serveur. Une méthode de confirmation simple et locale (bouton d'approbation ou code court à usage unique) suffit ; pas de compte cloud, MFA ou procédure utilisateur complexe exigée pour le pairing LAN.
4. Après acceptation, le serveur enregistre le poste comme autorisé et lui remet un justificatif d'appareil opaque, aléatoire et révocable. Le secret n'est affiché qu'une fois et conservé de façon protégée côté client.

### Connexions suivantes
- Le client présente automatiquement son justificatif à chaque connexion ; aucune confirmation ni saisie répétée.
- Le serveur valide le justificatif à chaque requête métier ou via une session courte renouvelée automatiquement. Le serveur peut invalider immédiatement les sessions lors d'une révocation.
- Le serveur vérifie aussi l'état du poste, l'installation/magasin auquel il est rattaché, la version de protocole et les permissions associées. Une adresse IP ou un nom de poste ne sont jamais une preuve d'autorisation.
- Les comptes utilisateurs et leurs rôles restent distincts : le pairing autorise un terminal, il ne confère pas de rôle Owner/Admin/Cashier à la personne qui l'utilise.

### Gestion administrateur
- Liste des postes autorisés : nom, identifiant, date d'approbation, dernière connexion et état.
- Actions simples : renommer, désactiver/réactiver et révoquer.
- Une révocation invalide le justificatif et toutes les sessions du poste ; le client est refusé dès sa prochaine requête et ne peut plus effectuer d'opérations métier.
- Un poste révoqué doit repasser par une nouvelle approbation explicite.

### Limites de sécurité et simplicité
- Pas de MFA obligatoire, pas de connexion cloud requise pour le pairing local, pas de saisie de code à chaque lancement.
- Le justificatif est lié à l'installation et protégé au repos ; il n'est jamais placé dans les annonces de découverte, les logs ou l'URL.
- Transport LAN chiffré (TLS) obligatoire avant ouverture du listener réseau. La simplicité du parcours ne justifie pas HTTP clair ni l'absence de validation côté serveur.
- Les requêtes sans justificatif valide, révoqué ou rattaché à un autre magasin sont refusées côté serveur, même si l'interface client est modifiée.
- Le serveur demeure loopback-only jusqu'à implémentation du transport TLS, de l'approbation et de la révocation.

### Tests d'acceptation supplémentaires
- Poste inconnu : demande en attente, aucune opération métier autorisée avant acceptation.
- Poste accepté : reconnexion automatique après redémarrage, sans saisie ni approbation répétée.
- Jeton invalide, altéré, expiré ou révoqué : refus serveur.
- Révocation pendant une session : session invalidée et requête métier suivante refusée.
- Copie du justificatif sur une autre installation : détection/rejet selon l'identité d'installation et mécanisme de rotation.
- Pairing hors ligne et comptes locaux : fonctionne sans Supabase ni Internet.
- L'approbation d'un poste ne donne jamais des privilèges utilisateur supplémentaires.