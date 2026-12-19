using System.Collections.ObjectModel;
using ForslogPOS.Desktop.Api;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace ForslogPOS.Desktop;

public sealed partial class MainWindow
{
    private readonly ObservableCollection<SupplierListItem> _suppliers = new();
    private readonly ObservableCollection<PurchaseProductOption> _purchaseProducts = new();
    private readonly ObservableCollection<PurchaseOrderListItem> _purchaseOrders = new();
    private readonly ObservableCollection<PurchaseReceiptLineOption> _purchaseReceiptLines = new();
    private readonly ObservableCollection<PoDraftLineItem> _poDraftLines = new();
    private SupplierDto? _selectedSupplier;
    private PurchaseOrderDto? _selectedPurchaseOrder;
    private string? _pendingReceiveSignature;
    private string? _pendingReceiveIdempotencyKey;
    private bool _purchasingBusy;

    private void InitializePurchasingCollections()
    {
        SupplierListView.ItemsSource = _suppliers;
        PurchaseSupplierComboBox.ItemsSource = _suppliers;
        PurchaseProductComboBox.ItemsSource = _purchaseProducts;
        PurchaseOrderListView.ItemsSource = _purchaseOrders;
        PurchaseReceiptLineComboBox.ItemsSource = _purchaseReceiptLines;
        PoDraftLinesListView.ItemsSource = _poDraftLines;
    }

    private void ResetPurchasingState()
    {
        _suppliers.Clear();
        _purchaseProducts.Clear();
        _purchaseOrders.Clear();
        _purchaseReceiptLines.Clear();
        _poDraftLines.Clear();
        _selectedSupplier = null;
        _selectedPurchaseOrder = null;
        _pendingReceiveSignature = null;
        _pendingReceiveIdempotencyKey = null;
        SupplierNameBox.Text = string.Empty;
        SupplierContactBox.Text = string.Empty;
        SupplierPhoneBox.Text = string.Empty;
        SupplierEmailBox.Text = string.Empty;
        SupplierWilayaBox.Text = string.Empty;
        SupplierNifBox.Text = string.Empty;
        SupplierActiveCheckBox.IsChecked = true;
        PurchaseOrderNoteBox.Text = string.Empty;
        PurchaseQuantityBox.Text = string.Empty;
        PurchaseUnitCostBox.Text = string.Empty;
        PurchaseReceiptQuantityBox.Text = string.Empty;
        PurchaseCancelReasonBox.Text = string.Empty;
        PurchaseOrderLinesText.Text = "Sélectionnez un bon pour afficher ses lignes.";
        PurchaseOrderStatusText.Text = "La réception met à jour le stock dans la transaction Rust.";
    }

    private async Task LoadPurchasingDataAsync()
    {
        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        try
        {
            var suppliersTask = _storeApi.ListSuppliersAsync(
                sessionToken, deviceId, deviceToken, storeId);
            var ordersTask = _storeApi.ListPurchaseOrdersAsync(
                sessionToken, deviceId, deviceToken, storeId);
            var productsTask = _storeApi.ListProductsAsync(
                sessionToken, deviceId, deviceToken, storeId);

            await Task.WhenAll(suppliersTask, ordersTask, productsTask);

            var selectedSupplierId = _selectedSupplier?.Id;
            _suppliers.Clear();
            foreach (var supplier in (await suppliersTask ?? []).OrderBy(s => s.Name, StringComparer.OrdinalIgnoreCase))
            {
                _suppliers.Add(new SupplierListItem(supplier));
            }
            if (selectedSupplierId is not null)
            {
                _selectedSupplier = _suppliers.FirstOrDefault(s => s.Supplier.Id == selectedSupplierId)?.Supplier;
            }
            if (PurchaseSupplierComboBox.SelectedIndex < 0 && _suppliers.Count > 0)
            {
                PurchaseSupplierComboBox.SelectedIndex = 0;
            }

            _purchaseProducts.Clear();
            foreach (var product in (await productsTask ?? []).Where(p => p.IsActive).OrderBy(p => p.Name, StringComparer.OrdinalIgnoreCase))
            {
                _purchaseProducts.Add(new PurchaseProductOption(product));
            }
            if (PurchaseProductComboBox.SelectedIndex < 0 && _purchaseProducts.Count > 0)
            {
                PurchaseProductComboBox.SelectedIndex = 0;
            }

            var selectedOrderId = _selectedPurchaseOrder?.Id;
            _purchaseOrders.Clear();
            foreach (var po in (await ordersTask ?? []).OrderByDescending(o => o.CreatedAt, StringComparer.Ordinal))
            {
                _purchaseOrders.Add(new PurchaseOrderListItem(po));
            }

            if (selectedOrderId is not null)
            {
                var refreshed = _purchaseOrders.FirstOrDefault(o => o.Order.Id == selectedOrderId)?.Order;
                if (refreshed is not null)
                {
                    BindSelectedPurchaseOrder(refreshed);
                }
            }
        }
        catch (Exception exception)
        {
            PurchaseOrderStatusText.Text = $"Chargement fournisseurs/achats impossible : {exception.Message}";
        }
    }

