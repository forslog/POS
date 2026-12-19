using System.Collections.ObjectModel;
using System.Globalization;
using System.Text;
using ForslogPOS.Desktop.Api;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Windows.ApplicationModel.DataTransfer;

namespace ForslogPOS.Desktop;

public sealed partial class MainWindow
{
    private readonly List<SaleDto> _allLoadedSales = [];
    private readonly ObservableCollection<PosSaleListItem> _filteredSales = new();
    private readonly ObservableCollection<ReturnListItem> _returns = new();
    private readonly ObservableCollection<ReturnSaleLineOption> _returnSaleLines = new();
    private readonly ObservableCollection<CashMovementListItem> _cashMovements = new();
    private readonly ObservableCollection<RegisterSessionListItem> _registerSessions = new();
    private SaleDto? _selectedHistorySale;
    private ReturnRecordDto? _selectedReturn;
    private RegisterSessionDto? _selectedSessionForZ;
    private string? _pendingCashMovementSignature;
    private string? _pendingCashMovementIdempotencyKey;
    private string? _pendingReturnSignature;
    private string? _pendingReturnIdempotencyKey;
    private bool _posExtendedBusy;

    private void InitializePosExtendedCollections()
    {
        PosSalesListView.ItemsSource = _filteredSales;
        ReturnsListView.ItemsSource = _returns;
        ReturnLineComboBox.ItemsSource = _returnSaleLines;
        CashMovementsListView.ItemsSource = _cashMovements;
        RegisterSessionsListView.ItemsSource = _registerSessions;
        SalesHistoryPaymentFilterBox.SelectedIndex = 0;
        CashMovementTypeBox.SelectedIndex = 0;
        ReturnConditionBox.SelectedIndex = 0;
        ReturnNextStatusBox.SelectedIndex = 0;
    }

    private void ResetPosExtendedState()
    {
        _allLoadedSales.Clear();
        _filteredSales.Clear();
        _returns.Clear();
        _returnSaleLines.Clear();
        _cashMovements.Clear();
        _registerSessions.Clear();
        _selectedHistorySale = null;
        _selectedReturn = null;
        _selectedSessionForZ = null;
        _pendingCashMovementSignature = null;
        _pendingCashMovementIdempotencyKey = null;
        _pendingReturnSignature = null;
        _pendingReturnIdempotencyKey = null;
        SalesHistorySearchBox.Text = string.Empty;
        SalesHistoryFromBox.Text = string.Empty;
        SalesHistoryToBox.Text = string.Empty;
        SalesHistoryStatusText.Text = "Les ventes finalisées sont immuables (aucune édition ni suppression).";
        SelectedSaleDetailText.Text = "Sélectionnez un ticket pour afficher le détail, imprimer ou créer un retour.";
        ReturnQuantityBox.Text = string.Empty;
        ReturnReasonBox.Text = string.Empty;
        ReturnTransitionNoteBox.Text = string.Empty;
        ReturnStatusText.Text = string.Empty;
        CashMovementAmountBox.Text = string.Empty;
        CashMovementReasonBox.Text = string.Empty;
        CashMovementStatusText.Text = string.Empty;
        ZReportSummaryText.Text = "Sélectionnez une session pour consulter ou imprimer son ticket Z.";
    }

