using System.Numerics;
using System.Reflection;
using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Animation;
using Microsoft.UI.Xaml.Shapes;
using Windows.Foundation;
using Windows.UI;

namespace ForslogPOS.Desktop;

public enum CompanionMood
{
    Idle,
    Ready,
    Happy,
    Celebrate,
    Thinking,
    Warning,
    Offline,
    Error
}

public sealed partial class MainWindow : Window
{
    private readonly struct CompanionFace
    {
        public readonly Vector3[] LocalVertices;
        public readonly Color BaseColor;
        public readonly bool Emissive;
        public readonly float Alpha;
        public readonly bool DoubleSided;
        public readonly bool IsVisorFeature;

        public CompanionFace(
            Vector3[] vertices,
            Color baseColor,
            bool emissive = false,
            float alpha = 1f,
            bool doubleSided = false,
            bool isVisorFeature = false)
        {
            LocalVertices = vertices;
            BaseColor = baseColor;
            Emissive = emissive;
            Alpha = alpha;
            DoubleSided = doubleSided;
            IsVisorFeature = isVisorFeature;
        }
    }

    private sealed class RenderQuad
    {
        public readonly Point[] ScreenPoints = new Point[4];
        public int VertexCount;
        public float Depth;
        public Color Fill;
        public Color Stroke;
        public float StrokeThickness;
    }

    private sealed class SparkleParticle
    {
        public Vector3 Position;
        public Vector3 Velocity;
        public float Life;
        public float MaxLife;
        public float Size;
        public float Spin;
        public Color Color;
    }

    private readonly List<Polygon> _companionPolygonPool = [];
    private readonly List<RenderQuad> _companionRenderList = [];
    private readonly List<SparkleParticle> _companionSparkles = [];
    private readonly Random _companionRandom = new();
    private readonly Ellipse _companionShadow = new();

    private DispatcherTimer? _companionTimer;
    private bool _companionInitialized;
    private bool _companionMinimized;
    private bool _companionPaused;
    private bool _companionDragging;
    private bool _companionPointerMoved;
    private Point _companionLastPointer;

    private float _companionYaw = -0.28f;
    private float _companionPitch = 0.14f;
    private float _companionYawVelocity;
    private float _companionTime;
    private float _companionActionTimer;
    private float _companionMoodHoldTimer;
    private float _companionBlinkTimer = 2.6f;
    private float _companionBlinkDuration;
    private float _companionBubbleTimer;
    private float _companionLastIdleInteract;

    private CompanionMood _companionMood = CompanionMood.Idle;
    private CompanionMood _companionBaseMood = CompanionMood.Idle;
    private int _companionTipIndex;

    private static readonly string[] CompanionIdleTips =
    [
        "Astuce : appuyez sur / pour scanner rapidement.",
        "Astuce : F2 valide immédiatement la vente en cours.",
        "Astuce : faites-moi pivoter en glissant la souris !",
        "Astuce : cliquez-moi dessus pour me dire bonjour.",
        "Astuce : Échap efface la recherche catalogue."
    ];

    private void InitializeCompanion3D()
    {
        if (_companionInitialized)
        {
            return;
        }

        _companionInitialized = true;
        Closed += MainWindow_Closed;

        var version = GetDisplayVersion();
        if (AuthVersionText is not null)
        {
            AuthVersionText.Text = $"Version {version}";
        }
        if (SidebarVersionText is not null)
        {
            SidebarVersionText.Text = $"FORSLOG POS · {version}";
        }

        _companionShadow.Fill = new SolidColorBrush(Color.FromArgb(72, 15, 23, 42));
        _companionShadow.IsHitTestVisible = false;
        CompanionCanvas.Children.Add(_companionShadow);

        // Pre-allocate a reusable polygon pool so frames stay allocation-light.
        for (var i = 0; i < 180; i++)
        {
            var polygon = new Polygon
            {
                Visibility = Visibility.Collapsed,
                IsHitTestVisible = false,
                StrokeLineJoin = PenLineJoin.Round
            };
            _companionPolygonPool.Add(polygon);
            CompanionCanvas.Children.Add(polygon);
        }

        _companionTimer = new DispatcherTimer
        {
            Interval = TimeSpan.FromMilliseconds(33)
        };
        _companionTimer.Tick += CompanionTimer_Tick;
        _companionTimer.Start();

        RenderCompanionFrame();
        UpdateCompanionMoodBadge();
        ShowCompanionMessage("Bonjour ! Prêt pour votre service.", CompanionMood.Ready, 5f);
    }

    private void MainWindow_Closed(object sender, WindowEventArgs args)
    {
        _companionTimer?.Stop();
    }

    private static string GetDisplayVersion()
    {
        var assembly = Assembly.GetExecutingAssembly();
        var info = assembly
            .GetCustomAttribute<AssemblyInformationalVersionAttribute>()?
            .InformationalVersion;
        if (!string.IsNullOrWhiteSpace(info))
        {
            var plusIdx = info.IndexOf('+');
            var clean = plusIdx > 0 ? info[..plusIdx] : info;
            return clean.StartsWith('v') ? clean : $"v{clean}";
        }

        var ver = assembly.GetName().Version;
        return ver is not null ? $"v{ver.Major}.{ver.Minor}.{ver.Build}" : "v1.0.0";
    }