    private void Supplier_ItemClick(object sender, ItemClickEventArgs e)
    {
        if (e.ClickedItem is not SupplierListItem item)
        {
            return;
        }

        var supplier = item.Supplier;
        _selectedSupplier = supplier;
        SupplierNameBox.Text = supplier.Name;
        SupplierContactBox.Text = supplier.ContactName;
        SupplierPhoneBox.Text = supplier.Phone;
        SupplierEmailBox.Text = supplier.Email;
        SupplierWilayaBox.Text = supplier.Wilaya;
        SupplierNifBox.Text = supplier.Nif ?? string.Empty;
        SupplierActiveCheckBox.IsChecked = supplier.IsActive;
        PurchaseOrderStatusText.Text = $"Fournisseur sélectionné : {supplier.Name}.";
    }

    private async void CreateSupplier_Click(object sender, RoutedEventArgs e)
    {
        if (_purchasingBusy)
        {
            return;
        }

        if (!HasStorePermission("suppliers.manage"))
        {
            PurchaseOrderStatusText.Text = "Permission suppliers.manage requise pour créer un fournisseur.";
            return;
        }

        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        var name = SupplierNameBox.Text.Trim();
        if (string.IsNullOrWhiteSpace(name))
        {
            PurchaseOrderStatusText.Text = "Le nom du fournisseur est obligatoire.";
            return;
        }

        _purchasingBusy = true;
        try
        {
            var created = await _storeApi.CreateSupplierAsync(
                sessionToken, deviceId, deviceToken, storeId,
                new CreateSupplierRequest(
                    name,
                    SupplierContactBox.Text.Trim(),
                    SupplierPhoneBox.Text.Trim(),
                    SupplierEmailBox.Text.Trim(),
                    SupplierWilayaBox.Text.Trim(),
                    string.IsNullOrWhiteSpace(SupplierNifBox.Text) ? null : SupplierNifBox.Text.Trim()));

            if (created is null)
            {
                throw new InvalidOperationException("Le serveur n'a pas retourné le fournisseur créé.");
            }

            _selectedSupplier = created;
            PurchaseOrderStatusText.Text = $"Fournisseur « {created.Name} » créé.";
            await LoadPurchasingDataAsync();
        }
        catch (Exception exception)
        {
            PurchaseOrderStatusText.Text = $"Création fournisseur refusée : {exception.Message}";
        }
        finally
        {
            _purchasingBusy = false;
        }
    }

    private async void UpdateSupplier_Click(object sender, RoutedEventArgs e)
    {
        if (_purchasingBusy)
        {
            return;
        }

        if (_selectedSupplier is null)
        {
            PurchaseOrderStatusText.Text = "Sélectionnez d'abord un fournisseur dans la liste.";
            return;
        }

        if (!HasStorePermission("suppliers.manage"))
        {
            PurchaseOrderStatusText.Text = "Permission suppliers.manage requise pour modifier un fournisseur.";
            return;
        }

        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        var name = SupplierNameBox.Text.Trim();
        if (string.IsNullOrWhiteSpace(name))
        {
            PurchaseOrderStatusText.Text = "Le nom du fournisseur est obligatoire.";
            return;
        }

        _purchasingBusy = true;
        try
        {
            var updated = await _storeApi.UpdateSupplierAsync(
                sessionToken, deviceId, deviceToken, storeId,
                _selectedSupplier.Id,
                new UpdateSupplierRequest(
                    name,
                    SupplierContactBox.Text.Trim(),
                    SupplierPhoneBox.Text.Trim(),
                    SupplierEmailBox.Text.Trim(),
                    SupplierWilayaBox.Text.Trim(),
                    string.IsNullOrWhiteSpace(SupplierNifBox.Text) ? null : SupplierNifBox.Text.Trim(),
                    SupplierActiveCheckBox.IsChecked ?? true));

            if (updated is null)
            {
                throw new InvalidOperationException("Le serveur n'a pas retourné le fournisseur mis à jour.");
            }

            _selectedSupplier = updated;
            PurchaseOrderStatusText.Text = $"Fournisseur « {updated.Name} » mis à jour.";
            await LoadPurchasingDataAsync();
        }
        catch (Exception exception)
        {
            PurchaseOrderStatusText.Text = $"Mise à jour fournisseur refusée : {exception.Message}";
        }
        finally
        {
            _purchasingBusy = false;
        }
    }

