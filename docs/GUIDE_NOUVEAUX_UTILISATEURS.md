# Guide de démarrage rapide — Nouveaux utilisateurs

Ce guide accompagne pas à pas chaque nouveau profil arrivant sur la plateforme **POS & E-Commerce**. Le même tutoriel interactif est accessible directement dans l’interface via les boutons **« Tutoriel »** / **« Guide démarrage »** (vitrine publique, écran de connexion et barre d’outils back-office/caisse).

---

## 1. Parcours Client E-Commerce (`#/` et `#/shop/<slug>`)

1. **Parcourir le catalogue publié** : ouvrez `#/` pour voir la liste des boutiques actives, puis cliquez sur **Voir la boutique** (`#/shop/<slug>`). Si l’enseigne dispose de plusieurs magasins, sélectionnez votre point de retrait/expédition.
2. **Lire les indicateurs temps réel sur chaque article** :
   - **Stock dispo** : quantité immédiatement disponible dans le dépôt du magasin choisi. Les produits suivis à `0` passent automatiquement en **Rupture de stock** et ne peuvent pas être commandés.
   - **En cours** : unités déjà engagées dans des commandes web en préparation ou en tournée.
   - **Acheté** : total historique déjà vendu au comptoir et livré en ligne.
3. **Passer commande (paiement à la livraison / COD)** : ajoutez vos articles au panier, connectez-vous via **Mon compte** (`#/account`) par lien e-mail ou Google, puis renseignez nom, téléphone, wilaya, commune et adresse détaillée.
4. **Conserver votre jeton de suivi privé** : après validation, copiez le jeton `trk_...` affiché une seule fois (seule son empreinte SHA-256 est conservée côté serveur).
5. **Suivre ou annuler une commande** : depuis **Mon compte** (`#/account`), consultez l’avancement en direct et annulez si nécessaire tant que la commande est encore au statut initial (`placed`).

---

## 2. Parcours Nouveau Membre du Personnel (`#/staff`)

1. **Se connecter via Google** : cliquez sur **Espace établissement** (`#/staff`) puis **Continuer avec Google**.
2. **Demander à rejoindre une organisation** : si aucun rôle actif n’est encore lié à votre compte, sélectionnez votre organisation dans la liste et envoyez votre demande d’adhésion.
3. **Attendre l’approbation** : un **Owner** ou **Admin** valide votre demande depuis **Back-office → Équipe & Demandes** en vous attribuant un rôle (`admin`, `manager`, `cashier` ou `courier`).
4. **Ouvrir votre espace dédié** : cliquez sur **Rafraîchir** (ou reconnectez-vous) pour charger automatiquement l’interface de votre rôle.

---

## 3. Parcours Caissier / Vendeur (`Caisse POS`)

1. **Ouvrir la session de caisse** : saisissez votre fond de caisse initial (en DZD) et ouvrez la session avant le premier passage client.
2. **Scanner ou rechercher** : laissez le focus dans la zone de scan pour utiliser un lecteur code-barres USB/Bluetooth (`Enter` ou `Tab`) ou la caméra ; un anti-rebond de `120 ms` évite les doubles ajouts accidentels.
3. **Multi-paniers & remises** : suspendez un ticket en cours pour encaisser un autre client, puis reprenez le brouillon sans perte. Les remises respectent le plafond de votre rôle avec aperçu instantané de la TVA multi-taux.
4. **Encaissement & Clôture (Rapport Z)** : encaissez en espèces, carte ou mixte (chaque vente finalisée est immuable), puis terminez ou abandonnez les brouillons ouverts avant de fermer la session avec votre comptage de caisse.

---

## 4. Parcours Gérant / Administrateur (`Back-office`)

1. **Tableau de bord rentabilité & réassort** :
   - Surveillez le **Bénéfice brut estimé (POS + Web)**, la **fréquence de commandes**, les **quantités achetées** et la marge `%` par produit.
   - Dans **Recommandations d’augmentation**, repérez les produits très demandés à forte marge marqués `Urgent`, `Prioritaire` ou `Croissance` et cliquez sur **Réapprovisionner (+X)** pour ouvrir directement **Catalogue & Stock** pré-rempli.
2. **Catalogue & Inventaire physique** : créez vos fiches produits, saisissez les réceptions marchandises et menez vos comptages dans **Inventaire physique** (le dépôt est protégé contre les mouvements concurrents pendant la durée du comptage).
3. **TVA hiérarchique** : définissez le taux global de l’organisation puis des surcharges éventuelles par catégorie ou par produit dans **TVA & Fiscalité** (`NULL` = hériter, `0` = exonéré).
4. **Commandes Web & Boutique publique** : acceptez/préparez les commandes COD, assignez les livreurs dans **Commandes Web**, et activez la vitrine publique dans **Boutique publique** dès qu’au moins un magasin actif, un produit public non démo et une zone de livraison sont prêts.

---

## 5. Parcours Livreur (`Tournée COD`)

1. **Tournée dédiée** : consultez uniquement les commandes web qui vous sont assignées dans votre file active.
2. **Progression livraison** : mettez à jour l’état terrain (**Pris en charge → En transit → En cours de livraison**).
3. **Remise finale & COD** : vérifiez le code **OTP** communiqué par le client lors du paiement espèces à la réception, ou signalez un échec / retour magasin avec motif tracé.