    public void SetCompanionMood(CompanionMood mood, float holdSeconds = 0f)
    {
        if (holdSeconds > 0f)
        {
            _companionMood = mood;
            _companionMoodHoldTimer = holdSeconds;
        }
        else
        {
            _companionBaseMood = mood;
            if (_companionMoodHoldTimer <= 0f)
            {
                _companionMood = mood;
            }
        }

        if (mood == CompanionMood.Celebrate)
        {
            _companionActionTimer = 1.9f;
            SpawnCompanionSparkles(22);
        }
        else if (mood == CompanionMood.Happy)
        {
            _companionActionTimer = 1.2f;
            SpawnCompanionSparkles(10);
        }
        else if (mood == CompanionMood.Error)
        {
            _companionActionTimer = 0.8f;
        }

        UpdateCompanionMoodBadge();
    }

    public void ShowCompanionMessage(string message, CompanionMood mood, float seconds = 4.5f)
    {
        if (!_companionInitialized || string.IsNullOrWhiteSpace(message))
        {
            return;
        }

        CompanionMessageText.Text = message;
        CompanionBubbleBorder.Visibility = Visibility.Visible;
        _companionBubbleTimer = Math.Max(seconds, 1.5f);
        SetCompanionMood(mood, mood is CompanionMood.Idle or CompanionMood.Ready or CompanionMood.Offline ? 0f : seconds);

        AnimateFadeSlideIn(CompanionBubbleBorder, 10d, 220);
    }

    public void TriggerCompanionCelebration(string message)
    {
        ShowCompanionMessage(message, CompanionMood.Celebrate, 5.2f);
    }

    private void UpdateCompanionMoodBadge()
    {
        var (label, color) = _companionMood switch
        {
            CompanionMood.Ready => ("Prêt", Color.FromArgb(255, 16, 185, 129)),
            CompanionMood.Happy => ("Content", Color.FromArgb(255, 0, 169, 232)),
            CompanionMood.Celebrate => ("Bravo !", Color.FromArgb(255, 245, 158, 11)),
            CompanionMood.Thinking => ("Traitement…", Color.FromArgb(255, 139, 92, 246)),
            CompanionMood.Warning => ("Attention", Color.FromArgb(255, 245, 158, 11)),
            CompanionMood.Offline => ("Hors ligne", Color.FromArgb(255, 148, 163, 184)),
            CompanionMood.Error => ("Erreur", Color.FromArgb(255, 239, 68, 68)),
            _ => ("Actif", Color.FromArgb(255, 0, 169, 232))
        };

        CompanionMoodLabel.Text = label;
        CompanionMoodIndicator.Fill = new SolidColorBrush(color);
    }

    private void ToggleCompanion_Click(object sender, RoutedEventArgs e)
    {
        _companionMinimized = !_companionMinimized;
        CompanionCard.Visibility = _companionMinimized ? Visibility.Collapsed : Visibility.Visible;
        CompanionMiniButton.Visibility = _companionMinimized ? Visibility.Visible : Visibility.Collapsed;

        if (_companionMinimized)
        {
            _companionTimer?.Stop();
        }
        else
        {
            if (!_companionPaused)
            {
                _companionTimer?.Start();
            }
            AnimateFadeSlideIn(CompanionCard, 18d, 260);
            RenderCompanionFrame();
        }
    }

    private void PauseCompanion_Click(object sender, RoutedEventArgs e)
    {
        _companionPaused = !_companionPaused;
        CompanionPauseButton.Content = _companionPaused ? "Reprendre" : "Pause";
        if (_companionPaused)
        {
            _companionTimer?.Stop();
        }
        else if (!_companionMinimized)
        {
            _companionTimer?.Start();
        }
    }

    private void CompanionTip_Click(object sender, RoutedEventArgs e)
    {
        var tip = CompanionIdleTips[_companionTipIndex % CompanionIdleTips.Length];
        _companionTipIndex++;
        ShowCompanionMessage(tip, CompanionMood.Happy, 5.5f);
    }

    private void CompanionCanvas_PointerPressed(object sender, PointerRoutedEventArgs e)
    {
        var point = e.GetCurrentPoint(CompanionCanvas).Position;
        _companionDragging = true;
        _companionPointerMoved = false;
        _companionLastPointer = point;
        _companionYawVelocity = 0f;
        _companionLastIdleInteract = _companionTime;
        CompanionCanvas.CapturePointer(e.Pointer);
    }

    private void CompanionCanvas_PointerMoved(object sender, PointerRoutedEventArgs e)
    {
        if (!_companionDragging)
        {
            return;
        }

        var point = e.GetCurrentPoint(CompanionCanvas).Position;
        var dx = (float)(point.X - _companionLastPointer.X);
        var dy = (float)(point.Y - _companionLastPointer.Y);
        if (MathF.Abs(dx) + MathF.Abs(dy) > 2f)
        {
            _companionPointerMoved = true;
        }

        _companionYaw += dx * 0.018f;
        _companionPitch = Math.Clamp(_companionPitch + dy * 0.012f, -0.45f, 0.55f);
        _companionYawVelocity = dx * 0.008f;
        _companionLastPointer = point;
        _companionLastIdleInteract = _companionTime;
        RenderCompanionFrame();
    }

