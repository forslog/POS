using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace ForslogPOS.Desktop.Api;

/// <summary>
/// Typed local API client. The Rust Store Server remains the authority for
/// identity, permissions, business validation and PostgreSQL transactions.
/// </summary>
public sealed class StoreApiClient(HttpClient httpClient)
{
    private readonly HttpClient _httpClient = httpClient;
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    public static StoreApiClient CreateLocal()
    {
        var client = new HttpClient
        {
            BaseAddress = new Uri("http://127.0.0.1:8765/"),
            Timeout = TimeSpan.FromSeconds(8)
        };

        return new StoreApiClient(client);
    }

    public Task<StoreHealthResponse?> GetHealthAsync(CancellationToken cancellationToken = default) =>
        SendAsync<StoreHealthResponse>(new HttpRequestMessage(HttpMethod.Get, "health"), cancellationToken);

    public Task<StoreReadinessResponse?> GetReadinessAsync(CancellationToken cancellationToken = default) =>
        SendAsync<StoreReadinessResponse>(new HttpRequestMessage(HttpMethod.Get, "ready"), cancellationToken);

    public Task<AuthBootstrapStatusResponse?> GetAuthBootstrapStatusAsync(
        CancellationToken cancellationToken = default) =>
        SendAsync<AuthBootstrapStatusResponse>(
            new HttpRequestMessage(HttpMethod.Get, "api/v1/auth/bootstrap-status"),
            cancellationToken);

    public Task<StoreInstallationStatus?> GetInstallationStatusAsync(
        CancellationToken cancellationToken = default) =>
        SendAsync<StoreInstallationStatus>(
            new HttpRequestMessage(HttpMethod.Get, "api/v1/installation/status"),
            cancellationToken);

    public Task<StoreLicenseStatus?> GetLicenseStatusAsync(
        CancellationToken cancellationToken = default) =>
        SendAsync<StoreLicenseStatus>(
            new HttpRequestMessage(HttpMethod.Get, "api/v1/license/status"),
            cancellationToken);

    public Task<StoreDemoStatus?> GetDemoStatusAsync(
        CancellationToken cancellationToken = default) =>
        SendAsync<StoreDemoStatus>(
            new HttpRequestMessage(HttpMethod.Get, "api/v1/demo/status"),
            cancellationToken);

    public Task<StoreDemoStatus?> StartDemoAsync(
        CancellationToken cancellationToken = default) =>
        SendAsync<StoreDemoStatus>(
            new HttpRequestMessage(HttpMethod.Post, "api/v1/demo/start"),
            cancellationToken);

    public Task<StoreLicenseStatus?> RequestLicenseChallengeAsync(
        string sessionToken,
        CancellationToken cancellationToken = default) =>
        SendAsync<StoreLicenseStatus>(
            CreateAuthenticatedRequest(HttpMethod.Post, "api/v1/license/challenge", sessionToken),
            cancellationToken);

    public Task<StoreLicenseStatus?> ActivateLicenseAsync(
        string sessionToken,
        string envelopeJson,
        CancellationToken cancellationToken = default) =>
        SendJsonAsync<StoreLicenseStatus>(
            HttpMethod.Post,
            "api/v1/license/activate",
            new LicenseActivationRequest(envelopeJson),
            cancellationToken,
            sessionToken);

    public Task<LocalOrganizationSummary[]?> GetOrganizationsAsync(
        string sessionToken,
        CancellationToken cancellationToken = default) =>
        SendAsync<LocalOrganizationSummary[]>(
            CreateAuthenticatedRequest(HttpMethod.Get, "api/v1/auth/organizations", sessionToken),
            cancellationToken);