    private async Task LoadPosExtendedDataAsync()
    {
        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        try
        {
            var salesTask = _storeApi.ListSalesAsync(
                sessionToken, deviceId, deviceToken, storeId, limit: 150);
            var returnsTask = _storeApi.ListReturnsAsync(
                sessionToken, deviceId, deviceToken, storeId);
            var sessionsTask = _storeApi.ListRegisterSessionsAsync(
                sessionToken, deviceId, deviceToken, storeId);

            await Task.WhenAll(salesTask, returnsTask, sessionsTask);

            _allLoadedSales.Clear();
            _allLoadedSales.AddRange((await salesTask ?? [])
                .OrderByDescending(s => s.Finalized, StringComparer.Ordinal));
            ApplySalesHistoryFilter();

            _returns.Clear();
            foreach (var ret in (await returnsTask ?? [])
                .OrderByDescending(r => r.CreatedAt, StringComparer.Ordinal))
            {
                _returns.Add(new ReturnListItem(ret));
            }

            _registerSessions.Clear();
            foreach (var session in (await sessionsTask ?? [])
                .OrderByDescending(s => s.OpenedAt, StringComparer.Ordinal))
            {
                _registerSessions.Add(new RegisterSessionListItem(session));
            }

            if (_openRegisterSession is not null)
            {
                await LoadCashMovementsForSessionAsync(
                    sessionToken, deviceId, deviceToken, storeId, _openRegisterSession.Id);
            }
            else if (_registerSessions.Count > 0)
            {
                await LoadCashMovementsForSessionAsync(
                    sessionToken, deviceId, deviceToken, storeId, _registerSessions[0].Session.Id);
            }
            else
            {
                _cashMovements.Clear();
            }
        }
        catch (Exception exception)
        {
            SalesHistoryStatusText.Text = $"Chargement historique POS impossible : {exception.Message}";
        }
    }

    private async Task LoadCashMovementsForSessionAsync(
        string sessionToken, string deviceId, string deviceToken, string storeId, string sessionId)
    {
        try
        {
            var movements = await _storeApi.ListCashMovementsAsync(
                sessionToken, deviceId, deviceToken, storeId, sessionId);
            _cashMovements.Clear();
            foreach (var mv in (movements ?? []).OrderByDescending(m => m.CreatedAt, StringComparer.Ordinal))
            {
                _cashMovements.Add(new CashMovementListItem(mv));
            }
        }
        catch (Exception exception)
        {
            CashMovementStatusText.Text = $"Chargement mouvements impossible : {exception.Message}";
        }
    }

    private void ApplySalesHistoryFilter()
    {
        var term = SalesHistorySearchBox.Text.Trim();
        var methodTag = (SalesHistoryPaymentFilterBox.SelectedItem as ComboBoxItem)?.Tag as string ?? "all";
        var fromRaw = SalesHistoryFromBox.Text.Trim();
        var toRaw = SalesHistoryToBox.Text.Trim();

        DateTimeOffset? fromDate = DateTimeOffset.TryParse(
            fromRaw, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var parsedFrom)
            ? parsedFrom.Date
            : null;
        DateTimeOffset? toDate = DateTimeOffset.TryParse(
            toRaw, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var parsedTo)
            ? parsedTo.Date.AddDays(1).AddTicks(-1)
            : null;

        _filteredSales.Clear();
        foreach (var sale in _allLoadedSales)
        {
            if (methodTag != "all" &&
                !string.Equals(sale.Payment, methodTag, StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            if (!string.IsNullOrWhiteSpace(term))
            {
                var matches =
                    sale.Receipt.Contains(term, StringComparison.OrdinalIgnoreCase) ||
                    sale.Cashier.Contains(term, StringComparison.OrdinalIgnoreCase) ||
                    sale.Customer.Contains(term, StringComparison.OrdinalIgnoreCase);
                if (!matches)
                {
                    continue;
                }
            }

            if ((fromDate is not null || toDate is not null) &&
                DateTimeOffset.TryParse(sale.Finalized, CultureInfo.InvariantCulture,
                    DateTimeStyles.RoundtripKind, out var saleTime))
            {
                if (fromDate is not null && saleTime < fromDate.Value)
                {
                    continue;
                }
                if (toDate is not null && saleTime > toDate.Value)
                {
                    continue;
                }
            }

            _filteredSales.Add(new PosSaleListItem(sale));
        }

        SalesHistoryStatusText.Text =
            $"{_filteredSales.Count} ticket(s) affiché(s) sur {_allLoadedSales.Count} · Ventes finalisées immuables.";
    }

    private void SalesHistoryFilter_Changed(object sender, TextChangedEventArgs e)
    {
        ApplySalesHistoryFilter();
    }

    private void SalesHistoryPayment_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_allLoadedSales.Count > 0 || _filteredSales.Count > 0)
        {
            ApplySalesHistoryFilter();
        }
    }

