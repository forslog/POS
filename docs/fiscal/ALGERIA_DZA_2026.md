# Profil fiscal — Algérie (DZA)

Version de travail : 2026.12.16
Statut : profil de configuration et de calcul en cours ; validation fiscale finale et conformité/certification du logiciel non acquises.

## Sources de référence
- DGI, TVA (mise à jour 23 février 2026) : https://www.mfdgi.gov.dz/fr/professionnels/services-pro/regime-reel/la-taxe-sur-la-valeur-ajoutee
- DGI, IFU : https://www.mfdgi.gov.dz/fr/professionnels/services-pro/regime-forfaitaire-unique/ifu
- Loi n° 25-17 du 14 décembre 2025, loi de finances 2026, JO n° 88 ; article 58 créant l’article 51 bis du CTCA : https://www.dgb.mf.gov.dz/wp-content/uploads/2026/01/LF-2026.pdf

Les règles annuelles doivent être versionnées et vérifiées dans les textes consolidés et textes d’application avant activation en production.

## Paramètres de base
- Pays DZ ; devise fonctionnelle par défaut DZD ; fuseau Africa/Algiers ; français et arabe avec RTL.
- Raison sociale, nom commercial, forme juridique, activité, adresse légale, wilaya, commune, téléphone et e-mail.
- Identifiants selon statut/activité : NIF, NIS si applicable, RC ou inscription professionnelle/artisanale. Ne pas rendre obligatoires les identifiants non applicables.
- En-tête et pied de ticket éditables ; mentions affichées selon régime et type de document.

## Régime fiscal à sélectionner
1. Régime réel / assujetti TVA.
2. Régime simplifié des professions libérales, avec paramètres à valider selon activité.
3. IFU : la DGI précise que les contribuables IFU ne sont pas concernés par la TVA et facturent TTC.
4. Exonéré, franchise, non assujetti ou régime particulier, avec fondement, dates d’effet et justificatifs.
Ne jamais déduire automatiquement le régime du seul chiffre d’affaires, nom commercial ou secteur. Le logiciel ne tranche pas l’éligibilité juridique.

## TVA — règles de départ
- Taux normal : 19 %.
- Taux réduit : 9 %, uniquement pour les biens, produits, travaux, opérations et services visés par l’article 23 du CTCA.
- Exonération distincte d’une absence de paramétrage : motif, fondement légal, période et référence d’attestation si nécessaire.
- Taux par catégorie/article avec dates d’effet ; ne jamais attribuer 9 % sans classification fiscale explicite.
- Calcul HT/TTC, assiette, remises, fait générateur et arrondis selon la règle applicable ; détail ligne par ligne.
- La DGI indique que la base imposable comprend le prix et frais/droits/taxes concernés, hors TVA elle-même.
- Les champs de facture comprennent notamment identification client, prix hors TVA, taux et montant TVA ; compléter selon texte applicable et type de document.

## Article 51 bis du CTCA — sécurité et conservation
L’article 58 de la loi de finances 2026 crée l’article 51 bis : pour les assujettis TVA concernés qui enregistrent certaines opérations sans facturation dans un logiciel/système de caisse, un engagement de l’éditeur ou un certificat d’un organisme habilité doit attester l’inaltérabilité, la sécurisation, la conservation et l’archivage des données.
- Dossier de conformité éditeur distinct des réglages ordinaires.
- Journal append-only, contrôles d’intégrité, sauvegardes/restaurations vérifiables et piste d’audit.
- Vente, annulation, remboursement, clôture et réimpression traçables ; correction par événement compensatoire, jamais effacement silencieux.
- Export du dossier de preuve et des journaux.
- Ne jamais afficher certifié/homologué/conforme article 51 bis sans engagement/certificat et vérifications réellement obtenus.
- Faire valider l’applicabilité à l’activité et les modalités par un conseil fiscal/juridique algérien.

## Documents, numérotation et snapshots
- Séquences monotones par établissement/type ; aucun numéro réutilisé après annulation.
- Ticket provisoire hors ligne clairement marqué comme provisoire si statut fiscal ou séquence officielle indisponible.
- Snapshot immuable de l’identité légale, régime, devise, taux, exonérations, assiettes, HT/TVA/TTC, arrondi, date/heure et version de profil.
- Changements de NIF, RC, régime et taux à date d’effet ; aucun document antérieur réécrit.
- Avoirs/remboursements liés à la vente d’origine et conservant son traitement fiscal selon les règles applicables.

## Assistant et édition
Étapes : pays/wilaya/commune ; forme juridique/activité ; identité et identifiants ; régime/TVA/date d’effet ; classification des produits ; DZD et paiements ; séquences/mentions ; marque et aperçu FR/AR ; contrôle de complétude et avertissement article 51 bis.
Enregistrement brouillon autorisé. Bloquer l’émission de facture fiscale si les champs obligatoires du statut choisi sont incomplets. Owner/Admin autorisé peut éditer avec audit, motif et date d’effet.

## Tests d’acceptation
- IFU : pas de TVA collectée par défaut ; facture TTC et régime identifié.
- Réel : 19 % normal ; 9 % seulement si admissible ; exonération motivée et datée.
- Changement de régime/taux sans modification des ventes passées.
- Remises et assiettes cohérentes ; mentions documentaires par statut.
- Offline : séquences provisoires distinctes, reprise idempotente, aucune perte de journal.
- Audit, intégrité, sauvegarde et restauration vérifiées.
- Tests logiciels ne valent pas certification officielle.

## Points restant à valider
- Textes CTCA/CIDTA consolidés et textes d’application par activité/statut.
- Mentions obligatoires exhaustives par document et régime.
- Applicabilité et modalités article 51 bis, engagement éditeur/certification, organisme habilité et critères.
- Conservation, archivage, signature et transmission électronique.
- Validation par expert-comptable/conseil fiscal et organisme compétent le cas échéant.