    private void AddPoDraftLine_Click(object sender, RoutedEventArgs e)
    {
        if (PurchaseProductComboBox.SelectedItem is not PurchaseProductOption productItem)
        {
            PurchaseOrderStatusText.Text = "Sélectionnez un article à ajouter au brouillon.";
            return;
        }

        if (!TryParseQuantity(PurchaseQuantityBox.Text, out var quantity) || quantity <= 0)
        {
            PurchaseOrderStatusText.Text = "La quantité doit être strictement positive.";
            return;
        }

        long unitCostMinor;
        if (string.IsNullOrWhiteSpace(PurchaseUnitCostBox.Text))
        {
            unitCostMinor = productItem.Product.CostPriceMinor;
        }
        else if (!TryParseDzdToMinor(PurchaseUnitCostBox.Text, out unitCostMinor) || unitCostMinor < 0)
        {
            PurchaseOrderStatusText.Text = "Le coût unitaire doit être un montant DZD valide.";
            return;
        }

        var existing = _poDraftLines.FirstOrDefault(l => l.ProductId == productItem.Product.Id);
        if (existing is not null)
        {
            _poDraftLines.Remove(existing);
        }

        _poDraftLines.Add(new PoDraftLineItem(
            productItem.Product.Id,
            productItem.Product.Name,
            productItem.Product.Sku,
            quantity,
            unitCostMinor));
        PurchaseQuantityBox.Text = string.Empty;
        PurchaseUnitCostBox.Text = string.Empty;
        var draftTotal = _poDraftLines.Sum(l => (long)Math.Round(l.UnitCostMinor * l.Quantity, 0, MidpointRounding.AwayFromZero));
        PurchaseOrderStatusText.Text = $"{_poDraftLines.Count} ligne(s) dans le brouillon · Total estimé : {FormatMoney(draftTotal)}.";
    }

    private void RemovePoDraftLine_Click(object sender, RoutedEventArgs e)
    {
        if (PoDraftLinesListView.SelectedItem is not PoDraftLineItem selected)
        {
            PurchaseOrderStatusText.Text = "Sélectionnez une ligne du brouillon à retirer.";
            return;
        }

        _poDraftLines.Remove(selected);
        PurchaseOrderStatusText.Text = $"{_poDraftLines.Count} ligne(s) restante(s) dans le brouillon.";
    }

    private void ClearPoDraftLines_Click(object sender, RoutedEventArgs e)
    {
        _poDraftLines.Clear();
        PurchaseOrderStatusText.Text = "Brouillon du bon d'achat vidé.";
    }