    public async Task RequestDevicePairingAsync(
        string deviceId,
        string displayName,
        CancellationToken cancellationToken = default)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, "api/v1/devices/request")
        {
            Content = JsonContent.Create(
                new DevicePairingRequest(deviceId, displayName),
                options: JsonOptions)
        };
        await SendWithoutResponseAsync(request, cancellationToken);
    }

    public Task<DevicePairingApprovedReply?> ApproveDevicePairingAsync(
        string adminToken,
        string deviceId,
        CancellationToken cancellationToken = default)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, "api/v1/devices/approve")
        {
            Content = JsonContent.Create(new DeviceActionRequest(deviceId), options: JsonOptions)
        };
        request.Headers.TryAddWithoutValidation("x-pos-admin-token", adminToken);
        return SendAsync<DevicePairingApprovedReply>(request, cancellationToken);
    }

    public Task<StoreAccessReply?> CheckStoreAccessAsync(
        string sessionToken,
        string deviceId,
        string deviceToken,
        string storeId,
        CancellationToken cancellationToken = default)
    {
        var request = CreateAuthenticatedRequest(
            HttpMethod.Get,
            $"api/v1/stores/{Uri.EscapeDataString(storeId)}/access",
            sessionToken);
        request.Headers.TryAddWithoutValidation("x-pos-device-id", deviceId);
        request.Headers.TryAddWithoutValidation("x-pos-device-token", deviceToken);
        return SendAsync<StoreAccessReply>(request, cancellationToken);
    }

    public Task<LocalLoginReply?> BootstrapOwnerAsync(
        BootstrapOwnerRequest payload,
        CancellationToken cancellationToken = default) =>
        SendJsonAsync<LocalLoginReply>(
            HttpMethod.Post,
            "api/v1/auth/bootstrap",
            payload,
            cancellationToken);

    public Task<LocalLoginReply?> LoginAsync(
        string username,
        string password,
        CancellationToken cancellationToken = default) =>
        SendJsonAsync<LocalLoginReply>(
            HttpMethod.Post,
            "api/v1/auth/login",
            new LocalLoginRequest(username, password),
            cancellationToken);

    public Task<LocalAuthenticatedActor?> GetCurrentActorAsync(
        string sessionToken,
        CancellationToken cancellationToken = default) =>
        SendAsync<LocalAuthenticatedActor>(
            CreateAuthenticatedRequest(HttpMethod.Get, "api/v1/auth/me", sessionToken),
            cancellationToken);

    public Task<LocalPasswordChangeReply?> ChangePasswordAsync(
        string sessionToken,
        string currentPassword,
        string newPassword,
        CancellationToken cancellationToken = default) =>
        SendJsonAsync<LocalPasswordChangeReply>(
            HttpMethod.Post,
            "api/v1/auth/password/change",
            new ChangeLocalPasswordRequest(currentPassword, newPassword),
            cancellationToken,
            sessionToken);

    public Task<LocalLogoutReply?> LogoutAsync(
        string sessionToken,
        CancellationToken cancellationToken = default) =>
        SendAsync<LocalLogoutReply>(
            CreateAuthenticatedRequest(HttpMethod.Post, "api/v1/auth/logout", sessionToken),
            cancellationToken);

    private async Task<T?> SendJsonAsync<T>(
        HttpMethod method,
        string path,
        object payload,
        CancellationToken cancellationToken,
        string? sessionToken = null)
    {
        var request = new HttpRequestMessage(method, path)
        {
            Content = JsonContent.Create(payload, options: JsonOptions)
        };

        if (!string.IsNullOrWhiteSpace(sessionToken))
        {
            AddSessionHeaders(request, sessionToken);
        }

        return await SendAsync<T>(request, cancellationToken);
    }

    private static HttpRequestMessage CreateAuthenticatedRequest(
        HttpMethod method,
        string path,
        string sessionToken)
    {
        var request = new HttpRequestMessage(method, path);
        AddSessionHeaders(request, sessionToken);
        return request;
    }

    private static void AddSessionHeaders(HttpRequestMessage request, string sessionToken)
    {
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", sessionToken);
        request.Headers.TryAddWithoutValidation("x-pos-session-token", sessionToken);
    }

    public Task<SupplierDto[]?> ListSuppliersAsync(
        string sessionToken, string deviceId, string deviceToken, string storeId,
        CancellationToken cancellationToken = default) =>
        SendBusinessAsync<SupplierDto[]>(
            HttpMethod.Get,
            $"/api/v1/stores/{Uri.EscapeDataString(storeId)}/suppliers",
            sessionToken, deviceId, deviceToken, cancellationToken);

    public Task<SupplierDto?> CreateSupplierAsync(
        string sessionToken, string deviceId, string deviceToken, string storeId,
        CreateSupplierRequest payload, CancellationToken cancellationToken = default) =>
        SendBusinessJsonAsync<SupplierDto>(
            HttpMethod.Post,
            $"/api/v1/stores/{Uri.EscapeDataString(storeId)}/suppliers",
            sessionToken, deviceId, deviceToken, payload, cancellationToken);

    public Task<SupplierDto?> UpdateSupplierAsync(
        string sessionToken, string deviceId, string deviceToken, string storeId,
        string supplierId, UpdateSupplierRequest payload,
        CancellationToken cancellationToken = default) =>
        SendBusinessJsonAsync<SupplierDto>(
            HttpMethod.Patch,
            $"/api/v1/stores/{Uri.EscapeDataString(storeId)}/suppliers/{Uri.EscapeDataString(supplierId)}",
            sessionToken, deviceId, deviceToken, payload, cancellationToken);

    public Task<PurchaseOrderDto[]?> ListPurchaseOrdersAsync(
        string sessionToken, string deviceId, string deviceToken, string storeId,
        CancellationToken cancellationToken = default) =>
        SendBusinessAsync<PurchaseOrderDto[]>(
            HttpMethod.Get,
            $"/api/v1/stores/{Uri.EscapeDataString(storeId)}/purchase-orders",
            sessionToken, deviceId, deviceToken, cancellationToken);

    public Task<PurchaseOrderDto?> CreatePurchaseOrderAsync(
        string sessionToken, string deviceId, string deviceToken, string storeId,
        CreatePurchaseOrderRequest payload, CancellationToken cancellationToken = default) =>
        SendBusinessJsonAsync<PurchaseOrderDto>(
            HttpMethod.Post,
            $"/api/v1/stores/{Uri.EscapeDataString(storeId)}/purchase-orders",
            sessionToken, deviceId, deviceToken, payload, cancellationToken);

    public Task<PurchaseOrderDto?> CancelPurchaseOrderAsync(
        string sessionToken, string deviceId, string deviceToken, string storeId,
        string purchaseOrderId, string? reason,
        CancellationToken cancellationToken = default) =>
        SendBusinessJsonAsync<PurchaseOrderDto>(
            HttpMethod.Post,
            $"/api/v1/stores/{Uri.EscapeDataString(storeId)}/purchase-orders/{Uri.EscapeDataString(purchaseOrderId)}/cancel",
            sessionToken, deviceId, deviceToken,
            new CancelPurchaseOrderRequest(reason), cancellationToken);

    public Task<PurchaseOrderDto?> ReceivePurchaseOrderAsync(
        string sessionToken, string deviceId, string deviceToken, string storeId,
        string purchaseOrderId, ReceivePurchaseOrderRequest payload,
        CancellationToken cancellationToken = default) =>
        SendBusinessJsonAsync<PurchaseOrderDto>(
            HttpMethod.Post,
            $"/api/v1/stores/{Uri.EscapeDataString(storeId)}/purchase-orders/{Uri.EscapeDataString(purchaseOrderId)}/receive",
            sessionToken, deviceId, deviceToken, payload, cancellationToken);

    public Task<ProductWithStockDto?> CreateProductAsync(
        string sessionToken, string deviceId, string deviceToken, string storeId,
        CreateProductRequest payload, CancellationToken cancellationToken = default) =>
        SendBusinessJsonAsync<ProductWithStockDto>(
            HttpMethod.Post,
            $"/api/v1/stores/{Uri.EscapeDataString(storeId)}/products",
            sessionToken, deviceId, deviceToken, payload, cancellationToken);

    public Task<ProductWithStockDto?> UpdateProductAsync(
        string sessionToken, string deviceId, string deviceToken, string storeId,
        string productId, UpdateProductRequest payload,
        CancellationToken cancellationToken = default) =>
        SendBusinessJsonAsync<ProductWithStockDto>(
            HttpMethod.Patch,
            $"/api/v1/stores/{Uri.EscapeDataString(storeId)}/products/{Uri.EscapeDataString(productId)}",
            sessionToken, deviceId, deviceToken, payload, cancellationToken);

    public Task<StockSnapshotDto?> GetStockSnapshotAsync(
        string sessionToken, string deviceId, string deviceToken, string storeId,
        CancellationToken cancellationToken = default) =>
        SendBusinessAsync<StockSnapshotDto>(
            HttpMethod.Get,
            $"/api/v1/stores/{Uri.EscapeDataString(storeId)}/stock",
            sessionToken, deviceId, deviceToken, cancellationToken);

    public Task<StockBalanceDto?> AdjustStockAsync(
        string sessionToken, string deviceId, string deviceToken, string storeId,
        StockAdjustmentRequest payload, CancellationToken cancellationToken = default) =>
        SendBusinessJsonAsync<StockBalanceDto>(
            HttpMethod.Post,
            $"/api/v1/stores/{Uri.EscapeDataString(storeId)}/stock/adjust",
            sessionToken, deviceId, deviceToken, payload, cancellationToken);

    public Task<StockCountDto[]?> ListStockCountsAsync(
        string sessionToken, string deviceId, string deviceToken, string storeId,
        CancellationToken cancellationToken = default) =>
        SendBusinessAsync<StockCountDto[]>(
            HttpMethod.Get,
            $"/api/v1/stores/{Uri.EscapeDataString(storeId)}/stock-counts",
            sessionToken, deviceId, deviceToken, cancellationToken);

    public Task<StockCountDto?> StartStockCountAsync(
        string sessionToken, string deviceId, string deviceToken, string storeId,
        string? notes, CancellationToken cancellationToken = default) =>
        SendBusinessJsonAsync<StockCountDto>(
            HttpMethod.Post,
            $"/api/v1/stores/{Uri.EscapeDataString(storeId)}/stock-counts",
            sessionToken, deviceId, deviceToken,
            new StartStockCountRequest(notes), cancellationToken);

    public Task<RecordedStockCountLineReply?> RecordStockCountLineAsync(
        string sessionToken, string deviceId, string deviceToken, string storeId,
        string countId, RecordStockCountLineRequest payload,
        CancellationToken cancellationToken = default) =>
        SendBusinessJsonAsync<RecordedStockCountLineReply>(
            HttpMethod.Post,
            $"/api/v1/stores/{Uri.EscapeDataString(storeId)}/stock-counts/{Uri.EscapeDataString(countId)}/lines",
            sessionToken, deviceId, deviceToken, payload, cancellationToken);

    public Task<FinalizedStockCountReply?> FinalizeStockCountAsync(
        string sessionToken, string deviceId, string deviceToken, string storeId,
        string countId, CancellationToken cancellationToken = default) =>
        SendBusinessAsync<FinalizedStockCountReply>(
            HttpMethod.Post,
            $"/api/v1/stores/{Uri.EscapeDataString(storeId)}/stock-counts/{Uri.EscapeDataString(countId)}/finalize",
            sessionToken, deviceId, deviceToken, cancellationToken);

    public Task<CancelledStockCountReply?> CancelStockCountAsync(
        string sessionToken, string deviceId, string deviceToken, string storeId,
        string countId, CancellationToken cancellationToken = default) =>
        SendBusinessAsync<CancelledStockCountReply>(
            HttpMethod.Post,
            $"/api/v1/stores/{Uri.EscapeDataString(storeId)}/stock-counts/{Uri.EscapeDataString(countId)}/cancel",
            sessionToken, deviceId, deviceToken, cancellationToken);

    public Task<ProductWithStockDto?> ScanProductAsync(
        string sessionToken,
        string deviceId,
        string deviceToken,
        string storeId,
        string code,
        CancellationToken cancellationToken = default) =>
        SendBusinessAsync<ProductWithStockDto>(
            HttpMethod.Get,
            $"/api/v1/stores/{Uri.EscapeDataString(storeId)}/products/scan?code={Uri.EscapeDataString(code.Trim())}",
            sessionToken,
            deviceId,
            deviceToken,
            cancellationToken);

    public Task<PosTicketDraftDto[]?> ListTicketDraftsAsync(
        string sessionToken,
        string deviceId,
        string deviceToken,
        string storeId,
        CancellationToken cancellationToken = default) =>
        SendBusinessAsync<PosTicketDraftDto[]>(
            HttpMethod.Get,
            $"/api/v1/stores/{Uri.EscapeDataString(storeId)}/ticket-drafts",
            sessionToken,
            deviceId,
            deviceToken,
            cancellationToken);

    public Task<PosTicketDraftDto?> SaveTicketDraftAsync(
        string sessionToken,
        string deviceId,
        string deviceToken,
        string storeId,
        SavePosTicketDraftRequest payload,
        CancellationToken cancellationToken = default) =>
        SendBusinessJsonAsync<PosTicketDraftDto>(
            HttpMethod.Put,
            $"/api/v1/stores/{Uri.EscapeDataString(storeId)}/ticket-drafts",
            sessionToken,
            deviceId,
            deviceToken,
            payload,
            cancellationToken);

    public Task<DeleteTicketDraftReply?> DeleteTicketDraftAsync(
        string sessionToken,
        string deviceId,
        string deviceToken,
        string storeId,
        string draftId,
        CancellationToken cancellationToken = default) =>
        SendBusinessAsync<DeleteTicketDraftReply>(
            HttpMethod.Delete,
            $"/api/v1/stores/{Uri.EscapeDataString(storeId)}/ticket-drafts/{Uri.EscapeDataString(draftId)}",
            sessionToken,
            deviceId,
            deviceToken,
            cancellationToken);


    public Task<RegisterSessionDto[]?> ListRegisterSessionsAsync(
        string sessionToken, string deviceId, string deviceToken, string storeId,
        CancellationToken cancellationToken = default) =>
        SendBusinessAsync<RegisterSessionDto[]>(
            HttpMethod.Get,
            $"/api/v1/stores/{Uri.EscapeDataString(storeId)}/register/sessions",
            sessionToken, deviceId, deviceToken, cancellationToken);

    public Task<MarginReportDto?> GetMarginReportAsync(
        string sessionToken, string deviceId, string deviceToken, string storeId,
        string? from = null, string? to = null, string? sessionId = null,
        CancellationToken cancellationToken = default)
    {
        var query = new List<string>();
        if (!string.IsNullOrWhiteSpace(from)) query.Add($"from={Uri.EscapeDataString(from.Trim())}");
        if (!string.IsNullOrWhiteSpace(to)) query.Add($"to={Uri.EscapeDataString(to.Trim())}");
        if (!string.IsNullOrWhiteSpace(sessionId)) query.Add($"session_id={Uri.EscapeDataString(sessionId.Trim())}");
        var suffix = query.Count == 0 ? string.Empty : "?" + string.Join("&", query);
        return SendBusinessAsync<MarginReportDto>(
            HttpMethod.Get,
            $"/api/v1/stores/{Uri.EscapeDataString(storeId)}/reports/margins{suffix}",
            sessionToken, deviceId, deviceToken, cancellationToken);
    }

    public Task<AnalyticsReportDto?> GetDemandProfitAnalyticsAsync(
        string sessionToken, string deviceId, string deviceToken, string storeId,
        CancellationToken cancellationToken = default) =>
        SendBusinessAsync<AnalyticsReportDto>(
            HttpMethod.Get,
            $"/api/v1/stores/{Uri.EscapeDataString(storeId)}/reports/analytics",
            sessionToken, deviceId, deviceToken, cancellationToken);

    public async Task<string> ExportSalesCsvAsync(
        string sessionToken, string deviceId, string deviceToken, string storeId,
        string? from = null, string? to = null, string? sessionId = null,
        CancellationToken cancellationToken = default)
    {
        var query = new List<string>();
        if (!string.IsNullOrWhiteSpace(from)) query.Add($"from={Uri.EscapeDataString(from.Trim())}");
        if (!string.IsNullOrWhiteSpace(to)) query.Add($"to={Uri.EscapeDataString(to.Trim())}");
        if (!string.IsNullOrWhiteSpace(sessionId)) query.Add($"session_id={Uri.EscapeDataString(sessionId.Trim())}");
        var suffix = query.Count == 0 ? string.Empty : "?" + string.Join("&", query);
        var request = CreateBusinessRequest(
            HttpMethod.Get,
            $"/api/v1/stores/{Uri.EscapeDataString(storeId)}/reports/sales.csv{suffix}",
            sessionToken, deviceId, deviceToken);
        request.Headers.Accept.ParseAdd("text/csv");
        using (request)
        using (var response = await _httpClient.SendAsync(
            request, HttpCompletionOption.ResponseHeadersRead, cancellationToken))
        {
            if (!response.IsSuccessStatusCode)
            {
                var body = await response.Content.ReadAsStringAsync(cancellationToken);
                var error = TryReadError(body);
                throw new StoreApiException(
                    error?.Message ?? $"Le serveur a répondu HTTP {(int)response.StatusCode}.",
                    response.StatusCode, error?.Code);
            }
            return await response.Content.ReadAsStringAsync(cancellationToken);
        }
    }


    public Task<StoreSettingsDto?> GetStoreSettingsAsync(
        string sessionToken, string deviceId, string deviceToken, string storeId,
        CancellationToken cancellationToken = default) =>
        SendBusinessAsync<StoreSettingsDto>(
            HttpMethod.Get,
            $"/api/v1/stores/{Uri.EscapeDataString(storeId)}/settings",
            sessionToken, deviceId, deviceToken, cancellationToken);

    public Task<StoreSettingsDto?> UpdateStoreSettingsAsync(
        string sessionToken, string deviceId, string deviceToken, string storeId,
        UpdateStoreSettingsRequest payload, CancellationToken cancellationToken = default) =>
        SendBusinessJsonAsync<StoreSettingsDto>(
            HttpMethod.Put,
            $"/api/v1/stores/{Uri.EscapeDataString(storeId)}/settings",
            sessionToken, deviceId, deviceToken, payload, cancellationToken);

    public Task<RegisterOverviewReply?> GetCurrentRegisterAsync(
        string sessionToken,
        string deviceId,
        string deviceToken,
        string storeId,
        CancellationToken cancellationToken = default) =>
        SendBusinessAsync<RegisterOverviewReply>(
            HttpMethod.Get,
            $"/api/v1/stores/{Uri.EscapeDataString(storeId)}/register",
            sessionToken,
            deviceId,
            deviceToken,
            cancellationToken);

    public Task<ProductWithStockDto[]?> ListProductsAsync(
        string sessionToken,
        string deviceId,
        string deviceToken,
        string storeId,
        string query = "",
        CancellationToken cancellationToken = default)
    {
        var queryString = string.IsNullOrWhiteSpace(query)
            ? string.Empty
            : $"?q={Uri.EscapeDataString(query.Trim())}";
        return SendBusinessAsync<ProductWithStockDto[]>(
            HttpMethod.Get,
            $"/api/v1/stores/{Uri.EscapeDataString(storeId)}/products{queryString}",
            sessionToken,
            deviceId,
            deviceToken,
            cancellationToken);
    }

    public Task<RegisterSessionDto?> OpenRegisterAsync(
        string sessionToken,
        string deviceId,
        string deviceToken,
        string storeId,
        long openingCashMinor,
        CancellationToken cancellationToken = default) =>
        SendBusinessJsonAsync<RegisterSessionDto>(
            HttpMethod.Post,
            $"/api/v1/stores/{Uri.EscapeDataString(storeId)}/register/open",
            sessionToken,
            deviceId,
            deviceToken,
            new OpenRegisterRequest(openingCashMinor),
            cancellationToken);

    public Task<CloseRegisterReply?> CloseRegisterAsync(
        string sessionToken,
        string deviceId,
        string deviceToken,
        string storeId,
        string sessionId,
        long closingCashMinor,
        string? varianceNote = null,
        CancellationToken cancellationToken = default) =>
        SendBusinessJsonAsync<CloseRegisterReply>(
            HttpMethod.Post,
            $"/api/v1/stores/{Uri.EscapeDataString(storeId)}/register/close",
            sessionToken,
            deviceId,
            deviceToken,
            new CloseRegisterRequest(sessionId, closingCashMinor, varianceNote),
            cancellationToken);

    public Task<FinalizeSaleReply?> FinalizeSaleAsync(
        string sessionToken,
        string deviceId,
        string deviceToken,
        string storeId,
        FinalizeSaleRequest payload,
        CancellationToken cancellationToken = default) =>
        SendBusinessJsonAsync<FinalizeSaleReply>(
            HttpMethod.Post,
            $"/api/v1/stores/{Uri.EscapeDataString(storeId)}/sales",
            sessionToken,
            deviceId,
            deviceToken,
            payload,
            cancellationToken);

    public Task<SaleReceiptPreview?> GetSaleReceiptPreviewAsync(
        string sessionToken,
        string deviceId,
        string deviceToken,
        string storeId,
        string saleId,
        int paperWidth = 42,
        CancellationToken cancellationToken = default) =>
        SendBusinessAsync<SaleReceiptPreview>(
            HttpMethod.Get,
            $"/api/v1/stores/{Uri.EscapeDataString(storeId)}/sales/{Uri.EscapeDataString(saleId)}/receipt?width={paperWidth}",
            sessionToken,
            deviceId,
            deviceToken,
            cancellationToken);

    public Task<RegisterZReport?> GetSessionZReportAsync(
        string sessionToken,
        string deviceId,
        string deviceToken,
        string storeId,
        string sessionId,
        CancellationToken cancellationToken = default) =>
        SendBusinessAsync<RegisterZReport>(
            HttpMethod.Get,
            $"/api/v1/stores/{Uri.EscapeDataString(storeId)}/register/sessions/{Uri.EscapeDataString(sessionId)}/z-report",
            sessionToken,
            deviceId,
            deviceToken,
            cancellationToken);

    private Task<T?> SendBusinessAsync<T>(
        HttpMethod method,
        string path,
        string sessionToken,
        string deviceId,
        string deviceToken,
        CancellationToken cancellationToken) =>
        SendAsync<T>(
            CreateBusinessRequest(method, path, sessionToken, deviceId, deviceToken),
            cancellationToken);

    private Task<T?> SendBusinessJsonAsync<T>(
        HttpMethod method,
        string path,
        string sessionToken,
        string deviceId,
        string deviceToken,
        object payload,
        CancellationToken cancellationToken)
    {
        var request = CreateBusinessRequest(method, path, sessionToken, deviceId, deviceToken);
        request.Content = JsonContent.Create(payload, options: JsonOptions);
        return SendAsync<T>(request, cancellationToken);
    }

    private static HttpRequestMessage CreateBusinessRequest(
        HttpMethod method,
        string path,
        string sessionToken,
        string deviceId,
        string deviceToken)
    {
        var request = CreateAuthenticatedRequest(method, path, sessionToken);
        request.Headers.TryAddWithoutValidation("x-pos-device-id", deviceId);
        request.Headers.TryAddWithoutValidation("x-pos-device-token", deviceToken);
        return request;
    }

    private async Task SendWithoutResponseAsync(
        HttpRequestMessage request,
        CancellationToken cancellationToken)
    {
        using (request)
        using (var response = await _httpClient.SendAsync(
            request,
            HttpCompletionOption.ResponseHeadersRead,
            cancellationToken))
        {
            if (response.IsSuccessStatusCode)
            {
                return;
            }

            var errorBody = await response.Content.ReadAsStringAsync(cancellationToken);
            var apiError = TryReadError(errorBody);
            throw new StoreApiException(
                apiError?.Message ?? $"Le serveur a répondu HTTP {(int)response.StatusCode}.",
                response.StatusCode,
                apiError?.Code);
        }
    }

    private async Task<T?> SendAsync<T>(
        HttpRequestMessage request,
        CancellationToken cancellationToken)
    {
        using (request)
        using (var response = await _httpClient.SendAsync(
            request,
            HttpCompletionOption.ResponseHeadersRead,
            cancellationToken))
        {
            if (!response.IsSuccessStatusCode)
            {
                var errorBody = await response.Content.ReadAsStringAsync(cancellationToken);
                var apiError = TryReadError(errorBody);
                throw new StoreApiException(
                    apiError?.Message ?? $"Le serveur a répondu HTTP {(int)response.StatusCode}.",
                    response.StatusCode,
                    apiError?.Code);
            }

            if (response.StatusCode == HttpStatusCode.NoContent ||
                response.Content.Headers.ContentLength == 0)
            {
                return default;
            }

            return await response.Content.ReadFromJsonAsync<T>(
                JsonOptions,
                cancellationToken);
        }
    }

    private static StoreApiErrorResponse? TryReadError(string body)
    {
        if (string.IsNullOrWhiteSpace(body))
        {
            return null;
        }

        try
        {
            return JsonSerializer.Deserialize<StoreApiErrorResponse>(body, JsonOptions);
        }
        catch (JsonException)
        {
            return null;
        }
    }
}

