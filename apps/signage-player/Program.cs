using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using Microsoft.Win32;
using DrawingRectangle = System.Drawing.Rectangle;
using Screen = System.Windows.Forms.Screen;

namespace Pos.Signage;

static class PlayerLog
{
    static readonly object Gate = new();
    static readonly string DirectoryPath = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "Forslog", "POS", "signage", "logs");
    static readonly string FilePath = Path.Combine(DirectoryPath, "player.log");
    const long MaximumLogBytes = 2 * 1024 * 1024;

    public static void Write(string message)
    {
        try
        {
            lock (Gate)
            {
                Directory.CreateDirectory(DirectoryPath);
                var info = new FileInfo(FilePath);
                if (info.Exists && info.Length >= MaximumLogBytes)
                {
                    var previous = FilePath + ".1";
                    if (File.Exists(previous)) File.Delete(previous);
                    File.Move(FilePath, previous);
                }
                File.AppendAllText(FilePath,
                    $"[{DateTimeOffset.Now:O}] {message}{Environment.NewLine}");
            }
        }
        catch
        {
            // Diagnostics must never terminate or block signage playback.
        }
    }
}

static class PowerGuard
{
    const uint EsContinuous = 0x80000000;
    const uint EsSystemRequired = 0x00000001;
    const uint EsDisplayRequired = 0x00000002;

    [DllImport("kernel32.dll", SetLastError = false)]
    static extern uint SetThreadExecutionState(uint esFlags);

    static bool _active;

    public static void Update(bool keepAwake)
    {
        if (keepAwake == _active) return;
        try
        {
            SetThreadExecutionState(keepAwake
                ? (EsContinuous | EsDisplayRequired | EsSystemRequired)
                : EsContinuous);
            _active = keepAwake;
            PlayerLog.Write(keepAwake
                ? "Power guard active: display and system sleep inhibited during signage playback."
                : "Power guard released: normal Windows sleep policy restored.");
        }
        catch (Exception error)
        {
            PlayerLog.Write("Could not update execution state: " + error.Message);
        }
    }

    public static void Clear() => Update(false);
}

static class PlayerEvents
{
    sealed record QueuedEvent(string event_type, string? display_id, string? media_sha, string? message, object? details);

    static readonly ConcurrentQueue<QueuedEvent> Queue = new();

    public static void Enqueue(string eventType, string? displayId = null, string? mediaSha = null, string? message = null, object? details = null)
    {
        if (string.IsNullOrWhiteSpace(eventType)) return;
        var safeDisplay = displayId is { Length: > 128 } ? displayId[..128] : displayId;
        var safeSha = mediaSha is { Length: 64 } && mediaSha.All(Uri.IsHexDigit) ? mediaSha.ToLowerInvariant() : null;
        var safeMessage = message is { Length: > 512 } ? message[..512] : message;

        while (Queue.Count >= 64)
            Queue.TryDequeue(out _);

        Queue.Enqueue(new QueuedEvent(eventType, safeDisplay, safeSha, safeMessage, details));
    }

    public static async Task FlushAsync()
    {
        while (!Queue.IsEmpty)
        {
            var batch = new List<QueuedEvent>(32);
            while (batch.Count < 32 && Queue.TryDequeue(out var item))
                batch.Add(item);
            if (batch.Count == 0) break;

            try
            {
                await Server.PublishEvents(JsonSerializer.Serialize(batch));
            }
            catch (Exception error)
            {
                PlayerLog.Write("Could not publish player event batch: " + error.Message);
                break;
            }
        }
    }
}

static class Server
{
    static Uri ResolveLoopbackBaseUri()
    {
        var raw = Environment.GetEnvironmentVariable("POS_SIGNAGE_SERVER_URL");
        if (string.IsNullOrWhiteSpace(raw))
        {
            return new Uri("http://127.0.0.1:8765/api/v1/signage/player/");
        }
        if (!Uri.TryCreate(raw.Trim(), UriKind.Absolute, out var parsed) ||
            parsed.Scheme != Uri.UriSchemeHttp ||
            !parsed.IsLoopback)
        {
            throw new InvalidOperationException("POS_SIGNAGE_SERVER_URL must be a loopback http:// URL.");
        }
        var baseUrl = parsed.AbsoluteUri.TrimEnd('/');
        return baseUrl.EndsWith("/api/v1/signage/player", StringComparison.OrdinalIgnoreCase)
            ? new Uri(baseUrl + "/")
            : new Uri(baseUrl + "/api/v1/signage/player/");
    }

    static readonly HttpClient Http = new() { BaseAddress = ResolveLoopbackBaseUri(), Timeout = TimeSpan.FromMinutes(5) };
    static readonly string Root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Forslog", "POS", "signage");
    static readonly string Cache = Path.Combine(Root, "cache");
    static readonly string StateCache = Path.Combine(Root, "state");
    static int _preloading;

