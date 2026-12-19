using System.Collections.ObjectModel;
using System.Text;
using ForslogPOS.Desktop.Api;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace ForslogPOS.Desktop;

public sealed partial class MainWindow
{
    private readonly ObservableCollection<DeliveryZoneListItem> _deliveryZones = new();
    private readonly ObservableCollection<WebOrderListItem> _webOrders = new();
    private readonly ObservableCollection<CodCollectionListItem> _codCollections = new();
    private readonly ObservableCollection<CodReconciliationListItem> _codReconciliations = new();
    private readonly ObservableCollection<OrderProductOption> _orderProducts = new();
    private DeliveryZoneDto? _selectedDeliveryZone;
    private WebOrderDto? _selectedOrder;
    private string? _pendingOrderSignature;
    private string? _pendingOrderIdempotencyKey;
    private string? _pendingCodSignature;
    private string? _pendingCodIdempotencyKey;
    private bool _ordersBusy;

    private void InitializeOrdersCollections()
    {
        DeliveryZonesListView.ItemsSource = _deliveryZones;
        OrdersListView.ItemsSource = _webOrders;
        CodCollectionsListView.ItemsSource = _codCollections;
        CodReconciliationsListView.ItemsSource = _codReconciliations;
        OrderProductComboBox.ItemsSource = _orderProducts;
        OrderFulfillmentBox.SelectedIndex = 0;
        OrderNextStatusBox.SelectedIndex = 0;
        DeliveryNextStatusBox.SelectedIndex = 0;
        DeliveryAttemptOutcomeBox.SelectedIndex = 0;
    }

    private void ResetOrdersState()
    {
        _deliveryZones.Clear();
        _webOrders.Clear();
        _codCollections.Clear();
        _codReconciliations.Clear();
        _orderProducts.Clear();
        _selectedDeliveryZone = null;
        _selectedOrder = null;
        _pendingOrderSignature = null;
        _pendingOrderIdempotencyKey = null;
        _pendingCodSignature = null;
        _pendingCodIdempotencyKey = null;
        SelectedOrderDetailText.Text = "Sélectionnez une commande pour afficher ses statuts indépendants (commande / livraison / paiement).";
        OrdersStatusText.Text = string.Empty;
        ZoneStatusText.Text = string.Empty;
        CodStatusText.Text = string.Empty;
    }

    private async Task LoadOrdersWorkspaceAsync()
    {
        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        OrdersStatusText.Text = "Chargement des commandes, zones de livraison et COD…";
        try
        {
            var ordersTask = _storeApi.ListOrdersAsync(sessionToken, deviceId, deviceToken, storeId);
            var zonesTask = _storeApi.ListDeliveryZonesAsync(sessionToken, deviceId, deviceToken, storeId);
            var codTask = _storeApi.ListCodCollectionsAsync(sessionToken, deviceId, deviceToken, storeId);
            var recTask = _storeApi.ListCodReconciliationsAsync(sessionToken, deviceId, deviceToken, storeId);
            var productsTask = _storeApi.ListProductsAsync(sessionToken, deviceId, deviceToken, storeId);

            await Task.WhenAll(ordersTask, zonesTask, codTask, recTask, productsTask);

            var selectedOrderId = _selectedOrder?.Id;
            _webOrders.Clear();
            foreach (var order in (await ordersTask ?? []).OrderByDescending(o => o.CreatedAt, StringComparer.Ordinal))
            {
                _webOrders.Add(new WebOrderListItem(order));
            }
            if (selectedOrderId is not null)
            {
                var refreshed = _webOrders.FirstOrDefault(o => o.Order.Id == selectedOrderId)?.Order;
                if (refreshed is not null)
                {
                    BindSelectedOrder(refreshed);
                }
            }

            _deliveryZones.Clear();
            foreach (var zone in (await zonesTask ?? []).OrderBy(z => z.Wilaya, StringComparer.OrdinalIgnoreCase))
            {
                _deliveryZones.Add(new DeliveryZoneListItem(zone));
            }

            _codCollections.Clear();
            foreach (var collection in (await codTask ?? []).OrderByDescending(c => c.CollectedAt, StringComparer.Ordinal))
            {
                _codCollections.Add(new CodCollectionListItem(collection));
            }

            _codReconciliations.Clear();
            foreach (var rec in (await recTask ?? []).OrderByDescending(r => r.CreatedAt, StringComparer.Ordinal))
            {
                _codReconciliations.Add(new CodReconciliationListItem(rec));
            }

            _orderProducts.Clear();
            foreach (var product in (await productsTask ?? []).Where(p => p.IsActive).OrderBy(p => p.Name, StringComparer.OrdinalIgnoreCase))
            {
                _orderProducts.Add(new OrderProductOption(product));
            }
            if (OrderProductComboBox.SelectedIndex < 0 && _orderProducts.Count > 0)
            {
                OrderProductComboBox.SelectedIndex = 0;
            }

            OrdersStatusText.Text =
                $"{_webOrders.Count} commande(s) · {_deliveryZones.Count} zone(s) · {_codCollections.Count(c => !c.Collection.Reconciled)} encaissement(s) COD à rapprocher.";
        }
        catch (Exception exception)
        {
            OrdersStatusText.Text = $"Chargement commandes impossible : {exception.Message}";
        }
    }

