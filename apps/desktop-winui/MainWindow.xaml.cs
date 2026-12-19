using System.Net;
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
    private StoreLicenseStatus? _licenseStatus;
    private StoreDemoStatus? _demoStatus;
    private bool _rootInitialized;
    private bool _serverReady;

    public MainWindow()
    {
        InitializeComponent();
        DeviceNameBox.Text = Environment.MachineName;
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
        ActorSummaryText.Text = "Session non ouverte";
        WorkspaceRoot.Visibility = Visibility.Collapsed;
        AuthOverlay.Visibility = Visibility.Visible;
        CurrentPasswordBox.Password = string.Empty;
        NewPasswordBox.Password = string.Empty;
        ConfirmPasswordBox.Password = string.Empty;
        AuthStatusText.Text = "Vous êtes déconnecté.";
        await RefreshAuthenticationBootstrapAsync();
    }

    private void EnterWorkspace(LocalAuthenticatedActor actor, StoreAccessReply storeAccess)
    {
        ApplyRoleNavigation(storeAccess.Permissions);
        var membership = actor.Memberships.FirstOrDefault(item =>
            item.OrganizationId == storeAccess.OrganizationId &&
            (item.StoreId is null || item.StoreId == storeAccess.StoreId));
        var role = membership?.Role ?? "membre";

        ActorSummaryText.Text =
            $"{actor.DisplayName} · {role} · {storeAccess.StoreName}";

        PageTitle.Text = "Vue d'ensemble";
        PageDescription.Text =
            $"Bienvenue {actor.DisplayName}. Magasin actif : {storeAccess.StoreName}. Le shell WinUI est authentifié ; les écrans métier sont encore en cours de migration.";
        ServerStatusInfoBar.Severity = InfoBarSeverity.Success;
        ServerStatusInfoBar.Title = "Session locale ouverte";
        ServerStatusInfoBar.Message = "Identité vérifiée par le Store Server Rust. Les autorisations des opérations seront revérifiées côté serveur.";

        AuthOverlay.Visibility = Visibility.Collapsed;
        WorkspaceRoot.Visibility = Visibility.Visible;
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
                "catalog" => HasAny("products.manage", "products.update_price")
                    ? Visibility.Visible : Visibility.Collapsed,
                "stock" => HasAny("stock.adjust", "suppliers.manage")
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
}