    private void CompanionCanvas_PointerReleased(object sender, PointerRoutedEventArgs e)
    {
        if (!_companionDragging)
        {
            return;
        }

        _companionDragging = false;
        CompanionCanvas.ReleasePointerCapture(e.Pointer);

        if (!_companionPointerMoved)
        {
            var tip = CompanionIdleTips[_companionTipIndex % CompanionIdleTips.Length];
            _companionTipIndex++;
            ShowCompanionMessage(tip, CompanionMood.Happy, 4.5f);
            _companionYawVelocity = 0.08f;
        }
    }

    private void CompanionTimer_Tick(object? sender, object e)
    {
        const float dt = 0.033f;
        _companionTime += dt;

        if (_companionMoodHoldTimer > 0f)
        {
            _companionMoodHoldTimer -= dt;
            if (_companionMoodHoldTimer <= 0f)
            {
                _companionMood = _companionBaseMood;
                UpdateCompanionMoodBadge();
            }
        }

        if (_companionActionTimer > 0f)
        {
            _companionActionTimer = MathF.Max(0f, _companionActionTimer - dt);
        }

        if (_companionBubbleTimer > 0f)
        {
            _companionBubbleTimer -= dt;
            if (_companionBubbleTimer <= 0f)
            {
                CompanionBubbleBorder.Visibility = Visibility.Collapsed;
            }
        }

        // Natural blinking cadence.
        _companionBlinkTimer -= dt;
        if (_companionBlinkTimer <= 0f)
        {
            _companionBlinkDuration = 0.14f;
            _companionBlinkTimer = 2.4f + (float)_companionRandom.NextDouble() * 3.0f;
        }
        else if (_companionBlinkDuration > 0f)
        {
            _companionBlinkDuration = MathF.Max(0f, _companionBlinkDuration - dt);
        }

        // Orbit inertia + subtle return toward front three-quarter view when idle.
        if (!_companionDragging)
        {
            if (MathF.Abs(_companionYawVelocity) > 0.001f)
            {
                _companionYaw += _companionYawVelocity;
                _companionYawVelocity *= 0.92f;
            }
            else if (_companionTime - _companionLastIdleInteract > 3.5f)
            {
                var targetYaw = -0.26f + MathF.Sin(_companionTime * 0.65f) * 0.28f;
                var targetPitch = 0.12f + MathF.Sin(_companionTime * 0.48f) * 0.06f;
                _companionYaw += (targetYaw - _companionYaw) * 0.04f;
                _companionPitch += (targetPitch - _companionPitch) * 0.04f;
            }
        }

        UpdateCompanionSparkles(dt);
        RenderCompanionFrame();
    }

    private void SpawnCompanionSparkles(int count)
    {
        var palette = new[]
        {
            Color.FromArgb(255, 251, 191, 36), // gold
            Color.FromArgb(255, 0, 194, 255),  // FORSLOG cyan
            Color.FromArgb(255, 16, 185, 129), // emerald
            Color.FromArgb(255, 167, 139, 250) // violet
        };

        for (var i = 0; i < count && _companionSparkles.Count < 48; i++)
        {
            var angle = (float)(_companionRandom.NextDouble() * Math.PI * 2);
            var speed = 0.9f + (float)_companionRandom.NextDouble() * 1.3f;
            _companionSparkles.Add(new SparkleParticle
            {
                Position = new Vector3(
                    MathF.Cos(angle) * 0.25f,
                    0.95f + (float)_companionRandom.NextDouble() * 0.2f,
                    MathF.Sin(angle) * 0.25f),
                Velocity = new Vector3(
                    MathF.Cos(angle) * speed,
                    1.4f + (float)_companionRandom.NextDouble() * 1.4f,
                    MathF.Sin(angle) * speed),
                Life = 0f,
                MaxLife = 0.9f + (float)_companionRandom.NextDouble() * 0.7f,
                Size = 0.065f + (float)_companionRandom.NextDouble() * 0.045f,
                Spin = (float)(_companionRandom.NextDouble() * 6f),
                Color = palette[i % palette.Length]
            });
        }
    }

    private void UpdateCompanionSparkles(float dt)
    {
        for (var i = _companionSparkles.Count - 1; i >= 0; i--)
        {
            var p = _companionSparkles[i];
            p.Life += dt;
            if (p.Life >= p.MaxLife)
            {
                _companionSparkles.RemoveAt(i);
                continue;
            }

            p.Velocity.Y -= 2.8f * dt;
            p.Position += p.Velocity * dt;
            p.Spin += 8.0f * dt;
        }
    }

