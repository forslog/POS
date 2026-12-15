# Guide de démarrage — POS & E-Commerce

Ce guide décrit les parcours disponibles dans l’application. Le tutoriel interactif correspondant est accessible depuis la vitrine publique, l’écran de connexion et les espaces caisse / back-office.

---

## 1. Client e-commerce

1. **Découvrir les boutiques** : ouvrez la page d’accueil des boutiques (`#/`) puis choisissez **Voir la boutique**. Une boutique peut être publiée avec un catalogue vide ; aucun article n’est alors affiché. Pour être accessible par la vitrine publique, elle doit toutefois disposer d’au moins un magasin actif.
2. **Choisir le magasin et parcourir le catalogue** : sur une boutique, sélectionnez le magasin proposé lorsqu’il y en a plusieurs. Recherchez un article, filtrez par catégorie ou disponibilité et triez le catalogue selon les options affichées.
3. **Vérifier la disponibilité** : les fiches produits indiquent si l’article peut être commandé pour le magasin sélectionné. La vitrine publique ne communique pas les quantités exactes de stock ni les volumes de commandes internes. Un article indisponible ne peut pas être ajouté au panier.
4. **Préparer le panier** : ajoutez les articles disponibles, ajustez les quantités et vérifiez le sous-total, les frais de livraison et le total. La livraison dépend de la wilaya/commune et des règles de la zone configurée ; un minimum de commande ou un seuil de livraison gratuite peut s’appliquer.
5. **Se connecter et renseigner la livraison** : la validation nécessite une connexion au compte client via **Mon compte**. Renseignez le nom, le téléphone, la wilaya, la commune et l’adresse complète ; le repère est facultatif.
6. **Confirmer le paiement à la livraison (COD)** : aucun paiement en ligne n’est déclenché dans ce parcours. Le serveur revalide la commande, les produits, le magasin, le stock et la zone de livraison avant de l’enregistrer.
7. **Conserver les informations de confirmation** : après validation, conservez le numéro de commande, le jeton privé de suivi et le code OTP de livraison affichés à l’écran. Le jeton de suivi est présenté à la création ; gardez-le privé. Le code OTP sert à confirmer la remise au livreur.
8. **Consulter le suivi** : utilisez l’espace client pour retrouver l’état de vos commandes et les actions disponibles sur chacune d’elles.

---

## 2. Nouveau membre du personnel

1. Ouvrez **Espace établissement** (`#/staff`) et utilisez le mode de connexion proposé à l’écran.
2. Si votre compte n’est rattaché à aucune organisation, sélectionnez l’organisation souhaitée et envoyez une demande d’accès.
3. Attendez l’approbation d’un Owner ou Admin, qui attribue le rôle adapté.
4. Une fois la demande approuvée, actualisez l’écran ou reconnectez-vous pour accéder à l’espace correspondant à votre rôle.

---

## 3. Caissier / vendeur — Caisse POS

1. Ouvrez une session de caisse avec le fond initial demandé par l’application.
2. Recherchez les produits ou utilisez le lecteur code-barres / la caméra si ces moyens sont disponibles sur votre poste.
3. Gérez le ticket en cours et les éventuels tickets suspendus selon les commandes affichées dans l’interface.
4. Vérifiez les lignes et le total, choisissez le moyen de paiement proposé, puis validez la vente.
5. En fin de service, contrôlez les montants et suivez le parcours de clôture de session proposé par l’application.

---

## 4. Gérant / administrateur — Back-office

1. **Suivre l’activité** : consultez le tableau de bord et les rapports accessibles avec votre rôle.
2. **Gérer le catalogue et le stock** : créez ou modifiez les fiches produits et utilisez les écrans de stock / réception disponibles.
3. **Configurer l’établissement** : gérez les paramètres, la fiscalité et les membres de l’équipe selon les autorisations de votre rôle.
4. **Traiter les commandes web** : consultez les commandes, mettez à jour leur préparation et assignez un livreur lorsque cette action est disponible.
5. **Publier la boutique** : dans **Boutique publique**, vous pouvez publier ou désactiver la vitrine. Une boutique publiée peut afficher un catalogue vide ; les commandes nécessitent toutefois des produits commandables, un magasin et une zone de livraison valides.
6. **Mode de démonstration** : le checkout de démonstration est un réglage distinct, désactivé par défaut. Son activation est réservée aux rôles autorisés et permet uniquement les commandes de démonstration prévues par l’application.

---

## 5. Livreur — Tournée COD

1. Connectez-vous à l’espace Livreur et consultez les commandes qui vous sont assignées.
2. Mettez à jour le statut de livraison au fil de la tournée, selon les transitions proposées.
3. À la remise du colis, demandez le code OTP au client et saisissez-le dans l’application pour confirmer la livraison.
4. En cas d’échec, utilisez l’action disponible pour déclarer le motif et suivre la procédure de retour.

---

## Conseils de sécurité

- Ne partagez jamais votre compte, votre jeton privé de suivi ou les codes de confirmation.
- Vérifiez l’établissement, le magasin, l’adresse et le montant avant de confirmer une opération.
- Les actions et écrans visibles dépendent du rôle attribué à votre compte.
- Si une option décrite ici n’apparaît pas, vérifiez vos droits et la configuration de l’établissement plutôt que de supposer qu’elle est activée.