    public static async Task<JsonElement> Json(string path)
    {
        Directory.CreateDirectory(StateCache);
        var key = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(path))).ToLowerInvariant();
        var cacheFile = Path.Combine(StateCache, key + ".json");
        try
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
            var payload = await Http.GetStringAsync(path, timeout.Token);
            using var document = JsonDocument.Parse(payload);
            try
            {
                var temporary = cacheFile + "." + Guid.NewGuid().ToString("N") + ".tmp";
                await File.WriteAllTextAsync(temporary, document.RootElement.GetRawText(), Encoding.UTF8);
                File.Move(temporary, cacheFile, true);
            }
            catch (Exception cacheError)
            {
                PlayerLog.Write("Could not persist last-known signage state: " + cacheError);
            }
            return document.RootElement.Clone();
        }
        catch (Exception networkError) when (
            networkError is HttpRequestException ||
            networkError is TaskCanceledException ||
            networkError is IOException ||
            networkError is JsonException)
        {
            if (!File.Exists(cacheFile)) throw;
            using var cached = JsonDocument.Parse(await File.ReadAllTextAsync(cacheFile, Encoding.UTF8));
            PlayerLog.Write($"Using last-known signage state for '{path}' after server failure: {networkError.Message}");
            return cached.RootElement.Clone();
        }
    }

    public static async Task<string> Media(string sha, bool video)
    {
        const long maximumBytes = 200L * 1024 * 1024;
        var normalized = sha.ToLowerInvariant();
        if (normalized.Length != 64 || !normalized.All(Uri.IsHexDigit))
            throw new InvalidDataException("SHA-256 invalide");

        Directory.CreateDirectory(Cache);
        var target = Path.Combine(Cache, normalized + (video ? ".mp4" : ".img"));
        if (File.Exists(target))
        {
            var info = new FileInfo(target);
            if (info.Length is > 0 and <= maximumBytes)
            {
                await using var existing = File.OpenRead(target);
                var digest = Convert.ToHexString(await SHA256.HashDataAsync(existing));
                if (digest.Equals(normalized, StringComparison.OrdinalIgnoreCase))
                {
                    try { File.SetLastWriteTimeUtc(target, DateTime.UtcNow); } catch { }
                    return target;
                }
            }
            File.Delete(target);
        }

        using var response = await Http.GetAsync(
            "media/" + normalized, HttpCompletionOption.ResponseHeadersRead);
        response.EnsureSuccessStatusCode();
        if (response.Content.Headers.ContentLength is long length && length > maximumBytes)
            throw new InvalidDataException("Média dépasse la limite locale de 200 Mio");

        var temporary = target + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            await using var input = await response.Content.ReadAsStreamAsync();
            await using var output = new FileStream(
                temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None,
                64 * 1024, FileOptions.Asynchronous | FileOptions.SequentialScan);
            using var hasher = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
            var buffer = new byte[64 * 1024];
            long total = 0;
            while (true)
            {
                var read = await input.ReadAsync(buffer.AsMemory(0, buffer.Length));
                if (read == 0) break;
                total += read;
                if (total > maximumBytes)
                    throw new InvalidDataException("Média dépasse la limite locale de 200 Mio");
                hasher.AppendData(buffer, 0, read);
                await output.WriteAsync(buffer.AsMemory(0, read));
            }
            await output.FlushAsync();
            output.Flush(true);
            var actual = Convert.ToHexString(hasher.GetHashAndReset());
            if (!actual.Equals(normalized, StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("Média corrompu : SHA-256 incorrect");
            File.Move(temporary, target, true);
            try { File.SetLastWriteTimeUtc(target, DateTime.UtcNow); } catch { }
            return target;
        }
        catch
        {
            if (File.Exists(temporary)) File.Delete(temporary);
            throw;
        }
    }

    public static void PreflightMediaFile(string path, bool video)
    {
        var info = new FileInfo(path);
        if (!info.Exists || info.Length < 16)
            throw new InvalidDataException("Fichier média vide ou corrompu.");
        if (!video) return;

        using var stream = File.OpenRead(path);
        var header = new byte[8];
        bool seenFtyp = false;
        bool seenMoov = false;

        for (var boxCount = 0; boxCount < 64 && stream.Position + 8 <= stream.Length; boxCount++)
        {
            var boxStart = stream.Position;
            if (stream.Read(header, 0, 8) != 8) break;
            uint size32 = ((uint)header[0] << 24) | ((uint)header[1] << 16) | ((uint)header[2] << 8) | header[3];
            var fourCc = Encoding.ASCII.GetString(header, 4, 4);

            if (fourCc == "ftyp") seenFtyp = true;
            if (fourCc == "moov") seenMoov = true;
            if (seenFtyp && seenMoov) return;

            long boxSize;
            if (size32 == 0)
            {
                break;
            }
            if (size32 == 1)
            {
                var ext = new byte[8];
                if (stream.Read(ext, 0, 8) != 8) break;
                ulong size64 = 0;
                for (var i = 0; i < 8; i++) size64 = (size64 << 8) | ext[i];
                if (size64 < 16 || size64 > (ulong)stream.Length) break;
                boxSize = (long)size64;
            }
            else
            {
                if (size32 < 8) break;
                boxSize = size32;
            }

            if (boxStart + boxSize > stream.Length) break;
            stream.Position = boxStart + boxSize;
        }

        if (!seenFtyp || !seenMoov)
            throw new InvalidDataException("Conteneur MP4 invalide ou incomplet (ftyp/moov absent).");
    }

    public static void StartBackgroundPreload(IReadOnlyCollection<(string Sha, bool Video)> assets, bool performanceMode)
    {
        if (assets.Count == 0) return;
        if (Interlocked.CompareExchange(ref _preloading, 1, 0) != 0) return;

        _ = Task.Run(async () =>
        {
            try
            {
                Directory.CreateDirectory(Cache);
                using var limiter = new SemaphoreSlim(performanceMode ? 1 : 2);
                var tasks = assets.Distinct().Select(async item =>
                {
                    await limiter.WaitAsync();
                    try
                    {
                        var normalized = item.Sha.ToLowerInvariant();
                        var expected = Path.Combine(Cache, normalized + (item.Video ? ".mp4" : ".img"));
                        if (!File.Exists(expected))
                        {
                            await Media(normalized, item.Video);
                        }
                    }
                    catch (Exception error)
                    {
                        PlayerLog.Write($"Background preload failed for '{item.Sha}': {error.Message}");
                    }
                    finally
                    {
                        limiter.Release();
                    }
                });
                await Task.WhenAll(tasks);
            }
            catch (Exception error)
            {
                PlayerLog.Write("Background preload error: " + error.Message);
            }
            finally
            {
                Interlocked.Exchange(ref _preloading, 0);
            }
        });
    }

    public static (long TotalBytes, int FileCount, int EvictedCount) EnforceCacheQuota(
        long maxCacheBytes,
        IReadOnlySet<string> protectedShas)
    {
        try
        {
            if (!Directory.Exists(Cache)) return (0, 0, 0);
            var files = new DirectoryInfo(Cache)
                .GetFiles()
                .Where(f => !f.Name.EndsWith(".tmp", StringComparison.OrdinalIgnoreCase))
                .OrderBy(f => f.LastWriteTimeUtc)
                .ToList();

            long total = files.Sum(f => f.Length);
            int remaining = files.Count;
            int evicted = 0;

            if (maxCacheBytes > 0 && total > maxCacheBytes)
            {
                foreach (var file in files)
                {
                    if (total <= maxCacheBytes) break;
                    var dot = file.Name.IndexOf('.');
                    var sha = (dot > 0 ? file.Name[..dot] : file.Name).ToLowerInvariant();
                    if (protectedShas.Contains(sha)) continue;
                    try
                    {
                        var len = file.Length;
                        file.Delete();
                        total -= len;
                        remaining--;
                        evicted++;
                    }
                    catch (Exception error)
                    {
                        PlayerLog.Write($"Cache eviction failed for '{file.Name}': {error.Message}");
                    }
                }
            }

            return (total, remaining, evicted);
        }
        catch (Exception error)
        {
            PlayerLog.Write("Cache quota scan failed: " + error.Message);
            return (0, 0, 0);
        }
    }

    public static async Task PublishMonitors(string json)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        using var body = new StringContent(json, Encoding.UTF8, "application/json");
        using var response = await Http.PostAsync("monitors", body, timeout.Token);
        response.EnsureSuccessStatusCode();
    }

    public static async Task PublishStatus(string json)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        using var body = new StringContent(json, Encoding.UTF8, "application/json");
        using var response = await Http.PostAsync("status", body, timeout.Token);
        response.EnsureSuccessStatusCode();
    }

    public static async Task PublishEvents(string json)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        using var body = new StringContent(json, Encoding.UTF8, "application/json");
        using var response = await Http.PostAsync("events", body, timeout.Token);
        response.EnsureSuccessStatusCode();
    }

    public static BitmapImage Picture(string path)
    {
        var image = new BitmapImage();
        image.BeginInit();
        image.CacheOption = BitmapCacheOption.OnLoad;
        image.UriSource = new Uri(path);
        image.EndInit();
        image.Freeze();
        return image;
    }
}