    private Color GetMoodAccentColor()
    {
        return _companionMood switch
        {
            CompanionMood.Ready => Color.FromArgb(255, 16, 217, 152),
            CompanionMood.Happy => Color.FromArgb(255, 0, 208, 255),
            CompanionMood.Celebrate => Color.FromArgb(255, 251, 191, 36),
            CompanionMood.Thinking => Color.FromArgb(255, 167, 139, 250),
            CompanionMood.Warning => Color.FromArgb(255, 251, 191, 36),
            CompanionMood.Offline => Color.FromArgb(255, 148, 163, 184),
            CompanionMood.Error => Color.FromArgb(255, 248, 113, 113),
            _ => Color.FromArgb(255, 0, 185, 242)
        };
    }

    private void RenderCompanionFrame()
    {
        var width = CompanionCanvas.ActualWidth > 10 ? CompanionCanvas.ActualWidth : CompanionCanvas.Width;
        var height = CompanionCanvas.ActualHeight > 10 ? CompanionCanvas.ActualHeight : CompanionCanvas.Height;
        if (width < 10 || height < 10)
        {
            width = 164;
            height = 164;
        }

        var cx = (float)(width * 0.5);
        var cy = (float)(height * 0.54);
        var fov = (float)(Math.Min(width, height) * 2.05);
        const float cameraDist = 5.2f;

        var accent = GetMoodAccentColor();
        var isOffline = _companionMood == CompanionMood.Offline;
        var isCelebrate = _companionMood == CompanionMood.Celebrate && _companionActionTimer > 0f;
        var isHappy = _companionMood == CompanionMood.Happy && _companionActionTimer > 0f;
        var isError = _companionMood == CompanionMood.Error && _companionActionTimer > 0f;
        var isThinking = _companionMood == CompanionMood.Thinking;

        var bobSpeed = isOffline ? 1.1f : isCelebrate ? 7.5f : 2.2f;
        var bobAmp = isOffline ? 0.03f : isCelebrate ? 0.16f : 0.065f;
        var bobY = MathF.Sin(_companionTime * bobSpeed) * bobAmp;
        var jumpY = isCelebrate ? MathF.Abs(MathF.Sin(_companionActionTimer * 6.5f)) * 0.22f : 0f;
        var bodyShakeX = isError ? MathF.Sin(_companionTime * 42f) * 0.09f : 0f;
        var extraSpin = isCelebrate ? MathF.Sin(_companionActionTimer * 3.3f) * 0.7f : 0f;
        var bodyRoll = isHappy
            ? MathF.Sin(_companionTime * 5.0f) * 0.08f
            : isThinking
                ? 0.06f
                : MathF.Sin(_companionTime * 1.3f) * 0.025f;

        // Ground shadow scales subtly with hover height.
        var shadowScale = Math.Clamp(1.0f - (bobY + jumpY) * 0.55f, 0.65f, 1.15f);
        var shadowW = width * 0.44 * shadowScale;
        var shadowH = height * 0.11 * shadowScale;
        _companionShadow.Width = shadowW;
        _companionShadow.Height = shadowH;
        Canvas.SetLeft(_companionShadow, cx - shadowW * 0.5);
        Canvas.SetTop(_companionShadow, height * 0.84 - shadowH * 0.5);
        Canvas.SetZIndex(_companionShadow, 0);

        var rootTransform =
            Matrix4x4.CreateRotationZ(bodyRoll) *
            Matrix4x4.CreateRotationX(_companionPitch) *
            Matrix4x4.CreateRotationY(_companionYaw + extraSpin);

        var faces = new List<CompanionFace>(128);

        // Colors inspired by the FORSLOG S-logo (silver, azure blue, deep indigo).
        var bodyBlue = Color.FromArgb(255, 0, 169, 232);
        var bodyIndigo = Color.FromArgb(255, 52, 52, 135);
        var headSilver = Color.FromArgb(255, 226, 232, 240);
        var earBlue = Color.FromArgb(255, 30, 111, 216);
        var visorDark = Color.FromArgb(255, 17, 24, 39);
        var limbSilver = Color.FromArgb(255, 180, 192, 208);

        var bodyOffset = new Vector3(bodyShakeX, bobY + jumpY, 0f);

        // Pedestal disc floating beneath feet.
        AddDiscPrism(
            faces,
            center: new Vector3(0f, -1.08f, 0f),
            radius: 0.82f,
            height: 0.08f,
            segments: 12,
            topColor: bodyIndigo,
            sideColor: Color.FromArgb(255, 30, 41, 59),
            accentRingColor: accent,
            spinY: _companionTime * 0.45f);

        // Two hover thruster feet.
        AddBox(faces, new Vector3(-0.22f, -0.74f, 0f) + bodyOffset, new Vector3(0.24f, 0.16f, 0.34f), bodyIndigo, Matrix4x4.Identity);
        AddBox(faces, new Vector3(0.22f, -0.74f, 0f) + bodyOffset, new Vector3(0.24f, 0.16f, 0.34f), bodyIndigo, Matrix4x4.Identity);

        // Torso + chest badge + collar.
        AddBox(faces, new Vector3(0f, -0.34f, 0f) + bodyOffset, new Vector3(0.76f, 0.62f, 0.50f), bodyBlue, Matrix4x4.Identity);
        AddBox(faces, new Vector3(0f, -0.02f, 0f) + bodyOffset, new Vector3(0.56f, 0.10f, 0.42f), limbSilver, Matrix4x4.Identity);
        AddBox(faces, new Vector3(0f, -0.34f, 0.27f) + bodyOffset, new Vector3(0.32f, 0.26f, 0.04f), bodyIndigo, Matrix4x4.Identity);
        AddFrontQuad(faces, new Vector3(0f, -0.34f, 0.30f) + bodyOffset, 0.16f, 0.12f, accent, emissive: true);

        // Articulated arms.
        var leftSwing = isCelebrate
            ? 2.45f + MathF.Sin(_companionTime * 14f) * 0.35f
            : isOffline
                ? 0.08f
                : MathF.Sin(_companionTime * 2.2f) * 0.22f;
        var rightSwing = isCelebrate
            ? -2.45f - MathF.Sin(_companionTime * 14f) * 0.35f
            : isHappy
                ? -2.35f + MathF.Sin(_companionTime * 16f) * 0.45f
                : isThinking
                    ? -1.45f
                    : isOffline
                        ? -0.08f
                        : -MathF.Sin(_companionTime * 2.2f) * 0.22f;

        AddArm(faces, new Vector3(-0.48f, -0.14f, 0f) + bodyOffset, leftSwing, limbSilver, bodyIndigo, isLeft: true);
        AddArm(faces, new Vector3(0.48f, -0.14f, 0f) + bodyOffset, rightSwing, limbSilver, bodyIndigo, isLeft: false);

        // Head with slight expressive nod/shake.
        var headYaw = isError ? MathF.Sin(_companionTime * 36f) * 0.25f : 0f;
        var headPitch = isThinking ? -0.12f : MathF.Sin(_companionTime * 1.8f) * 0.04f;
        var headCenter = new Vector3(0f, 0.42f, 0f) + bodyOffset;
        var headLocal =
            Matrix4x4.CreateRotationX(headPitch) *
            Matrix4x4.CreateRotationY(headYaw);

        AddBox(faces, headCenter, new Vector3(0.98f, 0.72f, 0.68f), headSilver, headLocal);

        // Ear / headset pods.
        AddTransformedBox(faces, headCenter, new Vector3(-0.54f, 0f, 0f), new Vector3(0.14f, 0.32f, 0.32f), earBlue, headLocal);
        AddTransformedBox(faces, headCenter, new Vector3(0.54f, 0f, 0f), new Vector3(0.14f, 0.32f, 0.32f), earBlue, headLocal);
        AddTransformedFrontQuad(faces, headCenter, new Vector3(-0.55f, 0f, 0.17f), 0.10f, 0.14f, accent, headLocal, emissive: true);
        AddTransformedFrontQuad(faces, headCenter, new Vector3(0.55f, 0f, 0.17f), 0.10f, 0.14f, accent, headLocal, emissive: true);

        // Dark glass visor face.
        AddTransformedFrontQuad(faces, headCenter, new Vector3(0f, 0.01f, 0.355f), 0.78f, 0.46f, visorDark, headLocal, emissive: false, isVisor: true);

        // Animated eyes & mouth on the visor.
        var blinking = _companionBlinkDuration > 0f;
        var eyeHeight = blinking
            ? 0.025f
            : isCelebrate || isHappy
                ? 0.07f
                : isOffline
                    ? 0.045f
                    : 0.13f;
        var eyeWidth = isCelebrate || isHappy ? 0.14f : 0.105f;
        var eyeY = isCelebrate || isHappy ? 0.07f : 0.06f;

        if (isError)
        {
            // Expressive alert eyes.
            AddTransformedFrontQuad(faces, headCenter, new Vector3(-0.18f, 0.06f, 0.375f), 0.12f, 0.08f, accent, headLocal, emissive: true, isVisor: true);
            AddTransformedFrontQuad(faces, headCenter, new Vector3(0.18f, 0.06f, 0.375f), 0.12f, 0.08f, accent, headLocal, emissive: true, isVisor: true);
            AddTransformedFrontQuad(faces, headCenter, new Vector3(0f, -0.10f, 0.375f), 0.22f, 0.04f, accent, headLocal, emissive: true, isVisor: true);
        }
        else if (isCelebrate || isHappy)
        {
            // Smiling chevron/bright eyes + cheerful grin.
            AddTransformedFrontQuad(faces, headCenter, new Vector3(-0.19f, eyeY, 0.375f), eyeWidth, eyeHeight, accent, headLocal, emissive: true, isVisor: true);
            AddTransformedFrontQuad(faces, headCenter, new Vector3(0.19f, eyeY, 0.375f), eyeWidth, eyeHeight, accent, headLocal, emissive: true, isVisor: true);
            AddTransformedFrontQuad(faces, headCenter, new Vector3(0f, -0.10f, 0.375f), 0.28f, 0.065f, accent, headLocal, emissive: true, isVisor: true);
            // Cheek glow.
            var cheek = Color.FromArgb(255, 244, 114, 182);
            AddTransformedFrontQuad(faces, headCenter, new Vector3(-0.27f, -0.04f, 0.372f), 0.07f, 0.04f, cheek, headLocal, emissive: true, isVisor: true);
            AddTransformedFrontQuad(faces, headCenter, new Vector3(0.27f, -0.04f, 0.372f), 0.07f, 0.04f, cheek, headLocal, emissive: true, isVisor: true);
        }
        else
        {
            var rightEyeH = isThinking ? 0.07f : eyeHeight;
            AddTransformedFrontQuad(faces, headCenter, new Vector3(-0.19f, eyeY, 0.375f), eyeWidth, eyeHeight, accent, headLocal, emissive: true, isVisor: true);
            AddTransformedFrontQuad(faces, headCenter, new Vector3(0.19f, eyeY, 0.375f), eyeWidth, rightEyeH, accent, headLocal, emissive: true, isVisor: true);
            var mouthW = isThinking ? 0.10f : isOffline ? 0.14f : 0.20f;
            AddTransformedFrontQuad(faces, headCenter, new Vector3(0f, -0.10f, 0.375f), mouthW, 0.036f, accent, headLocal, emissive: true, isVisor: true);
        }

        // Antenna stem + spinning glowing octahedron beacon.
        AddTransformedBox(faces, headCenter, new Vector3(0f, 0.44f, 0f), new Vector3(0.06f, 0.20f, 0.06f), limbSilver, headLocal);
        var beaconCenter = headCenter + Vector3.Transform(new Vector3(0f, 0.62f, 0f), headLocal);
        var pulse = 1.0f + MathF.Sin(_companionTime * 5.0f) * 0.12f;
        AddOctahedron(faces, beaconCenter, 0.12f * pulse, accent, _companionTime * 2.2f);

        // Project and shade all visible faces.
        _companionRenderList.Clear();
        var lightDir = Vector3.Normalize(new Vector3(0.45f, 0.72f, 0.65f));
        var fillDir = Vector3.Normalize(new Vector3(-0.6f, 0.2f, 0.4f));

        foreach (var face in faces)
        {
            var count = face.LocalVertices.Length;
            var transformed = new Vector3[count];
            var avgZ = 0f;
            for (var i = 0; i < count; i++)
            {
                var p = Vector3.Transform(face.LocalVertices[i], rootTransform);
                transformed[i] = p;
                avgZ += p.Z;
            }
            avgZ /= count;

            var e1 = transformed[1] - transformed[0];
            var e2 = transformed[2] - transformed[0];
            var normal = Vector3.Cross(e1, e2);
            if (!face.DoubleSided && normal.Z <= 0.0001f)
            {
                continue;
            }

            if (normal.LengthSquared() < 1e-8f)
            {
                continue;
            }
            normal = Vector3.Normalize(normal);
            if (face.DoubleSided && normal.Z < 0f)
            {
                normal = -normal;
            }

            var quad = new RenderQuad { VertexCount = count, Depth = avgZ };
            var invalid = false;
            for (var i = 0; i < count; i++)
            {
                var zCam = cameraDist - transformed[i].Z;
                if (zCam <= 0.4f)
                {
                    invalid = true;
                    break;
                }
                var scale = fov / zCam;
                quad.ScreenPoints[i] = new Point(
                    cx + transformed[i].X * scale,
                    cy - (transformed[i].Y - 0.05f) * scale);
            }
            if (invalid)
            {
                continue;
            }

            if (face.Emissive)
            {
                quad.Fill = Color.FromArgb((byte)(face.Alpha * 255), face.BaseColor.R, face.BaseColor.G, face.BaseColor.B);
                quad.Stroke = quad.Fill;
                quad.StrokeThickness = 0.4f;
            }
            else
            {
                var key = MathF.Max(0f, Vector3.Dot(normal, lightDir));
                var fill = MathF.Max(0f, Vector3.Dot(normal, fillDir));
                var spec = MathF.Pow(MathF.Max(0f, normal.Z), 14f) * (face.IsVisorFeature ? 0.35f : 0.14f);
                var intensity = Math.Clamp(0.42f + key * 0.56f + fill * 0.16f + spec, 0.25f, 1.25f);
                quad.Fill = ScaleColor(face.BaseColor, intensity, face.Alpha);
                quad.Stroke = ScaleColor(face.BaseColor, Math.Max(0.2f, intensity * 0.80f), face.Alpha);
                quad.StrokeThickness = 0.5f;
            }

            _companionRenderList.Add(quad);
        }

        // Add 3D confetti / sparkle diamonds.
        foreach (var s in _companionSparkles)
        {
            var fade = Math.Clamp(1f - s.Life / s.MaxLife, 0f, 1f);
            var pos = Vector3.Transform(s.Position, rootTransform);
            var zCam = cameraDist - pos.Z;
            if (zCam <= 0.5f)
            {
                continue;
            }
            var scale = fov / zCam;
            var sx = cx + pos.X * scale;
            var sy = cy - (pos.Y - 0.05f) * scale;
            var r = s.Size * scale;
            var c = MathF.Cos(s.Spin);
            var sn = MathF.Sin(s.Spin);
            var quad = new RenderQuad
            {
                VertexCount = 4,
                Depth = pos.Z + 0.5f,
                Fill = Color.FromArgb((byte)(fade * 255), s.Color.R, s.Color.G, s.Color.B),
                Stroke = Colors.White,
                StrokeThickness = 0.2f
            };
            quad.ScreenPoints[0] = new Point(sx + c * r, sy + sn * r);
            quad.ScreenPoints[1] = new Point(sx - sn * r * 0.65f, sy + c * r * 0.65f);
            quad.ScreenPoints[2] = new Point(sx - c * r, sy - sn * r);
            quad.ScreenPoints[3] = new Point(sx + sn * r * 0.65f, sy - c * r * 0.65f);
            _companionRenderList.Add(quad);
        }

        _companionRenderList.Sort((a, b) => a.Depth.CompareTo(b.Depth));

        var drawCount = Math.Min(_companionRenderList.Count, _companionPolygonPool.Count);
        for (var i = 0; i < drawCount; i++)
        {
            var data = _companionRenderList[i];
            var poly = _companionPolygonPool[i];
            poly.Points.Clear();
            for (var v = 0; v < data.VertexCount; v++)
            {
                poly.Points.Add(data.ScreenPoints[v]);
            }
            poly.Fill = new SolidColorBrush(data.Fill);
            poly.Stroke = new SolidColorBrush(data.Stroke);
            poly.StrokeThickness = data.StrokeThickness;
            poly.Visibility = Visibility.Visible;
            Canvas.SetZIndex(poly, i + 1);
        }

        for (var i = drawCount; i < _companionPolygonPool.Count; i++)
        {
            _companionPolygonPool[i].Visibility = Visibility.Collapsed;
        }
    }

