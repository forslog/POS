using System.Collections.ObjectModel;
using System.IO;
using System.Text;
using System.Text.Json;
using ForslogPOS.Desktop.Api;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace ForslogPOS.Desktop;

public sealed partial class MainWindow
{
    private readonly ObservableCollection<RegisterListItem> _registers = new();
    private readonly ObservableCollection<LocalUserListItem> _localUsers = new();
    private readonly ObservableCollection<AuthAuditListItem> _authAuditEntries = new();
    private LocalUserSummary? _selectedLocalUser;
    private string? _lastBackupFilePath;
    private JsonElement? _lastLoadedBackupEnvelope;
    private bool _settingsBusy;

    private static string PrinterConfigPath => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "FORSLOG-POS",
        "printer.json");

    private void InitializeSettingsCollections()
    {
        RegistersListView.ItemsSource = _registers;
        UsersListView.ItemsSource = _localUsers;
        AuthAuditListView.ItemsSource = _authAuditEntries;
        NewUserRoleBox.SelectedIndex = 3; // cashier
        PrinterKindBox.SelectedIndex = 0; // tcp
        LoadPrinterPreferencesIntoForm();
    }

    private void ResetSettingsState()
    {
        _registers.Clear();
        _localUsers.Clear();
        _authAuditEntries.Clear();
        _selectedLocalUser = null;
        _lastLoadedBackupEnvelope = null;
        _lastBackupFilePath = null;
        SettingsStatusText.Text = string.Empty;
        UsersStatusText.Text = string.Empty;
        PrinterStatusText.Text = string.Empty;
        BackupStatusText.Text = string.Empty;
    }

    private async Task LoadSettingsWorkspaceAsync()
    {
        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        LoadPrinterPreferencesIntoForm();
        SettingsStatusText.Text = "Chargement des paramètres, caisses et équipe…";
        try
        {
            var settingsTask = _storeApi.GetStoreSettingsAsync(
                sessionToken, deviceId, deviceToken, storeId);
            var registersTask = _storeApi.ListRegistersAsync(
                sessionToken, deviceId, deviceToken, storeId);

            await Task.WhenAll(settingsTask, registersTask);

            var settings = await settingsTask;
            if (settings is not null)
            {
                SettingReceiptHeaderBox.Text = settings.ReceiptHeader ?? string.Empty;
                SettingReceiptFooterBox.Text = settings.ReceiptFooter ?? string.Empty;
                SettingNifBox.Text = settings.Nif ?? string.Empty;
                SettingRcBox.Text = settings.Rc ?? string.Empty;
                SettingNisBox.Text = settings.Nis ?? string.Empty;
                SettingArtBox.Text = settings.Art ?? string.Empty;
                SettingPhoneBox.Text = settings.Phone ?? string.Empty;
                SettingAddressBox.Text = settings.Address ?? string.Empty;
                SettingDefaultTaxBox.Text = settings.DefaultTaxBps.ToString();
            }

            _registers.Clear();
            foreach (var reg in await registersTask ?? [])
            {
                _registers.Add(new RegisterListItem(reg));
            }

            var orgId = _activeStoreAccess?.OrganizationId;
            if (!string.IsNullOrWhiteSpace(orgId) && HasStorePermission("users.manage"))
            {
                var usersTask = _storeApi.ListLocalUsersAsync(sessionToken, orgId);
                var auditTask = _storeApi.ListAuthAuditAsync(sessionToken, orgId);
                await Task.WhenAll(usersTask, auditTask);

                _localUsers.Clear();
                foreach (var user in await usersTask ?? [])
                {
                    _localUsers.Add(new LocalUserListItem(user));
                }

                _authAuditEntries.Clear();
                foreach (var entry in (await auditTask ?? []).OrderByDescending(a => a.OccurredAt, StringComparer.Ordinal))
                {
                    _authAuditEntries.Add(new AuthAuditListItem(entry));
                }
            }

            SettingsStatusText.Text = "Paramètres chargés.";
        }
        catch (Exception exception)
        {
            SettingsStatusText.Text = $"Chargement paramètres impossible : {exception.Message}";
        }
    }

    private async void RefreshSettings_Click(object sender, RoutedEventArgs e)
    {
        await LoadSettingsWorkspaceAsync();
    }

    private async void SaveStoreSettings_Click(object sender, RoutedEventArgs e)
    {
        if (_settingsBusy)
        {
            return;
        }

        if (!HasStorePermission("store.manage"))
        {
            SettingsStatusText.Text = "Permission store.manage requise.";
            return;
        }

        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        long? defaultTaxBps = null;
        if (!string.IsNullOrWhiteSpace(SettingDefaultTaxBox.Text))
        {
            if (!long.TryParse(SettingDefaultTaxBox.Text.Trim(), out var parsedTax) ||
                parsedTax < 0 || parsedTax > 10000)
            {
                SettingsStatusText.Text = "TVA par défaut invalide (0 à 10000 points de base).";
                return;
            }
            defaultTaxBps = parsedTax;
        }

        _settingsBusy = true;
        try
        {
            var updated = await _storeApi.UpdateStoreSettingsAsync(
                sessionToken, deviceId, deviceToken, storeId,
                new UpdateStoreSettingsRequest(
                    NullIfBlank(SettingReceiptHeaderBox.Text),
                    NullIfBlank(SettingReceiptFooterBox.Text),
                    NullIfBlank(SettingNifBox.Text),
                    NullIfBlank(SettingRcBox.Text),
                    NullIfBlank(SettingNisBox.Text),
                    NullIfBlank(SettingArtBox.Text),
                    NullIfBlank(SettingPhoneBox.Text),
                    NullIfBlank(SettingAddressBox.Text),
                    defaultTaxBps));

            SettingsStatusText.Text = updated is not null
                ? "Paramètres boutique et mentions ticket enregistrés."
                : "Réponse serveur vide.";
        }
        catch (Exception exception)
        {
            SettingsStatusText.Text = $"Enregistrement refusé : {exception.Message}";
        }
        finally
        {
            _settingsBusy = false;
        }
    }

    private async void CreateRegister_Click(object sender, RoutedEventArgs e)
    {
        if (_settingsBusy)
        {
            return;
        }

        var name = NewRegisterNameBox.Text.Trim();
        if (string.IsNullOrWhiteSpace(name))
        {
            SettingsStatusText.Text = "Le nom de la caisse est obligatoire.";
            return;
        }

        if (!HasStorePermission("store.manage"))
        {
            SettingsStatusText.Text = "Permission store.manage requise pour créer une caisse.";
            return;
        }

        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        _settingsBusy = true;
        try
        {
            var created = await _storeApi.CreateRegisterAsync(
                sessionToken, deviceId, deviceToken, storeId,
                new CreateRegisterRequest(name, NewRegisterDefaultCheckBox.IsChecked ?? false));

            if (created is not null)
            {
                NewRegisterNameBox.Text = string.Empty;
                NewRegisterDefaultCheckBox.IsChecked = false;
                SettingsStatusText.Text = $"Caisse « {created.Name} » créée.";
                await LoadSettingsWorkspaceAsync();
            }
        }
        catch (Exception exception)
        {
            SettingsStatusText.Text = $"Création caisse refusée : {exception.Message}";
        }
        finally
        {
            _settingsBusy = false;
        }
    }

    private void User_ItemClick(object sender, ItemClickEventArgs e)
    {
        if (e.ClickedItem is LocalUserListItem item)
        {
            _selectedLocalUser = item.User;
            UsersStatusText.Text =
                $"Compte sélectionné : {item.User.DisplayName} (@{item.User.Username}) · Statut : {item.User.Status}.";
        }
    }

    private async void CreateLocalUser_Click(object sender, RoutedEventArgs e)
    {
        if (_settingsBusy)
        {
            return;
        }

        var orgId = _activeStoreAccess?.OrganizationId;
        var storeId = _activeStoreId;
        if (string.IsNullOrWhiteSpace(orgId) || string.IsNullOrWhiteSpace(storeId) ||
            string.IsNullOrWhiteSpace(_sessionToken))
        {
            UsersStatusText.Text = "Session active et magasin requis.";
            return;
        }

        var username = NewUserUsernameBox.Text.Trim();
        var displayName = NewUserDisplayNameBox.Text.Trim();
        var password = NewUserPasswordBox.Password;
        if (string.IsNullOrWhiteSpace(username) || string.IsNullOrWhiteSpace(displayName) || password.Length < 12)
        {
            UsersStatusText.Text = "Identifiant, nom complet et mot de passe (12 caractères min.) sont requis.";
            return;
        }

        var role = (NewUserRoleBox.SelectedItem as ComboBoxItem)?.Tag as string ?? "cashier";
        _settingsBusy = true;
        try
        {
            var created = await _storeApi.CreateLocalUserAsync(
                _sessionToken,
                new CreateLocalUserRequest(
                    orgId,
                    username,
                    displayName,
                    password,
                    role,
                    [storeId],
                    NewUserMustChangePasswordCheckBox.IsChecked ?? true));

            if (created is not null)
            {
                NewUserUsernameBox.Text = string.Empty;
                NewUserDisplayNameBox.Text = string.Empty;
                NewUserPasswordBox.Password = string.Empty;
                UsersStatusText.Text = $"Utilisateur @{created.Username} créé ({role}).";
                await LoadSettingsWorkspaceAsync();
            }
        }
        catch (Exception exception)
        {
            UsersStatusText.Text = $"Création utilisateur refusée : {exception.Message}";
        }
        finally
        {
            _settingsBusy = false;
        }
    }

    private async void ActivateSelectedUser_Click(object sender, RoutedEventArgs e)
        => await UpdateSelectedUserStatusAsync("active");

    private async void SuspendSelectedUser_Click(object sender, RoutedEventArgs e)
        => await UpdateSelectedUserStatusAsync("suspended");

    private async void DisableSelectedUser_Click(object sender, RoutedEventArgs e)
        => await UpdateSelectedUserStatusAsync("disabled");

    private async Task UpdateSelectedUserStatusAsync(string status)
    {
        if (_selectedLocalUser is null || string.IsNullOrWhiteSpace(_sessionToken) ||
            string.IsNullOrWhiteSpace(_activeStoreAccess?.OrganizationId))
        {
            UsersStatusText.Text = "Sélectionnez d'abord un utilisateur.";
            return;
        }

        try
        {
            var reply = await _storeApi.SetLocalUserStatusAsync(
                _sessionToken,
                new SetUserStatusRequest(_activeStoreAccess.OrganizationId, _selectedLocalUser.Id, status));
            UsersStatusText.Text =
                $"Statut de @{_selectedLocalUser.Username} passé à {reply?.Status ?? status}" +
                (reply?.AllSessionsRevoked == true ? " (sessions révoquées)." : ".");
            await LoadSettingsWorkspaceAsync();
        }
        catch (Exception exception)
        {
            UsersStatusText.Text = $"Mise à jour statut refusée : {exception.Message}";
        }
    }

    private async void RevokeSelectedUserSessions_Click(object sender, RoutedEventArgs e)
    {
        if (_selectedLocalUser is null || string.IsNullOrWhiteSpace(_sessionToken) ||
            string.IsNullOrWhiteSpace(_activeStoreAccess?.OrganizationId))
        {
            UsersStatusText.Text = "Sélectionnez d'abord un utilisateur.";
            return;
        }

        try
        {
            var reply = await _storeApi.RevokeLocalUserSessionsAsync(
                _sessionToken,
                new RevokeUserSessionsRequest(_activeStoreAccess.OrganizationId, _selectedLocalUser.Id));
            UsersStatusText.Text = $"{reply?.RevokedCount ?? 0} session(s) révoquée(s) pour @{_selectedLocalUser.Username}.";
        }
        catch (Exception exception)
        {
            UsersStatusText.Text = $"Révocation refusée : {exception.Message}";
        }
    }

    private async void ResetSelectedUserPassword_Click(object sender, RoutedEventArgs e)
    {
        if (_selectedLocalUser is null || string.IsNullOrWhiteSpace(_sessionToken) ||
            string.IsNullOrWhiteSpace(_activeStoreAccess?.OrganizationId))
        {
            UsersStatusText.Text = "Sélectionnez d'abord un utilisateur.";
            return;
        }

        try
        {
            var reply = await _storeApi.IssuePasswordResetAsync(
                _sessionToken,
                new IssuePasswordResetRequest(_activeStoreAccess.OrganizationId, _selectedLocalUser.Id));
            if (reply is null)
            {
                return;
            }

            var dialog = new ContentDialog
            {
                XamlRoot = Content.XamlRoot,
                Title = $"Jeton de réinitialisation · @{_selectedLocalUser.Username}",
                Content = new StackPanel
                {
                    Spacing = 8,
                    Children =
                    {
                        new TextBlock
                        {
                            Text = $"Valable {reply.ExpiresInSeconds / 60} minute(s). Transmettez ce jeton de manière sécurisée (ne pas le journaliser).",
                            TextWrapping = TextWrapping.Wrap
                        },
                        new TextBox
                        {
                            Text = reply.Token,
                            IsReadOnly = true
                        }
                    }
                },
                PrimaryButtonText = "Copier",
                CloseButtonText = "Fermer"
            };
            if (await dialog.ShowAsync() == ContentDialogResult.Primary)
            {
                CopyTextToClipboard(reply.Token);
            }
        }
        catch (Exception exception)
        {
            UsersStatusText.Text = $"Réinitialisation refusée : {exception.Message}";
        }
    }

    private void LoadPrinterPreferencesIntoForm()
    {
        var prefs = LoadPrinterPreferences();
        PrinterKindBox.SelectedIndex = prefs.Kind == "windows_spooler" ? 1 : 0;
        PrinterHostBox.Text = prefs.Host ?? string.Empty;
        PrinterPortBox.Text = prefs.Port > 0 ? prefs.Port.ToString() : "9100";
        PrinterSpoolerNameBox.Text = prefs.PrinterName ?? string.Empty;
        PrinterPaperWidthBox.Text = prefs.PaperWidth.ToString();
        PrinterOpenDrawerCheckBox.IsChecked = prefs.OpenDrawer;
    }

    private void SavePrinterPreferences_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            var kind = (PrinterKindBox.SelectedItem as ComboBoxItem)?.Tag as string ?? "tcp";
            var port = ushort.TryParse(PrinterPortBox.Text.Trim(), out var parsedPort) ? parsedPort : (ushort)9100;
            var width = int.TryParse(PrinterPaperWidthBox.Text.Trim(), out var parsedWidth) && parsedWidth >= 24 && parsedWidth <= 80
                ? parsedWidth
                : 42;
            var prefs = new LocalPrinterPreferences(
                kind,
                NullIfBlank(PrinterHostBox.Text),
                port,
                NullIfBlank(PrinterSpoolerNameBox.Text),
                width,
                PrinterOpenDrawerCheckBox.IsChecked ?? false);

            var dir = Path.GetDirectoryName(PrinterConfigPath);
            if (!string.IsNullOrWhiteSpace(dir))
            {
                Directory.CreateDirectory(dir);
            }
            File.WriteAllText(PrinterConfigPath, JsonSerializer.Serialize(prefs), Encoding.UTF8);
            PrinterStatusText.Text = "Préférences d'imprimante thermique enregistrées localement.";
        }
        catch (Exception exception)
        {
            PrinterStatusText.Text = $"Sauvegarde imprimante impossible : {exception.Message}";
        }
    }

    private async void TestPrint_Click(object sender, RoutedEventArgs e)
    {
        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        if (!TryBuildPrinterTarget(out var target, out var prefs, out var error))
        {
            PrinterStatusText.Text = error;
            return;
        }

        try
        {
            var reply = await _storeApi.PrintTestTicketAsync(
                sessionToken, deviceId, deviceToken, storeId,
                new PrintTestRequest(target, prefs.PaperWidth, prefs.OpenDrawer));
            PrinterStatusText.Text = reply?.Printed == true
                ? $"Ticket de test envoyé ({reply.BytesSent} octets)."
                : "Test d'impression non confirmé.";
        }
        catch (Exception exception)
        {
            PrinterStatusText.Text = $"Test d'impression refusé : {exception.Message}";
        }
    }

    private async void ExportBackup_Click(object sender, RoutedEventArgs e)
    {
        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out _))
        {
            return;
        }

        var orgId = _activeStoreAccess?.OrganizationId;
        if (string.IsNullOrWhiteSpace(orgId))
        {
            BackupStatusText.Text = "Organisation introuvable.";
            return;
        }

        try
        {
            var envelope = await _storeApi.ExportBackupAsync(sessionToken, deviceId, deviceToken, orgId);
            var backupDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),
                "FORSLOG-POS",
                "backups");
            Directory.CreateDirectory(backupDir);
            var path = Path.Combine(backupDir, $"forslog-backup-{DateTime.Now:yyyyMMdd-HHmmss}.json");
            await File.WriteAllTextAsync(path, envelope.GetRawText(), Encoding.UTF8);
            _lastBackupFilePath = path;
            _lastLoadedBackupEnvelope = envelope;
            BackupFilePathBox.Text = path;
            BackupStatusText.Text = $"Sauvegarde exportée : {path}";
        }
        catch (Exception exception)
        {
            BackupStatusText.Text = $"Export sauvegarde refusé : {exception.Message}";
        }
    }

    private async void VerifyBackup_Click(object sender, RoutedEventArgs e)
    {
        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out _))
        {
            return;
        }

        try
        {
            var envelope = await LoadBackupEnvelopeFromPathOrMemoryAsync();
            var summary = await _storeApi.VerifyBackupAsync(sessionToken, deviceId, deviceToken, envelope);
            if (summary is null)
            {
                BackupStatusText.Text = "Réponse de vérification vide.";
                return;
            }

            BackupStatusText.Text = summary.Valid
                ? $"Sauvegarde VALIDE · {summary.OrganizationName} · {summary.Stores} mag., {summary.Products} art., {summary.Sales} ventes, {summary.Returns} retours, {summary.WebOrders} cmd., {summary.PurchaseOrders} achats, {summary.RegisterCashMovements} mvt caisse."
                : "Sauvegarde INVALIDE.";
        }
        catch (Exception exception)
        {
            BackupStatusText.Text = $"Vérification sauvegarde échouée : {exception.Message}";
        }
    }

    private async void RestoreBackup_Click(object sender, RoutedEventArgs e)
    {
        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out _))
        {
            return;
        }

        var confirm = new ContentDialog
        {
            XamlRoot = Content.XamlRoot,
            Title = "Confirmer la restauration ?",
            Content = new TextBlock
            {
                Text = "La restauration réinjectera les données de la sauvegarde dans le serveur local Rust/PostgreSQL. Assurez-vous d'avoir vérifié le fichier au préalable.",
                TextWrapping = TextWrapping.Wrap
            },
            PrimaryButtonText = "Restaurer",
            CloseButtonText = "Annuler"
        };

        if (await confirm.ShowAsync() != ContentDialogResult.Primary)
        {
            return;
        }

        try
        {
            var envelope = await LoadBackupEnvelopeFromPathOrMemoryAsync();
            var reply = await _storeApi.RestoreBackupAsync(sessionToken, deviceId, deviceToken, envelope);
            BackupStatusText.Text = reply?.Restored == true
                ? $"Restauration terminée · {reply.Summary.Sales} vente(s), {reply.Summary.Products} article(s)."
                : "Restauration non confirmée.";
        }
        catch (Exception exception)
        {
            BackupStatusText.Text = $"Restauration refusée : {exception.Message}";
        }
    }

    private async Task<JsonElement> LoadBackupEnvelopeFromPathOrMemoryAsync()
    {
        var path = BackupFilePathBox.Text.Trim();
        if (!string.IsNullOrWhiteSpace(path) && File.Exists(path))
        {
            var raw = await File.ReadAllTextAsync(path, Encoding.UTF8);
            using var doc = JsonDocument.Parse(raw);
            return doc.RootElement.Clone();
        }

        if (_lastLoadedBackupEnvelope is JsonElement cached)
        {
            return cached;
        }

        throw new InvalidOperationException("Indiquez un chemin de fichier JSON de sauvegarde valide.");
    }

    private LocalPrinterPreferences LoadPrinterPreferences()
    {
        try
        {
            if (File.Exists(PrinterConfigPath))
            {
                var raw = File.ReadAllText(PrinterConfigPath, Encoding.UTF8);
                var parsed = JsonSerializer.Deserialize<LocalPrinterPreferences>(raw);
                if (parsed is not null)
                {
                    return parsed;
                }
            }
        }
        catch
        {
            // Ignore corrupted non-secret printer preference file and fall back to defaults.
        }

        return new LocalPrinterPreferences("tcp", null, 9100, null, 42, false);
    }

    private bool TryBuildPrinterTarget(
        out PrinterTargetDto target,
        out LocalPrinterPreferences prefs,
        out string error)
    {
        prefs = LoadPrinterPreferences();
        error = string.Empty;
        if (prefs.Kind == "windows_spooler")
        {
            if (string.IsNullOrWhiteSpace(prefs.PrinterName))
            {
                target = new PrinterTargetDto("windows_spooler");
                error = "Configurez le nom de l'imprimante Windows dans Paramètres > Imprimante.";
                return false;
            }
            target = new PrinterTargetDto("windows_spooler", PrinterName: prefs.PrinterName);
            return true;
        }

        if (string.IsNullOrWhiteSpace(prefs.Host))
        {
            target = new PrinterTargetDto("tcp");
            error = "Configurez l'adresse IP/hôte de l'imprimante ESC/POS dans Paramètres > Imprimante.";
            return false;
        }

        target = new PrinterTargetDto("tcp", Host: prefs.Host, Port: prefs.Port > 0 ? prefs.Port : (ushort)9100);
        return true;
    }

    private static string? NullIfBlank(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    private sealed record LocalPrinterPreferences(
        string Kind,
        string? Host,
        ushort Port,
        string? PrinterName,
        int PaperWidth,
        bool OpenDrawer);

    private sealed record RegisterListItem(RegisterDto Register)
    {
        public string DisplayLabel =>
            $"{Register.Name} · {(Register.IsDefault ? "principale" : "secondaire")} · {(Register.IsActive ? "active" : "inactive")}" +
            (Register.OpenSessionId is not null ? " · session ouverte" : string.Empty);
    }

    private sealed record LocalUserListItem(LocalUserSummary User)
    {
        public string DisplayLabel =>
            $"{User.DisplayName} (@{User.Username}) · {User.Status} · {string.Join(", ", User.Memberships.Select(m => m.Role))}";
    }

    private sealed record AuthAuditListItem(LocalAuditEntry Entry)
    {
        public string DisplayLabel =>
            $"{Entry.OccurredAt} · {Entry.Action} · Sujet: {Entry.SubjectUserId ?? "—"}";
    }
}