    private async void RefreshPosExtended_Click(object sender, RoutedEventArgs e)
    {
        await LoadPosExtendedDataAsync();
    }

    private void PosSale_ItemClick(object sender, ItemClickEventArgs e)
    {
        if (e.ClickedItem is not PosSaleListItem item)
        {
            return;
        }

        var sale = item.Sale;
        _selectedHistorySale = sale;
        _returnSaleLines.Clear();
        foreach (var line in sale.Lines)
        {
            _returnSaleLines.Add(new ReturnSaleLineOption(line));
        }
        if (_returnSaleLines.Count > 0)
        {
            ReturnLineComboBox.SelectedIndex = 0;
        }

        var sb = new StringBuilder();
        sb.AppendLine($"Ticket {sale.Receipt} · {FormatSalePaymentLabel(sale.Payment)} · {sale.Finalized}");
        if (!string.IsNullOrWhiteSpace(sale.Cashier))
        {
            sb.AppendLine($"Caissier : {sale.Cashier}");
        }
        if (!string.IsNullOrWhiteSpace(sale.Customer))
        {
            sb.AppendLine($"Client : {sale.Customer}");
        }
        sb.AppendLine($"Total TTC : {FormatMoney(sale.Total)} · Remise : {FormatMoney(sale.Discount)} · TVA : {FormatMoney(sale.Tax)}");
        sb.AppendLine($"Encaissé : {FormatMoney(sale.AmountTendered)} · Rendu : {FormatMoney(sale.ChangeDue)}");
        sb.AppendLine($"Verrou d'immuabilité : {(sale.IsImmutable ? "VERROUILLÉ (immutable=true)" : "Vérification serveur requise")}");
        sb.AppendLine("Lignes :");
        foreach (var line in sale.Lines)
        {
            sb.AppendLine($"  • {line.Quantity:0.###}× {line.Name} — {FormatMoney(line.LineTotal)}");
        }
        SelectedSaleDetailText.Text = sb.ToString().TrimEnd();
        _pendingReturnSignature = null;
        _pendingReturnIdempotencyKey = null;
    }

    private async void ViewSelectedSaleReceipt_Click(object sender, RoutedEventArgs e)
    {
        if (_selectedHistorySale is null)
        {
            SalesHistoryStatusText.Text = "Sélectionnez d'abord un ticket.";
            return;
        }

        await ShowReceiptDialogAsync(_selectedHistorySale.Id, _selectedHistorySale.Receipt);
    }

    private async void PrintSelectedSaleReceipt_Click(object sender, RoutedEventArgs e)
    {
        if (_selectedHistorySale is null)
        {
            SalesHistoryStatusText.Text = "Sélectionnez d'abord un ticket à imprimer.";
            return;
        }

        await PrintSaleViaConfiguredPrinterAsync(_selectedHistorySale.Id, _selectedHistorySale.Receipt, SalesHistoryStatusText);
    }

    private async void VerifySaleImmutability_Click(object sender, RoutedEventArgs e)
    {
        if (_selectedHistorySale is null)
        {
            SalesHistoryStatusText.Text = "Sélectionnez d'abord un ticket.";
            return;
        }

        var dialog = new ContentDialog
        {
            XamlRoot = Content.XamlRoot,
            Title = $"Verrou d'immuabilité · {_selectedHistorySale.Receipt}",
            Content = new TextBlock
            {
                Text =
                    "Une vente finalisée ne peut être ni modifiée ni supprimée, quel que soit le rôle (y compris Owner/Admin).\n\n" +
                    $"Statut local du ticket : immutable={(_selectedHistorySale.IsImmutable ? "true" : "false")}.\n" +
                    "Pour corriger une erreur, créez un retour compensatoire séparé dans le volet Retours.",
                TextWrapping = TextWrapping.Wrap
            },
            CloseButtonText = "Fermer"
        };
        await dialog.ShowAsync();
    }

