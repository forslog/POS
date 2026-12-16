# Pipeline CI/CD et GitHub Releases

## Workflows

- `.github/workflows/ci.yml` : typecheck, tests métier et build Web, tests Rust Windows et compilation Android debug. Le job Android compile un APK debug et vérifie sa signature ; aucun émulateur n'est lancé.
- `.github/workflows/pages.yml` : déploiement PWA sur GitHub Pages.
- `.github/workflows/release.yml` : build Web/PWA, binaire Windows Rust/egui, ZIP portable, APK Android Capacitor signé et publication GitHub Release.

## Artefacts réellement produits

1. `pos-web-<version>.zip` et `.tar.gz`.
2. `POS-<version>.exe` : application Windows Rust/egui native, sans WebView.
3. `POS-<version>-portable.zip` : exécutable + LISEZ-MOI.txt, sans installateur.
4. `pos-<version>.apk` : Capacitor 8 + Google Sign-In natif Capgo, signé avec le keystore de release.
5. `pos-signage-player-<version>-win-x64.zip` : lecteur d'affichage dynamique WPF natif .NET 8, autonome (self-contained), compilé sur Windows.
5. `SHA256SUMS.txt` : checksum des binaires.

**Important :** le lecteur signage est livré comme ZIP autonome séparé ; il n'est pas encore intégré à l'installateur POS ni configuré en démarrage automatique. Le ZIP ne constitue pas un installateur POS. Le workflow de release actuel ne produit pas d'installateur Tauri/NSIS. Le backend `src-tauri` est formaté/testé par la CI Windows, mais l'exécutable livré est celui de `apps/desktop-native` (egui). Toute documentation ou communication annonçant un installateur NSIS Tauri doit être corrigée avant de promettre cet artefact.

## Windows portable et signature

Le binaire Windows Rust/egui et son ZIP portable ne sont pas signés Authenticode. SmartScreen peut afficher un avertissement. Le vrai correctif durable reste la signature Authenticode de l'exécutable et de tout installateur futur. Aucun installateur NSIS n'est généré par le workflow actuel.

## APK Android : critères de livraison

Le workflow exige les quatre secrets de signature :
- `ANDROID_KEYSTORE_BASE64`
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`

Il refuse de publier un APK debug en remplacement d'un APK de production. Avant publication, il doit :
- exécuter `assembleRelease` ;
- vérifier le certificat avec `apksigner` ;
- vérifier l'alignement avec `zipalign` ;
- vérifier dans le manifeste le package `<ANDROID_APPLICATION_ID>`, le `versionCode` calculé pour cette exécution et le `versionName` attendu ;
- vérifier la taille maximale ;
- installer et lancer l'APK sur un émulateur Android API 35.

La CI sur `main` construit séparément un APK debug et vérifie son certificat. Aucun émulateur Android n'est lancé dans la CI ni dans la release. Le manifeste actuel impose Android API 24 minimum (Android 7.0). Ce test ne remplace pas la vérification de l'APK signé de release ni la recette sur appareil physique.

Le `versionCode` Android est dérivé de la version sémantique avec une formule unique partagée par debug et release : `major * 1 000 000 + minor * 1 000 + patch` (minor et patch doivent rester inférieurs à 1 000). Exemple : `1.0.11` donne `1 000 011`. Le pipeline échoue si Gradle ne contient pas les déclarations attendues ou si le manifeste final ne porte pas les valeurs attendues. Ne jamais changer le keystore de release sans vérifier la compatibilité de signature avec les APK déjà distribués. Un APK debug est signé avec le certificat debug ; Android refuse une mise à jour par-dessus avec le certificat release différent. Dans ce cas, une désinstallation préalable est nécessaire et peut effacer les données locales de l'application.

## Variables GitHub Actions

Repository variables :
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`
- `VITE_GOOGLE_WEB_CLIENT_ID` (client OAuth Web Google, nécessaire au plugin Android)

Repository secrets :
- `ANDROID_KEYSTORE_BASE64`
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`

Dans Google Cloud Console, créer un client OAuth Android avec le package `<ANDROID_APPLICATION_ID>` et les empreintes SHA-1 des certificats réellement utilisés (debug et release). Ajouter les clients Web et Android autorisés au fournisseur Google de Supabase.

Pour Windows/Tauri, ajouter `pos://auth/callback` à Supabase Authentication → URL Configuration → Redirect URLs et autoriser le callback Supabase du projet.

## Déclencher une release

Le dépôt reste sur la seule branche `main`. Pour publier une version depuis cette branche, mettre à jour le fichier `.release-trigger` avec la version voulue (par exemple `v1.0.11`) et pousser ce commit sur `main`. Ce seul fichier déclenche la compilation ; le workflow crée le tag et la GitHub Release correspondants. Le lancement manuel du workflow reste également pris en charge.

Toute alpha, beta, RC ou stable doit avoir une GitHub Release avec ses binaires et checksums. Le script `scripts/set-release-version.mjs` aligne les métadonnées de l'application sur la version publiée.

## Reproductibilité des dépendances

Le dépôt ne possède actuellement pas de `package-lock.json`. Les workflows utilisent donc `npm install` au lieu de `npm ci`. Ajouter et vérifier un lockfile npm versionné est une tâche de fiabilité/supply-chain encore ouverte ; ne pas générer un lockfile à la main à partir de versions supposées.
