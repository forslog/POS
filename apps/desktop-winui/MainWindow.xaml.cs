using System.Net;
using System.Collections.ObjectModel;
using System.ComponentModel;
using System.Globalization;
using System.IO;
using System.Text;
using System.Text.Json;
using ForslogPOS.Desktop.Api;
using ForslogPOS.Desktop.Services;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace ForslogPOS.Desktop;

public sealed partial class MainWindow : Window
{
    private readonly StoreApiClient _storeApi = StoreApiClient.CreateLocal();
    private readonly DeviceCredentialStore _deviceCredentialStore = new();
    private string? _sessionToken;
    private LocalAuthenticatedActor? _actor;
    private string? _installationId;
    private string? _deviceToken;
    private StoreAccessReply? _activeStoreAccess;
    private string? _activeStoreId;
    private RegisterOverviewReply? _registerOverview;
    private RegisterSessionDto? _openRegisterSession;
    private readonly ObservableCollection<PosProductListItem> _posProducts = new();
    private readonly List<ProductWithStockDto> _allPosProducts = [];
    private readonly ObservableCollection<string> _posCategories = new();
    private readonly ObservableCollection<PosProductListItem> _catalogProducts = new();
    private readonly ObservableCollection<PosCartLine> _posCart = new();
    private readonly ObservableCollection<TicketDraftOption> _ticketDrafts = new();
    private readonly ObservableCollection<StockBalanceListItem> _stockBalances = new();
    private readonly ObservableCollection<StockMovementListItem> _stockMovements = new();
    private readonly ObservableCollection<StockCountOption> _stockCounts = new();
    private readonly ObservableCollection<StockCountLineListItem> _stockCountLines = new();
    private ProductWithStockDto? _selectedCatalogProduct;
    private StockBalanceDto? _selectedStockProduct;
    private StockSnapshotDto? _stockSnapshot;
    private SaleDto? _lastCompletedSale;
    private bool _isLoadingCatalog;
    private bool _isLoadingStock;
    private bool _suppressPosFilter;
    private string? _currentDraftId;
    private long _currentDraftRevision;
    private string? _pendingSaleSignature;
    private string? _pendingSaleIdempotencyKey;
    private bool _canApplyDiscount;
    private bool _isLoadingPos;
    private bool _checkoutInProgress;
    private StoreLicenseStatus? _licenseStatus;
    private StoreDemoStatus? _demoStatus;
    private bool _rootInitialized;
    private bool _serverReady;

    public MainWindow()
    {
        InitializeComponent();
        DeviceNameBox.Text = Environment.MachineName;
        ProductListView.ItemsSource = _posProducts;
        PosCategoryFilterBox.ItemsSource = _posCategories;
        CartListView.ItemsSource = _posCart;
        TicketDraftComboBox.ItemsSource = _ticketDrafts;
        CatalogListView.ItemsSource = _catalogProducts;
        StockBalanceListView.ItemsSource = _stockBalances;
        StockMovementsListView.ItemsSource = _stockMovements;
        StockCountComboBox.ItemsSource = _stockCounts;
        StockCountLinesListView.ItemsSource = _stockCountLines;
        InitializePurchasingCollections();
        InitializePosExtendedCollections();
        InitializeOrdersCollections();
        InitializeReportsCollections();
        InitializeSettingsCollections();
        PaymentMethodBox.SelectedIndex = 0;
        DiscountBox.IsEnabled = false;
        MainNavigation.SelectedItem = MainNavigation.MenuItems[0];
    }

    private async void Root_Loaded(object sender, RoutedEventArgs e)
    {
        if (_rootInitialized)
        {
            return;
        }

        _rootInitialized = true;
        InitializeCompanion3D();
        AnimateFadeSlideIn(AuthOverlay, 12d, 280);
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
        if (_companionInitialized)
        {
            SetCompanionMood(CompanionMood.Thinking, 2.0f);
        }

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
            SetCompanionMood(CompanionMood.Ready);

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
            ShowCompanionMessage("Serveur local hors ligne.", CompanionMood.Offline, 6f);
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

        await PrepareTerminalAndStoreAsync(actor);
    }

    private async Task PrepareTerminalAndStoreAsync(LocalAuthenticatedActor actor)
    {
        try
        {
            var installation = await _storeApi.GetInstallationStatusAsync();
            if (string.IsNullOrWhiteSpace(installation?.InstallationId))
            {
                throw new InvalidOperationException("L'identité locale de cette installation est indisponible.");
            }

            _installationId = installation.InstallationId;
            DeviceNameBox.Text = string.IsNullOrWhiteSpace(DeviceNameBox.Text)
                ? Environment.MachineName
                : DeviceNameBox.Text;

            _deviceToken = _deviceCredentialStore.Load(_installationId);
            if (string.IsNullOrWhiteSpace(_deviceToken))
            {
                SetAuthPanel(AuthPanelMode.DevicePairing);
                AuthStatusText.Text = "Ce terminal n'a pas encore de justificatif approuvé. Saisissez le jeton administrateur local pour l'autoriser.";
                return;
            }

            await LoadStoreChoicesAsync(actor);
        }
        catch (Exception exception)
        {
            AuthServerInfoBar.Severity = InfoBarSeverity.Error;
            AuthServerInfoBar.Title = "Préparation du terminal impossible";
            AuthServerInfoBar.Message = exception.Message;
            AuthStatusText.Text = exception.Message;
            SetAuthPanel(AuthPanelMode.Unavailable);
        }
    }

    private async Task LoadStoreChoicesAsync(LocalAuthenticatedActor actor)
    {
        if (string.IsNullOrWhiteSpace(_sessionToken))
        {
            throw new InvalidOperationException("La session locale est absente.");
        }

        var organizations = await _storeApi.GetOrganizationsAsync(_sessionToken);
        var choices = new List<StoreChoice>();

        foreach (var organization in organizations ?? [])
        {
            var memberships = actor.Memberships
                .Where(membership => membership.OrganizationId == organization.Id)
                .ToArray();

            if (memberships.Length == 0)
            {
                continue;
            }

            var organizationWide = memberships.Any(membership => membership.StoreId is null);
            var allowedStoreIds = memberships
                .Where(membership => membership.StoreId is not null)
                .Select(membership => membership.StoreId!)
                .ToHashSet(StringComparer.Ordinal);

            foreach (var store in organization.Stores.Where(store => store.IsActive))
            {
                if (organizationWide || allowedStoreIds.Contains(store.Id))
                {
                    choices.Add(new StoreChoice(
                        organization.Id,
                        organization.Name,
                        store.Id,
                        store.Name));
                }
            }
        }

        if (choices.Count == 0)
        {
            throw new InvalidOperationException("Aucun magasin actif n'est disponible dans le périmètre de ce compte.");
        }

        StoreComboBox.Items.Clear();
        foreach (var choice in choices)
        {
            StoreComboBox.Items.Add(new ComboBoxItem
            {
                Content = $"{choice.OrganizationName} / {choice.StoreName}",
                Tag = choice
            });
        }

        StoreComboBox.SelectedIndex = 0;
        SetAuthPanel(AuthPanelMode.StoreSelection);
        AuthStatusText.Text = "Terminal approuvé. Choisissez le magasin à ouvrir pour cette session.";
    }

    private async void PairDevice_Click(object sender, RoutedEventArgs e)
    {
        if (_actor is null || string.IsNullOrWhiteSpace(_sessionToken) ||
            string.IsNullOrWhiteSpace(_installationId))
        {
            AuthStatusText.Text = "Reconnectez-vous avant d'autoriser ce terminal.";
            return;
        }

        var adminToken = PairingAdminTokenBox.Password.Trim();
        if (adminToken.Length < 32)
        {
            AuthStatusText.Text = "Le jeton administrateur local doit contenir au moins 32 caractères.";
            return;
        }

        SetBusy(true);
        AuthStatusText.Text = "Demande d'approbation et vérification de l'administrateur local…";
        try
        {
            await _storeApi.RequestDevicePairingAsync(
                _installationId,
                DeviceNameBox.Text.Trim());

            var approval = await _storeApi.ApproveDevicePairingAsync(
                adminToken,
                _installationId);

            if (approval is null ||
                !string.Equals(approval.DeviceId, _installationId, StringComparison.Ordinal) ||
                string.IsNullOrWhiteSpace(approval.Credential))
            {
                throw new InvalidOperationException("Le serveur n'a pas retourné un justificatif valide pour cette installation.");
            }

            _deviceCredentialStore.Save(_installationId, approval.Credential);
            _deviceToken = approval.Credential;
            PairingAdminTokenBox.Password = string.Empty;
            await LoadStoreChoicesAsync(_actor);
        }
        catch (Exception exception)
        {
            AuthStatusText.Text = exception.Message;
            AuthServerInfoBar.Severity = InfoBarSeverity.Error;
            AuthServerInfoBar.Title = "Approbation du terminal refusée";
            AuthServerInfoBar.Message = exception.Message;
        }
        finally
        {
            SetBusy(false);
        }
    }

    private async void EnterStore_Click(object sender, RoutedEventArgs e)
    {
        if (_actor is null || string.IsNullOrWhiteSpace(_sessionToken) ||
            string.IsNullOrWhiteSpace(_installationId) ||
            string.IsNullOrWhiteSpace(_deviceToken))
        {
            AuthStatusText.Text = "La session ou le justificatif du terminal est manquant.";
            return;
        }

        if (StoreComboBox.SelectedItem is not ComboBoxItem selected ||
            selected.Tag is not StoreChoice choice)
        {
            AuthStatusText.Text = "Sélectionnez un magasin autorisé.";
            return;
        }

        SetBusy(true);
        AuthStatusText.Text = "Vérification des droits sur le magasin…";
        try
        {
            var access = await _storeApi.CheckStoreAccessAsync(
                _sessionToken,
                _installationId,
                _deviceToken,
                choice.StoreId);

            if (access is null ||
                access.StoreId != choice.StoreId ||
                access.OrganizationId != choice.OrganizationId ||
                access.UserId != _actor.UserId)
            {
                throw new InvalidOperationException("Le serveur a retourné un périmètre magasin incohérent.");
            }

            _activeStoreAccess = access;
            await RefreshEntitlementAndContinueAsync();
        }
        catch (StoreApiException exception) when (exception.StatusCode == HttpStatusCode.Unauthorized)
        {
            try
            {
                _deviceCredentialStore.Delete(_installationId);
            }
            catch
            {
                // Keep the UI fail-closed even when the local credential could not be deleted.
            }

            _deviceToken = null;
            SetAuthPanel(AuthPanelMode.DevicePairing);
            AuthStatusText.Text = "Le justificatif de ce terminal est invalide ou révoqué. Une nouvelle approbation est nécessaire.";
            AuthServerInfoBar.Severity = InfoBarSeverity.Error;
            AuthServerInfoBar.Title = "Terminal non autorisé";
            AuthServerInfoBar.Message = exception.Message;
        }
        catch (Exception exception)
        {
            AuthStatusText.Text = exception.Message;
            AuthServerInfoBar.Severity = InfoBarSeverity.Error;
            AuthServerInfoBar.Title = "Accès magasin refusé";
            AuthServerInfoBar.Message = exception.Message;
        }
        finally
        {
            SetBusy(false);
        }
    }

    private async void RefreshEntitlement_Click(object sender, RoutedEventArgs e)
    {
        await RefreshEntitlementAndContinueAsync();
    }