    private async void CreateReturn_Click(object sender, RoutedEventArgs e)
    {
        if (_posExtendedBusy)
        {
            return;
        }

        if (_selectedHistorySale is null)
        {
            ReturnStatusText.Text = "Sélectionnez d'abord une vente dans l'historique.";
            return;
        }

        if (!HasStorePermission("sales.refund"))
        {
            ReturnStatusText.Text = "Permission sales.refund requise pour enregistrer un retour.";
            return;
        }

        if (ReturnLineComboBox.SelectedItem is not ReturnSaleLineOption lineOption)
        {
            ReturnStatusText.Text = "Sélectionnez l'article à retourner.";
            return;
        }

        if (!TryParseQuantity(ReturnQuantityBox.Text, out var qty) || qty <= 0)
        {
            ReturnStatusText.Text = "La quantité retournée doit être strictement positive.";
            return;
        }

        if (qty > lineOption.Line.Quantity + 0.0001)
        {
            ReturnStatusText.Text = $"La quantité retournée dépasse la quantité vendue ({lineOption.Line.Quantity:0.###}).";
            return;
        }

        var reason = ReturnReasonBox.Text.Trim();
        if (string.IsNullOrWhiteSpace(reason))
        {
            ReturnStatusText.Text = "Le motif du retour est obligatoire.";
            return;
        }

        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        var condition = (ReturnConditionBox.SelectedItem as ComboBoxItem)?.Tag as string ?? "resellable";
        var restock = ReturnRestockCheckBox.IsChecked ?? false;
        var autoProcess = ReturnAutoProcessCheckBox.IsChecked ?? false;
        var productId = lineOption.Line.ResolvedProductId;
        var signature = $"{_selectedHistorySale.Id}|{productId}|{qty:0.###}|{reason}|{condition}|{restock}|{autoProcess}";
        if (!string.Equals(signature, _pendingReturnSignature, StringComparison.Ordinal) ||
            string.IsNullOrWhiteSpace(_pendingReturnIdempotencyKey))
        {
            _pendingReturnSignature = signature;
            _pendingReturnIdempotencyKey = Guid.NewGuid().ToString("N");
        }

        _posExtendedBusy = true;
        try
        {
            var created = await _storeApi.CreateReturnAsync(
                sessionToken, deviceId, deviceToken, storeId,
                new CreateReturnRequest(
                    SourceType: "pos_sale",
                    SourceId: _selectedHistorySale.Id,
                    IdempotencyKey: _pendingReturnIdempotencyKey,
                    Reason: reason,
                    Condition: condition,
                    Restock: restock,
                    AutoProcess: autoProcess,
                    Items: [new ReturnItemRequest(productId, qty)]));

            if (created is null)
            {
                throw new InvalidOperationException("Le serveur n'a pas retourné le dossier de retour.");
            }

            _pendingReturnSignature = null;
            _pendingReturnIdempotencyKey = null;
            ReturnQuantityBox.Text = string.Empty;
            ReturnReasonBox.Text = string.Empty;
            ReturnStatusText.Text =
                $"Retour {created.ReturnNumber} créé · Statut : {created.Status} · Montant : {FormatMoney(created.RefundAmountMinor)}.";
            await LoadPosExtendedDataAsync();
        }
        catch (Exception exception)
        {
            ReturnStatusText.Text = $"Création retour refusée : {exception.Message}";
        }
        finally
        {
            _posExtendedBusy = false;
        }
    }

    private void Return_ItemClick(object sender, ItemClickEventArgs e)
    {
        if (e.ClickedItem is ReturnListItem item)
        {
            _selectedReturn = item.ReturnRecord;
            ReturnStatusText.Text =
                $"Retour sélectionné : {item.ReturnRecord.ReturnNumber} ({item.ReturnRecord.Status}) · {FormatMoney(item.ReturnRecord.RefundAmountMinor)}.";
        }
    }