public sealed class StoreApiException(
    string message,
    HttpStatusCode statusCode,
    string? errorCode = null) : Exception(message)
{
    public HttpStatusCode StatusCode { get; } = statusCode;
    public string? ErrorCode { get; } = errorCode;
}

public sealed record StoreApiErrorResponse(
    [property: JsonPropertyName("message")] string? Message,
    [property: JsonPropertyName("code")] string? Code);

public sealed record StoreHealthResponse(
    [property: JsonPropertyName("status")] string? Status,
    [property: JsonPropertyName("service")] string? Service);

public sealed record StoreReadinessResponse(
    [property: JsonPropertyName("status")] string? Status,
    [property: JsonPropertyName("database")] string? Database,
    [property: JsonPropertyName("migrations")] StoreMigrationStatus? Migrations);

public sealed record StoreMigrationStatus(
    [property: JsonPropertyName("schema_ready")] bool SchemaReady,
    [property: JsonPropertyName("applied_count")] int AppliedCount,
    [property: JsonPropertyName("expected_count")] int ExpectedCount,
    [property: JsonPropertyName("pending_versions")] long[]? PendingVersions);



public sealed record StoreSettingsDto(
    [property: JsonPropertyName("receipt_header")] string? ReceiptHeader,
    [property: JsonPropertyName("receipt_footer")] string? ReceiptFooter,
    [property: JsonPropertyName("nif")] string? Nif,
    [property: JsonPropertyName("rc")] string? Rc,
    [property: JsonPropertyName("nis")] string? Nis,
    [property: JsonPropertyName("art")] string? Art,
    [property: JsonPropertyName("phone")] string? Phone,
    [property: JsonPropertyName("address")] string? Address,
    [property: JsonPropertyName("default_tax_bps")] long DefaultTaxBps);

