using System.Collections.ObjectModel;
using System.IO;
using System.Text;
using ForslogPOS.Desktop.Api;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace ForslogPOS.Desktop;

public sealed partial class MainWindow
{
    private readonly ObservableCollection<AnalyticsRowListItem> _analyticsRows = new();
    private readonly ObservableCollection<AnalyticsRecommendationListItem> _analyticsRecommendations = new();
    private readonly ObservableCollection<StoreAuditListItem> _storeAuditEvents = new();
    private bool _reportsBusy;

    private void InitializeReportsCollections()
    {
        AnalyticsRowsListView.ItemsSource = _analyticsRows;
        AnalyticsRecommendationsListView.ItemsSource = _analyticsRecommendations;
        StoreAuditListView.ItemsSource = _storeAuditEvents;
    }

    private void ResetReportsState()
    {
        _analyticsRows.Clear();
        _analyticsRecommendations.Clear();
        _storeAuditEvents.Clear();
        MarginReportSummaryText.Text = "Chargez le rapport pour consulter le CA HT/TTC, la TVA, les retours et la marge.";
        AnalyticsSummaryText.Text = string.Empty;
        ReportsStatusText.Text = string.Empty;
    }

    private async Task LoadReportsWorkspaceAsync()
    {
        if (_reportsBusy)
        {
            return;
        }

        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        if (!HasStorePermission("sales.view_all"))
        {
            ReportsStatusText.Text = "Permission sales.view_all requise pour consulter les rapports.";
            return;
        }

        _reportsBusy = true;
        ReportsStatusText.Text = "Chargement des marges, analytics et journal d'audit…";
        try
        {
            var from = string.IsNullOrWhiteSpace(ReportFromBox.Text) ? null : ReportFromBox.Text.Trim();
            var to = string.IsNullOrWhiteSpace(ReportToBox.Text) ? null : ReportToBox.Text.Trim();
            var sessionId = string.IsNullOrWhiteSpace(ReportSessionIdBox.Text) ? null : ReportSessionIdBox.Text.Trim();
            var auditAction = string.IsNullOrWhiteSpace(StoreAuditActionFilterBox.Text) ? null : StoreAuditActionFilterBox.Text.Trim();

            var marginTask = _storeApi.GetMarginReportAsync(
                sessionToken, deviceId, deviceToken, storeId, from, to, sessionId);
            var analyticsTask = _storeApi.GetAnalyticsReportAsync(
                sessionToken, deviceId, deviceToken, storeId);
            var auditTask = _storeApi.ListStoreAuditAsync(
                sessionToken, deviceId, deviceToken, storeId, limit: 80, auditAction);

            await Task.WhenAll(marginTask, analyticsTask, auditTask);

            var margin = await marginTask;
            if (margin is not null)
            {
                var sb = new StringBuilder();
                sb.AppendLine($"Tickets : {margin.TicketCount} · Retours : {margin.ReturnsCount} ({FormatMoney(margin.RefundedTotalMinor)})");
                sb.AppendLine($"CA Brut TTC : {FormatMoney(margin.RevenueTtcMinor)} · CA Net TTC après retours : {FormatMoney(margin.NetRevenueTtcMinor)}");
                sb.AppendLine($"CA HT : {FormatMoney(margin.RevenueHtMinor)} · TVA collectée : {FormatMoney(margin.VatMinor)}");
                sb.AppendLine($"Modes de paiement — Espèces : {FormatMoney(margin.ByMethod.CashMinor)} | Carte : {FormatMoney(margin.ByMethod.CardMinor)} | Mixte (non ventilé) : {FormatMoney(margin.ByMethod.MixedMinor)}");
                if (margin.CostDataComplete)
                {
                    sb.AppendLine($"COGS : {FormatMoney(margin.CogsMinor)} · Marge brute : {FormatMoney(margin.GrossMarginMinor)} ({margin.MarginPercent:0.00} %)");
                }
                else
                {
                    sb.AppendLine($"ATTENTION : Coûts d'achat incomplets ({margin.CostMissingProducts} produit(s) sans coût). Marge brute masquée/partielle pour éviter un chiffre trompeur.");
                }
                MarginReportSummaryText.Text = sb.ToString().TrimEnd();
            }

            var analytics = await analyticsTask;
            _analyticsRows.Clear();
            _analyticsRecommendations.Clear();
            if (analytics is not null)
            {
                AnalyticsSummaryText.Text =
                    $"CA HT : {FormatMoney(analytics.TotalRevenueHtMinor)} · Unités achetées : {analytics.TotalUnitsPurchased:0.###} · Commandes : {analytics.TotalOrdersCount}" +
                    (analytics.CostMissingProducts > 0
                        ? $" · {analytics.CostMissingProducts} article(s) sans coût renseigné."
                        : $" · Profit estimé : {FormatMoney(analytics.TotalProfitMinor)}.");

                foreach (var row in analytics.Rows.OrderByDescending(r => r.RevenueTtcMinor))
                {
                    _analyticsRows.Add(new AnalyticsRowListItem(row));
                }
                foreach (var rec in analytics.Recommendations)
                {
                    _analyticsRecommendations.Add(new AnalyticsRecommendationListItem(rec));
                }
            }

            _storeAuditEvents.Clear();
            foreach (var ev in (await auditTask ?? []).OrderByDescending(a => a.OccurredAt, StringComparer.Ordinal))
            {
                _storeAuditEvents.Add(new StoreAuditListItem(ev));
            }

            ReportsStatusText.Text = "Rapports et journal d'audit mis à jour.";
        }
        catch (Exception exception)
        {
            ReportsStatusText.Text = $"Chargement rapports impossible : {exception.Message}";
        }
        finally
        {
            _reportsBusy = false;
        }
    }