    private async void TransitionReturn_Click(object sender, RoutedEventArgs e)
    {
        if (_posExtendedBusy)
        {
            return;
        }

        if (_selectedReturn is null)
        {
            ReturnStatusText.Text = "Sélectionnez d'abord un retour dans la liste.";
            return;
        }

        if (!HasStorePermission("sales.refund"))
        {
            ReturnStatusText.Text = "Permission sales.refund requise pour faire évoluer un retour.";
            return;
        }

        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        var nextStatus = (ReturnNextStatusBox.SelectedItem as ComboBoxItem)?.Tag as string ?? "approved";
        var condition = (ReturnConditionBox.SelectedItem as ComboBoxItem)?.Tag as string ?? "resellable";
        var restock = ReturnRestockCheckBox.IsChecked ?? false;
        var note = string.IsNullOrWhiteSpace(ReturnTransitionNoteBox.Text)
            ? null
            : ReturnTransitionNoteBox.Text.Trim();

        _posExtendedBusy = true;
        try
        {
            var updated = await _storeApi.TransitionReturnAsync(
                sessionToken, deviceId, deviceToken, storeId,
                _selectedReturn.Id,
                new TransitionReturnRequest(nextStatus, condition, restock, note));

            if (updated is null)
            {
                throw new InvalidOperationException("Le serveur n'a pas confirmé la transition.");
            }

            _selectedReturn = updated;
            ReturnTransitionNoteBox.Text = string.Empty;
            ReturnStatusText.Text =
                $"Retour {updated.ReturnNumber} passé au statut {updated.Status}.";
            await LoadPosExtendedDataAsync();
        }
        catch (Exception exception)
        {
            ReturnStatusText.Text = $"Transition retour refusée : {exception.Message}";
        }
        finally
        {
            _posExtendedBusy = false;
        }
    }

    private async void RecordCashMovement_Click(object sender, RoutedEventArgs e)
    {
        if (_posExtendedBusy)
        {
            return;
        }

        if (_openRegisterSession is null)
        {
            CashMovementStatusText.Text = "Ouvrez une session de caisse avant d'enregistrer un mouvement d'espèces.";
            return;
        }

        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        if (!TryParseDzdToMinor(CashMovementAmountBox.Text, out var amountMinor) || amountMinor <= 0)
        {
            CashMovementStatusText.Text = "Saisissez un montant DZD strictement positif.";
            return;
        }

        var reason = CashMovementReasonBox.Text.Trim();
        if (string.IsNullOrWhiteSpace(reason))
        {
            CashMovementStatusText.Text = "Le motif du mouvement de caisse est obligatoire.";
            return;
        }

        var movementType = (CashMovementTypeBox.SelectedItem as ComboBoxItem)?.Tag as string ?? "pay_in";
        var signature = $"{_openRegisterSession.Id}|{movementType}|{amountMinor}|{reason}";
        if (!string.Equals(signature, _pendingCashMovementSignature, StringComparison.Ordinal) ||
            string.IsNullOrWhiteSpace(_pendingCashMovementIdempotencyKey))
        {
            _pendingCashMovementSignature = signature;
            _pendingCashMovementIdempotencyKey = Guid.NewGuid().ToString("N");
        }

        _posExtendedBusy = true;
        try
        {
            var reply = await _storeApi.RecordCashMovementAsync(
                sessionToken, deviceId, deviceToken, storeId,
                new RecordCashMovementRequest(
                    _openRegisterSession.Id,
                    _openRegisterSession.RegisterId,
                    movementType,
                    amountMinor,
                    reason,
                    _pendingCashMovementIdempotencyKey));

            if (reply?.Movement is null)
            {
                throw new InvalidOperationException("Le serveur n'a pas confirmé le mouvement de caisse.");
            }

            _pendingCashMovementSignature = null;
            _pendingCashMovementIdempotencyKey = null;
            CashMovementAmountBox.Text = string.Empty;
            CashMovementReasonBox.Text = string.Empty;
            var label = reply.Movement.MovementType == "pay_in" ? "Entrée" : "Sortie";
            CashMovementStatusText.Text =
                $"{label} enregistrée : {FormatMoney(reply.Movement.AmountMinor)}" +
                (reply.Replayed ? " (réponse idempotente)." : ".");
            await LoadCashMovementsForSessionAsync(
                sessionToken, deviceId, deviceToken, storeId, _openRegisterSession.Id);
        }
        catch (Exception exception)
        {
            CashMovementStatusText.Text = $"Mouvement de caisse refusé : {exception.Message}";
        }
        finally
        {
            _posExtendedBusy = false;
        }
    }