public sealed record UpdateStoreSettingsRequest(
    [property: JsonPropertyName("receipt_header")] string ReceiptHeader,
    [property: JsonPropertyName("receipt_footer")] string ReceiptFooter,
    [property: JsonPropertyName("nif")] string Nif,
    [property: JsonPropertyName("rc")] string Rc,
    [property: JsonPropertyName("nis")] string Nis,
    [property: JsonPropertyName("art")] string Art,
    [property: JsonPropertyName("phone")] string Phone,
    [property: JsonPropertyName("address")] string Address,
    [property: JsonPropertyName("default_tax_bps")] long DefaultTaxBps);

public sealed record MarginReportDto(
    [property: JsonPropertyName("store_id")] string StoreId,
    [property: JsonPropertyName("from")] string? From,
    [property: JsonPropertyName("to")] string? To,
    [property: JsonPropertyName("session_id")] string? SessionId,
    [property: JsonPropertyName("ticket_count")] int TicketCount,
    [property: JsonPropertyName("revenue_ttc_minor")] long RevenueTtcMinor,
    [property: JsonPropertyName("vat_minor")] long VatMinor,
    [property: JsonPropertyName("revenue_ht_minor")] long RevenueHtMinor,
    [property: JsonPropertyName("cogs_minor")] long CogsMinor,
    [property: JsonPropertyName("gross_margin_minor")] long GrossMarginMinor,
    [property: JsonPropertyName("margin_percent")] double MarginPercent,
    [property: JsonPropertyName("cost_data_complete")] bool CostDataComplete,
    [property: JsonPropertyName("cost_missing_products")] int CostMissingProducts,
    [property: JsonPropertyName("by_method")] SalesMarginByMethodDto ByMethod,
    [property: JsonPropertyName("returns_count")] long ReturnsCount,
    [property: JsonPropertyName("refunded_total_minor")] long RefundedTotalMinor,
    [property: JsonPropertyName("net_revenue_ttc_minor")] long NetRevenueTtcMinor);

