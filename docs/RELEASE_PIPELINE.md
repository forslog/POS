# Pipeline CI/CD & Publication GitHub Releases

## 1. Workflows configurés
- `.github/workflows/ci.yml` : exécuté à chaque Pull Request et push sur `main`. Vérifie `npm run lint`, les tests domaine (`npx tsx --test src/domain/rules.test.ts`) et le build Web (`npm run build`).
- `.github/workflows/release.yml` : exécuté sur tout tag de version SemVer (`v*.*.*`, ex. `v1.0.0`) ou manuellement via `workflow_dispatch`.

## 2. Artefacts générés et publiés
Chaque exécution de release produit et attache dans **GitHub Releases** :
1. `maison-selsebil-web-<version>.zip` et `.tar.gz` + déploiement automatique sur **GitHub Pages** (`deploy-web-pages`).
2. `maison-selsebil-win-<version>-setup.exe` (installateur Windows x64 construit sur `windows-latest`).
3. `maison-selsebil-<version>.apk` (build Android construit sur `ubuntu-latest` avec Java 17 & Android SDK).
4. `SHA256SUMS.txt` (empreintes d’intégrité pour tous les binaires publiés).

## 3. Secrets GitHub recommandés pour signature en production
Dans **Settings → Secrets and variables → Actions** du dépôt GitHub :
- `ANDROID_KEYSTORE_BASE64` : keystore JKS encodé en base64 (si absent, le pipeline génère un APK debug pour validation).
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`
- `WINDOWS_CSC_LINK` & `WINDOWS_CSC_KEY_PASSWORD` : certificat de signature code Windows (optionnel).

## 4. Déclencher une release versionnée
```bash
git tag v1.0.0
git push origin v1.0.0
```