    private async void RegisterSession_ItemClick(object sender, ItemClickEventArgs e)
    {
        if (e.ClickedItem is not RegisterSessionListItem item)
        {
            return;
        }

        _selectedSessionForZ = item.Session;
        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        await LoadCashMovementsForSessionAsync(
            sessionToken, deviceId, deviceToken, storeId, item.Session.Id);
        await LoadAndRenderZReportSummaryAsync(item.Session.Id, showModal: false);
    }

    private async void ViewSelectedZReport_Click(object sender, RoutedEventArgs e)
    {
        var sessionId = _selectedSessionForZ?.Id ?? _openRegisterSession?.Id;
        if (string.IsNullOrWhiteSpace(sessionId))
        {
            ZReportSummaryText.Text = "Sélectionnez une session de caisse.";
            return;
        }

        await LoadAndRenderZReportSummaryAsync(sessionId, showModal: true);
    }

    private async void PrintSelectedZReport_Click(object sender, RoutedEventArgs e)
    {
        var sessionId = _selectedSessionForZ?.Id ?? _openRegisterSession?.Id;
        if (string.IsNullOrWhiteSpace(sessionId))
        {
            ZReportSummaryText.Text = "Sélectionnez une session de caisse à imprimer.";
            return;
        }

        await PrintZReportViaConfiguredPrinterAsync(sessionId, ZReportSummaryText);
    }

    private async Task LoadAndRenderZReportSummaryAsync(string sessionId, bool showModal)
    {
        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        try
        {
            var report = await _storeApi.GetSessionZReportAsync(
                sessionToken, deviceId, deviceToken, storeId, sessionId);
            if (report is null)
            {
                ZReportSummaryText.Text = "Rapport Z indisponible.";
                return;
            }

            var text = FormatZReportText(report);
            ZReportSummaryText.Text = text;

            if (showModal)
            {
                await ShowZReportDialogAsync(report);
            }
        }
        catch (Exception exception)
        {
            ZReportSummaryText.Text = $"Erreur chargement rapport Z : {exception.Message}";
        }
    }

    private async Task ShowReceiptDialogAsync(string saleId, string receiptNumber)
    {
        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        try
        {
            var prefs = LoadPrinterPreferences();
            var preview = await _storeApi.GetSaleReceiptPreviewAsync(
                sessionToken, deviceId, deviceToken, storeId, saleId, prefs.PaperWidth);
            var text = preview?.ReceiptText ?? "Aperçu ticket indisponible.";

            var receiptBox = new TextBox
            {
                Text = text,
                IsReadOnly = true,
                AcceptsReturn = true,
                TextWrapping = TextWrapping.NoWrap,
                FontFamily = new Microsoft.UI.Xaml.Media.FontFamily("Consolas"),
                FontSize = 12,
                MinWidth = 420,
                MinHeight = 320
            };

            var dialog = new ContentDialog
            {
                XamlRoot = Content.XamlRoot,
                Title = $"Ticket {receiptNumber}",
                Content = new ScrollViewer
                {
                    HorizontalScrollBarVisibility = ScrollBarVisibility.Auto,
                    VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
                    Content = receiptBox
                },
                PrimaryButtonText = "Imprimer (ESC/POS)",
                SecondaryButtonText = "Copier",
                CloseButtonText = "Fermer"
            };

            var result = await dialog.ShowAsync();
            if (result == ContentDialogResult.Primary)
            {
                await PrintSaleViaConfiguredPrinterAsync(saleId, receiptNumber, SalesHistoryStatusText);
            }
            else if (result == ContentDialogResult.Secondary)
            {
                CopyTextToClipboard(text);
                ShowPosInfo(InfoBarSeverity.Success, "Ticket copié", $"Le ticket {receiptNumber} a été copié.");
            }
        }
        catch (Exception exception)
        {
            ShowPosInfo(InfoBarSeverity.Error, "Aperçu ticket indisponible", exception.Message);
        }
    }