    private static Color ScaleColor(Color c, float factor, float alpha)
    {
        return Color.FromArgb(
            (byte)Math.Clamp(alpha * 255f, 0f, 255f),
            (byte)Math.Clamp(c.R * factor, 0f, 255f),
            (byte)Math.Clamp(c.G * factor, 0f, 255f),
            (byte)Math.Clamp(c.B * factor, 0f, 255f));
    }

    private static void AddArm(
        List<CompanionFace> faces,
        Vector3 shoulderPos,
        float swingAngleX,
        Color armColor,
        Color handColor,
        bool isLeft)
    {
        var roll = isLeft ? 0.16f : -0.16f;
        var armRotation = Matrix4x4.CreateRotationZ(roll) * Matrix4x4.CreateRotationX(swingAngleX);
        AddTransformedBox(faces, shoulderPos, new Vector3(0f, -0.22f, 0f), new Vector3(0.16f, 0.40f, 0.16f), armColor, armRotation);
        AddTransformedBox(faces, shoulderPos, new Vector3(0f, -0.45f, 0f), new Vector3(0.18f, 0.14f, 0.18f), handColor, armRotation);
    }

    private static void AddBox(
        List<CompanionFace> faces,
        Vector3 center,
        Vector3 size,
        Color color,
        Matrix4x4 localRot)
    {
        AddTransformedBox(faces, center, Vector3.Zero, size, color, localRot);
    }