    private async void CreatePurchaseOrder_Click(object sender, RoutedEventArgs e)
    {
        if (_purchasingBusy)
        {
            return;
        }

        if (!HasStorePermission("suppliers.manage"))
        {
            PurchaseOrderStatusText.Text = "Permission suppliers.manage requise pour créer un bon d'achat.";
            return;
        }

        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        if (PurchaseSupplierComboBox.SelectedItem is not SupplierListItem supplierItem)
        {
            PurchaseOrderStatusText.Text = "Sélectionnez un fournisseur actif.";
            return;
        }

        if (!supplierItem.Supplier.IsActive)
        {
            PurchaseOrderStatusText.Text = "Impossible de commander chez un fournisseur désactivé.";
            return;
        }

        CreatePurchaseOrderLineRequest[] lines;
        if (_poDraftLines.Count > 0)
        {
            lines = _poDraftLines
                .Select(l => new CreatePurchaseOrderLineRequest(l.ProductId, l.Quantity, l.UnitCostMinor))
                .ToArray();
        }
        else
        {
            if (PurchaseProductComboBox.SelectedItem is not PurchaseProductOption productItem)
            {
                PurchaseOrderStatusText.Text = "Ajoutez des lignes au brouillon ou sélectionnez un article à commander.";
                return;
            }

            if (!TryParseQuantity(PurchaseQuantityBox.Text, out var quantity) || quantity <= 0)
            {
                PurchaseOrderStatusText.Text = "La quantité commandée doit être strictement positive.";
                return;
            }

            long unitCostMinor;
            if (string.IsNullOrWhiteSpace(PurchaseUnitCostBox.Text))
            {
                unitCostMinor = productItem.Product.CostPriceMinor;
            }
            else if (!TryParseDzdToMinor(PurchaseUnitCostBox.Text, out unitCostMinor) || unitCostMinor < 0)
            {
                PurchaseOrderStatusText.Text = "Le coût unitaire doit être un montant DZD valide.";
                return;
            }

            lines = [new CreatePurchaseOrderLineRequest(productItem.Product.Id, quantity, unitCostMinor)];
        }

        _purchasingBusy = true;
        try
        {
            var order = await _storeApi.CreatePurchaseOrderAsync(
                sessionToken, deviceId, deviceToken, storeId,
                new CreatePurchaseOrderRequest(
                    supplierItem.Supplier.Id,
                    string.IsNullOrWhiteSpace(PurchaseOrderNoteBox.Text)
                        ? null
                        : PurchaseOrderNoteBox.Text.Trim(),
                    lines));

            if (order is null)
            {
                throw new InvalidOperationException("Le serveur n'a pas retourné le bon d'achat créé.");
            }

            _poDraftLines.Clear();
            PurchaseOrderNoteBox.Text = string.Empty;
            PurchaseQuantityBox.Text = string.Empty;
            PurchaseUnitCostBox.Text = string.Empty;
            PurchaseOrderStatusText.Text =
                $"Bon d'achat {order.PoNumber} créé ({order.Lines.Length} ligne(s)) · Total {FormatMoney(order.TotalCostMinor)}.";
            _selectedPurchaseOrder = order;
            await LoadPurchasingDataAsync();
        }
        catch (Exception exception)
        {
            PurchaseOrderStatusText.Text = $"Création bon d'achat refusée : {exception.Message}";
        }
        finally
        {
            _purchasingBusy = false;
        }
    }

    private sealed record PoDraftLineItem(
        string ProductId,
        string Name,
        string Sku,
        double Quantity,
        long UnitCostMinor)
    {
        public string DisplayLabel
        {
            get
            {
                var total = (long)Math.Round(UnitCostMinor * Quantity, 0, MidpointRounding.AwayFromZero);
                return $"{Name} ({Sku}) × {Quantity:0.###} @ {FormatMoney(UnitCostMinor)} = {FormatMoney(total)}";
            }
        }
    }

    private void PurchaseOrder_ItemClick(object sender, ItemClickEventArgs e)
    {
        if (e.ClickedItem is PurchaseOrderListItem item)
        {
            BindSelectedPurchaseOrder(item.Order);
        }
    }

    private void BindSelectedPurchaseOrder(PurchaseOrderDto order)
    {
        _selectedPurchaseOrder = order;
        _pendingReceiveSignature = null;
        _pendingReceiveIdempotencyKey = null;
        _purchaseReceiptLines.Clear();
        var summaryLines = new List<string>
        {
            $"Bon {order.PoNumber} · {order.SupplierName} · Statut : {order.Status} · Total : {FormatMoney(order.TotalCostMinor)}"
        };
        if (!string.IsNullOrWhiteSpace(order.Note))
        {
            summaryLines.Add($"Note : {order.Note}");
        }
        if (!string.IsNullOrWhiteSpace(order.CancellationReason))
        {
            summaryLines.Add($"Annulation : {order.CancellationReason}");
        }

        foreach (var line in order.Lines)
        {
            var received = line.ReceivedQuantity ?? 0;
            summaryLines.Add(
                $"• {line.SnapshotName} ({line.SnapshotSku}) : reçu {received:0.###} / {line.Quantity:0.###} · PU {FormatMoney(line.UnitCostMinor)}");
            if (line.RemainingQuantity > 0)
            {
                _purchaseReceiptLines.Add(new PurchaseReceiptLineOption(line));
            }
        }

        PurchaseOrderLinesText.Text = string.Join(Environment.NewLine, summaryLines);
        if (_purchaseReceiptLines.Count > 0)
        {
            PurchaseReceiptLineComboBox.SelectedIndex = 0;
        }
    }