    private async Task RefreshEntitlementAndContinueAsync()
    {
        var activeStoreAccess = _activeStoreAccess;
        var actor = _actor;
        if (activeStoreAccess is null || actor is null ||
            string.IsNullOrWhiteSpace(_sessionToken))
        {
            AuthStatusText.Text = "Sélectionnez et authentifiez un magasin avant de vérifier la licence.";
            return;
        }

        SetBusy(true);
        EntitlementStatusText.Text = "Vérification de la licence et de la période d'essai…";
        try
        {
            var licenseTask = _storeApi.GetLicenseStatusAsync();
            var demoTask = _storeApi.GetDemoStatusAsync();
            await Task.WhenAll(licenseTask, demoTask);
            _licenseStatus = await licenseTask;
            _demoStatus = await demoTask;

            if (_licenseStatus?.Entitled == true ||
                string.Equals(_demoStatus?.Status, "active", StringComparison.OrdinalIgnoreCase))
            {
                EnterWorkspace(actor, activeStoreAccess);
                return;
            }

            SetAuthPanel(AuthPanelMode.Entitlement);
            UpdateEntitlementPanel();
            AuthStatusText.Text = "Une licence valide ou une période de démonstration active est nécessaire pour utiliser les modules métier.";
        }
        catch (Exception exception)
        {
            EntitlementStatusText.Text = $"Impossible de vérifier les droits commerciaux : {exception.Message}";
            EntitlementDetailText.Text = "L'accès métier reste verrouillé jusqu'à ce que le Store Server puisse vérifier l'état de licence.";
            SetAuthPanel(AuthPanelMode.Entitlement);
            AuthServerInfoBar.Severity = InfoBarSeverity.Error;
            AuthServerInfoBar.Title = "Vérification des droits impossible";
            AuthServerInfoBar.Message = exception.Message;
        }
        finally
        {
            SetBusy(false);
        }
    }

    private void UpdateEntitlementPanel()
    {
        var license = _licenseStatus;
        var demo = _demoStatus;
        var canManageEntitlement = _activeStoreAccess?.Permissions.Any(permission =>
            permission is "store.manage" or "users.manage") == true;

        EntitlementStatusText.Text =
            $"Licence : {license?.Status ?? "inconnue"} · Démo : {demo?.Status ?? "inconnue"}";

        var details = new List<string>();
        if (!string.IsNullOrWhiteSpace(license?.Message))
        {
            details.Add(license.Message);
        }

        details.Add(license?.Entitled == true
            ? "Droit commercial valide."
            : "Aucune licence commerciale valide sur cette installation.");

        if (demo?.Status == "active" && demo.RemainingSeconds is long remaining)
        {
            details.Add($"Démo locale active — temps restant : {FormatRemaining(remaining)}.");
        }
        else if (demo?.Status == "expired")
        {
            details.Add("La période de démonstration locale est expirée. Elle ne peut pas être redémarrée.");
        }
        else if (demo?.Status == "not_started")
        {
            details.Add("La période de démonstration n'a pas encore été démarrée.");
        }

        if (!string.IsNullOrWhiteSpace(license?.LicenseId))
        {
            details.Add($"Licence : {license.LicenseId}");
        }
        if (license?.ExpiresAt is long expiresAt)
        {
            details.Add($"Échéance : {DateTimeOffset.FromUnixTimeSeconds(expiresAt).ToLocalTime():g}");
        }

        EntitlementDetailText.Text = string.Join(Environment.NewLine, details);
        StartDemoButton.Visibility = canManageEntitlement && demo?.Status == "not_started"
            ? Visibility.Visible : Visibility.Collapsed;
        RequestChallengeButton.Visibility = canManageEntitlement
            ? Visibility.Visible : Visibility.Collapsed;
        ActivateLicenseButton.Visibility = canManageEntitlement
            ? Visibility.Visible : Visibility.Collapsed;
        LicenseChallengeTextBox.Text = BuildLicenseChallengeText(license);
    }

    private static string FormatRemaining(long seconds)
    {
        var safe = Math.Max(0, seconds);
        var span = TimeSpan.FromSeconds(safe);
        return span.TotalDays >= 1
            ? $"{(int)span.TotalDays} j {span.Hours:D2} h {span.Minutes:D2} min"
            : $"{(int)span.TotalHours:D2} h {span.Minutes:D2} min {span.Seconds:D2} s";
    }

    private static string BuildLicenseChallengeText(StoreLicenseStatus? license)
    {
        if (license is null)
        {
            return string.Empty;
        }

        var builder = new System.Text.StringBuilder();
        builder.AppendLine($"Installation : {license.InstallationId}");
        builder.AppendLine($"Empreinte appareil : {license.DeviceKeyFingerprint}");
        if (!string.IsNullOrWhiteSpace(license.PendingChallengeNonce))
        {
            builder.AppendLine($"Défi : {license.PendingChallengeNonce}");
        }
        if (license.PendingChallengeExpiresAt is long expiry)
        {
            builder.AppendLine($"Valable jusqu'au : {DateTimeOffset.FromUnixTimeSeconds(expiry).ToLocalTime():g}");
        }

        return builder.ToString().TrimEnd();
    }

    private async void StartDemo_Click(object sender, RoutedEventArgs e)
    {
        if (_activeStoreAccess?.Permissions.Any(permission =>
                permission is "store.manage" or "users.manage") != true)
        {
            EntitlementStatusText.Text = "Permission store.manage ou users.manage requise pour démarrer la démo.";
            return;
        }

        SetBusy(true);
        try
        {
            _demoStatus = await _storeApi.StartDemoAsync();
            await RefreshEntitlementAndContinueAsync();
        }
        catch (Exception exception)
        {
            EntitlementStatusText.Text = $"Démarrage de la démo refusé : {exception.Message}";
        }
        finally
        {
            SetBusy(false);
        }
    }

    private async void RequestLicenseChallenge_Click(object sender, RoutedEventArgs e)
    {
        var sessionToken = _sessionToken;
        if (string.IsNullOrWhiteSpace(sessionToken) ||
            _activeStoreAccess?.Permissions.Any(permission =>
                permission is "store.manage" or "users.manage") != true)
        {
            EntitlementStatusText.Text = "Permission store.manage ou users.manage requise pour générer un défi.";
            return;
        }

        SetBusy(true);
        try
        {
            _licenseStatus = await _storeApi.RequestLicenseChallengeAsync(sessionToken);
            UpdateEntitlementPanel();
            EntitlementStatusText.Text = "Défi d'activation généré. Transmettez les informations ci-dessous à FORSLOG pour obtenir une licence signée.";
        }
        catch (Exception exception)
        {
            EntitlementStatusText.Text = $"Génération du défi impossible : {exception.Message}";
        }
        finally
        {
            SetBusy(false);
        }
    }

    private async void ActivateLicense_Click(object sender, RoutedEventArgs e)
    {
        var sessionToken = _sessionToken;
        if (string.IsNullOrWhiteSpace(sessionToken) ||
            _activeStoreAccess?.Permissions.Any(permission =>
                permission is "store.manage" or "users.manage") != true)
        {
            EntitlementStatusText.Text = "Permission store.manage ou users.manage requise pour activer une licence.";
            return;
        }

        var envelope = LicenseEnvelopeTextBox.Text.Trim();
        if (string.IsNullOrWhiteSpace(envelope))
        {
            EntitlementStatusText.Text = "Collez l'enveloppe de licence signée avant l'activation.";
            return;
        }

        SetBusy(true);
        try
        {
            _licenseStatus = await _storeApi.ActivateLicenseAsync(sessionToken, envelope);
            LicenseEnvelopeTextBox.Text = string.Empty;
            if (_licenseStatus?.Entitled != true)
            {
                UpdateEntitlementPanel();
                EntitlementStatusText.Text =
                    _licenseStatus?.Message ?? "Le serveur n'a pas confirmé de droit commercial valide.";
                return;
            }

            await RefreshEntitlementAndContinueAsync();
        }
        catch (Exception exception)
        {
            EntitlementStatusText.Text = $"Activation refusée : {exception.Message}";
        }
        finally
        {
            SetBusy(false);
        }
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
            await PrepareTerminalAndStoreAsync(actor);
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
        _activeStoreAccess = null;
        _activeStoreId = null;
        _registerOverview = null;
        _openRegisterSession = null;
        _lastCompletedSale = null;
        _currentDraftId = null;
        _currentDraftRevision = 0;
        _pendingSaleSignature = null;
        _pendingSaleIdempotencyKey = null;
        _allPosProducts.Clear();
        _posProducts.Clear();
        _posCategories.Clear();
        _posCart.Clear();
        _ticketDrafts.Clear();
        _catalogProducts.Clear();
        _stockBalances.Clear();
        _stockMovements.Clear();
        _stockCounts.Clear();
        _stockCountLines.Clear();
        StockSearchBox.Text = string.Empty;
        _selectedCatalogProduct = null;
        _selectedStockProduct = null;
        _stockSnapshot = null;
        ResetPurchasingState();
        ResetPosExtendedState();
        ResetOrdersState();
        ResetReportsState();
        ResetSettingsState();
        ActorSummaryText.Text = "Session non ouverte";
        WorkspaceRoot.Visibility = Visibility.Collapsed;
        AuthOverlay.Visibility = Visibility.Visible;
        CurrentPasswordBox.Password = string.Empty;
        NewPasswordBox.Password = string.Empty;
        ConfirmPasswordBox.Password = string.Empty;
        AuthStatusText.Text = "Vous êtes déconnecté.";
        ShowCompanionMessage("À bientôt ! Session fermée.", CompanionMood.Idle, 3.5f);
        await RefreshAuthenticationBootstrapAsync();
    }

    private void EnterWorkspace(LocalAuthenticatedActor actor, StoreAccessReply storeAccess)
    {
        _activeStoreId = storeAccess.StoreId;
        _canApplyDiscount = storeAccess.Permissions.Contains("discount.apply", StringComparer.Ordinal);
        DiscountBox.IsEnabled = _canApplyDiscount;
        CheckoutButton.IsEnabled = storeAccess.Permissions.Contains("sales.create", StringComparer.Ordinal);
        ApplyRoleNavigation(storeAccess.Permissions);
        var membership = actor.Memberships.FirstOrDefault(item =>
            item.OrganizationId == storeAccess.OrganizationId &&
            (item.StoreId is null || item.StoreId == storeAccess.StoreId));
        var role = membership?.Role ?? "membre";

        ActorSummaryText.Text =
            $"{actor.DisplayName} · {role} · {storeAccess.StoreName}";

        PageTitle.Text = "Vue d'ensemble";
        PageDescription.Text =
            $"Bienvenue {actor.DisplayName}. Magasin actif : {storeAccess.StoreName}. Toutes les opérations métier sont vérifiées par le serveur local Rust.";
        ServerStatusInfoBar.Severity = InfoBarSeverity.Success;
        ServerStatusInfoBar.Title = "Session locale ouverte";
        ServerStatusInfoBar.Message = "Identité vérifiée par le Store Server Rust. Les autorisations des opérations seront revérifiées côté serveur.";

        AuthOverlay.Visibility = Visibility.Collapsed;
        WorkspaceRoot.Visibility = Visibility.Visible;
        AnimateFadeSlideIn(WorkspaceRoot, 14d, 300);
        ShowCompanionMessage($"Bienvenue {actor.DisplayName} ! Bon service.", CompanionMood.Happy, 4.8f);
        MainNavigation.SelectedItem = MainNavigation.MenuItems[0];
    }