    private async void RefreshOrders_Click(object sender, RoutedEventArgs e)
    {
        await LoadOrdersWorkspaceAsync();
    }

    private void Order_ItemClick(object sender, ItemClickEventArgs e)
    {
        if (e.ClickedItem is WebOrderListItem item)
        {
            BindSelectedOrder(item.Order);
        }
    }

    private void BindSelectedOrder(WebOrderDto order)
    {
        _selectedOrder = order;
        _pendingCodSignature = null;
        _pendingCodIdempotencyKey = null;
        var sb = new StringBuilder();
        sb.AppendLine($"Commande {order.OrderNumber} · Mode : {order.FulfillmentMode} · Paiement : {order.PaymentMethod}");
        sb.AppendLine($"Statuts indépendants — Commande : {order.OrderStatus} | Livraison : {order.DeliveryStatus} | Paiement : {order.PaymentStatus}");
        sb.AppendLine($"Client : {order.CustomerName} · Tél : {order.CustomerPhone}");
        sb.AppendLine($"Adresse : {order.AddressLine}, {order.Commune}, {order.Wilaya}");
        if (!string.IsNullOrWhiteSpace(order.AssignedCourierName))
        {
            sb.AppendLine($"Livreur : {order.AssignedCourierName} ({order.AssignedCourierUid})");
        }
        sb.AppendLine($"Sous-total : {FormatMoney(order.SubtotalMinor)} · Livraison : {FormatMoney(order.DeliveryFeeMinor)} · Total : {FormatMoney(order.TotalMinor)}");
        sb.AppendLine($"COD encaissé : {FormatMoney(order.CodCollectedMinor ?? 0)} · OTP : {order.DeliveryOtp}");
        sb.AppendLine("Lignes :");
        foreach (var line in order.Lines)
        {
            sb.AppendLine($"  • {line.Quantity:0.###}× {line.SnapshotName} ({line.SnapshotSku}) — {FormatMoney(line.LineTotalMinor)}");
        }
        SelectedOrderDetailText.Text = sb.ToString().TrimEnd();
        CodAmountBox.Text = (order.TotalMinor / 100m).ToString("0.00", System.Globalization.CultureInfo.InvariantCulture);
    }