    private static void AddTransformedBox(
        List<CompanionFace> faces,
        Vector3 pivot,
        Vector3 localOffset,
        Vector3 size,
        Color color,
        Matrix4x4 localRot)
    {
        var hx = size.X * 0.5f;
        var hy = size.Y * 0.5f;
        var hz = size.Z * 0.5f;

        Vector3 T(float x, float y, float z) =>
            pivot + Vector3.Transform(localOffset + new Vector3(x, y, z), localRot);

        var p000 = T(-hx, -hy, -hz);
        var p100 = T(hx, -hy, -hz);
        var p110 = T(hx, hy, -hz);
        var p010 = T(-hx, hy, -hz);
        var p001 = T(-hx, -hy, hz);
        var p101 = T(hx, -hy, hz);
        var p111 = T(hx, hy, hz);
        var p011 = T(-hx, hy, hz);

        // Counter-clockwise winding viewed from outside.
        faces.Add(new CompanionFace([p001, p101, p111, p011], color)); // Front (+Z)
        faces.Add(new CompanionFace([p100, p000, p010, p110], color)); // Back (-Z)
        faces.Add(new CompanionFace([p101, p100, p110, p111], color)); // Right (+X)
        faces.Add(new CompanionFace([p000, p001, p011, p010], color)); // Left (-X)
        faces.Add(new CompanionFace([p011, p111, p110, p010], color)); // Top (+Y)
        faces.Add(new CompanionFace([p000, p100, p101, p001], color)); // Bottom (-Y)
    }