    private async void RefreshReports_Click(object sender, RoutedEventArgs e)
    {
        await LoadReportsWorkspaceAsync();
    }

    private async void ExportSalesCsv_Click(object sender, RoutedEventArgs e)
    {
        if (!TryGetBusinessCredentials(out var sessionToken, out var deviceId,
                out var deviceToken, out var storeId))
        {
            return;
        }

        if (!HasStorePermission("sales.view_all"))
        {
            ReportsStatusText.Text = "Permission sales.view_all requise pour exporter les ventes.";
            return;
        }

        try
        {
            var from = string.IsNullOrWhiteSpace(ReportFromBox.Text) ? null : ReportFromBox.Text.Trim();
            var to = string.IsNullOrWhiteSpace(ReportToBox.Text) ? null : ReportToBox.Text.Trim();
            var sessionId = string.IsNullOrWhiteSpace(ReportSessionIdBox.Text) ? null : ReportSessionIdBox.Text.Trim();
            var csv = await _storeApi.ExportSalesCsvAsync(
                sessionToken, deviceId, deviceToken, storeId, from, to, sessionId);

            var fullPath = await SaveAndCopyCsvAsync("ventes", csv);
            ReportsStatusText.Text = $"Export CSV enregistré : {fullPath} (et copié dans le presse-papiers).";
        }
        catch (Exception exception)
        {
            ReportsStatusText.Text = $"Export CSV refusé : {exception.Message}";
        }
    }

    private async void ExportStoreAuditCsv_Click(object sender, RoutedEventArgs e)
    {
        if (_storeAuditEvents.Count == 0)
        {
            ReportsStatusText.Text = "Aucun événement d'audit chargé à exporter.";
            return;
        }

        try
        {
            var sb = new StringBuilder();
            sb.AppendLine("occurred_at,actor_id,action,entity_type,entity_id,details_json");
            foreach (var item in _storeAuditEvents)
            {
                var ev = item.Event;
                sb.AppendLine(string.Join(",",
                    EscapeCsvCell(ev.OccurredAt),
                    EscapeCsvCell(ev.ActorId),
                    EscapeCsvCell(ev.Action),
                    EscapeCsvCell(ev.EntityType),
                    EscapeCsvCell(ev.EntityId),
                    EscapeCsvCell(ev.Details.GetRawText())));
            }

            var path = await SaveAndCopyCsvAsync("audit-magasin", sb.ToString());
            ReportsStatusText.Text = $"Export audit CSV enregistré : {path} ({_storeAuditEvents.Count} événement(s)).";
        }
        catch (Exception exception)
        {
            ReportsStatusText.Text = $"Export audit CSV impossible : {exception.Message}";
        }
    }

    private sealed record AnalyticsRowListItem(ProductAnalyticsRowDto Row)
    {
        public string DisplayLabel =>
            $"{Row.Name} ({Row.Sku}) · CA {FormatMoney(Row.RevenueTtcMinor)} · Stock {Row.AvailableStock:0.###} · " +
            (Row.CostDataComplete
                ? $"Marge {FormatMoney(Row.ProfitMinor)} ({Row.MarginPercent:0.0}%)"
                : "Coût manquant");
    }

    private sealed record AnalyticsRecommendationListItem(AnalyticsRecommendationDto Rec)
    {
        public string DisplayLabel =>
            $"[{Rec.Priority.ToUpperInvariant()}] {Rec.Kind} · {Rec.Name} ({Rec.Sku}) — +{Rec.RecommendedIncreaseUnits} u. · {Rec.Reason}";
    }

    private sealed record StoreAuditListItem(StoreAuditEventDto Event)
    {
        public string DisplayLabel =>
            $"{Event.OccurredAt} · {Event.Action} · {Event.EntityType} ({Event.EntityId ?? "—"})";
    }
}