public sealed record SalesMarginByMethodDto(
    [property: JsonPropertyName("cash_minor")] long CashMinor,
    [property: JsonPropertyName("card_minor")] long CardMinor,
    [property: JsonPropertyName("mixed_minor")] long MixedMinor);

public sealed record ProductAnalyticsRowDto(
    [property: JsonPropertyName("product_id")] string ProductId,
    [property: JsonPropertyName("sku")] string Sku,
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("category")] string Category,
    [property: JsonPropertyName("available_stock")] double AvailableStock,
    [property: JsonPropertyName("active_order_units")] double ActiveOrderUnits,
    [property: JsonPropertyName("pos_order_frequency")] int PosOrderFrequency,
    [property: JsonPropertyName("web_order_frequency")] int WebOrderFrequency,
    [property: JsonPropertyName("total_order_frequency")] int TotalOrderFrequency,
    [property: JsonPropertyName("units_purchased")] double UnitsPurchased,
    [property: JsonPropertyName("revenue_ttc_minor")] long RevenueTtcMinor,
    [property: JsonPropertyName("revenue_ht_minor")] long RevenueHtMinor,
    [property: JsonPropertyName("cogs_minor")] long CogsMinor,
    [property: JsonPropertyName("profit_minor")] long ProfitMinor,
    [property: JsonPropertyName("margin_percent")] double MarginPercent,
    [property: JsonPropertyName("cost_data_complete")] bool CostDataComplete,
    [property: JsonPropertyName("stock_cover_ratio")] double StockCoverRatio);

public sealed record AnalyticsRecommendationDto(
    [property: JsonPropertyName("product_id")] string ProductId,
    [property: JsonPropertyName("sku")] string Sku,
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("kind")] string Kind,
    [property: JsonPropertyName("priority")] string Priority,
    [property: JsonPropertyName("available_stock")] double AvailableStock,
    [property: JsonPropertyName("active_order_units")] double ActiveOrderUnits,
    [property: JsonPropertyName("total_order_frequency")] int TotalOrderFrequency,
    [property: JsonPropertyName("units_purchased")] double UnitsPurchased,
    [property: JsonPropertyName("profit_minor")] long ProfitMinor,
    [property: JsonPropertyName("margin_percent")] double MarginPercent,
    [property: JsonPropertyName("recommended_increase_units")] double RecommendedIncreaseUnits,
    [property: JsonPropertyName("reason")] string Reason);

public sealed record AnalyticsReportDto(
    [property: JsonPropertyName("store_id")] string StoreId,
    [property: JsonPropertyName("warehouse_id")] string WarehouseId,
    [property: JsonPropertyName("total_profit_minor")] long TotalProfitMinor,
    [property: JsonPropertyName("cost_missing_products")] int CostMissingProducts,
    [property: JsonPropertyName("total_revenue_ht_minor")] long TotalRevenueHtMinor,
    [property: JsonPropertyName("total_units_purchased")] double TotalUnitsPurchased,
    [property: JsonPropertyName("total_orders_count")] int TotalOrdersCount,
    [property: JsonPropertyName("rows")] ProductAnalyticsRowDto[] Rows,
    [property: JsonPropertyName("recommendations")] AnalyticsRecommendationDto[] Recommendations);

public sealed record SupplierDto(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("organization_id")] string OrganizationId,
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("contact_name")] string ContactName,
    [property: JsonPropertyName("phone")] string Phone,
    [property: JsonPropertyName("email")] string Email,
    [property: JsonPropertyName("wilaya")] string Wilaya,
    [property: JsonPropertyName("nif")] string? Nif,
    [property: JsonPropertyName("is_active")] bool IsActive);

public sealed record CreateSupplierRequest(
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("contact_name")] string ContactName,
    [property: JsonPropertyName("phone")] string Phone,
    [property: JsonPropertyName("email")] string Email,
    [property: JsonPropertyName("wilaya")] string Wilaya,
    [property: JsonPropertyName("nif")] string? Nif);

public sealed record UpdateSupplierRequest(
    [property: JsonPropertyName("name")] string? Name,
    [property: JsonPropertyName("contact_name")] string? ContactName,
    [property: JsonPropertyName("phone")] string? Phone,
    [property: JsonPropertyName("email")] string? Email,
    [property: JsonPropertyName("wilaya")] string? Wilaya,
    [property: JsonPropertyName("nif")] string? Nif,
    [property: JsonPropertyName("is_active")] bool? IsActive);

public sealed record PurchaseOrderDto(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("poNumber")] string PoNumber,
    [property: JsonPropertyName("organizationId")] string OrganizationId,
    [property: JsonPropertyName("storeId")] string StoreId,
    [property: JsonPropertyName("warehouseId")] string WarehouseId,
    [property: JsonPropertyName("supplierId")] string SupplierId,
    [property: JsonPropertyName("supplierName")] string SupplierName,
    [property: JsonPropertyName("status")] string Status,
    [property: JsonPropertyName("lines")] PurchaseOrderLineDto[] Lines,
    [property: JsonPropertyName("totalCostMinor")] long TotalCostMinor,
    [property: JsonPropertyName("createdByUid")] string CreatedByUid,
    [property: JsonPropertyName("createdAt")] string CreatedAt,
    [property: JsonPropertyName("receivedAt")] string? ReceivedAt,
    [property: JsonPropertyName("note")] string? Note,
    [property: JsonPropertyName("updatedAt")] string? UpdatedAt,
    [property: JsonPropertyName("cancellationReason")] string? CancellationReason,
    [property: JsonPropertyName("cancelledAt")] string? CancelledAt);