sealed class PlayerWindow : Window
{
    [DllImport("user32.dll")]
    static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int width, int height, uint flags);

    readonly Grid media = new(), banners = new();
    readonly Border fallbackBox = new()
    {
        Background = new SolidColorBrush(Color.FromRgb(18, 22, 29)),
        Visibility = Visibility.Collapsed,
        Padding = new Thickness(32)
    };
    readonly TextBlock fallbackText = new()
    {
        Foreground = new SolidColorBrush(Color.FromRgb(203, 213, 225)),
        FontSize = 24,
        FontWeight = FontWeights.SemiBold,
        TextAlignment = TextAlignment.Center,
        VerticalAlignment = VerticalAlignment.Center,
        HorizontalAlignment = HorizontalAlignment.Center,
        TextWrapping = TextWrapping.Wrap,
        Text = "Affichage dynamique en attente"
    };
    readonly List<(TextBlock Block, string Template)> texts = new();
    readonly DispatcherTimer wait = new();
    readonly Dictionary<string, DateTimeOffset> quarantinedShas = new(StringComparer.OrdinalIgnoreCase);
    readonly string displayId;
    JsonElement now;
    string state = "", itemSignature = "";
    int index = -1, generation, consecutiveFailures;

    public DrawingRectangle ScreenBounds { get; }
    public string ActiveWindowMode { get; }
    public string RuntimeState { get; private set; } = "idle";
    public string? CurrentMediaSha { get; private set; }
    public string? LastError { get; private set; }
    public string? ActiveCampaignId { get; private set; }
    public string? ActivePlaylistId { get; private set; }
    public bool PreventSleep { get; private set; } = true;
    public bool ReducedMotion { get; private set; }
    public bool PerformanceMode { get; private set; }
    public long? MaxCacheBytes { get; private set; }
    public List<(string Sha, bool Video)> PreloadAssets { get; } = new();
    public List<(string Sha, bool Video)> PinnedAssets { get; } = new();

    public PlayerWindow(DrawingRectangle bounds, DrawingRectangle workingArea, string windowMode, string id)
    {
        ScreenBounds = bounds;
        ActiveWindowMode = windowMode;
        displayId = id;
        ShowActivated = false;
        ShowInTaskbar = false;
        Background = Brushes.Black;

        int targetX = bounds.X, targetY = bounds.Y, targetW = bounds.Width, targetH = bounds.Height;
        switch (windowMode)
        {
            case "windowed":
                WindowStyle = WindowStyle.SingleBorderWindow;
                ResizeMode = ResizeMode.CanResize;
                Topmost = false;
                Cursor = Cursors.Arrow;
                Title = $"POS Signage — {id}";
                targetW = Math.Clamp(workingArea.Width * 3 / 4, 640, 1280);
                targetH = Math.Clamp(workingArea.Height * 3 / 4, 360, 720);
                targetX = workingArea.X + Math.Max(0, (workingArea.Width - targetW) / 2);
                targetY = workingArea.Y + Math.Max(0, (workingArea.Height - targetH) / 2);
                break;
            case "maximized":
                WindowStyle = WindowStyle.SingleBorderWindow;
                ResizeMode = ResizeMode.CanResize;
                Topmost = false;
                Cursor = Cursors.Arrow;
                Title = $"POS Signage — {id}";
                targetX = workingArea.X;
                targetY = workingArea.Y;
                targetW = workingArea.Width;
                targetH = workingArea.Height;
                break;
            default:
                WindowStyle = WindowStyle.None;
                ResizeMode = ResizeMode.NoResize;
                Topmost = true;
                Cursor = Cursors.None;
                break;
        }

        fallbackBox.Child = fallbackText;
        var root = new Grid();
        root.Children.Add(media);
        root.Children.Add(fallbackBox);
        root.Children.Add(banners);
        Content = root;

        SourceInitialized += (_, _) =>
        {
            SetWindowPos(new WindowInteropHelper(this).Handle, IntPtr.Zero, targetX, targetY, targetW, targetH, 0x0014);
            if (windowMode == "maximized")
            {
                WindowState = WindowState.Maximized;
            }
        };

        KeyDown += (_, e) =>
        {
            if (e.Key == Key.Escape)
            {
                PlayerLog.Write("Escape key pressed on signage window; closing player.");
                Application.Current.Shutdown(0);
            }
        };
        wait.Tick += (_, _) => Next();
        var clock = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
        clock.Tick += (_, _) => UpdateClock();
        clock.Start();
        SizeChanged += (_, _) => DrawBanners();
        Closed += (_, _) => { generation++; wait.Stop(); clock.Stop(); media.Children.Clear(); banners.Children.Clear(); };
    }

    static string? TryString(JsonElement obj, string prop) =>
        obj.ValueKind == JsonValueKind.Object && obj.TryGetProperty(prop, out var val) && val.ValueKind == JsonValueKind.String
            ? val.GetString()
            : null;

    static bool TryBool(JsonElement obj, string prop, bool fallback) =>
        obj.ValueKind == JsonValueKind.Object && obj.TryGetProperty(prop, out var val) &&
        (val.ValueKind == JsonValueKind.True || val.ValueKind == JsonValueKind.False)
            ? val.GetBoolean()
            : fallback;

    static long? TryInt64(JsonElement obj, string prop) =>
        obj.ValueKind == JsonValueKind.Object && obj.TryGetProperty(prop, out var val) && val.TryGetInt64(out var parsed)
            ? parsed
            : null;

    static void ExtractShaList(JsonElement obj, string prop, List<(string Sha, bool Video)> dest)
    {
        dest.Clear();
        if (obj.ValueKind != JsonValueKind.Object || !obj.TryGetProperty(prop, out var arr) || arr.ValueKind != JsonValueKind.Array)
            return;
        foreach (var entry in arr.EnumerateArray())
        {
            var sha = TryString(entry, "sha");
            if (string.IsNullOrWhiteSpace(sha)) continue;
            var video = TryBool(entry, "video", false);
            dest.Add((sha.ToLowerInvariant(), video));
        }
    }

    public void Apply(JsonElement data)
    {
        var next = data.GetRawText();
        if (next == state) return;
        state = next;
        now = data;

        ActiveCampaignId = TryString(data, "campaign_id");
        ActivePlaylistId = TryString(data, "playlist_id");
        PreventSleep = TryBool(data, "prevent_sleep", true);
        ReducedMotion = TryBool(data, "reduced_motion", false);
        PerformanceMode = TryBool(data, "performance_mode", false);
        MaxCacheBytes = TryInt64(data, "max_cache_bytes");
        ExtractShaList(data, "preload_shas", PreloadAssets);
        ExtractShaList(data, "pinned_shas", PinnedAssets);

        RenderOptions.SetBitmapScalingMode(this, PerformanceMode ? BitmapScalingMode.LowQuality : BitmapScalingMode.HighQuality);

        DrawBanners();
        var signature = data.ValueKind == JsonValueKind.Object
            ? string.Join("|",
                data.GetProperty("items").GetRawText(),
                data.GetProperty("repeat").GetRawText(),
                data.GetProperty("shuffle").GetRawText(),
                data.GetProperty("fit").GetRawText(),
                data.GetProperty("transition").GetRawText(),
                data.GetProperty("audio_enabled").GetRawText(),
                data.GetProperty("muted").GetRawText(),
                ReducedMotion.ToString())
            : "";
        if (signature == itemSignature) return;
        itemSignature = signature;
        index = -1;
        consecutiveFailures = 0;
        quarantinedShas.Clear();
        Next();
    }

    void ShowFallback(string reason)
    {
        media.Children.Clear();
        fallbackText.Text = reason;
        fallbackBox.Visibility = Visibility.Visible;
    }

    void HideFallback()
    {
        fallbackBox.Visibility = Visibility.Collapsed;
    }

    void Retry(double seconds) { wait.Interval = TimeSpan.FromSeconds(seconds); wait.Start(); }

    void Reveal(UIElement element)
    {
        HideFallback();
        media.Children.Add(element);
        if (!ReducedMotion && TryString(now, "transition") == "fade")
        {
            element.Opacity = 0;
            element.BeginAnimation(UIElement.OpacityProperty,
                new DoubleAnimation(0, 1, TimeSpan.FromMilliseconds(650)));
        }
    }

    bool IsQuarantined(string sha)
    {
        if (!quarantinedShas.TryGetValue(sha, out var until)) return false;
        if (DateTimeOffset.UtcNow >= until)
        {
            quarantinedShas.Remove(sha);
            return false;
        }
        return true;
    }

    void HandleMediaFailure(string sha, string runtimeState, string eventType, string message, int totalItems)
    {
        RuntimeState = runtimeState;
        CurrentMediaSha = sha;
        LastError = message;
        consecutiveFailures++;
        quarantinedShas[sha] = DateTimeOffset.UtcNow.AddSeconds(60);
        PlayerEvents.Enqueue(eventType, displayId, sha, message);

        if (consecutiveFailures >= Math.Max(1, totalItems))
        {
            ShowFallback($"Affichage dégradé — {message}");
            PlayerEvents.Enqueue("media_fallback", displayId, sha, "Tous les médias actifs sont en erreur ou absents.");
            Retry(10);
        }
        else
        {
            Retry(1.5);
        }
    }

    async void Next()
    {
        wait.Stop();
        var mine = ++generation;
        if (now.ValueKind != JsonValueKind.Object || now.GetProperty("items").GetArrayLength() == 0)
        {
            media.Children.Clear();
            HideFallback();
            RuntimeState = "idle";
            CurrentMediaSha = null;
            LastError = null;
            return;
        }
        var list = now.GetProperty("items");
        var count = list.GetArrayLength();
        if (!now.GetProperty("repeat").GetBoolean() && index >= count - 1)
        {
            RuntimeState = "stopped";
            return;
        }

        var nextIdx = now.GetProperty("shuffle").GetBoolean() && count > 1
            ? (index + 1 + Random.Shared.Next(count - 1)) % count
            : (index + 1) % count;

        // Skip quarantined assets when healthy alternatives exist
        var chosenIdx = nextIdx;
        for (var probe = 0; probe < count; probe++)
        {
            var candidate = (nextIdx + probe) % count;
            var candidateSha = list[candidate].GetProperty("sha").GetString() ?? "";
            if (!IsQuarantined(candidateSha))
            {
                chosenIdx = candidate;
                break;
            }
        }
        index = chosenIdx;

        var item = list[index];
        var video = item.GetProperty("kind").GetString() == "video";
        var sha = item.GetProperty("sha").GetString()!;
        var fit = TryString(now, "fit") switch { "cover" => Stretch.UniformToFill, "stretch" => Stretch.Fill, _ => Stretch.Uniform };
        try
        {
            var path = await Server.Media(sha, video);
            Server.PreflightMediaFile(path, video);
            if (mine != generation || !IsVisible) return;
            media.Children.Clear();
            if (video)
            {
                var element = new MediaElement
                {
                    LoadedBehavior = MediaState.Manual,
                    UnloadedBehavior = MediaState.Stop,
                    IsMuted = !TryBool(now, "audio_enabled", false) || TryBool(now, "muted", true),
                    Stretch = fit,
                    Source = new Uri(path)
                };
                element.MediaEnded += (_, _) => { if (mine == generation) Next(); };
                element.MediaFailed += (_, args) =>
                {
                    var errMsg = args.ErrorException?.Message ?? "MediaElement decode failed";
                    PlayerLog.Write($"Decoder failure for '{sha}' on display '{displayId}': {errMsg}");
                    if (mine == generation)
                    {
                        HandleMediaFailure(sha, "decoder_error", "decoder_error", errMsg, count);
                    }
                };
                Reveal(element);
                element.Play();
                consecutiveFailures = 0;
                RuntimeState = "playing";
                CurrentMediaSha = sha;
                LastError = null;
            }
            else
            {
                Reveal(new Image { Source = Server.Picture(path), Stretch = fit });
                consecutiveFailures = 0;
                RuntimeState = "playing";
                CurrentMediaSha = sha;
                LastError = null;
                Retry(Math.Clamp(item.GetProperty("seconds").GetInt32(), 1, 86400));
            }
        }
        catch (Exception error)
        {
            PlayerLog.Write(error.ToString());
            var isMissing = error is HttpRequestException or FileNotFoundException;
            if (mine == generation)
            {
                HandleMediaFailure(
                    sha,
                    isMissing ? "media_missing" : "decoder_error",
                    isMissing ? "media_missing" : "decoder_error",
                    error.Message,
                    count);
            }
        }
    }

    async void DrawBanners()
    {
        var mine = generation;
        banners.Children.Clear();
        texts.Clear();
        if (now.ValueKind != JsonValueKind.Object) return;
        foreach (var banner in now.GetProperty("banners").EnumerateArray())
        {
            string Value(string key) => banner.GetProperty(key).GetString() ?? "";
            var parts = Value("position").Split('_');
            var side = parts.Length > 1 ? parts[1] : "";
            var size = Math.Max(ActualHeight, 100) * (Value("size") switch { "small" => 0.03, "large" => 0.08, _ => 0.05 });
            var bg = (Color)ColorConverter.ConvertFromString(Value("background"));
            bg.A = (byte)(banner.GetProperty("opacity").GetInt32() * 255 / 100);
            var box = new Border
            {
                Background = new SolidColorBrush(bg),
                Padding = new Thickness(size / 2),
                ClipToBounds = true,
                VerticalAlignment = parts[0] == "top" ? VerticalAlignment.Top : VerticalAlignment.Bottom,
                HorizontalAlignment = side == "left" ? HorizontalAlignment.Left : side == "right" ? HorizontalAlignment.Right : HorizontalAlignment.Stretch
            };
            banners.Children.Add(box);
            if (banner.GetProperty("logo_sha").ValueKind == JsonValueKind.String)
            {
                var logo = new Image { Height = size * 2.5, Stretch = Stretch.Uniform };
                box.Child = logo;
                try
                {
                    var path = await Server.Media(Value("logo_sha"), false);
                    if (mine == generation) logo.Source = Server.Picture(path);
                }
                catch (Exception ex) { PlayerLog.Write(ex.ToString()); }
                continue;
            }
            var block = new TextBlock
            {
                FontSize = size,
                FontWeight = FontWeights.SemiBold,
                Foreground = new SolidColorBrush((Color)ColorConverter.ConvertFromString(Value("color"))),
                TextAlignment = TextAlignment.Center,
                TextTrimming = TextTrimming.CharacterEllipsis
            };
            texts.Add((block, Value("text")));
            if (!ReducedMotion && banner.GetProperty("scroll").GetBoolean() && SystemParameters.ClientAreaAnimation)
            {
                var canvas = new Canvas { Width = Math.Max(ActualWidth, 100), Height = size * 1.4 };
                var movement = new TranslateTransform();
                block.TextTrimming = TextTrimming.None;
                block.RenderTransform = movement;
                canvas.Children.Add(block);
                box.Child = canvas;
                movement.BeginAnimation(TranslateTransform.XProperty,
                    new DoubleAnimation(canvas.Width, -canvas.Width, TimeSpan.FromSeconds(20)) { RepeatBehavior = RepeatBehavior.Forever });
            }
            else
            {
                box.Child = block;
            }
        }
        UpdateClock();
    }

    void UpdateClock()
    {
        foreach (var (block, template) in texts)
            block.Text = template.Replace("{heure}", DateTime.Now.ToString("HH:mm")).Replace("{date}", DateTime.Now.ToString("dd/MM/yyyy"));
    }
}

