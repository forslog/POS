using System.Net;
using ForslogPOS.Desktop.Api;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace ForslogPOS.Desktop;

public sealed partial class MainWindow : Window
{
    private readonly StoreApiClient _storeApi = StoreApiClient.CreateLocal();
    private string? _sessionToken;
    private LocalAuthenticatedActor? _actor;
    private bool _rootInitialized;
    private bool _serverReady;

    public MainWindow()
    {
        InitializeComponent();
        MainNavigation.SelectedItem = MainNavigation.MenuItems[0];
    }

    private async void Root_Loaded(object sender, RoutedEventArgs e)
    {
        if (_rootInitialized)
        {
            return;
        }

        _rootInitialized = true;
        await RefreshServerStatusAsync();
    }

    private async void RefreshServerStatus_Click(object sender, RoutedEventArgs e)
    {
        await RefreshServerStatusAsync();
    }

    private async Task RefreshServerStatusAsync()
    {
        _serverReady = false;
        AuthServerInfoBar.Severity = InfoBarSeverity.Informational;
        AuthServerInfoBar.Title = "Vérification du serveur local…";
        AuthServerInfoBar.Message = "Connexion à l'API Rust et contrôle de PostgreSQL.";
        AuthStatusText.Text = "Vérification de l'installation…";
        SetAuthPanel(AuthPanelMode.Unavailable);

        ServerStatusInfoBar.Severity = InfoBarSeverity.Informational;
        ServerStatusInfoBar.Title = "Serveur local : vérification…";
        ServerStatusInfoBar.Message = "Vérification du service FORSLOG POS.";
        DatabaseStatusText.Text = "PostgreSQL : vérification…";

        try
        {
            var health = await _storeApi.GetHealthAsync();
            if (!string.Equals(health?.Status, "ok", StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException("Le serveur local a retourné un état inattendu.");
            }

            var readiness = await _storeApi.GetReadinessAsync();
            var migrations = readiness?.Migrations;
            _serverReady =
                string.Equals(readiness?.Status, "ready", StringComparison.OrdinalIgnoreCase) &&
                string.Equals(readiness?.Database, "connected", StringComparison.OrdinalIgnoreCase) &&
                migrations?.SchemaReady == true;

            ServerStatusInfoBar.Severity = _serverReady
                ? InfoBarSeverity.Success
                : InfoBarSeverity.Warning;
            ServerStatusInfoBar.Title = _serverReady
                ? "Serveur local : opérationnel"
                : "Serveur local : disponible, configuration incomplète";
            ServerStatusInfoBar.Message = _serverReady
                ? $"API Rust connectée · {migrations!.AppliedCount}/{migrations.ExpectedCount} migrations appliquées."
                : "L'API répond, mais PostgreSQL ou les migrations ne sont pas prêts.";
            DatabaseStatusText.Text = _serverReady
                ? "PostgreSQL : connecté · Schéma à jour"
                : $"PostgreSQL : {readiness?.Database ?? "état inconnu"} · Schéma prêt : {(migrations?.SchemaReady == true ? "oui" : "non")}";

            if (!_serverReady)
            {
                AuthServerInfoBar.Severity = InfoBarSeverity.Warning;
                AuthServerInfoBar.Title = "Base locale non prête";
                AuthServerInfoBar.Message = ServerStatusInfoBar.Message;
                AuthStatusText.Text = "L'authentification est bloquée tant que PostgreSQL et les migrations ne sont pas prêts.";
                return;
            }

            AuthServerInfoBar.Severity = InfoBarSeverity.Success;
            AuthServerInfoBar.Title = "Serveur et base de données prêts";
            AuthServerInfoBar.Message = $"PostgreSQL connecté · {migrations!.AppliedCount}/{migrations.ExpectedCount} migrations.";

            await RefreshAuthenticationBootstrapAsync();
        }
        catch (Exception exception)
        {
            _serverReady = false;
            ServerStatusInfoBar.Severity = InfoBarSeverity.Error;
            ServerStatusInfoBar.Title = "Serveur local : hors ligne";
            ServerStatusInfoBar.Message = "Impossible de joindre le serveur Rust sur 127.0.0.1:8765.";
            DatabaseStatusText.Text = "PostgreSQL : état indisponible tant que le serveur Rust ne répond pas.";

            AuthServerInfoBar.Severity = InfoBarSeverity.Error;
            AuthServerInfoBar.Title = "Service local inaccessible";
            AuthServerInfoBar.Message = exception.Message;
            AuthStatusText.Text = "Démarrez le service local FORSLOG POS, puis réessayez.";
            SetAuthPanel(AuthPanelMode.Unavailable);
        }
    }

    private async Task RefreshAuthenticationBootstrapAsync()
    {
        try
        {
            var status = await _storeApi.GetAuthBootstrapStatusAsync();
            if (status is null)
            {
                throw new InvalidOperationException("Le serveur n'a pas retourné l'état d'initialisation.");
            }

            SetAuthPanel(status.Initialized ? AuthPanelMode.Login : AuthPanelMode.Bootstrap);
            AuthStatusText.Text = status.Initialized
                ? "Connectez-vous avec votre compte local."
                : "Aucun compte local n'existe encore. Créez le premier propriétaire de ce poste.";
            RetryServerButton.Visibility = Visibility.Collapsed;
        }
        catch (Exception exception)
        {
            AuthServerInfoBar.Severity = InfoBarSeverity.Error;
            AuthServerInfoBar.Title = "État d'authentification indisponible";
            AuthServerInfoBar.Message = exception.Message;
            AuthStatusText.Text = "Impossible de déterminer si ce poste a déjà un propriétaire local.";
            SetAuthPanel(AuthPanelMode.Unavailable);
        }
    }

    private async void Bootstrap_Click(object sender, RoutedEventArgs e)
    {
        if (!_serverReady)
        {
            AuthStatusText.Text = "Le serveur local n'est pas prêt.";
            return;
        }

        SetBusy(true);
        AuthStatusText.Text = "Création du propriétaire local…";
        try
        {
            var request = new BootstrapOwnerRequest(
                OrganizationNameBox.Text.Trim(),
                StoreNameBox.Text.Trim(),
                BootstrapUsernameBox.Text.Trim(),
                BootstrapDisplayNameBox.Text.Trim(),
                BootstrapPasswordBox.Password);

            var reply = await _storeApi.BootstrapOwnerAsync(request);
            if (string.IsNullOrWhiteSpace(reply?.Token))
            {
                throw new InvalidOperationException("Le serveur n'a pas retourné de session après l'initialisation.");
            }

            BootstrapPasswordBox.Password = string.Empty;
            await CompleteSignInAsync(reply.Token);
        }
        catch (Exception exception)
        {
            AuthStatusText.Text = exception.Message;
            AuthServerInfoBar.Severity = InfoBarSeverity.Error;
            AuthServerInfoBar.Title = "Initialisation impossible";
            AuthServerInfoBar.Message = exception.Message;
        }
        finally
        {
            SetBusy(false);
        }
    }

    private async void Login_Click(object sender, RoutedEventArgs e)
    {
        if (!_serverReady)
        {
            AuthStatusText.Text = "Le serveur local n'est pas prêt.";
            return;
        }

        SetBusy(true);
        AuthStatusText.Text = "Vérification des identifiants…";
        try
        {
            var reply = await _storeApi.LoginAsync(
                LoginUsernameBox.Text.Trim(),
                LoginPasswordBox.Password);

            if (string.IsNullOrWhiteSpace(reply?.Token))
            {
                throw new InvalidOperationException("Le serveur n'a pas retourné de session valide.");
            }

            LoginPasswordBox.Password = string.Empty;
            await CompleteSignInAsync(reply.Token);
        }
        catch (Exception exception)
        {
            AuthStatusText.Text = exception.Message;
            AuthServerInfoBar.Severity = InfoBarSeverity.Error;
            AuthServerInfoBar.Title = "Connexion refusée";
            AuthServerInfoBar.Message = exception.Message;
        }
        finally
        {
            SetBusy(false);
        }
    }

    private async Task CompleteSignInAsync(string token)
    {
        _sessionToken = token;
        var actor = await _storeApi.GetCurrentActorAsync(token);
        if (actor is null || !string.Equals(actor.Status, "active", StringComparison.OrdinalIgnoreCase))
        {
            _sessionToken = null;
            throw new InvalidOperationException("Le compte local n'est pas actif.");
        }

        _actor = actor;
        if (actor.MustChangePassword)
        {
            SetAuthPanel(AuthPanelMode.ChangePassword);
            AuthStatusText.Text = "Ce compte doit changer son mot de passe avant d'accéder à l'application.";
            AuthServerInfoBar.Severity = InfoBarSeverity.Warning;
            AuthServerInfoBar.Title = "Changement de mot de passe requis";
            AuthServerInfoBar.Message = $"Connecté comme {actor.DisplayName}. Les modules restent verrouillés.";
            return;
        }

        if (actor.Memberships.Length == 0)
        {
            _sessionToken = null;
            _actor = null;
            throw new InvalidOperationException("Ce compte ne possède aucune appartenance active à une organisation.");
        }

        EnterWorkspace(actor);
    }

    private async void ChangePassword_Click(object sender, RoutedEventArgs e)
    {
        if (string.IsNullOrWhiteSpace(_sessionToken))
        {
            AuthStatusText.Text = "La session locale a expiré. Reconnectez-vous.";
            await RefreshAuthenticationBootstrapAsync();
            return;
        }

        if (!string.Equals(NewPasswordBox.Password, ConfirmPasswordBox.Password, StringComparison.Ordinal))
        {
            AuthStatusText.Text = "La confirmation du nouveau mot de passe ne correspond pas.";
            return;
        }

        SetBusy(true);
        AuthStatusText.Text = "Mise à jour du mot de passe et révocation des anciennes sessions…";
        try
        {
            var result = await _storeApi.ChangePasswordAsync(
                _sessionToken,
                CurrentPasswordBox.Password,
                NewPasswordBox.Password);

            if (string.IsNullOrWhiteSpace(result?.Token))
            {
                throw new InvalidOperationException("Le serveur n'a pas retourné la nouvelle session.");
            }

            CurrentPasswordBox.Password = string.Empty;
            NewPasswordBox.Password = string.Empty;
            ConfirmPasswordBox.Password = string.Empty;
            _sessionToken = result.Token;

            var actor = await _storeApi.GetCurrentActorAsync(result.Token);
            if (actor is null || actor.MustChangePassword ||
                !string.Equals(actor.Status, "active", StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException("Le compte nécessite encore une intervention avant l'accès.");
            }

            _actor = actor;
            EnterWorkspace(actor);
        }
        catch (Exception exception)
        {
            AuthStatusText.Text = exception.Message;
            AuthServerInfoBar.Severity = InfoBarSeverity.Error;
            AuthServerInfoBar.Title = "Changement de mot de passe impossible";
            AuthServerInfoBar.Message = exception.Message;
        }
        finally
        {
            SetBusy(false);
        }
    }

    private async void Logout_Click(object sender, RoutedEventArgs e)
    {
        var token = _sessionToken;
        try
        {
            if (!string.IsNullOrWhiteSpace(token))
            {
                await _storeApi.LogoutAsync(token);
            }
        }
        catch
        {
            // Always clear the in-memory credential locally, even if the server is unavailable.
        }

        _sessionToken = null;
        _actor = null;
        ActorSummaryText.Text = "Session non ouverte";
        WorkspaceRoot.Visibility = Visibility.Collapsed;
        AuthOverlay.Visibility = Visibility.Visible;
        CurrentPasswordBox.Password = string.Empty;
        NewPasswordBox.Password = string.Empty;
        ConfirmPasswordBox.Password = string.Empty;
        AuthStatusText.Text = "Vous êtes déconnecté.";
        await RefreshAuthenticationBootstrapAsync();
    }

    private void EnterWorkspace(LocalAuthenticatedActor actor)
    {
        ApplyRoleNavigation(actor);
        var membership = actor.Memberships[0];
        ActorSummaryText.Text =
            $"{actor.DisplayName} · {membership.Role} · {membership.OrganizationName}" +
            (membership.StoreName is null ? string.Empty : $" / {membership.StoreName}");

        PageTitle.Text = "Vue d'ensemble";
        PageDescription.Text =
            $"Bienvenue {actor.DisplayName}. Le shell WinUI est authentifié ; les écrans métier sont en cours de migration.";
        ServerStatusInfoBar.Severity = InfoBarSeverity.Success;
        ServerStatusInfoBar.Title = "Session locale ouverte";
        ServerStatusInfoBar.Message = "Identité vérifiée par le Store Server Rust. Les autorisations des opérations seront revérifiées côté serveur.";

        AuthOverlay.Visibility = Visibility.Collapsed;
        WorkspaceRoot.Visibility = Visibility.Visible;
        MainNavigation.SelectedItem = MainNavigation.MenuItems[0];
    }

    private void ApplyRoleNavigation(LocalAuthenticatedActor actor)
    {
        var permissions = actor.Memberships
            .SelectMany(membership => membership.Permissions)
            .ToHashSet(StringComparer.Ordinal);

        bool HasAny(params string[] required) =>
            required.Any(permission => permissions.Contains(permission));

        foreach (var item in MainNavigation.MenuItems.OfType<NavigationViewItem>())
        {
            if (item.Tag is not string key)
            {
                continue;
            }

            item.Visibility = key switch
            {
                "overview" => Visibility.Visible,
                "pos" => HasAny("pos.access") ? Visibility.Visible : Visibility.Collapsed,
                "catalog" => HasAny("products.manage", "products.update_price")
                    ? Visibility.Visible : Visibility.Collapsed,
                "stock" => HasAny("stock.adjust", "suppliers.manage")
                    ? Visibility.Visible : Visibility.Collapsed,
                "orders" => HasAny("orders.view", "orders.accept", "orders.prepare",
                    "deliveries.view", "deliveries.assign", "cod.record_collection")
                    ? Visibility.Visible : Visibility.Collapsed,
                "reports" => HasAny("sales.view_all") ? Visibility.Visible : Visibility.Collapsed,
                _ => Visibility.Visible
            };
        }
    }

    private void SetAuthPanel(AuthPanelMode mode)
    {
        AuthOverlay.Visibility = Visibility.Visible;
        WorkspaceRoot.Visibility = Visibility.Collapsed;
        BootstrapForm.Visibility = mode == AuthPanelMode.Bootstrap
            ? Visibility.Visible : Visibility.Collapsed;
        LoginForm.Visibility = mode == AuthPanelMode.Login
            ? Visibility.Visible : Visibility.Collapsed;
        ChangePasswordForm.Visibility = mode == AuthPanelMode.ChangePassword
            ? Visibility.Visible : Visibility.Collapsed;
        RetryServerButton.Visibility = mode == AuthPanelMode.Unavailable
            ? Visibility.Visible : Visibility.Collapsed;
    }

    private void SetBusy(bool busy)
    {
        BootstrapButton.IsEnabled = !busy;
        LoginButton.IsEnabled = !busy;
        ChangePasswordButton.IsEnabled = !busy;
        RetryServerButton.IsEnabled = !busy;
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

    private enum AuthPanelMode
    {
        Unavailable,
        Bootstrap,
        Login,
        ChangePassword
    }
}