    private async void ReceivePurchaseOrder_Click(object sender, RoutedEventArgs e)
    {
        if (_purchasingBusy)
        {
            return;
        }

        if (_selectedPurchaseOrder is null)
        {
            PurchaseOrderStatusText.Text = "Sélectionnez un bon d'achat à réceptionner.";
            return;
        }

        if (!HasStorePermission("suppliers.manage", "stock.adjust"))
        {
            PurchaseOrderStatusText.Text = "Permission suppliers.manage ou stock.adjust requise pour réceptionner un bon.";
            return;
        }

        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        ReceivePurchaseOrderLineRequest[]? linesPayload = null;
        if (PurchaseReceiptLineComboBox.SelectedItem is PurchaseReceiptLineOption lineOption &&
            !string.IsNullOrWhiteSpace(PurchaseReceiptQuantityBox.Text))
        {
            if (!TryParseQuantity(PurchaseReceiptQuantityBox.Text, out var qty) || qty <= 0)
            {
                PurchaseOrderStatusText.Text = "La quantité réceptionnée doit être strictement positive.";
                return;
            }

            if (qty > lineOption.Line.RemainingQuantity + 0.0001)
            {
                PurchaseOrderStatusText.Text =
                    $"Quantité supérieure au reliquat restant ({lineOption.Line.RemainingQuantity:0.###}).";
                return;
            }

            linesPayload =
            [
                new ReceivePurchaseOrderLineRequest(lineOption.Line.ProductId, qty)
            ];
        }
        else if (!string.IsNullOrWhiteSpace(PurchaseReceiptQuantityBox.Text))
        {
            PurchaseOrderStatusText.Text = "Sélectionnez une ligne à réceptionner.";
            return;
        }

        var updateCost = UpdateProductCostCheckBox.IsChecked ?? false;
        var signature = $"{_selectedPurchaseOrder.Id}|{updateCost}|" +
            (linesPayload is null
                ? "ALL"
                : string.Join(",", linesPayload.Select(l => $"{l.ProductId}:{l.Quantity:0.###}")));
        if (!string.Equals(signature, _pendingReceiveSignature, StringComparison.Ordinal) ||
            string.IsNullOrWhiteSpace(_pendingReceiveIdempotencyKey))
        {
            _pendingReceiveSignature = signature;
            _pendingReceiveIdempotencyKey = Guid.NewGuid().ToString("N");
        }

        _purchasingBusy = true;
        try
        {
            var updated = await _storeApi.ReceivePurchaseOrderAsync(
                sessionToken, deviceId, deviceToken, storeId,
                _selectedPurchaseOrder.Id,
                new ReceivePurchaseOrderRequest(
                    linesPayload,
                    _pendingReceiveIdempotencyKey,
                    updateCost));

            if (updated is null)
            {
                throw new InvalidOperationException("Le serveur n'a pas confirmé la réception.");
            }

            _pendingReceiveSignature = null;
            _pendingReceiveIdempotencyKey = null;
            PurchaseReceiptQuantityBox.Text = string.Empty;
            PurchaseOrderStatusText.Text =
                $"Réception enregistrée sur {updated.PoNumber} · Nouveau statut : {updated.Status}.";
            BindSelectedPurchaseOrder(updated);
            await LoadStockWorkspaceAsync();
        }
        catch (Exception exception)
        {
            PurchaseOrderStatusText.Text = $"Réception refusée : {exception.Message}";
        }
        finally
        {
            _purchasingBusy = false;
        }
    }