    private async void CreateOrder_Click(object sender, RoutedEventArgs e)
    {
        if (_ordersBusy)
        {
            return;
        }

        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        if (OrderProductComboBox.SelectedItem is not OrderProductOption productOption)
        {
            OrdersStatusText.Text = "Sélectionnez un article.";
            return;
        }

        if (!TryParseQuantity(OrderQuantityBox.Text, out var qty) || qty <= 0)
        {
            OrdersStatusText.Text = "La quantité doit être strictement positive.";
            return;
        }

        var customerName = OrderCustomerNameBox.Text.Trim();
        var customerPhone = OrderCustomerPhoneBox.Text.Trim();
        var wilaya = OrderWilayaBox.Text.Trim();
        var commune = OrderCommuneBox.Text.Trim();
        var address = OrderAddressBox.Text.Trim();
        if (string.IsNullOrWhiteSpace(customerName) || string.IsNullOrWhiteSpace(customerPhone) ||
            string.IsNullOrWhiteSpace(wilaya) || string.IsNullOrWhiteSpace(commune))
        {
            OrdersStatusText.Text = "Nom client, téléphone, wilaya et commune sont obligatoires.";
            return;
        }

        var fulfillment = (OrderFulfillmentBox.SelectedItem as ComboBoxItem)?.Tag as string ?? "delivery";
        var signature = $"{customerName}|{customerPhone}|{wilaya}|{commune}|{address}|{fulfillment}|{productOption.Product.Id}|{qty:0.###}";
        if (!string.Equals(signature, _pendingOrderSignature, StringComparison.Ordinal) ||
            string.IsNullOrWhiteSpace(_pendingOrderIdempotencyKey))
        {
            _pendingOrderSignature = signature;
            _pendingOrderIdempotencyKey = Guid.NewGuid().ToString("N");
        }

        _ordersBusy = true;
        try
        {
            var reply = await _storeApi.CreateOrderAsync(
                sessionToken, deviceId, deviceToken, storeId,
                new CreateOrderRequest(
                    _pendingOrderIdempotencyKey,
                    customerName,
                    customerPhone,
                    wilaya,
                    commune,
                    address,
                    fulfillment,
                    [new CreateOrderItemRequest(productOption.Product.Id, qty)]));

            if (reply?.Order is null)
            {
                throw new InvalidOperationException("Le serveur n'a pas retourné la commande créée.");
            }

            _pendingOrderSignature = null;
            _pendingOrderIdempotencyKey = null;
            OrderCustomerNameBox.Text = string.Empty;
            OrderCustomerPhoneBox.Text = string.Empty;
            OrderAddressBox.Text = string.Empty;
            OrderQuantityBox.Text = string.Empty;
            OrdersStatusText.Text = $"Commande {reply.Order.OrderNumber} créée" + (reply.Replayed ? " (idempotente)." : ".");
            _selectedOrder = reply.Order;
            await LoadOrdersWorkspaceAsync();
        }
        catch (Exception exception)
        {
            OrdersStatusText.Text = $"Création commande refusée : {exception.Message}";
        }
        finally
        {
            _ordersBusy = false;
        }
    }

    private async void TransitionOrder_Click(object sender, RoutedEventArgs e)
    {
        if (_ordersBusy || _selectedOrder is null)
        {
            OrdersStatusText.Text = "Sélectionnez d'abord une commande.";
            return;
        }

        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        var nextStatus = (OrderNextStatusBox.SelectedItem as ComboBoxItem)?.Tag as string ?? "accepted";
        var note = string.IsNullOrWhiteSpace(OrderTransitionNoteBox.Text) ? null : OrderTransitionNoteBox.Text.Trim();

        _ordersBusy = true;
        try
        {
            var updated = await _storeApi.TransitionOrderAsync(
                sessionToken, deviceId, deviceToken, storeId,
                _selectedOrder.Id,
                new OrderTransitionRequest(nextStatus, note));
            if (updated is not null)
            {
                BindSelectedOrder(updated);
                OrderTransitionNoteBox.Text = string.Empty;
                OrdersStatusText.Text = $"Statut commande mis à jour : {updated.OrderStatus}.";
                await LoadOrdersWorkspaceAsync();
            }
        }
        catch (Exception exception)
        {
            OrdersStatusText.Text = $"Transition commande refusée : {exception.Message}";
        }
        finally
        {
            _ordersBusy = false;
        }
    }