    private void ApplyRoleNavigation(IEnumerable<string> storePermissions)
    {
        var permissions = storePermissions.ToHashSet(StringComparer.Ordinal);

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
                "catalog" => HasAny("products.manage")
                    ? Visibility.Visible : Visibility.Collapsed,
                "stock" => HasAny("stock.adjust", "products.manage")
                    ? Visibility.Visible : Visibility.Collapsed,
                "orders" => HasAny("orders.view", "orders.accept", "orders.prepare",
                    "deliveries.view", "deliveries.assign", "cod.record_collection")
                    ? Visibility.Visible : Visibility.Collapsed,
                "reports" => HasAny("sales.view_all") ? Visibility.Visible : Visibility.Collapsed,
                "settings" => HasAny("store.manage", "users.manage") ? Visibility.Visible : Visibility.Collapsed,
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
        DevicePairingForm.Visibility = mode == AuthPanelMode.DevicePairing
            ? Visibility.Visible : Visibility.Collapsed;
        StoreSelectionForm.Visibility = mode == AuthPanelMode.StoreSelection
            ? Visibility.Visible : Visibility.Collapsed;
        EntitlementForm.Visibility = mode == AuthPanelMode.Entitlement
            ? Visibility.Visible : Visibility.Collapsed;
        RetryServerButton.Visibility = mode == AuthPanelMode.Unavailable
            ? Visibility.Visible : Visibility.Collapsed;
    }

    private void SetBusy(bool busy)
    {
        BootstrapButton.IsEnabled = !busy;
        LoginButton.IsEnabled = !busy;
        ChangePasswordButton.IsEnabled = !busy;
        PairDeviceButton.IsEnabled = !busy;
        EnterStoreButton.IsEnabled = !busy;
        StartDemoButton.IsEnabled = !busy;
        RequestChallengeButton.IsEnabled = !busy;
        ActivateLicenseButton.IsEnabled = !busy;
        RetryServerButton.IsEnabled = !busy;
    }

    private async void MainNavigation_SelectionChanged(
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
        var isPos = key == "pos";
        var isCatalog = key == "catalog";
        var isStock = key == "stock";
        var isOrders = key == "orders";
        var isReports = key == "reports";
        var isSettings = key == "settings";
        PosWorkspacePanel.Visibility = isPos ? Visibility.Visible : Visibility.Collapsed;
        CatalogWorkspacePanel.Visibility = isCatalog ? Visibility.Visible : Visibility.Collapsed;
        StockWorkspacePanel.Visibility = isStock ? Visibility.Visible : Visibility.Collapsed;
        OrdersWorkspacePanel.Visibility = isOrders ? Visibility.Visible : Visibility.Collapsed;
        ReportsWorkspacePanel.Visibility = isReports ? Visibility.Visible : Visibility.Collapsed;
        SettingsWorkspacePanel.Visibility = isSettings ? Visibility.Visible : Visibility.Collapsed;
        OverviewContent.Visibility = isPos || isCatalog || isStock || isOrders || isReports || isSettings
            ? Visibility.Collapsed : Visibility.Visible;

        UIElement activePanel = isPos ? PosWorkspacePanel
            : isCatalog ? CatalogWorkspacePanel
            : isStock ? StockWorkspacePanel
            : isOrders ? OrdersWorkspacePanel
            : isReports ? ReportsWorkspacePanel
            : isSettings ? SettingsWorkspacePanel
            : OverviewContent;
        AnimateFadeSlideIn(activePanel, 12d, 220);

        if (isPos)
        {
            await LoadPosWorkspaceAsync();
        }
        else if (isCatalog)
        {
            await LoadCatalogWorkspaceAsync();
        }
        else if (isStock)
        {
            await LoadStockWorkspaceAsync();
        }
        else if (isOrders)
        {
            await LoadOrdersWorkspaceAsync();
        }
        else if (isReports)
        {
            await LoadReportsWorkspaceAsync();
        }
        else if (isSettings)
        {
            await LoadSettingsWorkspaceAsync();
        }
    }

    private void Workspace_KeyDown(object sender, Microsoft.UI.Xaml.Input.KeyRoutedEventArgs e)
    {
        if (PosWorkspacePanel.Visibility != Visibility.Visible)
        {
            return;
        }

        if (e.Key == Windows.System.VirtualKey.F2)
        {
            e.Handled = true;
            Checkout_Click(sender, new RoutedEventArgs());
        }
        else if (e.Key == Windows.System.VirtualKey.Escape &&
                 Microsoft.UI.Xaml.Input.FocusManager.GetFocusedElement(Content.XamlRoot) == ProductSearchBox)
        {
            ProductSearchBox.Text = string.Empty;
            ApplyPosProductFilter();
            e.Handled = true;
        }
        else if (e.Key == (Windows.System.VirtualKey)191 &&
                 Microsoft.UI.Xaml.Input.FocusManager.GetFocusedElement(Content.XamlRoot) is not TextBox and not PasswordBox)
        {
            ProductSearchBox.Focus(FocusState.Programmatic);
            e.Handled = true;
        }
    }

    private async Task LoadPosWorkspaceAsync()
    {
        if (_isLoadingPos)
        {
            return;
        }

        if (string.IsNullOrWhiteSpace(_sessionToken) ||
            string.IsNullOrWhiteSpace(_deviceToken) ||
            string.IsNullOrWhiteSpace(_installationId) ||
            string.IsNullOrWhiteSpace(_activeStoreId))
        {
            RegisterStatusText.Text = "Connexion et autorisation du terminal requises.";
            return;
        }

        if (_activeStoreAccess?.Permissions.Contains("pos.access", StringComparer.Ordinal) != true)
        {
            RegisterStatusText.Text = "Votre rôle ne possède pas la permission pos.access.";
            CheckoutButton.IsEnabled = false;
            return;
        }

        _isLoadingPos = true;
        RegisterStatusText.Text = "Chargement de la caisse, du catalogue et des tickets suspendus…";
        try
        {
            var registerTask = _storeApi.GetCurrentRegisterAsync(
                _sessionToken, _installationId, _deviceToken, _activeStoreId);
            var productsTask = _storeApi.ListProductsAsync(
                _sessionToken, _installationId, _deviceToken, _activeStoreId);
            var draftsTask = _storeApi.ListTicketDraftsAsync(
                _sessionToken, _installationId, _deviceToken, _activeStoreId);

            await Task.WhenAll(registerTask, productsTask, draftsTask);
            _registerOverview = await registerTask;
            _openRegisterSession = _registerOverview?.OpenSession;
            ReplaceProducts(await productsTask ?? []);
            ReplaceTicketDrafts(await draftsTask ?? []);
            UpdateRegisterStatus();
            RefreshCartSummary();
            await LoadPosExtendedDataAsync();
        }
        catch (Exception exception)
        {
            RegisterStatusText.Text = $"Chargement du POS impossible : {exception.Message}";
            SaleResultText.Text = "Aucune vente n'a été envoyée. Vérifiez le service local et réessayez.";
        }
        finally
        {
            _isLoadingPos = false;
        }
    }

    private void ReplaceProducts(IEnumerable<ProductWithStockDto> products)
    {
        _allPosProducts.Clear();
        _allPosProducts.AddRange(products.Where(product => product.IsActive));

        var previousCategory = PosCategoryFilterBox.SelectedItem as string;
        _suppressPosFilter = true;
        try
        {
            _posCategories.Clear();
            _posCategories.Add("Toutes catégories");
            foreach (var category in _allPosProducts
                         .Select(p => p.Category?.Trim())
                         .Where(c => !string.IsNullOrWhiteSpace(c))
                         .Distinct(StringComparer.CurrentCultureIgnoreCase)
                         .OrderBy(c => c, StringComparer.CurrentCultureIgnoreCase))
            {
                _posCategories.Add(category!);
            }

            if (!string.IsNullOrWhiteSpace(previousCategory) && _posCategories.Contains(previousCategory))
            {
                PosCategoryFilterBox.SelectedItem = previousCategory;
            }
            else
            {
                PosCategoryFilterBox.SelectedIndex = 0;
            }
        }
        finally
        {
            _suppressPosFilter = false;
        }

        ApplyPosProductFilter();
    }

    private void ApplyPosProductFilter()
    {
        var term = ProductSearchBox.Text.Trim();
        var selectedCategory = PosCategoryFilterBox.SelectedItem as string;
        var filterCategory = !string.IsNullOrWhiteSpace(selectedCategory) &&
                             selectedCategory != "Toutes catégories";

        IEnumerable<ProductWithStockDto> query = _allPosProducts;
        if (filterCategory)
        {
            query = query.Where(p => string.Equals(p.Category?.Trim(), selectedCategory, StringComparison.CurrentCultureIgnoreCase));
        }

        if (!string.IsNullOrWhiteSpace(term))
        {
            query = query.Where(p =>
                p.Name.Contains(term, StringComparison.CurrentCultureIgnoreCase) ||
                (!string.IsNullOrWhiteSpace(p.NameAr) && p.NameAr.Contains(term, StringComparison.CurrentCultureIgnoreCase)) ||
                p.Sku.Contains(term, StringComparison.CurrentCultureIgnoreCase) ||
                p.Barcode.Contains(term, StringComparison.CurrentCultureIgnoreCase));
        }

        _posProducts.Clear();
        foreach (var product in query.OrderBy(p => p.Name, StringComparer.CurrentCultureIgnoreCase))
        {
            _posProducts.Add(new PosProductListItem(product));
        }
    }

    private void ProductSearch_TextChanged(object sender, TextChangedEventArgs e)
    {
        if (!_suppressPosFilter)
        {
            ApplyPosProductFilter();
        }
    }