public sealed record PurchaseOrderLineDto(
    [property: JsonPropertyName("id")] string? Id,
    [property: JsonPropertyName("productId")] string ProductId,
    [property: JsonPropertyName("snapshotName")] string SnapshotName,
    [property: JsonPropertyName("snapshotSku")] string SnapshotSku,
    [property: JsonPropertyName("quantity")] double Quantity,
    [property: JsonPropertyName("receivedQuantity")] double? ReceivedQuantity,
    [property: JsonPropertyName("unitCostMinor")] long UnitCostMinor)
{
    public double RemainingQuantity => Math.Max(0, Quantity - (ReceivedQuantity ?? 0));
}

public sealed record CreatePurchaseOrderRequest(
    [property: JsonPropertyName("supplier_id")] string SupplierId,
    [property: JsonPropertyName("note")] string? Note,
    [property: JsonPropertyName("lines")] CreatePurchaseOrderLineRequest[] Lines);

public sealed record CreatePurchaseOrderLineRequest(
    [property: JsonPropertyName("product_id")] string ProductId,
    [property: JsonPropertyName("quantity")] double Quantity,
    [property: JsonPropertyName("unit_cost_minor")] long UnitCostMinor);

public sealed record CancelPurchaseOrderRequest(
    [property: JsonPropertyName("reason")] string? Reason);

public sealed record ReceivePurchaseOrderRequest(
    [property: JsonPropertyName("lines")] ReceivePurchaseOrderLineRequest[]? Lines,
    [property: JsonPropertyName("idempotency_key")] string IdempotencyKey,
    [property: JsonPropertyName("update_product_cost")] bool UpdateProductCost);

public sealed record ReceivePurchaseOrderLineRequest(
    [property: JsonPropertyName("product_id")] string ProductId,
    [property: JsonPropertyName("quantity")] double Quantity);

public sealed record CreateProductRequest(
    [property: JsonPropertyName("sku")] string Sku,
    [property: JsonPropertyName("barcode")] string Barcode,
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("name_ar")] string? NameAr,
    [property: JsonPropertyName("category")] string Category,
    [property: JsonPropertyName("description")] string Description,
    [property: JsonPropertyName("unit")] string Unit,
    [property: JsonPropertyName("unit_price_minor")] long UnitPriceMinor,
    [property: JsonPropertyName("cost_price_minor")] long CostPriceMinor,
    [property: JsonPropertyName("tax_bps")] long? TaxBps,
    [property: JsonPropertyName("allow_offline_sale")] bool? AllowOfflineSale,
    [property: JsonPropertyName("is_public")] bool? IsPublic,
    [property: JsonPropertyName("initial_stock")] double? InitialStock);

public sealed record UpdateProductRequest(
    [property: JsonPropertyName("expected_version")] long ExpectedVersion,
    [property: JsonPropertyName("sku")] string? Sku,
    [property: JsonPropertyName("barcode")] string? Barcode,
    [property: JsonPropertyName("name")] string? Name,
    [property: JsonPropertyName("name_ar")] string? NameAr,
    [property: JsonPropertyName("category")] string? Category,
    [property: JsonPropertyName("description")] string? Description,
    [property: JsonPropertyName("unit")] string? Unit,
    [property: JsonPropertyName("unit_price_minor")] long? UnitPriceMinor,
    [property: JsonPropertyName("cost_price_minor")] long? CostPriceMinor,
    [property: JsonPropertyName("tax_bps")] long? TaxBps,
    [property: JsonPropertyName("allow_offline_sale")] bool? AllowOfflineSale,
    [property: JsonPropertyName("is_public")] bool? IsPublic,
    [property: JsonPropertyName("is_active")] bool? IsActive);

public sealed record StockSnapshotDto(
    [property: JsonPropertyName("warehouse_id")] string WarehouseId,
    [property: JsonPropertyName("stock_count_in_progress")] bool StockCountInProgress,
    [property: JsonPropertyName("balances")] StockBalanceDto[] Balances,
    [property: JsonPropertyName("recent_movements")] StockMovementDto[] RecentMovements,
    [property: JsonPropertyName("movements")] StockMovementDto[] Movements);

public sealed record StockBalanceDto(
    [property: JsonPropertyName("product_id")] string ProductId,
    [property: JsonPropertyName("sku")] string Sku,
    [property: JsonPropertyName("barcode")] string Barcode,
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("unit")] string Unit,
    [property: JsonPropertyName("quantity_on_hand")] double QuantityOnHand,
    [property: JsonPropertyName("quantity_reserved")] double QuantityReserved,
    [property: JsonPropertyName("available_quantity")] double AvailableQuantity,
    [property: JsonPropertyName("updated_at")] string UpdatedAt);

public sealed record StockMovementDto(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("product_id")] string ProductId,
    [property: JsonPropertyName("sku")] string Sku,
    [property: JsonPropertyName("product_name")] string ProductName,
    [property: JsonPropertyName("delta")] double Delta,
    [property: JsonPropertyName("reason")] string Reason,
    [property: JsonPropertyName("reference_type")] string ReferenceType,
    [property: JsonPropertyName("reference_id")] string ReferenceId,
    [property: JsonPropertyName("actor_uid")] string ActorUid,
    [property: JsonPropertyName("idempotency_key")] string IdempotencyKey,
    [property: JsonPropertyName("created_at")] string CreatedAt);

public sealed record StockAdjustmentRequest(
    [property: JsonPropertyName("idempotency_key")] string IdempotencyKey,
    [property: JsonPropertyName("product_id")] string ProductId,
    [property: JsonPropertyName("delta")] double Delta,
    [property: JsonPropertyName("reason")] string? Reason,
    [property: JsonPropertyName("note")] string? Note);

public sealed record RecordedStockCountLineReply(
    [property: JsonPropertyName("recorded")] bool Recorded);

public sealed record FinalizedStockCountReply(
    [property: JsonPropertyName("status")] string Status,
    [property: JsonPropertyName("count_number")] string CountNumber,
    [property: JsonPropertyName("adjustments")] int Adjustments);

public sealed record CancelledStockCountReply(
    [property: JsonPropertyName("status")] string Status);

public sealed record StockCountDto(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("count_number")] string CountNumber,
    [property: JsonPropertyName("warehouse_id")] string WarehouseId,
    [property: JsonPropertyName("status")] string Status,
    [property: JsonPropertyName("notes")] string? Notes,
    [property: JsonPropertyName("created_by_uid")] string CreatedByUid,
    [property: JsonPropertyName("created_at")] string CreatedAt,
    [property: JsonPropertyName("completed_at")] string? CompletedAt,
    [property: JsonPropertyName("lines")] StockCountLineDto[] Lines);

public sealed record StockCountLineDto(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("product_id")] string ProductId,
    [property: JsonPropertyName("snapshot_sku")] string SnapshotSku,
    [property: JsonPropertyName("snapshot_name")] string SnapshotName,
    [property: JsonPropertyName("expected_quantity")] double ExpectedQuantity,
    [property: JsonPropertyName("counted_quantity")] double? CountedQuantity,
    [property: JsonPropertyName("note")] string? Note);

public sealed record StartStockCountRequest(
    [property: JsonPropertyName("notes")] string? Notes);

