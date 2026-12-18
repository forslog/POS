# FORSLOG POS — Windows Desktop (WinUI 3)

Nouveau client Windows natif basé sur WinUI 3, C# et XAML. Il remplace progressivement la couche UI RNW, sans remplacer le Store Server Rust.

## Prérequis

- Windows 10 version 2004 minimum ; Windows 11 24H2 ou plus récent recommandé.
- Pour le développement local : Visual Studio 2026+ et workload Windows App SDK/WinUI 3, .NET 10 SDK et Windows SDK 10.0.26100.0. Ces outils ne sont pas des prérequis prévus pour l'utilisateur final ; l'installateur doit embarquer les runtimes nécessaires.

## Build

Depuis ce dossier :

```powershell
dotnet restore
dotnet build .\ForslogPOS.Desktop.csproj -c Debug -p:Platform=x64
dotnet publish .\ForslogPOS.Desktop.csproj -c Release -r win-x64 --self-contained false
```

Le pipeline GitHub Actions `.github/workflows/winui3.yml` restaure et compile Debug/Release x64 sur Windows. Le build CI ne remplace pas un test d'installation sur Windows propre.

## État actuel

- [x] Projet WinUI 3 non empaqueté initialisé.
- [x] Shell de navigation natif avec les modules principaux.
- [x] Client HTTP typé minimal pour vérifier le Store Server.
- [x] Vérification réelle du build Windows via GitHub Actions (Debug + Release x64).
- [x] Contrôle de santé/readiness du Store Server et de PostgreSQL.
- [x] Première configuration du propriétaire, login local, validation de session et changement obligatoire de mot de passe.
- [x] Approbation du terminal, stockage de son token dans Windows Credential Manager et vérification du périmètre magasin (validation CI en cours sur le dernier commit).
- [ ] Sélection de session persistante sécurisée ; actuellement la session utilisateur est conservée uniquement en mémoire.
- [ ] Design system complet et thèmes.
- [ ] Écrans métier et parcours de vente.
- [ ] Périphériques, packaging, mise à jour et signature.

**Important :** le shell et le socle d'identité ne constituent pas encore une caisse utilisable. Il n'effectue aucune vente et ne remplace pas l'application Windows actuellement publiée. La session authentifiée, lorsqu'elle sera intégrée, ne devra pas être persistée en clair ; le pairing du terminal reste obligatoire pour les routes métier.