    private async void TransitionDelivery_Click(object sender, RoutedEventArgs e)
    {
        if (_ordersBusy || _selectedOrder is null)
        {
            OrdersStatusText.Text = "Sélectionnez d'abord une commande.";
            return;
        }

        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        var nextStatus = (DeliveryNextStatusBox.SelectedItem as ComboBoxItem)?.Tag as string ?? "assigned";
        var courierUid = string.IsNullOrWhiteSpace(DeliveryCourierUidBox.Text) ? null : DeliveryCourierUidBox.Text.Trim();
        var courierName = string.IsNullOrWhiteSpace(DeliveryCourierNameBox.Text) ? null : DeliveryCourierNameBox.Text.Trim();
        var note = string.IsNullOrWhiteSpace(OrderTransitionNoteBox.Text) ? null : OrderTransitionNoteBox.Text.Trim();

        _ordersBusy = true;
        try
        {
            var updated = await _storeApi.TransitionDeliveryAsync(
                sessionToken, deviceId, deviceToken, storeId,
                _selectedOrder.Id,
                new DeliveryTransitionRequest(nextStatus, courierUid, courierName, note));
            if (updated is not null)
            {
                BindSelectedOrder(updated);
                OrdersStatusText.Text = $"Statut livraison mis à jour : {updated.DeliveryStatus}.";
                await LoadOrdersWorkspaceAsync();
            }
        }
        catch (Exception exception)
        {
            OrdersStatusText.Text = $"Transition livraison refusée : {exception.Message}";
        }
        finally
        {
            _ordersBusy = false;
        }
    }

    private async void RecordDeliveryAttempt_Click(object sender, RoutedEventArgs e)
    {
        if (_ordersBusy || _selectedOrder is null)
        {
            OrdersStatusText.Text = "Sélectionnez d'abord une commande.";
            return;
        }

        var reason = DeliveryAttemptReasonBox.Text.Trim();
        if (string.IsNullOrWhiteSpace(reason))
        {
            OrdersStatusText.Text = "Le motif de l'échec de livraison est obligatoire.";
            return;
        }

        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        var outcome = (DeliveryAttemptOutcomeBox.SelectedItem as ComboBoxItem)?.Tag as string ?? "attempt_failed";
        _ordersBusy = true;
        try
        {
            var updated = await _storeApi.RecordDeliveryAttemptAsync(
                sessionToken, deviceId, deviceToken, storeId,
                _selectedOrder.Id,
                new DeliveryAttemptRequest(outcome, reason, null));
            if (updated is not null)
            {
                BindSelectedOrder(updated);
                DeliveryAttemptReasonBox.Text = string.Empty;
                OrdersStatusText.Text = $"Tentative enregistrée ({outcome}) sur {updated.OrderNumber}.";
                await LoadOrdersWorkspaceAsync();
            }
        }
        catch (Exception exception)
        {
            OrdersStatusText.Text = $"Tentative refusée : {exception.Message}";
        }
        finally
        {
            _ordersBusy = false;
        }
    }