sealed class GlobalHotkey : IDisposable
{
    const int HotkeyId = 0x5053;
    const int WmHotkey = 0x0312;
    const uint ModControl = 0x0002;
    const uint ModShift = 0x0004;
    const uint VkF12 = 0x7B;

    [DllImport("user32.dll", SetLastError = true)]
    static extern bool RegisterHotKey(IntPtr hwnd, int id, uint modifiers, uint virtualKey);

    [DllImport("user32.dll", SetLastError = true)]
    static extern bool UnregisterHotKey(IntPtr hwnd, int id);

    readonly HwndSource source;
    readonly HwndSourceHook hook;

    public GlobalHotkey()
    {
        var parameters = new HwndSourceParameters("Forslog POS Signage Hotkey")
        {
            ParentWindow = new IntPtr(-3), // HWND_MESSAGE
            WindowStyle = 0
        };
        source = new HwndSource(parameters);
        hook = OnMessage;
        source.AddHook(hook);
        if (!RegisterHotKey(source.Handle, HotkeyId, ModControl | ModShift, VkF12))
        {
            var error = Marshal.GetLastWin32Error();
            source.RemoveHook(hook);
            source.Dispose();
            throw new System.ComponentModel.Win32Exception(error,
                "Cannot register Ctrl+Shift+F12 to stop the signage player.");
        }
        PlayerLog.Write("Emergency exit registered: Ctrl+Shift+F12.");
    }

