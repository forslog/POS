using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Http;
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
        if (sha.Length != 64 || !sha.All(Uri.IsHexDigit)) throw new InvalidDataException("SHA-256 invalide");
        Directory.CreateDirectory(Cache);
        var target = Path.Combine(Cache, sha + (video ? ".mp4" : ".img"));
        if (File.Exists(target)) {
            var info = new FileInfo(target);
            if (info.Length <= maximumBytes) {
                await using var existing = File.OpenRead(target);
                var digest = Convert.ToHexString(await SHA256.HashDataAsync(existing));
                if (digest.Equals(sha, StringComparison.OrdinalIgnoreCase)) return target;
            }
            File.Delete(target);
        }

        using var response = await Http.GetAsync(
            "media/" + sha, HttpCompletionOption.ResponseHeadersRead);
        response.EnsureSuccessStatusCode();
        if (response.Content.Headers.ContentLength is long length && length > maximumBytes)
            throw new InvalidDataException("Média dépasse la limite locale de 200 Mio");

        var temporary = target + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try {
            await using var input = await response.Content.ReadAsStreamAsync();
            await using var output = new FileStream(
                temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None,
                64 * 1024, FileOptions.Asynchronous | FileOptions.SequentialScan);
            using var hasher = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
            var buffer = new byte[64 * 1024];
            long total = 0;
            while (true) {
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
            if (!actual.Equals(sha, StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("Média corrompu : SHA-256 incorrect");
            File.Move(temporary, target, true);
            return target;
        }
        catch {
            if (File.Exists(temporary)) File.Delete(temporary);
            throw;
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

    public static BitmapImage Picture(string path)
    {
        var image = new BitmapImage();
        image.BeginInit(); image.CacheOption = BitmapCacheOption.OnLoad; image.UriSource = new Uri(path); image.EndInit(); image.Freeze();
        return image;
    }
}

sealed class PlayerWindow : Window
{
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int width, int height, uint flags);
    readonly Grid media = new(), banners = new();
    readonly List<(TextBlock Block, string Template)> texts = new();
    readonly DispatcherTimer wait = new();
    JsonElement now;
    string state = "", itemSignature = "";
    int index = -1, generation;
    public System.Drawing.Rectangle ScreenBounds { get; }
    public string RuntimeState { get; private set; } = "idle";
    public string? CurrentMediaSha { get; private set; }
    public string? LastError { get; private set; }

    public PlayerWindow(System.Drawing.Rectangle bounds)
    {
        ScreenBounds = bounds; WindowStyle = WindowStyle.None; ResizeMode = ResizeMode.NoResize;
        ShowActivated = false; ShowInTaskbar = false; Topmost = true; Background = Brushes.Black; Cursor = Cursors.None;
        var root = new Grid(); root.Children.Add(media); root.Children.Add(banners); Content = root;
        SourceInitialized += (_, _) => SetWindowPos(new WindowInteropHelper(this).Handle, IntPtr.Zero, bounds.X, bounds.Y, bounds.Width, bounds.Height, 0x0014);
        KeyDown += (_, e) => { if (e.Key == Key.Escape) Application.Current.Shutdown(); };
        wait.Tick += (_, _) => Next();
        var clock = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
        clock.Tick += (_, _) => UpdateClock(); clock.Start();
        SizeChanged += (_, _) => DrawBanners();
        Closed += (_, _) => { generation++; wait.Stop(); clock.Stop(); media.Children.Clear(); banners.Children.Clear(); };
    }

    public void Apply(JsonElement data)
    {
        var next = data.GetRawText(); if (next == state) return;
        state = next; now = data; DrawBanners();
        var signature = data.ValueKind == JsonValueKind.Object
            ? string.Join("|",
                data.GetProperty("items").GetRawText(),
                data.GetProperty("repeat").GetRawText(),
                data.GetProperty("shuffle").GetRawText(),
                data.GetProperty("fit").GetRawText(),
                data.GetProperty("transition").GetRawText(),
                data.GetProperty("audio_enabled").GetRawText(),
                data.GetProperty("muted").GetRawText())
            : "";
        if (signature == itemSignature) return;
        itemSignature = signature; index = -1; Next();
    }

    void Retry(double seconds) { wait.Interval = TimeSpan.FromSeconds(seconds); wait.Start(); }

    void Reveal(UIElement element)
    {
        media.Children.Add(element);
        if (now.GetProperty("transition").GetString() == "fade")
        {
            element.Opacity = 0;
            element.BeginAnimation(UIElement.OpacityProperty,
                new DoubleAnimation(0, 1, TimeSpan.FromMilliseconds(650)));
        }
    }

    async void Next()
    {
        wait.Stop(); var mine = ++generation;
        if (now.ValueKind != JsonValueKind.Object || now.GetProperty("items").GetArrayLength() == 0) {
            media.Children.Clear();
            RuntimeState = "idle";
            CurrentMediaSha = null;
            LastError = null;
            return;
        }
        var list = now.GetProperty("items"); var count = list.GetArrayLength();
        if (!now.GetProperty("repeat").GetBoolean() && index >= count - 1) {
            RuntimeState = "stopped";
            return;
        }
        index = now.GetProperty("shuffle").GetBoolean() && count > 1 ? (index + 1 + Random.Shared.Next(count - 1)) % count : (index + 1) % count;
        var item = list[index]; var video = item.GetProperty("kind").GetString() == "video";
        var sha = item.GetProperty("sha").GetString()!;
        var fit = now.GetProperty("fit").GetString() switch { "cover" => Stretch.UniformToFill, "stretch" => Stretch.Fill, _ => Stretch.Uniform };
        try {
            var path = await Server.Media(sha, video);
            if (mine != generation || !IsVisible) return;
            media.Children.Clear();
            if (video) {
                var element = new MediaElement { LoadedBehavior = MediaState.Manual, UnloadedBehavior = MediaState.Stop, IsMuted = !now.GetProperty("audio_enabled").GetBoolean() || now.GetProperty("muted").GetBoolean(), Stretch = fit, Source = new Uri(path) };
                element.MediaEnded += (_, _) => { if (mine == generation) Next(); };
                element.MediaFailed += (_, args) => {
                    RuntimeState = "decoder_error";
                    LastError = args.ErrorException?.Message ?? "MediaElement decode failed";
                    if (mine == generation) Retry(3);
                };
                Reveal(element); element.Play();
                RuntimeState = "playing";
                CurrentMediaSha = sha;
                LastError = null;
            } else {
                Reveal(new Image { Source = Server.Picture(path), Stretch = fit });
                RuntimeState = "playing";
                CurrentMediaSha = sha;
                LastError = null;
                Retry(Math.Clamp(item.GetProperty("seconds").GetInt32(), 1, 86400));
            }
        } catch (Exception error) {
            PlayerLog.Write(error.ToString());
            RuntimeState = error is HttpRequestException or FileNotFoundException ? "media_missing" : "decoder_error";
            CurrentMediaSha = sha;
            LastError = error.Message;
            if (mine == generation) Retry(3);
        }
    }

    async void DrawBanners()
    {
        var mine = generation; banners.Children.Clear(); texts.Clear();
        if (now.ValueKind != JsonValueKind.Object) return;
        foreach (var banner in now.GetProperty("banners").EnumerateArray()) {
            string Value(string key) => banner.GetProperty(key).GetString() ?? "";
            var parts = Value("position").Split('_'); var side = parts.Length > 1 ? parts[1] : "";
            var size = Math.Max(ActualHeight, 100) * (Value("size") switch { "small" => 0.03, "large" => 0.08, _ => 0.05 });
            var bg = (Color)ColorConverter.ConvertFromString(Value("background")); bg.A = (byte)(banner.GetProperty("opacity").GetInt32() * 255 / 100);
            var box = new Border { Background = new SolidColorBrush(bg), Padding = new Thickness(size / 2), ClipToBounds = true,
                VerticalAlignment = parts[0] == "top" ? VerticalAlignment.Top : VerticalAlignment.Bottom,
                HorizontalAlignment = side == "left" ? HorizontalAlignment.Left : side == "right" ? HorizontalAlignment.Right : HorizontalAlignment.Stretch };
            banners.Children.Add(box);
            if (banner.GetProperty("logo_sha").ValueKind == JsonValueKind.String) {
                var logo = new Image { Height = size * 2.5, Stretch = Stretch.Uniform }; box.Child = logo;
                try { var path = await Server.Media(Value("logo_sha"), false); if (mine == generation) logo.Source = Server.Picture(path); } catch (Exception ex) { PlayerLog.Write(ex.ToString()); }
                continue;
            }
            var block = new TextBlock { FontSize = size, FontWeight = FontWeights.SemiBold,
                Foreground = new SolidColorBrush((Color)ColorConverter.ConvertFromString(Value("color"))),
                TextAlignment = TextAlignment.Center, TextTrimming = TextTrimming.CharacterEllipsis };
            texts.Add((block, Value("text")));
            if (banner.GetProperty("scroll").GetBoolean() && SystemParameters.ClientAreaAnimation) {
                var canvas = new Canvas { Width = Math.Max(ActualWidth, 100), Height = size * 1.4 };
                var movement = new TranslateTransform(); block.TextTrimming = TextTrimming.None; block.RenderTransform = movement;
                canvas.Children.Add(block); box.Child = canvas;
                movement.BeginAnimation(TranslateTransform.XProperty, new DoubleAnimation(canvas.Width, -canvas.Width, TimeSpan.FromSeconds(20)) { RepeatBehavior = RepeatBehavior.Forever });
            } else box.Child = block;
        }
        UpdateClock();
    }

    void UpdateClock() { foreach (var (block, template) in texts) block.Text = template.Replace("{heure}", DateTime.Now.ToString("HH:mm")).Replace("{date}", DateTime.Now.ToString("dd/MM/yyyy")); }
}

sealed class GlobalHotkey : IDisposable
{
    const int HotkeyId = 0x5053;
    const int WmHotkey = 0x0312;
    const uint ModControl = 0x0002;
    const uint ModShift = 0x0004;
    const uint VkF12 = 0x7B;

    [System.Runtime.InteropServices.DllImport("user32.dll", SetLastError = true)]
    static extern bool RegisterHotKey(IntPtr hwnd, int id, uint modifiers, uint virtualKey);

    [System.Runtime.InteropServices.DllImport("user32.dll", SetLastError = true)]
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
            var error = System.Runtime.InteropServices.Marshal.GetLastWin32Error();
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
            Application.Current.Shutdown();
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
    static GlobalHotkey? EmergencyHotkey;
    static string LastMonitorInventory = "";
    static DateTimeOffset LastMonitorPublish = DateTimeOffset.MinValue;
    static Screen? Find(
        JsonElement selector,
        IReadOnlyDictionary<string, IReadOnlyList<string>> monitorPaths,
        ISet<string> claimedDeviceNames)
    {
        bool Available(Screen screen) => !claimedDeviceNames.Contains(screen.DeviceName);
        if (selector.ValueKind == JsonValueKind.Object) {
            var stablePath = selector.GetProperty("device_path").GetString();
            if (string.IsNullOrWhiteSpace(stablePath)) return null;
            var physical = Screen.AllScreens.FirstOrDefault(screen =>
                Available(screen) &&
                monitorPaths.TryGetValue(screen.DeviceName, out var paths) &&
                paths.Contains(stablePath, StringComparer.OrdinalIgnoreCase));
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
    static async Task Reconcile()
    {
        IReadOnlyDictionary<string, IReadOnlyList<string>> monitorPaths;
        var displayConfigAvailable = true;
        try { monitorPaths = DisplayConfig.GetMonitorPathsByGdiName(); }
        catch (Exception error) {
            displayConfigAvailable = false;
            PlayerLog.Write("DisplayConfig enumeration failed; physical display assignments are held: " + error);
            monitorPaths = new Dictionary<string, IReadOnlyList<string>>(StringComparer.OrdinalIgnoreCase);
        }
        if (!displayConfigAvailable) {
            PlayerLog.Write("Holding current signage windows because monitor enumeration is temporarily unavailable.");
            return;
        }
        if (monitorPaths.Count == 0 && Screen.AllScreens.Length > 0) {
            PlayerLog.Write("Holding current signage windows because DisplayConfig returned no physical monitor paths.");
            return;
        }
        if (displayConfigAvailable) {
            var inventory = new List<object>();
            foreach (var monitor in Screen.AllScreens) {
                if (!monitorPaths.TryGetValue(monitor.DeviceName, out var paths) || paths.Count == 0)
                    continue;
                inventory.Add(new {
                    device_path = paths[0],
                    gdi_name = monitor.DeviceName,
                    label = $"{monitor.DeviceName} — {monitor.Bounds.Width}×{monitor.Bounds.Height}",
                    x = monitor.Bounds.X,
                    y = monitor.Bounds.Y,
                    width = monitor.Bounds.Width,
                    height = monitor.Bounds.Height,
                    primary = monitor.Primary,
                });
            }
            var inventoryJson = System.Text.Json.JsonSerializer.Serialize(inventory);
            if (inventoryJson != LastMonitorInventory ||
                DateTimeOffset.UtcNow - LastMonitorPublish > TimeSpan.FromSeconds(30)) {
                try {
                    await Server.PublishMonitors(inventoryJson);
                    LastMonitorInventory = inventoryJson;
                    LastMonitorPublish = DateTimeOffset.UtcNow;
                    PlayerLog.Write($"Published native monitor inventory ({inventory.Count} screen(s)).");
                }
                catch (Exception error) {
                    PlayerLog.Write("Could not publish native monitor inventory: " + error);
                }
            }
        }
        var wanted = new HashSet<string>();
        var claimedDeviceNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var runtimeStatuses = new List<object>();
        foreach (var display in (await Server.Json("screens")).EnumerateArray()) {
            var id = display.GetProperty("id").GetString()!;
            var screen = Find(display.GetProperty("selector"), monitorPaths, claimedDeviceNames);
            if (screen is null) {
                PlayerLog.Write($"Signage display '{id}' is unavailable or conflicts with another assignment; assignment remains stored.");
                runtimeStatuses.Add(new {
                    display_id = id,
                    state = "display_missing",
                    current_media_sha = (string?)null,
                    last_error = "Monitor non détecté ou déjà affecté",
                });
                continue;
            }
            claimedDeviceNames.Add(screen.DeviceName);
            wanted.Add(id);
            if (Windows.TryGetValue(id, out var window) && window.ScreenBounds != screen.Bounds) { window.Close(); Windows.Remove(id); }
            if (!Windows.TryGetValue(id, out window)) { window = Windows[id] = new PlayerWindow(screen.Bounds); window.Show(); }
            window.Apply(await Server.Json("now?screen=" + Uri.EscapeDataString(id)));
            runtimeStatuses.Add(new {
                display_id = id,
                state = window.RuntimeState,
                current_media_sha = window.CurrentMediaSha,
                last_error = window.LastError,
            });
        }
        foreach (var id in Windows.Keys.Except(wanted).ToList()) { Windows[id].Close(); Windows.Remove(id); }
        try {
            await Server.PublishStatus(System.Text.Json.JsonSerializer.Serialize(runtimeStatuses));
        } catch (Exception error) {
            PlayerLog.Write("Could not publish signage runtime status: " + error);
        }
    }
    [STAThread]
    static void Main()
    {
        System.Windows.Forms.Application.SetHighDpiMode(System.Windows.Forms.HighDpiMode.PerMonitorV2);
        PlayerLog.Write("Native signage player starting.");
        using var mutex = new Mutex(true, "ForslogPosSignage", out var first);
        if (!first) { PlayerLog.Write("Another signage player instance is already running; exiting."); return; }
        var app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
        try { EmergencyHotkey = new GlobalHotkey(); }
        catch (Exception error) { PlayerLog.Write("Emergency hotkey unavailable: " + error); }
        app.Startup += async (_, _) => {
            while (true) {
                try { await Reconcile(); }
                catch (Exception error) { PlayerLog.Write("Reconciliation failed: " + error); }
                await Task.Delay(TimeSpan.FromSeconds(5));
            }
        };
        app.Exit += (_, _) => {
            EmergencyHotkey?.Dispose();
            PlayerLog.Write("Native signage player stopped.");
        };
        app.Run();
    }
}