    private async void RecordCodCollection_Click(object sender, RoutedEventArgs e)
    {
        if (_ordersBusy || _selectedOrder is null)
        {
            CodStatusText.Text = "Sélectionnez d'abord une commande à encaisser en COD.";
            return;
        }

        if (!TryParseDzdToMinor(CodAmountBox.Text, out var amountMinor) || amountMinor <= 0)
        {
            CodStatusText.Text = "Montant COD invalide.";
            return;
        }

        var recipient = CodRecipientBox.Text.Trim();
        var otp = CodOtpBox.Text.Trim();
        var signatureDataUrl = CodSignatureDataUrlBox.Text.Trim();
        if (string.IsNullOrWhiteSpace(recipient) || string.IsNullOrWhiteSpace(otp))
        {
            CodStatusText.Text = "Nom du réceptionnaire et code OTP sont obligatoires.";
            return;
        }

        if (!signatureDataUrl.StartsWith("data:image/png;base64,", StringComparison.Ordinal))
        {
            CodStatusText.Text =
                "Signature requise au format data:image/png;base64,... (aucune signature factice n'est générée).";
            return;
        }

        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        var sig = $"{_selectedOrder.Id}|{amountMinor}|{recipient}|{otp}";
        if (!string.Equals(sig, _pendingCodSignature, StringComparison.Ordinal) ||
            string.IsNullOrWhiteSpace(_pendingCodIdempotencyKey))
        {
            _pendingCodSignature = sig;
            _pendingCodIdempotencyKey = Guid.NewGuid().ToString("N");
        }

        _ordersBusy = true;
        try
        {
            var reply = await _storeApi.RecordCodCollectionAsync(
                sessionToken, deviceId, deviceToken, storeId,
                _selectedOrder.Id,
                new RecordCodRequest(
                    _pendingCodIdempotencyKey, amountMinor, recipient, otp, signatureDataUrl));
            if (reply?.Order is null)
            {
                throw new InvalidOperationException("Le serveur n'a pas confirmé l'encaissement COD.");
            }

            _pendingCodSignature = null;
            _pendingCodIdempotencyKey = null;
            CodOtpBox.Text = string.Empty;
            CodRecipientBox.Text = string.Empty;
            CodSignatureDataUrlBox.Text = string.Empty;
            CodStatusText.Text = $"COD encaissé : {FormatMoney(reply.Collection.AmountMinor)} sur {reply.Order.OrderNumber}.";
            BindSelectedOrder(reply.Order);
            await LoadOrdersWorkspaceAsync();
        }
        catch (Exception exception)
        {
            CodStatusText.Text = $"Encaissement COD refusé : {exception.Message}";
        }
        finally
        {
            _ordersBusy = false;
        }
    }

    private async void ReconcileCod_Click(object sender, RoutedEventArgs e)
    {
        if (_ordersBusy)
        {
            return;
        }

        var courierUid = ReconcileCourierUidBox.Text.Trim();
        if (string.IsNullOrWhiteSpace(courierUid))
        {
            CodStatusText.Text = "L'identifiant du livreur (courier_uid) est obligatoire.";
            return;
        }

        if (!TryParseDzdToMinor(ReconcileHandedOverBox.Text, out var handedOverMinor) || handedOverMinor < 0)
        {
            CodStatusText.Text = "Montant remis invalide.";
            return;
        }

        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        _ordersBusy = true;
        try
        {
            var rec = await _storeApi.ReconcileCodAsync(
                sessionToken, deviceId, deviceToken, storeId,
                new ReconcileCodRequest(
                    courierUid,
                    string.IsNullOrWhiteSpace(ReconcileCourierNameBox.Text) ? null : ReconcileCourierNameBox.Text.Trim(),
                    handedOverMinor,
                    string.IsNullOrWhiteSpace(ReconcileJustificationBox.Text) ? null : ReconcileJustificationBox.Text.Trim()));

            if (rec is null)
            {
                throw new InvalidOperationException("Le serveur n'a pas confirmé le rapprochement COD.");
            }

            ReconcileHandedOverBox.Text = string.Empty;
            ReconcileJustificationBox.Text = string.Empty;
            CodStatusText.Text =
                $"Rapprochement enregistré pour {rec.CourierName} · Attendu {FormatMoney(rec.ExpectedMinor)} · Remis {FormatMoney(rec.HandedOverMinor)} · Écart {FormatMoney(rec.VarianceMinor)}.";
            await LoadOrdersWorkspaceAsync();
        }
        catch (Exception exception)
        {
            CodStatusText.Text = $"Rapprochement COD refusé : {exception.Message}";
        }
        finally
        {
            _ordersBusy = false;
        }
    }