    IntPtr OnMessage(IntPtr hwnd, int message, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        if (message == WmHotkey && wParam.ToInt32() == HotkeyId)
        {
            handled = true;
            PlayerLog.Write("Emergency exit requested by Ctrl+Shift+F12.");
            PlayerEvents.Enqueue("emergency_hotkey", null, null, "Arrêt d'urgence via Ctrl+Shift+F12.");
            _ = PlayerEvents.FlushAsync();
            Application.Current.Shutdown(0);
        }
        return IntPtr.Zero;
    }

    public void Dispose()
    {
        UnregisterHotKey(source.Handle, HotkeyId);
        source.RemoveHook(hook);
        source.Dispose();
    }
}

static class Program
{
    static readonly Dictionary<string, PlayerWindow> Windows = new();
    static readonly DateTimeOffset StartedAtUtc = DateTimeOffset.UtcNow;
    static readonly int ProcessId = Environment.ProcessId;
    static readonly int RestartCount = int.TryParse(Environment.GetEnvironmentVariable("POS_SIGNAGE_RESTART_COUNT"), out var r) && r >= 0 ? r : 0;
    static GlobalHotkey? EmergencyHotkey;
    static string LastMonitorInventory = "";
    static DateTimeOffset LastMonitorPublish = DateTimeOffset.MinValue;
    static HashSet<string> KnownMonitorPaths = new(StringComparer.OrdinalIgnoreCase);
    static bool HasInitializedMonitors;
    static readonly HashSet<string> MissingDisplays = new(StringComparer.OrdinalIgnoreCase);
    static readonly SemaphoreSlim ReconcileSignal = new(0, 1);
    static CancellationTokenSource? HotplugDebounceCts;
    static readonly object HotplugLock = new();

