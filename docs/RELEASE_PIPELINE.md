# Pipeline CI/CD et GitHub Releases

## Workflows

- `.github/workflows/ci.yml` : TypeScript, tests métier et build Web sur chaque push/PR.
- `.github/workflows/pages.yml` : PWA GitHub Pages.
- `.github/workflows/release.yml` : Web/PWA, installateur Windows Tauri/Rust, APK Android Capacitor natif et publication GitHub Release.

## Cibles livrées

1. `pos-web-<version>.zip` et `.tar.gz`.
2. `POS_<version>_x64-setup.exe` : Tauri 2 / Rust, bundle NSIS x64. Aucun Electron.
3. `pos-<version>.apk` : Capacitor 8 + Google Sign-In natif Capgo.
4. `SHA256SUMS.txt` : checksum des binaires.

## Variables du dépôt GitHub

Repository variables :
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY` (clé publique Supabase)
- `VITE_GOOGLE_WEB_CLIENT_ID` (client OAuth Web Google, nécessaire au plugin Android)

Repository secrets :
- `ANDROID_KEYSTORE_BASE64`
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`

Le workflow de release exige les quatre secrets du keystore. Il construit un APK `release`, vérifie la signature avec `apksigner`, l'alignement avec `zipalign` et la taille maximale avant publication. Si un secret manque ou si la vérification échoue, la release est bloquée : aucun APK debug n'est publié comme binaire de production.

## Prérequis Google Android

Dans Google Cloud Console, créer un client OAuth Android avec le package `dz.selsebil.pos` et les empreintes SHA-1 de chaque certificat de signature réellement utilisé (debug, keystore release et Play App Signing si applicable). Ajouter le client Web et les clients Android dans la liste des clients autorisés du fournisseur Google dans Supabase.

## Prérequis Google Windows

Ajouter `pos://auth/callback` à Supabase Authentication → URL Configuration → Redirect URLs. Le client OAuth Web doit autoriser le callback Supabase `https://<project-ref>.supabase.co/auth/v1/callback`.

## Déclencher une release

```bash
git tag v1.0.0
git push origin v1.0.0
```

Ou lancer le workflow manuellement avec un tag/version explicite. Toute alpha, beta, RC ou stable doit avoir une GitHub Release avec ses binaires et les checksums.