    private void DeliveryZone_ItemClick(object sender, ItemClickEventArgs e)
    {
        if (e.ClickedItem is not DeliveryZoneListItem item)
        {
            return;
        }

        var zone = item.Zone;
        _selectedDeliveryZone = zone;
        ZoneWilayaBox.Text = zone.Wilaya;
        ZoneCommuneBox.Text = zone.Commune;
        ZoneFeeBox.Text = (zone.FeeMinor / 100m).ToString("0.00", System.Globalization.CultureInfo.InvariantCulture);
        ZoneMinOrderBox.Text = (zone.MinOrderMinor / 100m).ToString("0.00", System.Globalization.CultureInfo.InvariantCulture);
        ZoneFreeThresholdBox.Text = zone.FreeThresholdMinor.HasValue
            ? (zone.FreeThresholdMinor.Value / 100m).ToString("0.00", System.Globalization.CultureInfo.InvariantCulture)
            : string.Empty;
        ZoneDelayBox.Text = zone.EstimatedDelayLabel;
        ZoneActiveCheckBox.IsChecked = zone.IsActive;
        ZoneStatusText.Text = $"Zone sélectionnée : {zone.Commune}, {zone.Wilaya}.";
    }

    private void ClearDeliveryZoneForm_Click(object sender, RoutedEventArgs e)
    {
        _selectedDeliveryZone = null;
        ZoneWilayaBox.Text = string.Empty;
        ZoneCommuneBox.Text = string.Empty;
        ZoneFeeBox.Text = string.Empty;
        ZoneMinOrderBox.Text = string.Empty;
        ZoneFreeThresholdBox.Text = string.Empty;
        ZoneDelayBox.Text = string.Empty;
        ZoneActiveCheckBox.IsChecked = true;
    }

    private async void SaveDeliveryZone_Click(object sender, RoutedEventArgs e)
    {
        if (_ordersBusy)
        {
            return;
        }

        var wilaya = ZoneWilayaBox.Text.Trim();
        var commune = ZoneCommuneBox.Text.Trim();
        if (string.IsNullOrWhiteSpace(wilaya) || string.IsNullOrWhiteSpace(commune))
        {
            ZoneStatusText.Text = "Wilaya et commune sont obligatoires.";
            return;
        }

        if (!TryParseDzdToMinor(ZoneFeeBox.Text, out var feeMinor) || feeMinor < 0 ||
            !TryParseDzdToMinor(ZoneMinOrderBox.Text, out var minOrderMinor) || minOrderMinor < 0)
        {
            ZoneStatusText.Text = "Frais et commande minimum doivent être des montants DZD valides.";
            return;
        }

        long? freeThresholdMinor = null;
        if (!string.IsNullOrWhiteSpace(ZoneFreeThresholdBox.Text))
        {
            if (!TryParseDzdToMinor(ZoneFreeThresholdBox.Text, out var parsedFree) || parsedFree < 0)
            {
                ZoneStatusText.Text = "Seuil de gratuité invalide.";
                return;
            }
            freeThresholdMinor = parsedFree;
        }

        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        _ordersBusy = true;
        try
        {
            var saved = await _storeApi.UpsertDeliveryZoneAsync(
                sessionToken, deviceId, deviceToken, storeId,
                new UpsertDeliveryZoneRequest(
                    _selectedDeliveryZone?.Id,
                    wilaya,
                    commune,
                    feeMinor,
                    freeThresholdMinor,
                    minOrderMinor,
                    ZoneDelayBox.Text.Trim(),
                    ZoneActiveCheckBox.IsChecked ?? true));

            if (saved is not null)
            {
                _selectedDeliveryZone = saved;
                ZoneStatusText.Text = $"Zone « {saved.Commune}, {saved.Wilaya} » enregistrée ({FormatMoney(saved.FeeMinor)}).";
                await LoadOrdersWorkspaceAsync();
            }
        }
        catch (Exception exception)
        {
            ZoneStatusText.Text = $"Enregistrement zone refusé : {exception.Message}";
        }
        finally
        {
            _ordersBusy = false;
        }
    }