    static Screen? Find(
        JsonElement selector,
        IReadOnlyDictionary<string, IReadOnlyList<MonitorDescriptor>> monitorDescriptors,
        ISet<string> claimedDeviceNames)
    {
        bool Available(Screen screen) => !claimedDeviceNames.Contains(screen.DeviceName);
        if (selector.ValueKind == JsonValueKind.Object)
        {
            var stablePath = selector.GetProperty("device_path").GetString();
            if (string.IsNullOrWhiteSpace(stablePath)) return null;
            var physical = Screen.AllScreens.FirstOrDefault(screen =>
                Available(screen) &&
                monitorDescriptors.TryGetValue(screen.DeviceName, out var list) &&
                list.Any(d => d.DevicePath.Equals(stablePath, StringComparison.OrdinalIgnoreCase)));
            if (physical is not null) return physical;

            // Backward compatibility for configurations created before stable DisplayConfig paths.
            var legacy = Screen.AllScreens.FirstOrDefault(screen =>
                Available(screen) &&
                screen.DeviceName.Equals(stablePath, StringComparison.OrdinalIgnoreCase));
            if (legacy is not null)
                PlayerLog.Write($"Legacy GDI selector '{stablePath}' resolved temporarily; reassign it from the monitor inventory to persist a stable device path.");
            return legacy;
        }
        var value = selector.GetString();
        if (value == "primary")
            return Screen.AllScreens.FirstOrDefault(screen => screen.Primary && Available(screen));
        if (value == "any_secondary")
            return Screen.AllScreens.FirstOrDefault(screen => !screen.Primary && Available(screen));
        return null;
    }

    static string ResolveWindowMode(JsonElement display)
    {
        if (display.TryGetProperty("window_mode", out var val) && val.ValueKind == JsonValueKind.String)
        {
            return val.GetString() switch
            {
                "maximized" => "maximized",
                "windowed" => "windowed",
                _ => "borderless_fullscreen"
            };
        }
        return "borderless_fullscreen";
    }

    static void OnDisplaySettingsChanged(object? sender, EventArgs e)
    {
        lock (HotplugLock)
        {
            HotplugDebounceCts?.Cancel();
            HotplugDebounceCts?.Dispose();
            var cts = new CancellationTokenSource();
            HotplugDebounceCts = cts;
            _ = Task.Delay(TimeSpan.FromMilliseconds(1500), cts.Token).ContinueWith(t =>
            {
                if (!t.IsCanceled && ReconcileSignal.CurrentCount == 0)
                {
                    PlayerLog.Write("Display topology change detected (debounced); triggering reconciliation.");
                    try { ReconcileSignal.Release(); } catch (SemaphoreFullException) { }
                }
            }, TaskScheduler.Default);
        }
    }