    private async Task ShowZReportDialogAsync(RegisterZReport report)
    {
        var text = FormatZReportText(report);
        var box = new TextBox
        {
            Text = text,
            IsReadOnly = true,
            AcceptsReturn = true,
            TextWrapping = TextWrapping.NoWrap,
            FontFamily = new Microsoft.UI.Xaml.Media.FontFamily("Consolas"),
            FontSize = 12,
            MinWidth = 430,
            MinHeight = 340
        };

        var dialog = new ContentDialog
        {
            XamlRoot = Content.XamlRoot,
            Title = $"Rapport Z · {(report.Status == "closed" ? "Clôturé" : "Provisoire")}",
            Content = new ScrollViewer
            {
                HorizontalScrollBarVisibility = ScrollBarVisibility.Auto,
                VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
                Content = box
            },
            PrimaryButtonText = "Imprimer Z (ESC/POS)",
            SecondaryButtonText = "Copier",
            CloseButtonText = "Fermer"
        };

        var result = await dialog.ShowAsync();
        if (result == ContentDialogResult.Primary)
        {
            await PrintZReportViaConfiguredPrinterAsync(report.SessionId, ZReportSummaryText);
        }
        else if (result == ContentDialogResult.Secondary)
        {
            CopyTextToClipboard(text);
        }
    }

    private string FormatZReportText(RegisterZReport report)
    {
        var storeName = _activeStoreAccess?.StoreName ?? "Magasin";
        var sb = new StringBuilder();
        sb.AppendLine($"{storeName.ToUpperInvariant()} · TICKET Z");
        sb.AppendLine($"Session : {report.SessionId}");
        sb.AppendLine($"Statut  : {(report.Status == "closed" ? "CLÔTURÉ" : "EN COURS (PROVISOIRE)")}");
        sb.AppendLine($"Caissier: {report.OpenedByName}");
        sb.AppendLine($"Ouvert  : {report.OpenedAt}");
        sb.AppendLine($"Clôturé : {report.ClosedAt ?? "En cours"}");
        sb.AppendLine(new string('-', 42));
        sb.AppendLine($"Tickets émis       : {report.TicketCount}");
        sb.AppendLine($"CA Net HT          : {FormatMoney(report.NetHtMinor)}");
        sb.AppendLine($"TVA collectée      : {FormatMoney(report.VatMinor)}");
        sb.AppendLine($"Remises accordées  : -{FormatMoney(report.DiscountMinor)}");
        sb.AppendLine($"TOTAL VENTES TTC   : {FormatMoney(report.GrossTtcMinor)}");
        sb.AppendLine(new string('-', 42));
        sb.AppendLine($"Espèces            : {FormatMoney(report.CashSalesMinor)}");
        sb.AppendLine($"Carte bancaire     : {FormatMoney(report.CardSalesMinor)}");
        if (report.MixedSalesMinor > 0)
        {
            sb.AppendLine($"Mixte (non ventilé): {FormatMoney(report.MixedSalesMinor)}");
        }
        sb.AppendLine(new string('-', 42));
        sb.AppendLine($"Fond initial       : {FormatMoney(report.OpeningCashMinor)}");
        sb.AppendLine($"Entrées caisse     : +{FormatMoney(report.PayInMinor)}");
        sb.AppendLine($"Sorties caisse     : -{FormatMoney(report.PayOutMinor)}");
        sb.AppendLine($"Espèces attendues  : {FormatMoney(report.ExpectedCashMinor)}");
        sb.AppendLine($"Espèces comptées   : {(report.CountedCashMinor.HasValue ? FormatMoney(report.CountedCashMinor.Value) : "—")}");
        var sign = report.VarianceMinor > 0 ? "+" : string.Empty;
        sb.AppendLine($"ÉCART CAISSE       : {sign}{FormatMoney(report.VarianceMinor)}");
        sb.AppendLine(new string('-', 42));
        sb.AppendLine("Récapitulatif Z horodaté (non certifié fiscalement).");
        return sb.ToString().TrimEnd();
    }

