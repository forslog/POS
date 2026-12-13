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