public sealed record RecordStockCountLineRequest(
    [property: JsonPropertyName("product_id")] string ProductId,
    [property: JsonPropertyName("counted_quantity")] double CountedQuantity,
    [property: JsonPropertyName("note")] string? Note);

public sealed record PosTicketDraftDto(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("label")] string Label,
    [property: JsonPropertyName("payload")] JsonElement Payload,
    [property: JsonPropertyName("revision")] long Revision,
    [property: JsonPropertyName("created_at")] string CreatedAt,
    [property: JsonPropertyName("updated_at")] string UpdatedAt);

public sealed record SavePosTicketDraftRequest(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("label")] string Label,
    [property: JsonPropertyName("payload")] JsonElement Payload,
    [property: JsonPropertyName("expected_revision")] long ExpectedRevision);

public sealed record DeleteTicketDraftReply(
    [property: JsonPropertyName("deleted")] bool Deleted);

public sealed record RegisterSessionDto(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("organization_id")] string OrganizationId,
    [property: JsonPropertyName("store_id")] string StoreId,
    [property: JsonPropertyName("register_id")] string RegisterId,
    [property: JsonPropertyName("opened_by_uid")] string OpenedByUid,
    [property: JsonPropertyName("opened_by_name")] string OpenedByName,
    [property: JsonPropertyName("opening_cash_minor")] long OpeningCashMinor,
    [property: JsonPropertyName("closing_cash_minor")] long? ClosingCashMinor,
    [property: JsonPropertyName("expected_cash_minor")] long? ExpectedCashMinor,
    [property: JsonPropertyName("variance_minor")] long? VarianceMinor,
    [property: JsonPropertyName("variance_note")] string? VarianceNote,
    [property: JsonPropertyName("status")] string Status,
    [property: JsonPropertyName("opened_at")] string OpenedAt,
    [property: JsonPropertyName("closed_at")] string? ClosedAt);

public sealed record RegisterOverviewReply(
    [property: JsonPropertyName("store_id")] string StoreId,
    [property: JsonPropertyName("store_name")] string StoreName,
    [property: JsonPropertyName("warehouse_id")] string WarehouseId,
    [property: JsonPropertyName("register_id")] string RegisterId,
    [property: JsonPropertyName("register_name")] string RegisterName,
    [property: JsonPropertyName("open_session")] RegisterSessionDto? OpenSession);

public sealed record ProductWithStockDto(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("organization_id")] string OrganizationId,
    [property: JsonPropertyName("sku")] string Sku,
    [property: JsonPropertyName("barcode")] string Barcode,
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("name_ar")] string NameAr,
    [property: JsonPropertyName("category")] string Category,
    [property: JsonPropertyName("description")] string Description,
    [property: JsonPropertyName("unit")] string Unit,
    [property: JsonPropertyName("unit_price_minor")] long UnitPriceMinor,
    [property: JsonPropertyName("cost_price_minor")] long CostPriceMinor,
    [property: JsonPropertyName("tax_bps")] long TaxBps,
    [property: JsonPropertyName("allow_offline_sale")] bool AllowOfflineSale,
    [property: JsonPropertyName("is_public")] bool IsPublic,
    [property: JsonPropertyName("is_active")] bool IsActive,
    [property: JsonPropertyName("version")] long Version,
    [property: JsonPropertyName("quantity_on_hand")] double QuantityOnHand,
    [property: JsonPropertyName("quantity_reserved")] double QuantityReserved,
    [property: JsonPropertyName("available_quantity")] double AvailableQuantity);

public sealed record OpenRegisterRequest(
    [property: JsonPropertyName("opening_cash_minor")] long OpeningCashMinor);

public sealed record CloseRegisterRequest(
    [property: JsonPropertyName("session_id")] string SessionId,
    [property: JsonPropertyName("closing_cash_minor")] long ClosingCashMinor,
    [property: JsonPropertyName("variance_note")] string? VarianceNote);

public sealed record CloseRegisterReply(
    [property: JsonPropertyName("session")] RegisterSessionDto Session,
    [property: JsonPropertyName("z_report")] RegisterZReport ZReport);

public sealed record RegisterZReport(
    [property: JsonPropertyName("session_id")] string SessionId,
    [property: JsonPropertyName("register_id")] string RegisterId,
    [property: JsonPropertyName("opened_by_name")] string OpenedByName,
    [property: JsonPropertyName("opened_at")] string OpenedAt,
    [property: JsonPropertyName("closed_at")] string? ClosedAt,
    [property: JsonPropertyName("status")] string Status,
    [property: JsonPropertyName("ticket_count")] int TicketCount,
    [property: JsonPropertyName("opening_cash_minor")] long OpeningCashMinor,
    [property: JsonPropertyName("gross_ttc_minor")] long GrossTtcMinor,
    [property: JsonPropertyName("discount_minor")] long DiscountMinor,
    [property: JsonPropertyName("vat_minor")] long VatMinor,
    [property: JsonPropertyName("net_ht_minor")] long NetHtMinor,
    [property: JsonPropertyName("cash_sales_minor")] long CashSalesMinor,
    [property: JsonPropertyName("card_sales_minor")] long CardSalesMinor,
    [property: JsonPropertyName("mixed_sales_minor")] long MixedSalesMinor,
    [property: JsonPropertyName("pay_in_minor")] long PayInMinor,
    [property: JsonPropertyName("pay_out_minor")] long PayOutMinor,
    [property: JsonPropertyName("expected_cash_minor")] long ExpectedCashMinor,
    [property: JsonPropertyName("counted_cash_minor")] long? CountedCashMinor,
    [property: JsonPropertyName("variance_minor")] long VarianceMinor);

public sealed record FinalizeSaleRequest(
    [property: JsonPropertyName("idempotency_key")] string IdempotencyKey,
    [property: JsonPropertyName("payment_method")] string PaymentMethod,
    [property: JsonPropertyName("amount_tendered_minor")] long AmountTenderedMinor,
    [property: JsonPropertyName("discount_minor")] long DiscountMinor,
    [property: JsonPropertyName("customer_name")] string? CustomerName,
    [property: JsonPropertyName("items")] SaleItemRequest[] Items,
    [property: JsonPropertyName("is_online")] bool IsOnline = false);

public sealed record SaleItemRequest(
    [property: JsonPropertyName("product_id")] string ProductId,
    [property: JsonPropertyName("quantity")] double Quantity);

public sealed record FinalizeSaleReply(
    [property: JsonPropertyName("replayed")] bool Replayed,
    [property: JsonPropertyName("sale")] SaleDto Sale);

public sealed record SaleDto(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("receiptNumber")] string? ReceiptNumber,
    [property: JsonPropertyName("receipt_number")] string? ReceiptNumberSnake,
    [property: JsonPropertyName("totalMinor")] long? TotalMinor,
    [property: JsonPropertyName("total_minor")] long? TotalMinorSnake,
    [property: JsonPropertyName("changeDueMinor")] long? ChangeDueMinor,
    [property: JsonPropertyName("change_due_minor")] long? ChangeDueMinorSnake,
    [property: JsonPropertyName("paymentMethod")] string? PaymentMethod,
    [property: JsonPropertyName("payment_method")] string? PaymentMethodSnake,
    [property: JsonPropertyName("finalizedAt")] string? FinalizedAt,
    [property: JsonPropertyName("finalized_at")] string? FinalizedAtSnake,
    [property: JsonPropertyName("lines")] SaleLineDto[] Lines)
{
    public long Total => TotalMinor ?? TotalMinorSnake ?? 0;
    public long ChangeDue => ChangeDueMinor ?? ChangeDueMinorSnake ?? 0;
    public string Receipt => ReceiptNumber ?? ReceiptNumberSnake ?? Id;
    public string Payment => PaymentMethod ?? PaymentMethodSnake ?? string.Empty;
    public string Finalized => FinalizedAt ?? FinalizedAtSnake ?? string.Empty;
}