    static async Task Reconcile()
    {
        IReadOnlyDictionary<string, IReadOnlyList<MonitorDescriptor>> monitorDescriptors;
        var displayConfigAvailable = true;
        try { monitorDescriptors = DisplayConfig.GetMonitorDescriptorsByGdiName(); }
        catch (Exception error)
        {
            displayConfigAvailable = false;
            PlayerLog.Write("DisplayConfig enumeration failed; physical display assignments are held: " + error);
            monitorDescriptors = new Dictionary<string, IReadOnlyList<MonitorDescriptor>>(StringComparer.OrdinalIgnoreCase);
        }
        if (!displayConfigAvailable)
        {
            PlayerLog.Write("Holding current signage windows because monitor enumeration is temporarily unavailable.");
            return;
        }
        if (monitorDescriptors.Count == 0 && Screen.AllScreens.Length > 0)
        {
            PlayerLog.Write("Holding current signage windows because DisplayConfig returned no physical monitor paths.");
            return;
        }

        var inventory = new List<object>();
        var currentPaths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var monitor in Screen.AllScreens)
        {
            if (!monitorDescriptors.TryGetValue(monitor.DeviceName, out var list) || list.Count == 0)
                continue;
            var primaryDesc = list[0];
            currentPaths.Add(primaryDesc.DevicePath);
            var friendlySuffix = string.IsNullOrWhiteSpace(primaryDesc.FriendlyName) ? "" : $" ({primaryDesc.FriendlyName})";
            inventory.Add(new
            {
                device_path = primaryDesc.DevicePath,
                gdi_name = monitor.DeviceName,
                label = $"{monitor.DeviceName}{friendlySuffix} — {monitor.Bounds.Width}×{monitor.Bounds.Height}",
                x = monitor.Bounds.X,
                y = monitor.Bounds.Y,
                width = monitor.Bounds.Width,
                height = monitor.Bounds.Height,
                primary = monitor.Primary,
                friendly_name = primaryDesc.FriendlyName,
                edid_manufacturer = primaryDesc.EdidManufacturer,
                edid_product_code = primaryDesc.EdidProductCode,
                output_technology = primaryDesc.OutputTechnology,
                orientation = primaryDesc.Orientation,
                dpi = primaryDesc.Dpi,
                scale_percent = primaryDesc.ScalePercent,
                refresh_rate_hz = primaryDesc.RefreshRateHz,
                available = primaryDesc.Available,
            });
        }

        if (HasInitializedMonitors)
        {
            foreach (var added in currentPaths.Except(KnownMonitorPaths))
                PlayerEvents.Enqueue("display_connected", null, null, $"Écran connecté : {added}");
            foreach (var removed in KnownMonitorPaths.Except(currentPaths))
                PlayerEvents.Enqueue("display_disconnected", null, null, $"Écran débranché : {removed}");
        }
        KnownMonitorPaths = currentPaths;
        HasInitializedMonitors = true;

        var inventoryJson = JsonSerializer.Serialize(inventory);
        if (inventoryJson != LastMonitorInventory ||
            DateTimeOffset.UtcNow - LastMonitorPublish > TimeSpan.FromSeconds(30))
        {
            try
            {
                await Server.PublishMonitors(inventoryJson);
                LastMonitorInventory = inventoryJson;
                LastMonitorPublish = DateTimeOffset.UtcNow;
                PlayerLog.Write($"Published native monitor inventory ({inventory.Count} screen(s)).");
            }
            catch (Exception error)
            {
                PlayerLog.Write("Could not publish native monitor inventory: " + error);
            }
        }

        var wanted = new HashSet<string>();
        var claimedDeviceNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var pendingStatusEntries = new List<(string DisplayId, string State, string? Sha, string? Err, string? CampaignId, string? PlaylistId)>();
        var preloadQueue = new List<(string Sha, bool Video)>();
        var protectedShas = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        long? maxCacheBytes = null;
        bool anyPerformanceMode = false;
        bool anyPlayingWithPreventSleep = false;

        foreach (var display in (await Server.Json("screens")).EnumerateArray())
        {
            var id = display.GetProperty("id").GetString()!;
            var screen = Find(display.GetProperty("selector"), monitorDescriptors, claimedDeviceNames);
            if (screen is null)
            {
                if (MissingDisplays.Add(id))
                {
                    PlayerEvents.Enqueue("display_missing", id, null, "Moniteur physique absent ou en conflit.");
                }
                PlayerLog.Write($"Signage display '{id}' is unavailable or conflicts with another assignment; assignment remains stored.");
                pendingStatusEntries.Add((id, "display_missing", null, "Moniteur non détecté ou déjà affecté", null, null));
                continue;
            }
            MissingDisplays.Remove(id);
            claimedDeviceNames.Add(screen.DeviceName);
            wanted.Add(id);

            var windowMode = ResolveWindowMode(display);
            if (Windows.TryGetValue(id, out var window) &&
                (window.ScreenBounds != screen.Bounds || window.ActiveWindowMode != windowMode))
            {
                window.Close();
                Windows.Remove(id);
            }
            if (!Windows.TryGetValue(id, out window))
            {
                window = Windows[id] = new PlayerWindow(screen.Bounds, screen.WorkingArea, windowMode, id);
                window.Show();
            }

            window.Apply(await Server.Json("now?screen=" + Uri.EscapeDataString(id)));
            if (window.MaxCacheBytes.HasValue) maxCacheBytes = window.MaxCacheBytes.Value;
            anyPerformanceMode |= window.PerformanceMode;
            if (window.RuntimeState == "playing" && window.PreventSleep)
                anyPlayingWithPreventSleep = true;

            if (!string.IsNullOrWhiteSpace(window.CurrentMediaSha))
                protectedShas.Add(window.CurrentMediaSha.ToLowerInvariant());
            foreach (var asset in window.PreloadAssets)
            {
                preloadQueue.Add(asset);
                protectedShas.Add(asset.Sha.ToLowerInvariant());
            }
            foreach (var asset in window.PinnedAssets)
            {
                preloadQueue.Add(asset);
                protectedShas.Add(asset.Sha.ToLowerInvariant());
            }

            pendingStatusEntries.Add((
                id,
                window.RuntimeState,
                window.CurrentMediaSha,
                window.LastError,
                window.ActiveCampaignId,
                window.ActivePlaylistId));
        }