    private async void ExportOrdersCsv_Click(object sender, RoutedEventArgs e)
    {
        if (_webOrders.Count == 0)
        {
            OrdersStatusText.Text = "Aucune commande chargée à exporter.";
            return;
        }

        try
        {
            var sb = new StringBuilder();
            sb.AppendLine("order_number,customer_name,customer_phone,wilaya,commune,fulfillment_mode,order_status,delivery_status,payment_status,subtotal_minor,delivery_fee_minor,total_minor,cod_collected_minor,created_at");
            foreach (var item in _webOrders)
            {
                var o = item.Order;
                sb.AppendLine(string.Join(",",
                    EscapeCsvCell(o.OrderNumber),
                    EscapeCsvCell(o.CustomerName),
                    EscapeCsvCell(o.CustomerPhone),
                    EscapeCsvCell(o.Wilaya),
                    EscapeCsvCell(o.Commune),
                    EscapeCsvCell(o.FulfillmentMode),
                    EscapeCsvCell(o.OrderStatus),
                    EscapeCsvCell(o.DeliveryStatus),
                    EscapeCsvCell(o.PaymentStatus),
                    o.SubtotalMinor.ToString(),
                    o.DeliveryFeeMinor.ToString(),
                    o.TotalMinor.ToString(),
                    (o.CodCollectedMinor ?? 0).ToString(),
                    EscapeCsvCell(o.CreatedAt)));
            }

            var path = await SaveAndCopyCsvAsync("commandes-cod", sb.ToString());
            OrdersStatusText.Text = $"Export CSV enregistré : {path} ({_webOrders.Count} commande(s)).";
        }
        catch (Exception exception)
        {
            OrdersStatusText.Text = $"Export CSV commandes impossible : {exception.Message}";
        }
    }

    private sealed record DeliveryZoneListItem(DeliveryZoneDto Zone)
    {
        public string DisplayLabel =>
            $"{Zone.Wilaya} · {Zone.Commune} · {FormatMoney(Zone.FeeMinor)} · {(Zone.IsActive ? "active" : "inactive")}";
    }

    private sealed record WebOrderListItem(WebOrderDto Order)
    {
        public string DisplayLabel =>
            $"{Order.OrderNumber} · {Order.CustomerName} · {FormatMoney(Order.TotalMinor)} · Cmd:{Order.OrderStatus} / Liv:{Order.DeliveryStatus} / Paie:{Order.PaymentStatus}";
    }

    private sealed record CodCollectionListItem(CodCollectionDto Collection)
    {
        public string DisplayLabel =>
            $"{Collection.OrderNumber} · {Collection.CourierName} · {FormatMoney(Collection.AmountMinor)} · {(Collection.Reconciled ? "rapproché" : "en attente")}";
    }

    private sealed record CodReconciliationListItem(CourierReconciliationDto Reconciliation)
    {
        public string DisplayLabel =>
            $"{Reconciliation.CourierName} · Attendu {FormatMoney(Reconciliation.ExpectedMinor)} / Remis {FormatMoney(Reconciliation.HandedOverMinor)} · Écart {FormatMoney(Reconciliation.VarianceMinor)}";
    }

    private sealed record OrderProductOption(ProductWithStockDto Product)
    {
        public string DisplayLabel =>
            $"{Product.Name} ({Product.Sku}) · {FormatMoney(Product.UnitPriceMinor)} · Dispo {Product.AvailableQuantity:0.###}";
    }
}
