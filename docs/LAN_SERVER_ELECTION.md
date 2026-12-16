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