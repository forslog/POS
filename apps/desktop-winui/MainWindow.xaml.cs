using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using ForslogPOS.Desktop.Api;

namespace ForslogPOS.Desktop;

public sealed partial class MainWindow : Window
{
    private readonly StoreApiClient _storeApi = StoreApiClient.CreateLocal();

    public MainWindow()
    {
        InitializeComponent();
        MainNavigation.SelectedItem = MainNavigation.MenuItems[0];
    }

    private async void PageHost_Loaded(object sender, RoutedEventArgs e)
    {
        await RefreshServerStatusAsync();
    }

    private async void RefreshServerStatus_Click(object sender, RoutedEventArgs e)
    {
        await RefreshServerStatusAsync();
    }

    private async Task RefreshServerStatusAsync()
    {
        ServerStatusInfoBar.Severity = InfoBarSeverity.Informational;
        ServerStatusInfoBar.Title = "Serveur local : vérification…";
        ServerStatusInfoBar.Message = "Vérification du serveur Rust et de PostgreSQL.";
        DatabaseStatusText.Text = "Base de données : vérification…";

        try
        {
            var health = await _storeApi.GetHealthAsync();
            if (!string.Equals(health?.Status, "ok", StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException("Le serveur local a retourné un état inattendu.");
            }

            var readiness = await _storeApi.GetReadinessAsync();
            var migrations = readiness?.Migrations;
            var ready = string.Equals(readiness?.Status, "ready", StringComparison.OrdinalIgnoreCase)
                && string.Equals(readiness?.Database, "connected", StringComparison.OrdinalIgnoreCase)
                && migrations?.SchemaReady == true;

            ServerStatusInfoBar.Severity = ready ? InfoBarSeverity.Success : InfoBarSeverity.Warning;
            ServerStatusInfoBar.Title = ready
                ? "Serveur local : opérationnel"
                : "Serveur local : disponible, configuration incomplète";
            ServerStatusInfoBar.Message = ready
                ? $"API Rust connectée · {migrations!.AppliedCount}/{migrations.ExpectedCount} migrations appliquées."
                : "L’API répond, mais PostgreSQL ou les migrations ne sont pas encore prêts.";
            DatabaseStatusText.Text = ready
                ? "PostgreSQL : connecté · Schéma à jour"
                : $"PostgreSQL : {readiness?.Database ?? "état inconnu"} · Schéma prêt : {(migrations?.SchemaReady == true ? "oui" : "non")}";
        }
        catch (Exception)
        {
            ServerStatusInfoBar.Severity = InfoBarSeverity.Error;
            ServerStatusInfoBar.Title = "Serveur local : hors ligne";
            ServerStatusInfoBar.Message = "Impossible de joindre le serveur Rust sur 127.0.0.1:8765.";
            DatabaseStatusText.Text = "PostgreSQL : état indisponible tant que le serveur Rust ne répond pas.";
        }
    }

    private void MainNavigation_SelectionChanged(
        NavigationView sender,
        NavigationViewSelectionChangedEventArgs args)
    {
        if (args.SelectedItem is not NavigationViewItem item ||
            item.Tag is not string key)
        {
            return;
        }

        var (title, description) = key switch
        {
            "overview" => ("Vue d'ensemble", "Bienvenue dans FORSLOG POS."),
            "pos" => ("Caisse", "Le parcours de vente sera porté ici en priorité."),
            "catalog" => ("Catalogue", "Gestion des produits, catégories et codes-barres."),
            "stock" => ("Stock et achats", "Inventaires, fournisseurs et réceptions."),
            "orders" => ("Commandes", "Commandes, livraisons et rapprochements COD."),
            "reports" => ("Rapports", "Ventes, marges, clôtures et exports."),
            "settings" => ("Paramètres", "Configuration du poste et des périphériques."),
            _ => ("FORSLOG POS", "Module en cours de préparation.")
        };

        PageTitle.Text = title;
        PageDescription.Text = description;
    }
}