    private static void AddFrontQuad(
        List<CompanionFace> faces,
        Vector3 center,
        float w,
        float h,
        Color color,
        bool emissive)
    {
        AddTransformedFrontQuad(faces, center, Vector3.Zero, w, h, color, Matrix4x4.Identity, emissive);
    }

    private static void AddTransformedFrontQuad(
        List<CompanionFace> faces,
        Vector3 pivot,
        Vector3 localOffset,
        float w,
        float h,
        Color color,
        Matrix4x4 localRot,
        bool emissive,
        bool isVisor = false)
    {
        var hw = w * 0.5f;
        var hh = h * 0.5f;
        Vector3 T(float x, float y) =>
            pivot + Vector3.Transform(localOffset + new Vector3(x, y, 0f), localRot);

        faces.Add(new CompanionFace(
            [T(-hw, -hh), T(hw, -hh), T(hw, hh), T(-hw, hh)],
            color,
            emissive: emissive,
            isVisorFeature: isVisor));
    }

    private static void AddDiscPrism(
        List<CompanionFace> faces,
        Vector3 center,
        float radius,
        float height,
        int segments,
        Color topColor,
        Color sideColor,
        Color accentRingColor,
        float spinY)
    {
        var topY = center.Y + height * 0.5f;
        var botY = center.Y - height * 0.5f;
        for (var i = 0; i < segments; i++)
        {
            var a0 = spinY + i * MathF.Tau / segments;
            var a1 = spinY + (i + 1) * MathF.Tau / segments;
            var x0 = center.X + MathF.Cos(a0) * radius;
            var z0 = center.Z + MathF.Sin(a0) * radius;
            var x1 = center.X + MathF.Cos(a1) * radius;
            var z1 = center.Z + MathF.Sin(a1) * radius;

            var sideShade = i % 3 == 0 ? accentRingColor : sideColor;
            faces.Add(new CompanionFace(
                [
                    new Vector3(x1, botY, z1),
                    new Vector3(x0, botY, z0),
                    new Vector3(x0, topY, z0),
                    new Vector3(x1, topY, z1)
                ],
                sideShade,
                emissive: i % 3 == 0));

            faces.Add(new CompanionFace(
                [
                    new Vector3(center.X, topY, center.Z),
                    new Vector3(x1, topY, z1),
                    new Vector3(x0, topY, z0)
                ],
                topColor));
        }
    }

