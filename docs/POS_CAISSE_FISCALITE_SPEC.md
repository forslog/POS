# Spécification — Caisse complète, établissement et fiscalité

Date : 16 décembre 2026  
Branche de travail : `main`

## Objectif

La caisse doit être un POS complet, configurable par établissement, utilisable en mode local-first et administrable après la création initiale. Les paramètres commerciaux et fiscaux appartiennent à l'établissement (et, lorsque nécessaire, au magasin), pas à une valeur globale codée en dur.

« Conforme aux normes internationales » signifie ici adopter des formats et contrôles interopérables (codes devise ISO 4217, dates/heures ISO 8601, montants en unités mineures entières, identifiants et journaux traçables, règles d'arrondi explicites, séparation des taxes et des montants). La conformité fiscale légale doit être activée par profil pays/juridiction, versionné et validé selon les textes locaux. Aucun logiciel ne doit afficher une certification fiscale universelle sans homologation réelle.

## 1. Assistant de création d'établissement

La création doit être un parcours guidé avec sauvegarde progressive et validation avant activation de la caisse :

1. **Identité légale** : raison sociale, nom commercial, forme juridique, activité/secteur, pays, langue, fuseau horaire, adresse légale et adresses des sites.
2. **Registre et fiscalité** : identifiants applicables dans le pays (ex. NIF, numéro de registre/RC, TVA, identifiant statistique ou équivalent), régime fiscal, assujettissement/exonération, dates d'effet, justificatifs et statut de vérification. Les champs sont déterminés par le profil juridictionnel, et non imposés uniformément.
3. **Coordonnées et image de marque** : téléphone, e-mail, site, logo, couleurs, nom sur ticket, texte d'en-tête et de pied, mentions légales.
4. **Devise** : devise fonctionnelle principale (code ISO 4217), précision décimale, format local, devise d'affichage et éventuelles devises secondaires. Les taux de change sont datés et sourcés ; le montant comptable est conservé en unités mineures entières.
5. **Taxes** : taxes applicables, taux, inclusif/exclusif, taxes composées si autorisées, exonérations, catégories fiscales, dates d'entrée/sortie en vigueur et règles d'arrondi.
6. **Ventes et documents** : numérotation des tickets/factures/avoirs, préfixes, séquences par établissement ou magasin, mentions obligatoires, politique de remise, retours et annulations.
7. **Paiements** : espèces, carte, virement, paiement mobile et autres moyens activés, devises acceptées, rendu monnaie, acomptes et paiements fractionnés.
8. **Caisse et impression** : imprimante, largeur papier, logo, nombre de copies, ouverture/clôture, fond de caisse, ticket client et ticket cuisine si activé.
9. **Validation** : aperçu des tickets et facture, test d'impression, récapitulatif des paramètres et confirmation par un rôle habilité.

L'établissement peut être enregistré en brouillon sans données fiscales complètes ; la caisse ne doit pas émettre un document présenté comme facture fiscale tant que les champs obligatoires du profil pays ne sont pas validés.

## 2. Édition après création

Une section « Établissement et fiscalité » doit permettre à Owner/Admin autorisé de modifier les informations légales, coordonnées, logo, en-têtes/pieds, devise (selon règles de migration), régime, numéros fiscaux, taxes, magasins, paramètres de ticket et imprimantes.

Chaque changement doit enregistrer auteur, date, valeurs avant/après, motif si sensible et date d'effet. Les changements de fiscalité/devise ne réécrivent jamais les ventes historiques : chaque vente, ligne, paiement, ticket et facture garde un snapshot immuable des informations légales, devise, taux, montant de taxe, règles d'arrondi et libellés utilisés au moment de l'opération. Les séquences de documents ne peuvent être ni réutilisées ni rétroactivement renumérotées. Les corrections se font par avoir/annulation documentée, selon le profil pays.

## 3. Moteur fiscal et devise

- Héritage de taux : établissement → catégorie → article, avec surcharge explicite et valeur 0 % distincte de l'absence de valeur.
- Plusieurs taxes par article lorsque la juridiction le permet ; type, assiette, taux, ordre, inclusif/exclusif, exemption et période de validité.
- Calcul au niveau ligne, répartition déterministe des remises, calcul de taxe après remise, règles d'arrondi configurables et total réconciliable.
- Conservation séparée des montants HT, taxes par type, TTC, remises, paiements et monnaie rendue.
- Prix et montants calculés en entiers d'unités mineures ; aucun flottant binaire comme autorité comptable.
- Devises secondaires avec taux de change horodaté, source et montant de règlement ; pas de conversion silencieuse.
- Tests de frontières : 0 %, taux multiples, prix TTC/HT, remises, quantités fractionnaires, arrondis, remboursements partiels, multi-devise et changement de taux à date d'effet.

## 4. Fonctions de caisse attendues

- Recherche rapide par code-barres, SKU, nom et raccourcis ; scan clavier et matériel.
- Panier multi-lignes, variantes, unités, quantités fractionnaires contrôlées, notes et prix autorisés.
- Prix, promotions, remises ligne/panier, plafonds par rôle et motif/audit.
- Contrôle stock et réservation selon mode en ligne/hors ligne, prévention des doubles ventes et idempotence.
- Clients, comptes/encours si autorisés, fidélité et données de facture.
- Paiements multiples, paiement partiel, acompte, rendu monnaie, échec/reprise et rapprochement.
- Tickets provisoires hors ligne clairement distincts des documents fiscaux officiels ; attribution serveur d'un numéro officiel lorsque requis.
- Retours, remboursements, échanges, avoirs, annulations contrôlées et lien à la vente d'origine.
- Sessions de caisse : ouverture, fond, mouvements entrée/sortie, clôture, comptage, écarts, rapport Z et réouverture autorisée.
- Historique consultable, réimpression marquée comme duplicata, export comptable et rapports ventes/taxes/paiements.
- Rôles et permissions par organisation/magasin ; opérations sensibles autorisées et auditées côté serveur.
- Mode hors ligne avec file durable, clés d'idempotence, reprise, résolution explicite des conflits et conservation des données.
- Accessibilité clavier, localisation français/anglais/arabe, RTL, formats régionaux et fonctionnement sur les périphériques configurés.

## 5. Documents et audit

Ticket de vente, facture, facture simplifiée, avoir, reçu de paiement, rapport X/Z et export doivent être générés à partir des snapshots de l'opération. Le rendu du ticket comporte les éléments de marque configurés et les mentions fiscales exigées par la juridiction active. Les documents électroniques/signatures, QR fiscaux, transmission à une plateforme publique, archivage légal et certification ne sont activés que lorsqu'un adaptateur pays correspondant est réellement développé, testé et homologué.

## 6. Architecture et sécurité

- La configuration est tenant-scoped, et magasin-scoped lorsque la loi ou l'activité l'exige.
- Le serveur Rust local devient l'autorité des opérations métier et applique les permissions ; les clients ne modifient pas directement la base métier.
- Les paramètres synchronisés utilisent versions, événements idempotents et conflits explicites.
- Secrets et clés de signature ne sont jamais stockés dans les paramètres publics d'établissement.
- Toute modification de fiscalité, devise, séquence ou identité légale est auditée.
- Les ventes historiques ne changent jamais à la suite d'une édition de profil.

## 7. État constaté dans le dépôt au 16/12/2026

**Déjà présent dans le code :**
- La web app possède un panneau de TVA avec taux global d'organisation, taux par catégorie et surcharge par article ; l'interface indique l'héritage article → catégorie → organisation et sauvegarde via RPC auditée.
- La base possède des colonnes de taux TVA hiérarchiques et une propagation du taux effectif.
- Le RPC de marque d'établissement accepte nom de boutique, slogan, logo, wilaya/commune, adresse, téléphone, e-mail, NIF, RC, notes d'en-tête/pied et option d'affichage du logo sur ticket.
- Le domaine Rust comprend le calcul de TVA incluse et une caisse avec panier, session, paiements, remises et rapport de clôture ; certaines fonctions sont encore partielles et les tests de cohérence continuent.

**Manquant ou non démontré :**
- Un assistant unique de création d'établissement regroupant identité légale, fiscalité, devise et caisse.
- L'édition complète de l'identité légale et des paramètres fiscaux/devise dans le client Windows natif.
- Le profil fiscal juridictionnel, multi-taxes complet, périodes d'effet, devise secondaire et taux de change.
- Snapshots fiscaux/devise complets sur tous les documents et séquences documentaires juridictionnelles.
- Les fonctions de conformité pays (facturation électronique, QR fiscal, signature, transmission, homologation).
- La parité complète entre web et client natif, ainsi que la validation de bout en bout avec imprimantes et tiroir-caisse.
- Les tests d'acceptation par pays et la validation comptable/fiscale locale.

Aucune conformité légale nationale ni certification internationale n'est revendiquée à ce stade. Ce document est une spécification de livraison, pas une attestation de conformité.

## 8. Découpage du chantier

1. Modèle de données versionné : profils juridictionnels, identité légale, devise, taxes, périodes d'effet, paramètres ticket et snapshots.
2. Parcours création/édition web et API sécurisées, puis interface Windows native alignée.
3. Moteur de calcul fiscal multi-taxes et multi-devise avec tests de référence.
4. Documents, séquences, impressions et rapports comptables/fiscaux.
5. Adaptateur fiscal par pays, avec tests officiels et homologation si applicable.
6. Recette complète en ligne/hors ligne, multi-postes et restauration après panne.