    private async void ReceiveAllPurchaseOrder_Click(object sender, RoutedEventArgs e)
    {
        if (_purchasingBusy || _selectedPurchaseOrder is null)
        {
            PurchaseOrderStatusText.Text = "Sélectionnez un bon d'achat à réceptionner intégralement.";
            return;
        }

        if (!HasStorePermission("suppliers.manage", "stock.adjust"))
        {
            PurchaseOrderStatusText.Text = "Permission suppliers.manage ou stock.adjust requise.";
            return;
        }

        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        var remainingLines = _selectedPurchaseOrder.Lines
            .Where(l => l.RemainingQuantity > 0.0001)
            .Select(l => new ReceivePurchaseOrderLineRequest(l.ProductId, l.RemainingQuantity))
            .ToArray();
        if (remainingLines.Length == 0)
        {
            PurchaseOrderStatusText.Text = "Aucune quantité restante à réceptionner sur ce bon.";
            return;
        }

        var updateCost = UpdateProductCostCheckBox.IsChecked ?? false;
        var signature = $"{_selectedPurchaseOrder.Id}|{updateCost}|ALL_REMAINING";
        if (!string.Equals(signature, _pendingReceiveSignature, StringComparison.Ordinal) ||
            string.IsNullOrWhiteSpace(_pendingReceiveIdempotencyKey))
        {
            _pendingReceiveSignature = signature;
            _pendingReceiveIdempotencyKey = Guid.NewGuid().ToString("N");
        }

        _purchasingBusy = true;
        try
        {
            var updated = await _storeApi.ReceivePurchaseOrderAsync(
                sessionToken, deviceId, deviceToken, storeId,
                _selectedPurchaseOrder.Id,
                new ReceivePurchaseOrderRequest(
                    remainingLines,
                    _pendingReceiveIdempotencyKey,
                    updateCost));

            if (updated is null)
            {
                throw new InvalidOperationException("Le serveur n'a pas confirmé la réception totale.");
            }

            _pendingReceiveSignature = null;
            _pendingReceiveIdempotencyKey = null;
            PurchaseReceiptQuantityBox.Text = string.Empty;
            PurchaseOrderStatusText.Text =
                $"Réception totale enregistrée sur {updated.PoNumber} · Nouveau statut : {updated.Status}.";
            BindSelectedPurchaseOrder(updated);
            await LoadStockWorkspaceAsync();
        }
        catch (Exception exception)
        {
            PurchaseOrderStatusText.Text = $"Réception totale refusée : {exception.Message}";
        }
        finally
        {
            _purchasingBusy = false;
        }
    }

    private async void CancelPurchaseOrder_Click(object sender, RoutedEventArgs e)
    {
        if (_purchasingBusy)
        {
            return;
        }

        if (_selectedPurchaseOrder is null)
        {
            PurchaseOrderStatusText.Text = "Sélectionnez un bon d'achat à annuler.";
            return;
        }

        if (!HasStorePermission("suppliers.manage"))
        {
            PurchaseOrderStatusText.Text = "Permission suppliers.manage requise pour annuler un bon.";
            return;
        }

        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        _purchasingBusy = true;
        try
        {
            var reason = string.IsNullOrWhiteSpace(PurchaseCancelReasonBox.Text)
                ? null
                : PurchaseCancelReasonBox.Text.Trim();
            var cancelled = await _storeApi.CancelPurchaseOrderAsync(
                sessionToken, deviceId, deviceToken, storeId,
                _selectedPurchaseOrder.Id,
                reason);

            if (cancelled is null)
            {
                throw new InvalidOperationException("Le serveur n'a pas confirmé l'annulation.");
            }

            PurchaseCancelReasonBox.Text = string.Empty;
            PurchaseOrderStatusText.Text =
                $"Bon d'achat {cancelled.PoNumber} annulé ({cancelled.Status}).";
            BindSelectedPurchaseOrder(cancelled);
            await LoadPurchasingDataAsync();
        }
        catch (Exception exception)
        {
            PurchaseOrderStatusText.Text = $"Annulation refusée : {exception.Message}";
        }
        finally
        {
            _purchasingBusy = false;
        }
    }

    private sealed record SupplierListItem(SupplierDto Supplier)
    {
        public string DisplayLabel =>
            $"{Supplier.Name} · {Supplier.Wilaya} · {(Supplier.IsActive ? "actif" : "inactif")}";
    }

    private sealed record PurchaseProductOption(ProductWithStockDto Product)
    {
        public string DisplayLabel =>
            $"{Product.Name} ({Product.Sku}) · Coût {FormatMoney(Product.CostPriceMinor)}";
    }

    private sealed record PurchaseOrderListItem(PurchaseOrderDto Order)
    {
        public string DisplayLabel =>
            $"{Order.PoNumber} · {Order.SupplierName} · {Order.Status} · {FormatMoney(Order.TotalCostMinor)}";
    }

    private sealed record PurchaseReceiptLineOption(PurchaseOrderLineDto Line)
    {
        public string DisplayLabel =>
            $"{Line.SnapshotName} · Reliquat {Line.RemainingQuantity:0.###} / {Line.Quantity:0.###}";
    }
}