    private static void AddOctahedron(
        List<CompanionFace> faces,
        Vector3 center,
        float radius,
        Color color,
        float spinY)
    {
        var rot = Matrix4x4.CreateRotationY(spinY);
        Vector3 P(float x, float y, float z) => center + Vector3.Transform(new Vector3(x, y, z) * radius, rot);

        var top = P(0f, 1.25f, 0f);
        var bot = P(0f, -1.1f, 0f);
        var f = P(0f, 0f, 1f);
        var r = P(1f, 0f, 0f);
        var b = P(0f, 0f, -1f);
        var l = P(-1f, 0f, 0f);

        faces.Add(new CompanionFace([f, r, top], color, emissive: true));
        faces.Add(new CompanionFace([r, b, top], color, emissive: true));
        faces.Add(new CompanionFace([b, l, top], color, emissive: true));
        faces.Add(new CompanionFace([l, f, top], color, emissive: true));
        faces.Add(new CompanionFace([r, f, bot], color, emissive: true));
        faces.Add(new CompanionFace([b, r, bot], color, emissive: true));
        faces.Add(new CompanionFace([l, b, bot], color, emissive: true));
        faces.Add(new CompanionFace([f, l, bot], color, emissive: true));
    }

    private static void AnimateFadeSlideIn(UIElement element, double offsetY = 16d, int durationMs = 260)
    {
        var transform = element.RenderTransform as TranslateTransform;
        if (transform is null)
        {
            transform = new TranslateTransform();
            element.RenderTransform = transform;
        }

        transform.Y = offsetY;
        element.Opacity = 0.0;

        var ease = new CubicEase { EasingMode = EasingMode.EaseOut };

        var fadeAnim = new DoubleAnimation
        {
            From = 0.0,
            To = 1.0,
            Duration = new Duration(TimeSpan.FromMilliseconds(durationMs)),
            EasingFunction = ease
        };
        Storyboard.SetTarget(fadeAnim, element);
        Storyboard.SetTargetProperty(fadeAnim, "Opacity");

        var slideAnim = new DoubleAnimation
        {
            From = offsetY,
            To = 0.0,
            Duration = new Duration(TimeSpan.FromMilliseconds(durationMs)),
            EasingFunction = ease
        };
        Storyboard.SetTarget(slideAnim, transform);
        Storyboard.SetTargetProperty(slideAnim, "Y");

        var storyboard = new Storyboard();
        storyboard.Children.Add(fadeAnim);
        storyboard.Children.Add(slideAnim);
        storyboard.Begin();
    }

    private static void AnimateBounceY(UIElement element, double dipY = -6d, int durationMs = 260)
    {
        var transform = element.RenderTransform as TranslateTransform;
        if (transform is null)
        {
            transform = new TranslateTransform();
            element.RenderTransform = transform;
        }

        var anim = new DoubleAnimation
        {
            From = dipY,
            To = 0.0,
            Duration = new Duration(TimeSpan.FromMilliseconds(durationMs)),
            EasingFunction = new ElasticEase { Oscillations = 1, Springiness = 4, EasingMode = EasingMode.EaseOut }
        };
        Storyboard.SetTarget(anim, transform);
        Storyboard.SetTargetProperty(anim, "Y");

        var storyboard = new Storyboard();
        storyboard.Children.Add(anim);
        storyboard.Begin();
    }
}