public sealed record SaleLineDto(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("product_id")] string? ProductIdSnake,
    [property: JsonPropertyName("productId")] string? ProductId,
    [property: JsonPropertyName("snapshot_name")] string? SnapshotNameSnake,
    [property: JsonPropertyName("snapshotName")] string? SnapshotName,
    [property: JsonPropertyName("unit_price_minor")] long? UnitPriceMinorSnake,
    [property: JsonPropertyName("unitPriceMinor")] long? UnitPriceMinor,
    [property: JsonPropertyName("quantity")] double Quantity,
    [property: JsonPropertyName("line_total_minor")] long? LineTotalMinorSnake,
    [property: JsonPropertyName("lineTotalMinor")] long? LineTotalMinor)
{
    public string Name => SnapshotName ?? SnapshotNameSnake ?? ProductId ?? ProductIdSnake ?? "Article";
    public long UnitPrice => UnitPriceMinor ?? UnitPriceMinorSnake ?? 0;
    public long LineTotal => LineTotalMinor ?? LineTotalMinorSnake ?? 0;
}

public sealed record SaleReceiptPreview(
    [property: JsonPropertyName("store_name")] string StoreName,
    [property: JsonPropertyName("sale")] SaleDto Sale,
    [property: JsonPropertyName("receipt_text")] string ReceiptText,
    [property: JsonPropertyName("escpos_base64")] string EscPosBase64);

public sealed record StoreLicenseStatus(
    [property: JsonPropertyName("status")] string Status,
    [property: JsonPropertyName("entitled")] bool Entitled,
    [property: JsonPropertyName("installation_id")] string InstallationId,
    [property: JsonPropertyName("device_key_fingerprint")] string DeviceKeyFingerprint,
    [property: JsonPropertyName("pending_challenge_nonce")] string? PendingChallengeNonce,
    [property: JsonPropertyName("pending_challenge_expires_at")] long? PendingChallengeExpiresAt,
    [property: JsonPropertyName("license_id")] string? LicenseId,
    [property: JsonPropertyName("customer_account_id")] string? CustomerAccountId,
    [property: JsonPropertyName("license_term")] string? LicenseTerm,
    [property: JsonPropertyName("deployment_mode")] string? DeploymentMode,
    [property: JsonPropertyName("max_servers")] uint? MaxServers,
    [property: JsonPropertyName("max_terminals")] uint? MaxTerminals,
    [property: JsonPropertyName("max_stores")] uint? MaxStores,
    [property: JsonPropertyName("max_registers")] uint? MaxRegisters,
    [property: JsonPropertyName("max_organizations")] uint? MaxOrganizations,
    [property: JsonPropertyName("expires_at")] long? ExpiresAt,
    [property: JsonPropertyName("offline_valid_until")] long? OfflineValidUntil,
    [property: JsonPropertyName("modules")] string[] Modules,
    [property: JsonPropertyName("message")] string? Message);

public sealed record StoreDemoStatus(
    [property: JsonPropertyName("status")] string Status,
    [property: JsonPropertyName("remaining_seconds")] long? RemainingSeconds,
    [property: JsonPropertyName("expired")] bool Expired);

public sealed record LicenseActivationRequest(
    [property: JsonPropertyName("envelope_json")] string EnvelopeJson);

public sealed record AuthBootstrapStatusResponse(
    [property: JsonPropertyName("initialized")] bool Initialized);

public sealed record StoreInstallationStatus(
    [property: JsonPropertyName("installation_id")] string InstallationId,
    [property: JsonPropertyName("cluster_id")] string? ClusterId,
    [property: JsonPropertyName("role")] string Role,
    [property: JsonPropertyName("epoch")] long Epoch,
    [property: JsonPropertyName("created_at_unix_seconds")] long CreatedAtUnixSeconds);

public sealed record DevicePairingRequest(
    [property: JsonPropertyName("device_id")] string DeviceId,
    [property: JsonPropertyName("display_name")] string DisplayName);

public sealed record DeviceActionRequest(
    [property: JsonPropertyName("device_id")] string DeviceId);

public sealed record DevicePairingApprovedReply(
    [property: JsonPropertyName("device_id")] string DeviceId,
    [property: JsonPropertyName("credential")] string Credential,
    [property: JsonPropertyName("message")] string Message);

public sealed record LocalOrganizationSummary(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("stores")] LocalStoreSummary[] Stores);

public sealed record LocalStoreSummary(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("organization_id")] string OrganizationId,
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("is_active")] bool IsActive);

public sealed record StoreAccessReply(
    [property: JsonPropertyName("store_id")] string StoreId,
    [property: JsonPropertyName("organization_id")] string OrganizationId,
    [property: JsonPropertyName("store_name")] string StoreName,
    [property: JsonPropertyName("user_id")] string UserId,
    [property: JsonPropertyName("permissions")] string[] Permissions);

public sealed record BootstrapOwnerRequest(
    [property: JsonPropertyName("organization_name")] string OrganizationName,
    [property: JsonPropertyName("store_name")] string StoreName,
    [property: JsonPropertyName("username")] string Username,
    [property: JsonPropertyName("display_name")] string DisplayName,
    [property: JsonPropertyName("password")] string Password);

public sealed record LocalLoginRequest(
    [property: JsonPropertyName("username")] string Username,
    [property: JsonPropertyName("password")] string Password);

public sealed record ChangeLocalPasswordRequest(
    [property: JsonPropertyName("current_password")] string CurrentPassword,
    [property: JsonPropertyName("new_password")] string NewPassword);

public sealed record LocalLoginReply(
    [property: JsonPropertyName("user_id")] string UserId,
    [property: JsonPropertyName("username")] string Username,
    [property: JsonPropertyName("display_name")] string DisplayName,
    [property: JsonPropertyName("token")] string Token,
    [property: JsonPropertyName("expires_in_seconds")] long ExpiresInSeconds,
    [property: JsonPropertyName("must_change_password")] bool MustChangePassword,
    [property: JsonPropertyName("memberships")] LocalMembershipScope[] Memberships);

public sealed record LocalAuthenticatedActor(
    [property: JsonPropertyName("user_id")] string UserId,
    [property: JsonPropertyName("username")] string Username,
    [property: JsonPropertyName("display_name")] string DisplayName,
    [property: JsonPropertyName("status")] string Status,
    [property: JsonPropertyName("must_change_password")] bool MustChangePassword,
    [property: JsonPropertyName("cloud_provider")] string? CloudProvider,
    [property: JsonPropertyName("cloud_subject")] string? CloudSubject,
    [property: JsonPropertyName("memberships")] LocalMembershipScope[] Memberships);

public sealed record LocalMembershipScope(
    [property: JsonPropertyName("membership_id")] string MembershipId,
    [property: JsonPropertyName("organization_id")] string OrganizationId,
    [property: JsonPropertyName("organization_name")] string OrganizationName,
    [property: JsonPropertyName("store_id")] string? StoreId,
    [property: JsonPropertyName("store_name")] string? StoreName,
    [property: JsonPropertyName("role")] string Role,
    [property: JsonPropertyName("permissions")] string[] Permissions);

public sealed record LocalPasswordChangeReply(
    [property: JsonPropertyName("status")] string Status,
    [property: JsonPropertyName("sessions_revoked")] bool SessionsRevoked,
    [property: JsonPropertyName("token")] string Token,
    [property: JsonPropertyName("expires_in_seconds")] long ExpiresInSeconds);

public sealed record LocalLogoutReply(
    [property: JsonPropertyName("status")] string? Status);
