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