        foreach (var id in Windows.Keys.Except(wanted).ToList())
        {
            Windows[id].Close();
            Windows.Remove(id);
        }

        PowerGuard.Update(anyPlayingWithPreventSleep);
        Server.StartBackgroundPreload(preloadQueue, anyPerformanceMode);

        long effectiveQuota = maxCacheBytes ?? (2L * 1024 * 1024 * 1024);
        var (cacheBytes, cacheCount, evictedCount) = Server.EnforceCacheQuota(effectiveQuota, protectedShas);
        if (evictedCount > 0)
        {
            PlayerEvents.Enqueue("cache_evicted", null, null, $"{evictedCount} média(s) ancien(s) évincé(s) du cache local.");
        }

        var uptimeSeconds = (long)Math.Max(0, (DateTimeOffset.UtcNow - StartedAtUtc).TotalSeconds);
        var runtimeStatuses = pendingStatusEntries.Select(entry => new
        {
            display_id = entry.DisplayId,
            state = entry.State,
            current_media_sha = entry.Sha,
            last_error = entry.Err,
            active_campaign_id = entry.CampaignId,
            active_playlist_id = entry.PlaylistId,
            player_pid = ProcessId,
            uptime_seconds = uptimeSeconds,
            restart_count = RestartCount,
            cache_bytes = cacheBytes,
            cached_assets_count = cacheCount,
        }).ToList();

        try
        {
            await Server.PublishStatus(JsonSerializer.Serialize(runtimeStatuses));
        }
        catch (Exception error)
        {
            PlayerLog.Write("Could not publish signage runtime status: " + error);
        }

        await PlayerEvents.FlushAsync();
    }

    static int RunSupervisor()
    {
        using var supMutex = new Mutex(true, "ForslogPosSignageSupervisor", out var first);
        if (!first)
        {
            PlayerLog.Write("Another signage supervisor instance is already running; exiting.");
            return 0;
        }
        var exePath = Environment.ProcessPath;
        if (string.IsNullOrWhiteSpace(exePath))
        {
            PlayerLog.Write("Supervisor cannot resolve executable path.");
            return 1;
        }

        int restarts = 0;
        int[] backoffs = { 2, 4, 8, 15, 30 };
        while (true)
        {
            var psi = new ProcessStartInfo
            {
                FileName = exePath,
                UseShellExecute = false,
            };
            psi.Environment["POS_SIGNAGE_RESTART_COUNT"] = restarts.ToString();
            using var child = Process.Start(psi);
            if (child is null)
            {
                PlayerLog.Write("Supervisor failed to start SignagePlayer child process.");
                Thread.Sleep(TimeSpan.FromSeconds(5));
                restarts++;
                continue;
            }
            child.WaitForExit();
            if (child.ExitCode == 0)
            {
                PlayerLog.Write("SignagePlayer child exited cleanly (code 0); supervisor stopping.");
                return 0;
            }
            restarts++;
            var delay = backoffs[Math.Min(restarts - 1, backoffs.Length - 1)];
            PlayerLog.Write($"SignagePlayer child exited with code {child.ExitCode}; restarting in {delay}s (restart #{restarts}).");
            Thread.Sleep(TimeSpan.FromSeconds(delay));
        }
    }

    [STAThread]
    static int Main(string[] args)
    {
        if (args.Any(a => a.Equals("--supervisor", StringComparison.OrdinalIgnoreCase)))
        {
            return RunSupervisor();
        }

        System.Windows.Forms.Application.SetHighDpiMode(System.Windows.Forms.HighDpiMode.PerMonitorV2);
        PlayerLog.Write($"Native signage player starting (PID {ProcessId}, restart #{RestartCount}).");
        using var mutex = new Mutex(true, "ForslogPosSignage", out var first);
        if (!first)
        {
            PlayerLog.Write("Another signage player instance is already running; exiting.");
            return 0;
        }

        if (RestartCount > 0)
            PlayerEvents.Enqueue("player_restarted", null, null, $"Lecteur relancé automatiquement (tentative #{RestartCount}).");
        else
            PlayerEvents.Enqueue("player_started", null, null, $"Lecteur démarré (PID {ProcessId}).");

        var app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
        try { EmergencyHotkey = new GlobalHotkey(); }
        catch (Exception error) { PlayerLog.Write("Emergency hotkey unavailable: " + error); }

        SystemEvents.DisplaySettingsChanged += OnDisplaySettingsChanged;

        app.Startup += async (_, _) =>
        {
            while (true)
            {
                try { await Reconcile(); }
                catch (Exception error) { PlayerLog.Write("Reconciliation failed: " + error); }
                try { await ReconcileSignal.WaitAsync(TimeSpan.FromSeconds(5)); }
                catch (ObjectDisposedException) { break; }
            }
        };
        app.Exit += (_, _) =>
        {
            SystemEvents.DisplaySettingsChanged -= OnDisplaySettingsChanged;
            lock (HotplugLock)
            {
                HotplugDebounceCts?.Cancel();
                HotplugDebounceCts?.Dispose();
                HotplugDebounceCts = null;
            }
            PowerGuard.Clear();
            EmergencyHotkey?.Dispose();
            PlayerLog.Write("Native signage player stopped.");
        };
        return app.Run();
    }
}
