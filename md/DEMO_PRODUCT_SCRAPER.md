# ARCHIVÉ — scraper hors périmètre du POS

Le scraper décrit ci-dessous est obsolète pour le chantier de démonstration. Ne pas lancer ni étendre les sources CAD/Energical/MBB. Les données de test doivent désormais être générées par le bouton Backoffice « Populate » directement dans PostgreSQL, sans dépendance externe. Voir docs/REMAINING_WORK.md et md/AI_CONTINUATION_MASTER_PLAN.md pour le périmètre actuel.

---

# Scraper du catalogue démo — plomberie et sanitaire

## Objectif et sécurité

Le scraper découvre des fiches produits publiques et génère un JSON de prévisualisation. Il n'écrit jamais dans Supabase, ne crée pas de produits automatiquement et ne télécharge/ré-héberge pas les images.

Sources configurées :
- CAD Algérie : `cad`
- Energical : `energical`
- MBB Algérie : `mbb`

Le scraper :
- n'accepte que les domaines HTTPS explicitement autorisés ;
- bloque les redirections vers un autre hôte ;
- exige un `robots.txt` accessible et autorisant le chemin ;
- applique un timeout, une limite de taille, un délai entre les pages et un plafond de 100 fiches ;
- conserve à `null` les références, codes-barres, prix ou images absents ;
- marque les droits de réutilisation comme non vérifiés.

## Exécution locale

Installer les dépendances :

```bash
npm ci
```

Extraire jusqu'à 25 fiches CAD :

```bash
npm run demo:scrape -- --source cad --limit 25 --delay-ms 1000 --out demo-products-cad.json
```

Extraire Energical :

```bash
npm run demo:scrape -- --source energical --limit 25 --delay-ms 1000 --out demo-products-energical.json
```

Extraire MBB :

```bash
npm run demo:scrape -- --source mbb --limit 25 --delay-ms 1000 --out demo-products-mbb.json
```

Valeurs autorisées : `--limit 1..100`, `--delay-ms 500..10000`. Le paramètre `--out` crée un nouveau fichier sans écraser un fichier existant. Choisir un autre nom pour chaque exécution.

Pour afficher l'aide :

```bash
npm run demo:scrape -- --help
```

## Import contrôlé dans POS

1. Vérifier le JSON, les doublons, les références, les caractéristiques, les prix source et les droits d'utilisation.
2. Construire un bundle de staging avec `VITE_ENABLE_DEMO_IMPORT=true`.
3. Se connecter comme Owner/Admin à l'organisation cible.
4. Ouvrir Backoffice → Import produits démo, charger le JSON, vérifier la prévisualisation et sélectionner au maximum 50 fiches par lot.
5. L'import est transactionnel et idempotent. Il crée des produits `is_demo=true`, inactifs, non publics, sans prix de vente, sans suivi de stock et sans mouvement de stock.
6. Ne pas activer ni publier les fiches sans validation commerciale et juridique.

Le build de production par défaut doit garder le module Demo hors du bundle. Le flag d'import doit rester désactivé en production normale.

## Exécution vérifiée et limites réseau — 13/12/2026

- CAD Algérie : 23 fiches découvertes et parsées avec 0 erreur ; 23 importées dans l'organisation Plomberie.
- Energical : 5 fiches parsées et importées dans Plomberie.
- Total importé : 28 produits DEMO-SCRAPE-*, tous is_demo=true, inactifs, non publics, prix/coût à zéro, sans stock ni mouvement. POS reste séparée et inchangée.
- MBB : échec fetch failed / TLS/WAF ; aucune tentative de contournement. Retester uniquement depuis un réseau autorisé après validation de robots.txt.
- Les droits de réutilisation des descriptions/images restent non vérifiés. Les images ne sont pas téléchargées/ré-hébergées.
- L'import reste une action séparée et authentifiée Owner/Admin via RPC transactionnelle idempotente. Le scraper n'écrit jamais dans Supabase.
- Les boutiques peuvent maintenant être publiées sans produit ni zone de livraison ; le checkout demeure bloqué jusqu'à la configuration de ses prérequis.
- Ne jamais activer ou publier les 28 produits démo sans validation commerciale et juridique. La publication des organisations Plomberie et POS reste désactivée.

## Adaptateur MBB — catalogue mono-page

Le site MBB expose actuellement les fiches produits sur sa page d'accueil plutôt que sous des URL individuelles. L'adaptateur lit les blocs contenant une référence fabricant `Ref`, le nom `Name`, les caractéristiques et les images dont l'alt correspond au produit.

Chaque fiche reçoit une identité source distincte `https://www.mbb-dz.com/#product-<REFERENCE>`. Le fragment est un identifiant de fiche construit à partir de la référence fabricant, pas une URL de page produit indépendante. Le panneau d'import et l'Edge Function vérifient que le fragment et `sourceId` correspondent. Le RPC PostgreSQL applique la même validation côté serveur.

Le prix, le code-barres et le stock restent absents s'ils ne sont pas explicitement publiés. Les fiches restent démo, inactives, privées, sans prix commercial ni mouvement de stock.

## Limites réseau observées

Le workflow GitHub Actions peut être bloqué indépendamment du parseur :
- CAD : 23 fiches extraites lors du dernier run de validation.
- Energical : HTTP 403 depuis le runner GitHub sur la page catalogue.
- MBB : échec réseau `fetch failed` depuis le runner GitHub.
Aucun contournement de WAF, TLS, robots.txt ou restriction d'accès n'est tenté. Le parseur MBB est testé avec une fixture représentative, mais son extraction en direct reste à confirmer depuis un réseau autorisé.

Workflow GitHub Actions validé : CAD est borné à 100 fiches, Energical à 100 et MBB à 25, avec un délai minimal de 1000 ms entre requêtes produit. Le job échoue explicitement pour une source inaccessible ; le job CAD conserve son artefact même si les autres sources échouent.