    private void PosCategory_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (!_suppressPosFilter)
        {
            ApplyPosProductFilter();
        }
    }

    private void ReplaceTicketDrafts(IEnumerable<PosTicketDraftDto> drafts)
    {
        _ticketDrafts.Clear();
        foreach (var draft in drafts.OrderByDescending(draft => draft.UpdatedAt, StringComparer.Ordinal))
        {
            _ticketDrafts.Add(new TicketDraftOption(draft));
        }
    }

    private void UpdateRegisterStatus()
    {
        if (_registerOverview is null)
        {
            RegisterStatusText.Text = "La caisse principale est indisponible.";
            RegisterActionButton.Content = "Actualiser";
            return;
        }

        if (_openRegisterSession is null)
        {
            RegisterStatusText.Text =
                $"{_registerOverview.RegisterName} · fermée · ouvrez une session avant d'encaisser.";
            RegisterActionButton.Content = "Ouvrir la caisse";
            RegisterCashBox.Header = "Fond initial (DZD)";
        }
        else
        {
            RegisterStatusText.Text =
                $"{_registerOverview.RegisterName} · ouverte par {_openRegisterSession.OpenedByName} · " +
                $"fond initial : {FormatMoney(_openRegisterSession.OpeningCashMinor)}";
            RegisterActionButton.Content = "Clôturer la caisse";
            RegisterCashBox.Header = "Espèces comptées (DZD)";
        }
    }

    private async void RegisterAction_Click(object sender, RoutedEventArgs e)
    {
        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        if (!TryParseDzdToMinor(RegisterCashBox.Text, out var cashMinor) || cashMinor < 0)
        {
            RegisterStatusText.Text = "Saisissez un montant DZD valide et positif.";
            return;
        }

        SetBusy(true);
        try
        {
            if (_openRegisterSession is null)
            {
                _openRegisterSession = await _storeApi.OpenRegisterAsync(
                    sessionToken, deviceId, deviceToken, storeId, cashMinor);
                RegisterCashBox.Text = string.Empty;
                SaleResultText.Text = "Session de caisse ouverte. Les ventes seront enregistrées localement dans PostgreSQL.";
            }
            else
            {
                if (_posCart.Count > 0)
                {
                    RegisterStatusText.Text =
                        "Clôture bloquée : encaissez, suspendez ou abandonnez le ticket actif avant de fermer la caisse.";
                    return;
                }

                var close = await _storeApi.CloseRegisterAsync(
                    sessionToken,
                    deviceId,
                    deviceToken,
                    storeId,
                    _openRegisterSession.Id,
                    cashMinor,
                    string.IsNullOrWhiteSpace(VarianceNoteBox.Text)
                        ? null
                        : VarianceNoteBox.Text.Trim());

                _openRegisterSession = null;
                _currentDraftId = null;
                _currentDraftRevision = 0;
                RegisterCashBox.Text = string.Empty;
                VarianceNoteBox.Text = string.Empty;
                SaleResultText.Text =
                    $"Clôture enregistrée · {close?.ZReport.TicketCount ?? 0} ticket(s) · " +
                    $"CA TTC : {FormatMoney(close?.ZReport.GrossTtcMinor ?? 0)} · " +
                    $"Écart : {FormatMoney(close?.ZReport.VarianceMinor ?? 0)}.";
            }

            await RefreshRegisterAfterMutationAsync(sessionToken, deviceId, deviceToken, storeId);
        }
        catch (Exception exception)
        {
            RegisterStatusText.Text = $"Opération de caisse refusée : {exception.Message}";
        }
        finally
        {
            SetBusy(false);
        }
    }

    private async Task RefreshRegisterAfterMutationAsync(
        string sessionToken,
        string deviceId,
        string deviceToken,
        string storeId)
    {
        _registerOverview = await _storeApi.GetCurrentRegisterAsync(
            sessionToken, deviceId, deviceToken, storeId);
        _openRegisterSession = _registerOverview?.OpenSession;
        UpdateRegisterStatus();
    }

    private async void SearchProducts_Click(object sender, RoutedEventArgs e)
    {
        await SearchProductsAsync();
    }

    private async void ProductSearch_KeyDown(object sender, Microsoft.UI.Xaml.Input.KeyRoutedEventArgs e)
    {
        if (e.Key == Windows.System.VirtualKey.Enter)
        {
            e.Handled = true;
            await SearchProductsAsync();
        }
    }

    private async Task SearchProductsAsync()
    {
        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        var query = ProductSearchBox.Text.Trim();
        try
        {
            if (!string.IsNullOrWhiteSpace(query) &&
                !query.Any(char.IsWhiteSpace))
            {
                try
                {
                    var scanned = await _storeApi.ScanProductAsync(
                        sessionToken, deviceId, deviceToken, storeId, query);
                    if (scanned is not null)
                    {
                        AddProductToTicket(scanned);
                        ProductSearchBox.Text = string.Empty;
                        return;
                    }
                }
                catch (StoreApiException exception) when (
                    exception.StatusCode == HttpStatusCode.NotFound)
                {
                    // No exact barcode match: fall back to catalog search.
                }
            }

            var products = await _storeApi.ListProductsAsync(
                sessionToken, deviceId, deviceToken, storeId, query);
            ReplaceProducts(products ?? []);
            RegisterStatusText.Text =
                $"{products?.Length ?? 0} article(s) trouvé(s) dans {_registerOverview?.StoreName ?? "le magasin"}.";
        }
        catch (Exception exception)
        {
            SaleResultText.Text = $"Recherche catalogue impossible : {exception.Message}";
        }
    }

    private void Product_ItemClick(object sender, ItemClickEventArgs e)
    {
        if (e.ClickedItem is PosProductListItem item)
        {
            AddProductToTicket(item.Product);
        }
    }

    private void AddProductToTicket(ProductWithStockDto product)
    {
        if (_openRegisterSession is null)
        {
            SaleResultText.Text = "Ouvrez la caisse avant d'ajouter des articles au ticket.";
            return;
        }

        if (!product.IsActive)
        {
            SaleResultText.Text = "Cet article est désactivé.";
            return;
        }

        var existing = _posCart.FirstOrDefault(line => line.Product.Id == product.Id);
        if (existing is not null)
        {
            existing.Quantity += 1;
        }
        else
        {
            _posCart.Add(new PosCartLine(product, 1));
        }

        _pendingSaleSignature = null;
        RefreshCartSummary();
        AnimateBounceY(CartTotalText, -5d, 210);
        SetCompanionMood(CompanionMood.Happy, 1.0f);
    }

    private void DecreaseCartLine_Click(object sender, RoutedEventArgs e)
    {
        if (CartListView.SelectedItem is not PosCartLine selected)
        {
            SaleResultText.Text = "Sélectionnez une ligne du ticket.";
            return;
        }

        if (selected.Quantity <= 1)
        {
            _posCart.Remove(selected);
        }
        else
        {
            selected.Quantity -= 1;
        }

        _pendingSaleSignature = null;
        RefreshCartSummary();
    }

    private void IncreaseCartLine_Click(object sender, RoutedEventArgs e)
    {
        if (CartListView.SelectedItem is not PosCartLine selected)
        {
            SaleResultText.Text = "Sélectionnez une ligne du ticket.";
            return;
        }

        selected.Quantity += 1;
        _pendingSaleSignature = null;
        RefreshCartSummary();
    }

    private void ClearCart_Click(object sender, RoutedEventArgs e)
    {
        _posCart.Clear();
        _currentDraftId = null;
        _currentDraftRevision = 0;
        _pendingSaleSignature = null;
        _pendingSaleIdempotencyKey = null;
        DiscountBox.Text = string.Empty;
        TenderedBox.Text = string.Empty;
        CustomerNameBox.Text = string.Empty;
        RefreshCartSummary();
        SaleResultText.Text = "Ticket vidé.";
        ShowCompanionMessage("Ticket vidé. Prêt pour le suivant !", CompanionMood.Idle, 2.8f);
    }

    private void RemoveCartLine_Click(object sender, RoutedEventArgs e)
    {
        if (CartListView.SelectedItem is not PosCartLine selected)
        {
            SaleResultText.Text = "Sélectionnez une ligne du ticket à retirer.";
            return;
        }

        _posCart.Remove(selected);
        _pendingSaleSignature = null;
        RefreshCartSummary();
    }

    private void CartTotals_TextChanged(object sender, TextChangedEventArgs e)
    {
        RefreshCartSummary();
    }

    private void PaymentMethod_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        var method = (PaymentMethodBox.SelectedItem as ComboBoxItem)?.Tag as string ?? "cash";
        MixedPaymentNoticeText.Visibility = method == "mixed" ? Visibility.Visible : Visibility.Collapsed;
        RefreshCartSummary();
    }

    private void RefreshCartSummary()
    {
        var itemCount = _posCart.Sum(line => line.Quantity);
        var subtotal = _posCart.Sum(line => checked((long)Math.Round(line.Product.UnitPriceMinor * line.Quantity, 0, MidpointRounding.AwayFromZero)));
        var discount = 0L;
        if (_canApplyDiscount && !string.IsNullOrWhiteSpace(DiscountBox.Text))
        {
            if (!TryParseDzdToMinor(DiscountBox.Text, out discount))
            {
                CartSummaryText.Text = $"{itemCount:0.###} article(s) · Remise invalide";
                CartTotalText.Text = "Vérifiez la remise saisie.";
                CartTaxBreakdownText.Text = "Net HT : — · TVA incluse : — · Rendu : —";
                return;
            }
        }

        var clampedDiscount = Math.Clamp(discount, 0L, Math.Max(0L, subtotal));
        var total = Math.Max(0L, subtotal - clampedDiscount);

        // Inclusive VAT breakdown with proportional discount allocation per line (integer minor units).
        long totalVat = 0;
        long remainingDiscount = clampedDiscount;
        for (var i = 0; i < _posCart.Count; i++)
        {
            var line = _posCart[i];
            var lineGross = (long)Math.Round(line.Product.UnitPriceMinor * line.Quantity, 0, MidpointRounding.AwayFromZero);
            long lineDiscount = 0;
            if (subtotal > 0 && clampedDiscount > 0)
            {
                lineDiscount = i == _posCart.Count - 1
                    ? remainingDiscount
                    : (long)Math.Round((decimal)clampedDiscount * lineGross / subtotal, 0, MidpointRounding.AwayFromZero);
                lineDiscount = Math.Clamp(lineDiscount, 0L, Math.Min(lineGross, remainingDiscount));
                remainingDiscount -= lineDiscount;
            }

            var netLineGross = lineGross - lineDiscount;
            var taxBps = Math.Max(0L, line.Product.TaxBps);
            if (taxBps > 0 && netLineGross > 0)
            {
                var lineHt = (long)Math.Round((decimal)netLineGross * 10000m / (10000m + taxBps), 0, MidpointRounding.AwayFromZero);
                totalVat += netLineGross - lineHt;
            }
        }

        var netHt = Math.Max(0L, total - totalVat);
        var changeDue = 0L;
        var method = (PaymentMethodBox.SelectedItem as ComboBoxItem)?.Tag as string ?? "cash";
        if (method == "cash" && !string.IsNullOrWhiteSpace(TenderedBox.Text) &&
            TryParseDzdToMinor(TenderedBox.Text, out var tendered) && tendered > total)
        {
            changeDue = tendered - total;
        }

        CartSummaryText.Text = $"{itemCount:0.###} article(s) · Sous-total estimé : {FormatMoney(subtotal)}";
        CartTaxBreakdownText.Text = $"Net HT : {FormatMoney(netHt)} · TVA incluse : {FormatMoney(totalVat)} · Rendu : {FormatMoney(changeDue)}";
        CartTotalText.Text = $"Total estimé : {FormatMoney(total)}";
    }

    private async void Checkout_Click(object sender, RoutedEventArgs e)
    {
        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        if (_openRegisterSession is null)
        {
            SaleResultText.Text = "Ouvrez une session de caisse avant de valider la vente.";
            return;
        }

        if (_activeStoreAccess?.Permissions.Contains("sales.create", StringComparer.Ordinal) != true)
        {
            SaleResultText.Text = "Permission sales.create requise.";
            return;
        }

        if (_posCart.Count == 0)
        {
            SaleResultText.Text = "Le ticket est vide.";
            return;
        }

        if (_checkoutInProgress)
        {
            return;
        }

        var subtotal = _posCart.Sum(line => checked((long)Math.Round(line.Product.UnitPriceMinor * line.Quantity, 0, MidpointRounding.AwayFromZero)));
        if (!TryGetDiscountMinor(out var discountMinor, out var discountError))
        {
            SaleResultText.Text = discountError;
            return;
        }

        if (discountMinor < 0 || discountMinor > subtotal)
        {
            SaleResultText.Text = "La remise doit être comprise entre 0 et le sous-total du ticket.";
            return;
        }

        var payment = (PaymentMethodBox.SelectedItem as ComboBoxItem)?.Tag as string ?? "cash";
        var estimatedTotal = subtotal - discountMinor;
        long tenderedMinor;
        if (string.IsNullOrWhiteSpace(TenderedBox.Text))
        {
            tenderedMinor = estimatedTotal;
        }
        else if (!TryParseDzdToMinor(TenderedBox.Text, out tenderedMinor))
        {
            SaleResultText.Text = "Le montant reçu n'est pas un montant DZD valide.";
            return;
        }

        if (payment == "cash" && tenderedMinor < estimatedTotal)
        {
            SaleResultText.Text = "Le montant reçu est inférieur au total à encaisser.";
            return;
        }

        var customerName = string.IsNullOrWhiteSpace(CustomerNameBox.Text)
            ? null
            : CustomerNameBox.Text.Trim();
        var items = _posCart.Select(line =>
            new SaleItemRequest(line.Product.Id, line.Quantity)).ToArray();
        var signature = string.Join("|", items
            .OrderBy(item => item.ProductId, StringComparer.Ordinal)
            .Select(item => $"{item.ProductId}:{item.Quantity.ToString(CultureInfo.InvariantCulture)}")) +
            $"|{discountMinor}|{payment}|{tenderedMinor}|{customerName}";
        if (!string.Equals(signature, _pendingSaleSignature, StringComparison.Ordinal) ||
            string.IsNullOrWhiteSpace(_pendingSaleIdempotencyKey))
        {
            _pendingSaleSignature = signature;
            _pendingSaleIdempotencyKey = Guid.NewGuid().ToString("N");
        }

        _checkoutInProgress = true;
        SetBusy(true);
        SaleResultText.Text = "Validation de la vente par le serveur local…";
        SetCompanionMood(CompanionMood.Thinking, 3.0f);
        try
        {
            var result = await _storeApi.FinalizeSaleAsync(
                sessionToken,
                deviceId,
                deviceToken,
                storeId,
                new FinalizeSaleRequest(
                    _pendingSaleIdempotencyKey,
                    payment,
                    tenderedMinor,
                    discountMinor,
                    customerName,
                    items,
                    IsOnline: false));

            if (result?.Sale is null)
            {
                throw new InvalidOperationException("Le serveur n'a pas confirmé la vente.");
            }

            var sale = result.Sale;
            _lastCompletedSale = sale;
            SaleResultText.Text =
                $"Vente confirmée · Ticket {sale.Receipt} · Total {FormatMoney(sale.Total)} · " +
                $"Rendu {FormatMoney(sale.ChangeDue)}" +
                (result.Replayed ? " · Réponse idempotente récupérée." : ".");
            TriggerCompanionCelebration($"Ticket {sale.Receipt} validé ! Total {FormatMoney(sale.Total)}.");

            var completedDraftId = _currentDraftId;
            if (!string.IsNullOrWhiteSpace(completedDraftId))
            {
                try
                {
                    await _storeApi.DeleteTicketDraftAsync(
                        sessionToken, deviceId, deviceToken, storeId, completedDraftId);
                }
                catch (Exception draftCleanupException)
                {
                    SaleResultText.Text +=
                        Environment.NewLine +
                        $"Attention : le ticket suspendu d'origine n'a pas pu être supprimé : {draftCleanupException.Message}";
                }
            }

            try
            {
                var preview = await _storeApi.GetSaleReceiptPreviewAsync(
                    sessionToken, deviceId, deviceToken, storeId, sale.Id);
                if (!string.IsNullOrWhiteSpace(preview?.ReceiptText))
                {
                    SaleResultText.Text += Environment.NewLine + preview.ReceiptText;
                }
            }
            catch (Exception receiptException)
            {
                SaleResultText.Text +=
                    Environment.NewLine + $"Aperçu ticket indisponible : {receiptException.Message}";
            }

            _posCart.Clear();
            _currentDraftId = null;
            _currentDraftRevision = 0;
            _pendingSaleSignature = null;
            _pendingSaleIdempotencyKey = null;
            CustomerNameBox.Text = string.Empty;
            DiscountBox.Text = string.Empty;
            TenderedBox.Text = string.Empty;
            await LoadPosWorkspaceAsync();
        }
        catch (Exception exception)
        {
            // Keep the cart and idempotency key intact: a network timeout may have occurred
            // after the server committed the sale. Retrying the unchanged payload is safe.
            SaleResultText.Text =
                $"Vente non confirmée : {exception.Message}. Le ticket est conservé ; " +
                "réessayez sans modifier son contenu pour utiliser la même clé d'idempotence.";
            ShowCompanionMessage("Vente non confirmée : le ticket est conservé.", CompanionMood.Error, 5.5f);
        }
        finally
        {
            _checkoutInProgress = false;
            SetBusy(false);
        }
    }

    private async void LoadZReport_Click(object sender, RoutedEventArgs e)
    {
        if (_openRegisterSession is null ||
            !TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            SaleResultText.Text = "Une session ouverte est nécessaire pour charger le rapport Z.";
            return;
        }

        try
        {
            var report = await _storeApi.GetSessionZReportAsync(
                sessionToken, deviceId, deviceToken, storeId, _openRegisterSession.Id);
            if (report is not null)
            {
                await ShowZReportDialogAsync(report);
            }
            SaleResultText.Text =
                $"Rapport Z provisoire · {report?.TicketCount ?? 0} ticket(s) · " +
                $"TTC : {FormatMoney(report?.GrossTtcMinor ?? 0)} · " +
                $"TVA : {FormatMoney(report?.VatMinor ?? 0)} · " +
                $"Espèces attendues : {FormatMoney(report?.ExpectedCashMinor ?? 0)}.";
        }
        catch (Exception exception)
        {
            SaleResultText.Text = $"Rapport Z indisponible : {exception.Message}";
        }
    }

    private async void ViewLastReceipt_Click(object sender, RoutedEventArgs e)
    {
        if (_lastCompletedSale is null)
        {
            SaleResultText.Text = "Aucun ticket finalisé dans cette session. Sélectionnez une vente dans Tickets & Retours.";
            return;
        }

        await ShowReceiptDialogAsync(_lastCompletedSale.Id, _lastCompletedSale.Receipt);
    }

    private async void PrintLastReceipt_Click(object sender, RoutedEventArgs e)
    {
        if (_lastCompletedSale is null)
        {
            SaleResultText.Text = "Aucun ticket finalisé à imprimer dans cette session.";
            return;
        }

        await PrintSaleViaConfiguredPrinterAsync(_lastCompletedSale.Id, _lastCompletedSale.Receipt, SaleResultText);
    }

    private async void SuspendTicket_Click(object sender, RoutedEventArgs e)
    {
        if (_openRegisterSession is null ||
            !TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            SaleResultText.Text = "Ouvrez la caisse pour suspendre un ticket.";
            return;
        }

        if (_posCart.Count == 0)
        {
            SaleResultText.Text = "Le ticket est vide.";
            return;
        }

        if (!TryGetDiscountMinor(out var discountMinor, out var discountError))
        {
            SaleResultText.Text = discountError;
            return;
        }

        var payment = (PaymentMethodBox.SelectedItem as ComboBoxItem)?.Tag as string ?? "cash";
        var payload = JsonSerializer.SerializeToElement(new
        {
            items = _posCart.Select(line => new
            {
                product_id = line.Product.Id,
                quantity = line.Quantity
            }).ToArray(),
            discount_minor = discountMinor,
            payment_method = payment,
            amount_tendered_minor = TryParseDzdToMinor(TenderedBox.Text, out var tendered)
                ? tendered
                : 0,
            customer_name = CustomerNameBox.Text.Trim()
        });

        var draftId = _currentDraftId ?? Guid.NewGuid().ToString();
        var label = string.IsNullOrWhiteSpace(CustomerNameBox.Text)
            ? $"Ticket suspendu · {DateTime.Now:dd/MM HH:mm}"
            : CustomerNameBox.Text.Trim();

        try
        {
            var saved = await _storeApi.SaveTicketDraftAsync(
                sessionToken,
                deviceId,
                deviceToken,
                storeId,
                new SavePosTicketDraftRequest(
                    draftId, label, payload, _currentDraftRevision));

            if (saved is null)
            {
                throw new InvalidOperationException("Le serveur n'a pas retourné le ticket suspendu.");
            }

            _posCart.Clear();
            _currentDraftId = null;
            _currentDraftRevision = 0;
            _pendingSaleSignature = null;
            DiscountBox.Text = string.Empty;
            TenderedBox.Text = string.Empty;
            CustomerNameBox.Text = string.Empty;
            await RefreshTicketDraftsAsync(sessionToken, deviceId, deviceToken, storeId);
            RefreshCartSummary();
            SaleResultText.Text = $"Ticket « {saved.Label} » suspendu et enregistré localement.";
        }
        catch (StoreApiException exception) when (exception.StatusCode == HttpStatusCode.Conflict)
        {
            await RefreshTicketDraftsAsync(sessionToken, deviceId, deviceToken, storeId);
            SaleResultText.Text =
                "Conflit de révision sur ce ticket suspendu : la liste des brouillons a été actualisée. Vérifiez et suspendez à nouveau (votre panier est conservé).";
        }
        catch (Exception exception)
        {
            SaleResultText.Text = $"Impossible de suspendre le ticket : {exception.Message}";
        }
    }

    private async Task RefreshTicketDraftsAsync(
        string sessionToken, string deviceId, string deviceToken, string storeId)
    {
        var drafts = await _storeApi.ListTicketDraftsAsync(
            sessionToken, deviceId, deviceToken, storeId);
        ReplaceTicketDrafts(drafts ?? []);
    }

    private async void LoadDraft_Click(object sender, RoutedEventArgs e)
    {
        if (TicketDraftComboBox.SelectedItem is not TicketDraftOption option)
        {
            SaleResultText.Text = "Sélectionnez un ticket suspendu à reprendre.";
            return;
        }

        if (_posCart.Count > 0)
        {
            SaleResultText.Text = "Suspendez ou videz le ticket actuel avant d'en reprendre un autre.";
            return;
        }

        if (_openRegisterSession is null)
        {
            SaleResultText.Text = "Ouvrez la caisse avant de reprendre un ticket suspendu.";
            return;
        }

        try
        {
            var items = option.Draft.Payload.GetProperty("items");
            var requiredProductIds = items.EnumerateArray()
                .Select(entry => entry.GetProperty("product_id").GetString())
                .Where(id => !string.IsNullOrWhiteSpace(id))
                .ToHashSet(StringComparer.Ordinal);
            if (requiredProductIds.Any(id =>
                    !_posProducts.Any(item => item.Product.Id == id)))
            {
                if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                        out var deviceToken, out var storeId))
                {
                    return;
                }

                var fullCatalog = await _storeApi.ListProductsAsync(
                    sessionToken, deviceId, deviceToken, storeId);
                ReplaceProducts(fullCatalog ?? []);
            }

            var restored = new List<PosCartLine>();
            foreach (var entry in items.EnumerateArray())
            {
                var productId = entry.GetProperty("product_id").GetString();
                var quantity = entry.GetProperty("quantity").GetDouble();
                var product = _allPosProducts.FirstOrDefault(item => item.Id == productId);
                if (product is null)
                {
                    throw new InvalidOperationException(
                        $"Le produit {productId} du ticket suspendu n'est plus disponible dans le catalogue actif.");
                }
                if (!double.IsFinite(quantity) || quantity <= 0)
                {
                    throw new InvalidOperationException("Une quantité du ticket suspendu est invalide.");
                }
                restored.Add(new PosCartLine(product, quantity));
            }

            _posCart.Clear();
            foreach (var line in restored)
            {
                _posCart.Add(line);
            }

            _currentDraftId = option.Draft.Id;
            _currentDraftRevision = option.Draft.Revision;
            DiscountBox.Text = ReadOptionalInt64(option.Draft.Payload, "discount_minor") is long discount
                ? (discount / 100m).ToString("0.00", CultureInfo.InvariantCulture)
                : string.Empty;
            CustomerNameBox.Text = ReadOptionalString(option.Draft.Payload, "customer_name") ?? string.Empty;
            TenderedBox.Text = ReadOptionalInt64(option.Draft.Payload, "amount_tendered_minor") is long tendered
                ? (tendered / 100m).ToString("0.00", CultureInfo.InvariantCulture)
                : string.Empty;
            var payment = ReadOptionalString(option.Draft.Payload, "payment_method");
            var paymentIndex = payment switch { "cash" => 0, "card" => 1, "mixed" => 2, _ => 0 };
            PaymentMethodBox.SelectedIndex = paymentIndex;
            _pendingSaleSignature = null;
            RefreshCartSummary();
            SaleResultText.Text = $"Ticket suspendu « {option.Draft.Label} » repris (révision {option.Draft.Revision}).";
        }
        catch (Exception exception)
        {
            SaleResultText.Text = $"Reprise impossible : {exception.Message}";
        }
    }

    private async void DeleteDraft_Click(object sender, RoutedEventArgs e)
    {
        if (TicketDraftComboBox.SelectedItem is not TicketDraftOption option)
        {
            SaleResultText.Text = "Sélectionnez un ticket suspendu à supprimer.";
            return;
        }

        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        if (_currentDraftId == option.Draft.Id && _posCart.Count > 0)
        {
            SaleResultText.Text = "Ce ticket est actuellement repris. Suspendez ou abandonnez d'abord ses modifications.";
            return;
        }

        try
        {
            await _storeApi.DeleteTicketDraftAsync(
                sessionToken, deviceId, deviceToken, storeId, option.Draft.Id);
            await RefreshTicketDraftsAsync(sessionToken, deviceId, deviceToken, storeId);
            if (_currentDraftId == option.Draft.Id)
            {
                _currentDraftId = null;
                _currentDraftRevision = 0;
            }
            SaleResultText.Text = $"Ticket suspendu « {option.Draft.Label} » supprimé.";
        }
        catch (Exception exception)
        {
            SaleResultText.Text = $"Suppression du ticket suspendu impossible : {exception.Message}";
        }
    }

    private bool TryGetBusinessCredentials(
        out string sessionToken,
        out string deviceId,
        out string deviceToken,
        out string storeId)
    {
        sessionToken = _sessionToken ?? string.Empty;
        deviceId = _installationId ?? string.Empty;
        deviceToken = _deviceToken ?? string.Empty;
        storeId = _activeStoreId ?? string.Empty;
        if (string.IsNullOrWhiteSpace(sessionToken) ||
            string.IsNullOrWhiteSpace(deviceId) ||
            string.IsNullOrWhiteSpace(deviceToken) ||
            string.IsNullOrWhiteSpace(storeId))
        {
            SaleResultText.Text = "Session, terminal ou magasin non autorisé. Reconnectez-vous.";
            return false;
        }

        return true;
    }

    private bool TryGetDiscountMinor(out long discountMinor, out string error)
    {
        error = string.Empty;
        discountMinor = 0;
        if (!_canApplyDiscount || string.IsNullOrWhiteSpace(DiscountBox.Text))
        {
            return true;
        }

        if (!TryParseDzdToMinor(DiscountBox.Text, out discountMinor))
        {
            error = "Montant de remise invalide.";
            return false;
        }

        return true;
    }

    private static long ReadOptionalInt64(JsonElement payload, string propertyName)
    {
        return payload.TryGetProperty(propertyName, out var value) &&
               value.ValueKind == JsonValueKind.Number &&
               value.TryGetInt64(out var number)
            ? number
            : 0;
    }

    private static string? ReadOptionalString(JsonElement payload, string propertyName)
    {
        return payload.TryGetProperty(propertyName, out var value) &&
               value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : null;
    }

    private static bool TryParseDzdToMinor(string? text, out long minor)
    {
        minor = 0;
        if (string.IsNullOrWhiteSpace(text))
        {
            return true;
        }

        var styles = NumberStyles.Number;
        var culture = CultureInfo.GetCultureInfo("fr-DZ");
        if (!decimal.TryParse(text.Trim(), styles, culture, out var amount) &&
            !decimal.TryParse(text.Trim(), styles, CultureInfo.InvariantCulture, out amount))
        {
            return false;
        }

        if (amount < 0 || amount > long.MaxValue / 100m)
        {
            return false;
        }

        minor = decimal.ToInt64(decimal.Round(amount * 100m, 0, MidpointRounding.AwayFromZero));
        return true;
    }

    private static string FormatMoney(long minor) =>
        (minor / 100m).ToString("#,##0.00", CultureInfo.GetCultureInfo("fr-DZ")) + " DZD";

    private async Task LoadCatalogWorkspaceAsync()
    {
        if (_isLoadingCatalog)
        {
            return;
        }

        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            CatalogStatusText.Text = "Session, terminal et magasin autorisés requis.";
            return;
        }

        if (_activeStoreAccess?.Permissions.Contains("products.manage", StringComparer.Ordinal) != true)
        {
            CatalogStatusText.Text = "Permission products.manage requise pour administrer le catalogue.";
            return;
        }

        _isLoadingCatalog = true;
        CatalogStatusText.Text = "Chargement du catalogue…";
        try
        {
            var products = await _storeApi.ListProductsAsync(
                sessionToken, deviceId, deviceToken, storeId, CatalogSearchBox.Text.Trim());
            ReplaceCatalogProducts(products ?? []);
            CatalogStatusText.Text = $"{_catalogProducts.Count} article(s) actif(s) dans ce magasin.";
        }
        catch (Exception exception)
        {
            CatalogStatusText.Text = $"Chargement catalogue impossible : {exception.Message}";
        }
        finally
        {
            _isLoadingCatalog = false;
        }
    }

    private void ReplaceCatalogProducts(IEnumerable<ProductWithStockDto> products)
    {
        _catalogProducts.Clear();
        foreach (var product in products.OrderBy(item => item.Name, StringComparer.CurrentCultureIgnoreCase))
        {
            _catalogProducts.Add(new PosProductListItem(product));
        }
    }

    private async void CatalogSearch_Click(object sender, RoutedEventArgs e)
    {
        await LoadCatalogWorkspaceAsync();
    }

    private async void CatalogRefresh_Click(object sender, RoutedEventArgs e)
    {
        CatalogSearchBox.Text = string.Empty;
        await LoadCatalogWorkspaceAsync();
    }

    private async void CatalogSearch_KeyDown(object sender, Microsoft.UI.Xaml.Input.KeyRoutedEventArgs e)
    {
        if (e.Key == Windows.System.VirtualKey.Enter)
        {
            e.Handled = true;
            await LoadCatalogWorkspaceAsync();
        }
    }

    private void CatalogProduct_ItemClick(object sender, ItemClickEventArgs e)
    {
        if (e.ClickedItem is not PosProductListItem item)
        {
            return;
        }

        _selectedCatalogProduct = item.Product;
        ProductSkuBox.Text = item.Product.Sku;
        ProductBarcodeBox.Text = item.Product.Barcode;
        ProductNameBox.Text = item.Product.Name;
        ProductNameArBox.Text = item.Product.NameAr ?? string.Empty;
        ProductCategoryBox.Text = item.Product.Category;
        ProductDescriptionBox.Text = item.Product.Description ?? string.Empty;
        ProductUnitBox.Text = item.Product.Unit;
        ProductPriceBox.Text = (item.Product.UnitPriceMinor / 100m).ToString("0.00", CultureInfo.InvariantCulture);
        ProductCostBox.Text = (item.Product.CostPriceMinor / 100m).ToString("0.00", CultureInfo.InvariantCulture);
        ProductTaxBox.Text = item.Product.TaxBps.ToString(CultureInfo.InvariantCulture);
        ProductActiveCheckBox.IsChecked = item.Product.IsActive;
        ProductPublicCheckBox.IsChecked = item.Product.IsPublic;
        ProductOfflineCheckBox.IsChecked = item.Product.AllowOfflineSale;
        ProductInitialStockBox.Text = string.Empty;
        CatalogStatusText.Text = $"Produit sélectionné · version {item.Product.Version}. Les modifications concurrentes seront refusées.";
    }

    private async void CreateProduct_Click(object sender, RoutedEventArgs e)
    {
        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        if (!HasStorePermission("products.manage"))
        {
            CatalogStatusText.Text = "Permission products.manage requise.";
            return;
        }

        if (!TryReadProductForm(out var priceMinor, out var costMinor, out var taxBps, out var initialStock))
        {
            return;
        }

        if (string.IsNullOrWhiteSpace(ProductSkuBox.Text) ||
            string.IsNullOrWhiteSpace(ProductNameBox.Text))
        {
            CatalogStatusText.Text = "Le SKU et le nom du produit sont obligatoires.";
            return;
        }

        SetBusy(true);
        try
        {
            var created = await _storeApi.CreateProductAsync(
                sessionToken, deviceId, deviceToken, storeId,
                new CreateProductRequest(
                    ProductSkuBox.Text.Trim(),
                    ProductBarcodeBox.Text.Trim(),
                    ProductNameBox.Text.Trim(),
                    string.IsNullOrWhiteSpace(ProductNameArBox.Text) ? null : ProductNameArBox.Text.Trim(),
                    ProductCategoryBox.Text.Trim(),
                    ProductDescriptionBox.Text.Trim(),
                    string.IsNullOrWhiteSpace(ProductUnitBox.Text) ? "unit" : ProductUnitBox.Text.Trim(),
                    priceMinor,
                    costMinor,
                    taxBps,
                    ProductOfflineCheckBox.IsChecked == true,
                    ProductPublicCheckBox.IsChecked == true,
                    initialStock));

            if (created is null)
            {
                throw new InvalidOperationException("Le serveur n'a pas retourné le produit créé.");
            }

            CatalogStatusText.Text = $"Produit {created.Sku} créé · stock initial : {created.QuantityOnHand:0.###}.";
            ClearProductForm();
            await LoadCatalogWorkspaceAsync();
        }
        catch (Exception exception)
        {
            CatalogStatusText.Text = $"Création impossible : {exception.Message}";
        }
        finally
        {
            SetBusy(false);
        }
    }

    private async void UpdateProduct_Click(object sender, RoutedEventArgs e)
    {
        if (_selectedCatalogProduct is null)
        {
            CatalogStatusText.Text = "Sélectionnez un produit avant d'enregistrer ses modifications.";
            return;
        }

        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        if (!HasStorePermission("products.manage"))
        {
            CatalogStatusText.Text = "Permission products.manage requise.";
            return;
        }

        if (!TryReadProductForm(out var priceMinor, out var costMinor, out var taxBps, out _))
        {
            return;
        }

        if (string.IsNullOrWhiteSpace(ProductSkuBox.Text) ||
            string.IsNullOrWhiteSpace(ProductNameBox.Text))
        {
            CatalogStatusText.Text = "Le SKU et le nom du produit sont obligatoires.";
            return;
        }

        SetBusy(true);
        try
        {
            var updated = await _storeApi.UpdateProductAsync(
                sessionToken, deviceId, deviceToken, storeId, _selectedCatalogProduct.Id,
                new UpdateProductRequest(
                    _selectedCatalogProduct.Version,
                    ProductSkuBox.Text.Trim(),
                    ProductBarcodeBox.Text.Trim(),
                    ProductNameBox.Text.Trim(),
                    ProductNameArBox.Text.Trim(),
                    ProductCategoryBox.Text.Trim(),
                    ProductDescriptionBox.Text.Trim(),
                    string.IsNullOrWhiteSpace(ProductUnitBox.Text) ? "unit" : ProductUnitBox.Text.Trim(),
                    priceMinor,
                    costMinor,
                    taxBps,
                    ProductOfflineCheckBox.IsChecked == true,
                    ProductPublicCheckBox.IsChecked == true,
                    ProductActiveCheckBox.IsChecked == true));

            if (updated is null)
            {
                throw new InvalidOperationException("Le serveur n'a pas retourné le produit modifié.");
            }

            _selectedCatalogProduct = updated;
            CatalogStatusText.Text = $"Produit {updated.Sku} enregistré · nouvelle version {updated.Version}.";
            await LoadCatalogWorkspaceAsync();
        }
        catch (Exception exception)
        {
            CatalogStatusText.Text = $"Modification refusée : {exception.Message}";
        }
        finally
        {
            SetBusy(false);
        }
    }

    private void ClearProductForm_Click(object sender, RoutedEventArgs e) => ClearProductForm();

    private void ClearProductForm()
    {
        _selectedCatalogProduct = null;
        ProductSkuBox.Text = string.Empty;
        ProductBarcodeBox.Text = string.Empty;
        ProductNameBox.Text = string.Empty;
        ProductNameArBox.Text = string.Empty;
        ProductCategoryBox.Text = string.Empty;
        ProductDescriptionBox.Text = string.Empty;
        ProductUnitBox.Text = "unit";
        ProductPriceBox.Text = string.Empty;
        ProductCostBox.Text = string.Empty;
        ProductTaxBox.Text = string.Empty;
        ProductInitialStockBox.Text = string.Empty;
        ProductActiveCheckBox.IsChecked = true;
        ProductPublicCheckBox.IsChecked = true;
        ProductOfflineCheckBox.IsChecked = true;
    }

    private bool TryReadProductForm(
        out long priceMinor,
        out long costMinor,
        out long? taxBps,
        out double? initialStock)
    {
        priceMinor = 0;
        costMinor = 0;
        taxBps = null;
        initialStock = null;

        if (!TryParseDzdToMinor(ProductPriceBox.Text, out priceMinor) ||
            !TryParseDzdToMinor(ProductCostBox.Text, out costMinor))
        {
            CatalogStatusText.Text = "Prix et coût doivent être des montants DZD valides.";
            return false;
        }

        if (!string.IsNullOrWhiteSpace(ProductTaxBox.Text))
        {
            if (!long.TryParse(ProductTaxBox.Text.Trim(), NumberStyles.Integer,
                    CultureInfo.InvariantCulture, out var parsedTax) ||
                parsedTax < 0 || parsedTax > 10000)
            {
                CatalogStatusText.Text = "La TVA doit être exprimée en points de base entre 0 et 10000. Laissez vide pour conserver la valeur par défaut du serveur.";
                return false;
            }
            taxBps = parsedTax;
        }

        if (!string.IsNullOrWhiteSpace(ProductInitialStockBox.Text))
        {
            if (!TryParseQuantity(ProductInitialStockBox.Text, out var parsedStock) || parsedStock < 0)
            {
                CatalogStatusText.Text = "Le stock initial doit être une quantité positive ou nulle.";
                return false;
            }
            initialStock = parsedStock;
        }

        return true;
    }

    private async Task LoadStockWorkspaceAsync()
    {
        if (_isLoadingStock)
        {
            return;
        }

        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            StockActionStatusText.Text = "Session, terminal et magasin autorisés requis.";
            return;
        }

        if (!HasStorePermission("stock.adjust", "products.manage"))
        {
            StockActionStatusText.Text = "Aucune permission de lecture du stock n'est disponible.";
            return;
        }

        _isLoadingStock = true;
        StockCountStatusText.Text = "Chargement des soldes, mouvements et inventaires…";
        try
        {
            var snapshotTask = _storeApi.GetStockSnapshotAsync(
                sessionToken, deviceId, deviceToken, storeId);
            var countsTask = _storeApi.ListStockCountsAsync(
                sessionToken, deviceId, deviceToken, storeId);
            await Task.WhenAll(snapshotTask, countsTask);

            _stockSnapshot = await snapshotTask;
            var counts = await countsTask ?? [];
            ApplyStockFilter();

            if (HasStorePermission("suppliers.manage", "stock.adjust", "products.manage"))
            {
                await LoadPurchasingDataAsync();
            }
            ReplaceStockCounts(counts);
            var allBalances = _stockSnapshot?.Balances ?? [];
            StockSummaryText.Text =
                $"{allBalances.Length} référence(s) · " +
                $"Solde physique : {allBalances.Sum(item => item.QuantityOnHand):0.###} · " +
                $"Réservé : {allBalances.Sum(item => item.QuantityReserved):0.###} · " +
                $"Mouvements : {(_stockSnapshot?.RecentMovements ?? _stockSnapshot?.Movements ?? []).Length}";
            StockCountStatusText.Text = _stockSnapshot?.StockCountInProgress == true
                ? "Inventaire en cours : les ajustements directs sont bloqués par le serveur."
                : "Aucun inventaire actif sur l'entrepôt.";
            if (_selectedStockProduct is not null)
            {
                var refreshed = _stockSnapshot?.Balances.FirstOrDefault(
                    balance => balance.ProductId == _selectedStockProduct.ProductId);
                if (refreshed is not null)
                {
                    _selectedStockProduct = refreshed;
                    SelectedStockProductText.Text =
                        $"{refreshed.Name} · disponible {refreshed.AvailableQuantity:0.###} {refreshed.Unit}";
                }
            }
        }
        catch (Exception exception)
        {
            StockActionStatusText.Text = $"Chargement du stock impossible : {exception.Message}";
        }
        finally
        {
            _isLoadingStock = false;
        }
    }

    private void ReplaceStockCounts(IEnumerable<StockCountDto> counts)
    {
        _stockCounts.Clear();
        foreach (var count in counts.OrderByDescending(item => item.CreatedAt, StringComparer.Ordinal))
        {
            _stockCounts.Add(new StockCountOption(count));
        }

        var activeIndex = _stockCounts.ToList().FindIndex(item => item.Count.Status == "in_progress");
        if (activeIndex >= 0)
        {
            StockCountComboBox.SelectedIndex = activeIndex;
        }
        else if (_stockCounts.Count > 0)
        {
            StockCountComboBox.SelectedIndex = 0;
        }
        RefreshSelectedStockCountLines();
    }

    private void ApplyStockFilter()
    {
        var term = StockSearchBox.Text.Trim();
        IEnumerable<StockBalanceDto> balances = _stockSnapshot?.Balances ?? [];
        IEnumerable<StockMovementDto> movements = _stockSnapshot?.RecentMovements ?? _stockSnapshot?.Movements ?? [];

        if (!string.IsNullOrWhiteSpace(term))
        {
            balances = balances.Where(b =>
                b.Name.Contains(term, StringComparison.CurrentCultureIgnoreCase) ||
                b.Sku.Contains(term, StringComparison.CurrentCultureIgnoreCase) ||
                b.Barcode.Contains(term, StringComparison.CurrentCultureIgnoreCase));
            movements = movements.Where(m =>
                m.ProductName.Contains(term, StringComparison.CurrentCultureIgnoreCase) ||
                m.Sku.Contains(term, StringComparison.CurrentCultureIgnoreCase) ||
                m.Reason.Contains(term, StringComparison.CurrentCultureIgnoreCase) ||
                m.ReferenceType.Contains(term, StringComparison.CurrentCultureIgnoreCase));
        }

        _stockBalances.Clear();
        foreach (var b in balances)
        {
            _stockBalances.Add(new StockBalanceListItem(b));
        }

        _stockMovements.Clear();
        foreach (var m in movements)
        {
            _stockMovements.Add(new StockMovementListItem(m));
        }
    }

    private void StockSearch_TextChanged(object sender, TextChangedEventArgs e)
    {
        ApplyStockFilter();
    }

    private void StockCount_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        RefreshSelectedStockCountLines();
    }

    private void RefreshSelectedStockCountLines()
    {
        _stockCountLines.Clear();
        if (StockCountComboBox.SelectedItem is not StockCountOption option)
        {
            return;
        }

        foreach (var line in option.Count.Lines.OrderBy(l => l.SnapshotName, StringComparer.CurrentCultureIgnoreCase))
        {
            _stockCountLines.Add(new StockCountLineListItem(line));
        }
    }

    private async void ExportStockCsv_Click(object sender, RoutedEventArgs e)
    {
        if (_stockSnapshot is null)
        {
            StockActionStatusText.Text = "Chargez d'abord le stock avant d'exporter.";
            return;
        }

        try
        {
            var sb = new StringBuilder();
            sb.AppendLine("row_type,sku,name,quantity_on_hand,quantity_reserved,available_quantity,unit,delta,reason,reference_type,reference_id,actor_uid,occurred_or_updated_at");
            foreach (var b in _stockSnapshot.Balances)
            {
                sb.AppendLine(string.Join(",",
                    "balance",
                    EscapeCsvCell(b.Sku),
                    EscapeCsvCell(b.Name),
                    b.QuantityOnHand.ToString("0.###", CultureInfo.InvariantCulture),
                    b.QuantityReserved.ToString("0.###", CultureInfo.InvariantCulture),
                    b.AvailableQuantity.ToString("0.###", CultureInfo.InvariantCulture),
                    EscapeCsvCell(b.Unit),
                    "",
                    "",
                    "",
                    "",
                    "",
                    EscapeCsvCell(b.UpdatedAt)));
            }

            foreach (var m in _stockSnapshot.RecentMovements ?? _stockSnapshot.Movements ?? [])
            {
                sb.AppendLine(string.Join(",",
                    "movement",
                    EscapeCsvCell(m.Sku),
                    EscapeCsvCell(m.ProductName),
                    "",
                    "",
                    "",
                    "",
                    m.Delta.ToString("0.###", CultureInfo.InvariantCulture),
                    EscapeCsvCell(m.Reason),
                    EscapeCsvCell(m.ReferenceType),
                    EscapeCsvCell(m.ReferenceId),
                    EscapeCsvCell(m.ActorUid),
                    EscapeCsvCell(m.CreatedAt)));
            }

            var path = await SaveAndCopyCsvAsync("stock-ledger", sb.ToString());
            StockActionStatusText.Text = $"Export stock CSV enregistré : {path}.";
        }
        catch (Exception exception)
        {
            StockActionStatusText.Text = $"Export stock CSV impossible : {exception.Message}";
        }
    }

    private async void ExportStockCountCsv_Click(object sender, RoutedEventArgs e)
    {
        if (StockCountComboBox.SelectedItem is not StockCountOption option)
        {
            StockActionStatusText.Text = "Sélectionnez un inventaire à exporter.";
            return;
        }

        try
        {
            var sb = new StringBuilder();
            sb.AppendLine("count_number,status,sku,product_name,expected_quantity,counted_quantity,variance,note");
            foreach (var line in option.Count.Lines)
            {
                var countedStr = line.CountedQuantity?.ToString("0.###", CultureInfo.InvariantCulture) ?? string.Empty;
                var varianceStr = line.CountedQuantity is double c
                    ? (c - line.ExpectedQuantity).ToString("0.###", CultureInfo.InvariantCulture)
                    : string.Empty;
                sb.AppendLine(string.Join(",",
                    EscapeCsvCell(option.Count.CountNumber),
                    EscapeCsvCell(option.Count.Status),
                    EscapeCsvCell(line.SnapshotSku),
                    EscapeCsvCell(line.SnapshotName),
                    line.ExpectedQuantity.ToString("0.###", CultureInfo.InvariantCulture),
                    countedStr,
                    varianceStr,
                    EscapeCsvCell(line.Note)));
            }

            var path = await SaveAndCopyCsvAsync($"inventaire-{option.Count.CountNumber}", sb.ToString());
            StockActionStatusText.Text = $"Export inventaire CSV enregistré : {path}.";
        }
        catch (Exception exception)
        {
            StockActionStatusText.Text = $"Export inventaire CSV impossible : {exception.Message}";
        }
    }

    private static string EscapeCsvCell(string? value)
    {
        if (string.IsNullOrEmpty(value))
        {
            return string.Empty;
        }

        var safe = value;
        if (safe.StartsWith('=') || safe.StartsWith('+') || safe.StartsWith('-') ||
            safe.StartsWith('@') || safe.StartsWith('\t') || safe.StartsWith('\r'))
        {
            safe = "'" + safe;
        }

        if (safe.Contains('"') || safe.Contains(',') || safe.Contains('\n') || safe.Contains('\r'))
        {
            return "\"" + safe.Replace("\"", "\"\"") + "\"";
        }

        return safe;
    }

    private static async Task<string> SaveAndCopyCsvAsync(string prefix, string csvContent)
    {
        var exportDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),
            "FORSLOG-POS",
            "exports");
        Directory.CreateDirectory(exportDir);
        var safePrefix = new string(prefix.Where(c => char.IsLetterOrDigit(c) || c is '-' or '_').ToArray());
        var fileName = $"{(string.IsNullOrWhiteSpace(safePrefix) ? "export" : safePrefix)}-{DateTime.Now:yyyyMMdd-HHmmss}.csv";
        var fullPath = Path.Combine(exportDir, fileName);
        await File.WriteAllTextAsync(fullPath, csvContent, new UTF8Encoding(encoderShouldEmitUTF8Identifier: true));
        CopyTextToClipboard(csvContent);
        return fullPath;
    }

    private async void RefreshStock_Click(object sender, RoutedEventArgs e)
    {
        await LoadStockWorkspaceAsync();
    }

    private void StockProduct_ItemClick(object sender, ItemClickEventArgs e)
    {
        if (e.ClickedItem is not StockBalanceListItem item)
        {
            return;
        }

        _selectedStockProduct = item.Balance;
        SelectedStockProductText.Text =
            $"{item.Balance.Name} · SKU {item.Balance.Sku} · physique {item.Balance.QuantityOnHand:0.###} · réservé {item.Balance.QuantityReserved:0.###} · disponible {item.Balance.AvailableQuantity:0.###} {item.Balance.Unit}";
    }

    private async void AdjustStock_Click(object sender, RoutedEventArgs e)
    {
        if (_selectedStockProduct is null)
        {
            StockActionStatusText.Text = "Sélectionnez un article avant l'ajustement.";
            return;
        }

        if (!HasStorePermission("stock.adjust"))
        {
            StockActionStatusText.Text = "Permission stock.adjust requise.";
            return;
        }

        if (!TryParseQuantity(StockAdjustmentDeltaBox.Text, out var delta) || delta == 0)
        {
            StockActionStatusText.Text = "La variation doit être une quantité non nulle valide.";
            return;
        }

        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        SetBusy(true);
        try
        {
            var result = await _storeApi.AdjustStockAsync(
                sessionToken, deviceId, deviceToken, storeId,
                new StockAdjustmentRequest(
                    Guid.NewGuid().ToString("N"),
                    _selectedStockProduct.ProductId,
                    delta,
                    "adjustment",
                    StockAdjustmentReasonBox.Text.Trim()));

            if (result is null)
            {
                throw new InvalidOperationException("Le serveur n'a pas retourné le nouveau solde.");
            }

            StockActionStatusText.Text =
                $"Ajustement enregistré · {result.Name} · disponible {result.AvailableQuantity:0.###}.";
            StockAdjustmentDeltaBox.Text = string.Empty;
            StockAdjustmentReasonBox.Text = string.Empty;
            await LoadStockWorkspaceAsync();
        }
        catch (Exception exception)
        {
            StockActionStatusText.Text = $"Ajustement refusé : {exception.Message}";
        }
        finally
        {
            SetBusy(false);
        }
    }

    private async void StartStockCount_Click(object sender, RoutedEventArgs e)
    {
        if (!HasStorePermission("stock.adjust"))
        {
            StockActionStatusText.Text = "Permission stock.adjust requise pour démarrer un inventaire.";
            return;
        }

        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        SetBusy(true);
        try
        {
            var count = await _storeApi.StartStockCountAsync(
                sessionToken, deviceId, deviceToken, storeId,
                string.IsNullOrWhiteSpace(StockCountNotesBox.Text)
                    ? null : StockCountNotesBox.Text.Trim());

            if (count is null)
            {
                throw new InvalidOperationException("Le serveur n'a pas retourné l'inventaire.");
            }

            StockActionStatusText.Text =
                $"Inventaire {count.CountNumber} démarré · {count.Lines.Length} ligne(s) à compter.";
            StockCountNotesBox.Text = string.Empty;
            await LoadStockWorkspaceAsync();
        }
        catch (Exception exception)
        {
            StockActionStatusText.Text = $"Démarrage inventaire refusé : {exception.Message}";
        }
        finally
        {
            SetBusy(false);
        }
    }

    private async void RecordStockCountLine_Click(object sender, RoutedEventArgs e)
    {
        if (_selectedStockProduct is null)
        {
            StockActionStatusText.Text = "Sélectionnez d'abord un article dans la liste de stock.";
            return;
        }

        if (StockCountComboBox.SelectedItem is not StockCountOption option ||
            option.Count.Status != "in_progress")
        {
            StockActionStatusText.Text = "Sélectionnez un inventaire en cours.";
            return;
        }

        if (!TryParseQuantity(StockCountQuantityBox.Text, out var counted) || counted < 0)
        {
            StockActionStatusText.Text = "La quantité comptée doit être positive ou nulle.";
            return;
        }

        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        SetBusy(true);
        try
        {
            var result = await _storeApi.RecordStockCountLineAsync(
                sessionToken, deviceId, deviceToken, storeId,
                option.Count.Id,
                new RecordStockCountLineRequest(
                    _selectedStockProduct.ProductId,
                    counted,
                    string.IsNullOrWhiteSpace(StockCountLineNoteBox.Text)
                        ? null : StockCountLineNoteBox.Text.Trim()));

            if (result?.Recorded != true)
            {
                throw new InvalidOperationException("Le serveur n'a pas confirmé l'enregistrement de cette ligne.");
            }

            StockActionStatusText.Text =
                $"Comptage enregistré · {_selectedStockProduct.Name} : {counted:0.###}.";
            StockCountQuantityBox.Text = string.Empty;
            StockCountLineNoteBox.Text = string.Empty;
            await LoadStockWorkspaceAsync();
        }
        catch (Exception exception)
        {
            StockActionStatusText.Text = $"Enregistrement comptage refusé : {exception.Message}";
        }
        finally
        {
            SetBusy(false);
        }
    }

    private async void FinalizeStockCount_Click(object sender, RoutedEventArgs e)
    {
        if (StockCountComboBox.SelectedItem is not StockCountOption option ||
            option.Count.Status != "in_progress")
        {
            StockActionStatusText.Text = "Sélectionnez un inventaire en cours.";
            return;
        }

        var missingLines = option.Count.Lines.Count(line => line.CountedQuantity is null);
        if (missingLines > 0)
        {
            StockActionStatusText.Text =
                $"Finalisation bloquée dans l'interface : {missingLines} article(s) ne sont pas encore comptés.";
            return;
        }

        if (!HasStorePermission("stock.adjust") ||
            !TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            StockActionStatusText.Text = "Permission ou accès terminal insuffisant.";
            return;
        }

        SetBusy(true);
        try
        {
            var result = await _storeApi.FinalizeStockCountAsync(
                sessionToken, deviceId, deviceToken, storeId, option.Count.Id);

            StockActionStatusText.Text =
                $"Inventaire {result?.CountNumber ?? option.Count.CountNumber} finalisé · " +
                $"{result?.Adjustments ?? 0} mouvement(s) de correction créé(s).";
            await LoadStockWorkspaceAsync();
        }
        catch (Exception exception)
        {
            StockActionStatusText.Text = $"Finalisation inventaire refusée : {exception.Message}";
        }
        finally
        {
            SetBusy(false);
        }
    }

    private async void CancelStockCount_Click(object sender, RoutedEventArgs e)
    {
        if (StockCountComboBox.SelectedItem is not StockCountOption option ||
            option.Count.Status != "in_progress")
        {
            StockActionStatusText.Text = "Sélectionnez un inventaire en cours.";
            return;
        }

        if (!HasStorePermission("stock.adjust") ||
            !TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            StockActionStatusText.Text = "Permission ou accès terminal insuffisant.";
            return;
        }

        SetBusy(true);
        try
        {
            var result = await _storeApi.CancelStockCountAsync(
                sessionToken, deviceId, deviceToken, storeId, option.Count.Id);
            StockActionStatusText.Text =
                $"Inventaire {option.Count.CountNumber} : {result?.Status ?? "annulé"}.";
            await LoadStockWorkspaceAsync();
        }
        catch (Exception exception)
        {
            StockActionStatusText.Text = $"Annulation inventaire refusée : {exception.Message}";
        }
        finally
        {
            SetBusy(false);
        }
    }

    private bool HasStorePermission(params string[] permissions) =>
        _activeStoreAccess?.Permissions.Any(allowed =>
            permissions.Contains(allowed, StringComparer.Ordinal)) == true;

    private static bool TryParseQuantity(string? value, out double quantity)
    {
        quantity = 0;
        if (string.IsNullOrWhiteSpace(value))
        {
            return false;
        }

        var styles = NumberStyles.Number;
        if (double.TryParse(value.Trim(), styles, CultureInfo.GetCultureInfo("fr-DZ"), out quantity) ||
            double.TryParse(value.Trim(), styles, CultureInfo.InvariantCulture, out quantity))
        {
            return double.IsFinite(quantity);
        }

        return false;
    }



    private enum AuthPanelMode
    {
        Unavailable,
        Bootstrap,
        Login,
        ChangePassword,
        DevicePairing,
        StoreSelection,
        Entitlement
    }

    private sealed record StoreChoice(
        string OrganizationId,
        string OrganizationName,
        string StoreId,
        string StoreName);

    private sealed record PosProductListItem(ProductWithStockDto Product)
    {
        public string DisplayLabel =>
            $"{Product.Name} · {Product.Sku} · Stock {Product.AvailableQuantity:0.###} · {FormatMoney(Product.UnitPriceMinor)}";
    }

    private sealed class PosCartLine : INotifyPropertyChanged
    {
        private double _quantity;

        public PosCartLine(ProductWithStockDto product, double quantity)
        {
            Product = product;
            _quantity = quantity;
        }

        public ProductWithStockDto Product { get; }

        public double Quantity
        {
            get => _quantity;
            set
            {
                if (Math.Abs(_quantity - value) < 0.000001)
                {
                    return;
                }

                _quantity = value;
                PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(nameof(Quantity)));
                PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(nameof(DisplayLabel)));
            }
        }

        public string DisplayLabel
        {
            get
            {
                var lineTotal = (long)Math.Round(Product.UnitPriceMinor * Quantity, 0, MidpointRounding.AwayFromZero);
                return $"{Product.Name} × {Quantity:0.###} · {FormatMoney(lineTotal)}";
            }
        }

        public event PropertyChangedEventHandler? PropertyChanged;
    }

    private sealed record TicketDraftOption(PosTicketDraftDto Draft)
    {
        public string DisplayLabel => $"{Draft.Label} · {Draft.UpdatedAt}";
    }

    private sealed record StockBalanceListItem(StockBalanceDto Balance)
    {
        public string DisplayLabel =>
            $"{Balance.Name} · {Balance.Sku} · Dispo {Balance.AvailableQuantity:0.###} / Physique {Balance.QuantityOnHand:0.###} {Balance.Unit}";
    }

    private sealed record StockCountOption(StockCountDto Count)
    {
        public string DisplayLabel =>
            $"{Count.CountNumber} · {Count.Status} · {Count.Lines.Count(line => line.CountedQuantity is not null)}/{Count.Lines.Length} lignes";
    }

    private sealed record StockMovementListItem(StockMovementDto Movement)
    {
        public string DisplayLabel
        {
            get
            {
                var sign = Movement.Delta >= 0 ? "+" : string.Empty;
                return $"{Movement.CreatedAt} · {Movement.ProductName} ({Movement.Sku}) · {sign}{Movement.Delta:0.###} · {Movement.Reason} · {Movement.ReferenceType}";
            }
        }
    }

    private sealed record StockCountLineListItem(StockCountLineDto Line)
    {
        public string DisplayLabel
        {
            get
            {
                var counted = Line.CountedQuantity is double c
                    ? $"{c:0.###} (écart {(c - Line.ExpectedQuantity):+0.###;-0.###;0})"
                    : "non compté";
                return $"{Line.SnapshotName} ({Line.SnapshotSku}) · Attendu {Line.ExpectedQuantity:0.###} · Compté : {counted}";
            }
        }
    }
}