    private async Task PrintSaleViaConfiguredPrinterAsync(string saleId, string receiptLabel, TextBlock feedback)
    {
        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        if (!TryBuildPrinterTarget(out var target, out var prefs, out var error))
        {
            feedback.Text = error;
            return;
        }

        try
        {
            var reply = await _storeApi.PrintSaleReceiptAsync(
                sessionToken, deviceId, deviceToken, storeId,
                new PrintSaleRequest(saleId, target, prefs.PaperWidth, prefs.OpenDrawer));
            feedback.Text = reply?.Printed == true
                ? $"Ticket {receiptLabel} envoyé à l'imprimante ({reply.BytesSent} octets)."
                : $"Impression {receiptLabel} non confirmée.";
        }
        catch (Exception exception)
        {
            feedback.Text = $"Impression ticket refusée : {exception.Message}";
        }
    }

    private async Task PrintZReportViaConfiguredPrinterAsync(string sessionId, TextBlock feedback)
    {
        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        if (!TryBuildPrinterTarget(out var target, out var prefs, out var error))
        {
            feedback.Text = error;
            return;
        }

        try
        {
            var reply = await _storeApi.PrintZReportAsync(
                sessionToken, deviceId, deviceToken, storeId,
                new PrintZReportRequest(sessionId, target, prefs.PaperWidth));
            feedback.Text = reply?.Printed == true
                ? $"Ticket Z envoyé à l'imprimante ({reply.BytesSent} octets)."
                : "Impression Ticket Z non confirmée.";
        }
        catch (Exception exception)
        {
            feedback.Text = $"Impression Ticket Z refusée : {exception.Message}";
        }
    }

    private static string FormatSalePaymentLabel(string payment) => payment switch
    {
        "cash" => "Espèces",
        "card" => "Carte",
        "mixed" => "Mixte",
        _ => payment
    };

    private static void CopyTextToClipboard(string text)
    {
        var package = new DataPackage();
        package.SetText(text);
        Clipboard.SetContent(package);
    }

    private sealed record PosSaleListItem(SaleDto Sale)
    {
        public string DisplayLabel =>
            $"{Sale.Receipt} · {FormatMoney(Sale.Total)} · {FormatSalePaymentLabel(Sale.Payment)} · {Sale.Customer}" +
            (string.IsNullOrWhiteSpace(Sale.Customer) ? string.Empty : " · ") +
            $"{Sale.Finalized}";
    }

    private sealed record ReturnListItem(ReturnRecordDto ReturnRecord)
    {
        public string DisplayLabel =>
            $"{ReturnRecord.ReturnNumber} · {ReturnRecord.SourceReference} · {ReturnRecord.Status} · {FormatMoney(ReturnRecord.RefundAmountMinor)}";
    }

    private sealed record ReturnSaleLineOption(SaleLineDto Line)
    {
        public string DisplayLabel =>
            $"{Line.Name} (vendu {Line.Quantity:0.###} · PU {FormatMoney(Line.UnitPrice)})";
    }

    private sealed record CashMovementListItem(CashMovementDto Movement)
    {
        public string DisplayLabel =>
            $"{(Movement.MovementType == "pay_in" ? "+ ENTRÉE" : "- SORTIE")} {FormatMoney(Movement.AmountMinor)} · {Movement.Reason} · {Movement.ActorName} · {Movement.CreatedAt}";
    }

    private sealed record RegisterSessionListItem(RegisterSessionDto Session)
    {
        public string DisplayLabel =>
            $"{Session.Status.ToUpperInvariant()} · {Session.OpenedByName} · Ouvert {Session.OpenedAt} · Fond {FormatMoney(Session.OpeningCashMinor)}" +
            (Session.VarianceMinor.HasValue ? $" · Écart {FormatMoney(Session.VarianceMinor.Value)}" : string.Empty);
    }
}
