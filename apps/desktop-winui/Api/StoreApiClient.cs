using System.Net.Http.Json;
using System.Text.Json.Serialization;

namespace ForslogPOS.Desktop.Api;

/// <summary>
/// Minimal typed HTTP client for the local Store Server.
/// Business commands must be added here only against documented, versioned server routes.
/// </summary>
public sealed class StoreApiClient(HttpClient httpClient)
{
    private readonly HttpClient _httpClient = httpClient;

    public static StoreApiClient CreateLocal()
    {
        var client = new HttpClient
        {
            BaseAddress = new Uri("http://127.0.0.1:8765/"),
            Timeout = TimeSpan.FromSeconds(5)
        };

        return new StoreApiClient(client);
    }

    public async Task<StoreHealthResponse?> GetHealthAsync(
        CancellationToken cancellationToken = default)
    {
        using var response = await _httpClient.GetAsync(
            "health",
            HttpCompletionOption.ResponseHeadersRead,
            cancellationToken);

        response.EnsureSuccessStatusCode();

        return await response.Content.ReadFromJsonAsync<StoreHealthResponse>(
            cancellationToken: cancellationToken);
    }

    public async Task<StoreReadinessResponse?> GetReadinessAsync(
        CancellationToken cancellationToken = default)
    {
        using var response = await _httpClient.GetAsync(
            "ready",
            HttpCompletionOption.ResponseHeadersRead,
            cancellationToken);

        response.EnsureSuccessStatusCode();

        return await response.Content.ReadFromJsonAsync<StoreReadinessResponse>(
            cancellationToken: cancellationToken);
    }
}

public sealed record StoreReadinessResponse(
    [property: JsonPropertyName("status")] string? Status,
    [property: JsonPropertyName("database")] string? Database,
    [property: JsonPropertyName("migrations")] StoreMigrationStatus? Migrations);

public sealed record StoreMigrationStatus(
    [property: JsonPropertyName("schema_ready")] bool SchemaReady,
    [property: JsonPropertyName("applied_count")] int AppliedCount,
    [property: JsonPropertyName("expected_count")] int ExpectedCount);

public sealed record StoreHealthResponse(
    [property: JsonPropertyName("status")] string? Status,
    [property: JsonPropertyName("service")] string? Service);
