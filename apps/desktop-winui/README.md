# FORSLOG POS — Windows Desktop (WinUI 3)

Nouveau client Windows natif basé sur WinUI 3, C# et XAML. Il remplace progressivement la couche UI RNW, sans remplacer le Store Server Rust.

## Prérequis

- Windows 10 version 2004 minimum ; Windows 11 24H2 ou plus récent recommandé.
- Visual Studio 2026 ou ultérieur avec le workload **Développement d'applications Windows** et les composants WinUI 3.
- .NET 10 SDK.
- Windows App SDK 2.7.2 (restauré via NuGet).
- Windows SDK 10.0.26100.0.

## Build

Depuis ce dossier :

```powershell
dotnet restore
dotnet build .\ForslogPOS.Desktop.csproj -c Debug -p:Platform=x64
dotnet publish .\ForslogPOS.Desktop.csproj -c Release -r win-x64 --self-contained false
```

Le build doit être exécuté sur une machine Windows équipée des workloads et SDK requis. Il n'est pas encore intégré au pipeline CI.

## État actuel

- [x] Projet WinUI 3 non empaqueté initialisé.
- [x] Shell de navigation natif avec les modules principaux.
- [x] Client HTTP typé minimal pour vérifier le Store Server.
- [ ] Vérification réelle du build Windows.
- [ ] Authentification et contexte magasin.
- [ ] Design system complet et thèmes.
- [ ] Écrans métier et parcours de vente.
- [ ] Périphériques, packaging, mise à jour et signature.

**Important :** ce squelette n'est pas encore une caisse utilisable. Il n'effectue aucune vente et ne remplace pas l'application Windows actuellement publiée.
