using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Linq;
using System.Runtime.InteropServices;

namespace Pos.Signage;

internal sealed class MonitorDescriptor
{
    public required string DevicePath { get; init; }
    public required string GdiName { get; init; }
    public string? FriendlyName { get; init; }
    public string? EdidManufacturer { get; init; }
    public string? EdidProductCode { get; init; }
    public string? OutputTechnology { get; init; }
    public string Orientation { get; init; } = "landscape";
    public int? RefreshRateHz { get; init; }
    public int? Dpi { get; init; }
    public int? ScalePercent { get; init; }
    public bool Available { get; init; } = true;
}

/// <summary>
/// Maps the WinForms/GDI source name to the stable monitor device path and physical
/// metadata reported by Windows DisplayConfig + Per-Monitor DPI APIs.
/// GDI names such as \\.\DISPLAY1 are enumeration labels and must never be persisted
/// as physical monitor identity.
/// </summary>
internal static class DisplayConfig
{
    private const uint QdcOnlyActivePaths = 0x00000002;
    private const int GetSourceName = 1;
    private const int GetTargetName = 2;
    private const int ErrorInsufficientBuffer = 122;
    private const uint MonitorDefaultToNearest = 2;
    private const int MdtEffectiveDpi = 0;

    [StructLayout(LayoutKind.Sequential)]
    private struct Luid
    {
        public uint LowPart;
        public int HighPart;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct DeviceInfoHeader
    {
        public int Type;
        public uint Size;
        public Luid AdapterId;
        public uint Id;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct SourceDeviceName
    {
        public DeviceInfoHeader Header;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)]
        public string ViewGdiDeviceName;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct TargetDeviceName
    {
        public DeviceInfoHeader Header;
        public uint Flags;
        public int OutputTechnology;
        public ushort EdidManufactureId;
        public ushort EdidProductCodeId;
        public uint ConnectorInstance;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)]
        public string MonitorFriendlyDeviceName;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)]
        public string MonitorDevicePath;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PathSourceInfo
    {
        public Luid AdapterId;
        public uint Id;
        public uint ModeInfoIdx;
        public uint StatusFlags;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Rational
    {
        public uint Numerator;
        public uint Denominator;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PathTargetInfo
    {
        public Luid AdapterId;
        public uint Id;
        public uint ModeInfoIdx;
        public int OutputTechnology;
        public int Rotation;
        public int Scaling;
        public Rational RefreshRate;
        public int ScanLineOrdering;
        [MarshalAs(UnmanagedType.Bool)]
        public bool TargetAvailable;
        public uint StatusFlags;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PathInfo
    {
        public PathSourceInfo SourceInfo;
        public PathTargetInfo TargetInfo;
        public uint Flags;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PointL
    {
        public int X;
        public int Y;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Rect
    {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct SourceMode
    {
        public uint Width;
        public uint Height;
        public int PixelFormat;
        public PointL Position;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct VideoSignalInfo
    {
        public ulong PixelRate;
        public Rational HSyncFreq;
        public Rational VSyncFreq;
        public PointL ActiveSize;
        public PointL TotalSize;
        public uint VideoStandard;
        public int ScanLineOrdering;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct TargetMode
    {
        public VideoSignalInfo TargetVideoSignalInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct DesktopImageInfo
    {
        public PointL PathSourceSize;
        public Rect DesktopImageRegion;
        public Rect DesktopImageClip;
    }

    [StructLayout(LayoutKind.Explicit, Size = 48)]
    private struct ModeUnion
    {
        [FieldOffset(0)] public TargetMode TargetMode;
        [FieldOffset(0)] public SourceMode SourceMode;
        [FieldOffset(0)] public DesktopImageInfo DesktopImageInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ModeInfo
    {
        public int InfoType;
        public uint Id;
        public Luid AdapterId;
        public ModeUnion Mode;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct NativePoint
    {
        public int X;
        public int Y;
    }

    [DllImport("user32.dll", ExactSpelling = true)]
    private static extern int GetDisplayConfigBufferSizes(
        uint flags, out uint numPathArrayElements, out uint numModeInfoArrayElements);

    [DllImport("user32.dll", ExactSpelling = true)]
    private static extern int QueryDisplayConfig(
        uint flags,
        ref uint numPathArrayElements,
        [Out] PathInfo[] pathInfoArray,
        ref uint numModeInfoArrayElements,
        [Out] ModeInfo[] modeInfoArray,
        IntPtr currentTopologyId);

    [DllImport("user32.dll", ExactSpelling = true)]
    private static extern int DisplayConfigGetDeviceInfo(ref SourceDeviceName requestPacket);

    [DllImport("user32.dll", ExactSpelling = true)]
    private static extern int DisplayConfigGetDeviceInfo(ref TargetDeviceName requestPacket);

    [DllImport("user32.dll", ExactSpelling = true)]
    private static extern IntPtr MonitorFromPoint(NativePoint pt, uint dwFlags);

    [DllImport("shcore.dll", ExactSpelling = true)]
    private static extern int GetDpiForMonitor(
        IntPtr hmonitor, int dpiType, out uint dpiX, out uint dpiY);

    public static (int Dpi, int ScalePercent) QueryEffectiveDpi(System.Drawing.Rectangle bounds)
    {
        try
        {
            var pt = new NativePoint
            {
                X = bounds.X + Math.Max(bounds.Width / 2, 1),
                Y = bounds.Y + Math.Max(bounds.Height / 2, 1),
            };
            var hMonitor = MonitorFromPoint(pt, MonitorDefaultToNearest);
            if (hMonitor != IntPtr.Zero &&
                GetDpiForMonitor(hMonitor, MdtEffectiveDpi, out var dpiX, out _) == 0 &&
                dpiX is >= 48 and <= 960)
            {
                var scale = Math.Clamp((int)Math.Round(dpiX * 100.0 / 96.0), 50, 500);
                return ((int)dpiX, scale);
            }
        }
        catch
        {
            // Fallback for older OS builds lacking shcore.dll.
        }
        return (96, 100);
    }

    private static string MapOrientation(int rotation) => rotation switch
    {
        2 => "portrait",
        3 => "landscape_flipped",
        4 => "portrait_flipped",
        _ => "landscape",
    };

    private static string MapOutputTechnology(int technology) => unchecked((uint)technology) switch
    {
        0 => "VGA",
        1 => "S-Video",
        2 => "Composite",
        3 => "Component",
        4 => "DVI",
        5 => "HDMI",
        6 => "LVDS",
        8 => "DisplayPort",
        9 => "eDP",
        10 => "UDI",
        11 => "eUDI",
        12 => "SDTV",
        13 => "Miracast",
        14 => "Indirect",
        0x80000000 => "Internal",
        _ => "Unknown",
    };

    private static string? DecodeEdidManufacturer(ushort rawId)
    {
        if (rawId == 0) return null;
        // EDID bytes 8..9 are packed big-endian 5-bit ASCII (1 = 'A').
        var swapped = (ushort)(((rawId & 0x00FF) << 8) | ((rawId >> 8) & 0x00FF));
        foreach (var candidate in new[] { swapped, rawId })
        {
            var c1 = ((candidate >> 10) & 0x1F) + 'A' - 1;
            var c2 = ((candidate >> 5) & 0x1F) + 'A' - 1;
            var c3 = (candidate & 0x1F) + 'A' - 1;
            if (c1 is >= 'A' and <= 'Z' && c2 is >= 'A' and <= 'Z' && c3 is >= 'A' and <= 'Z')
            {
                return new string(new[] { (char)c1, (char)c2, (char)c3 });
            }
        }
        return $"0x{rawId:X4}";
    }

    private static int? ComputeRefreshRateHz(Rational refresh)
    {
        if (refresh.Denominator == 0 || refresh.Numerator == 0) return null;
        var hz = (int)Math.Round((double)refresh.Numerator / refresh.Denominator);
        return hz is >= 1 and <= 500 ? hz : null;
    }

    public static IReadOnlyDictionary<string, IReadOnlyList<MonitorDescriptor>> GetMonitorDescriptorsByGdiName()
    {
        var screenBoundsByGdi = System.Windows.Forms.Screen.AllScreens
            .ToDictionary(s => s.DeviceName, s => s.Bounds, StringComparer.OrdinalIgnoreCase);

        for (var attempt = 0; attempt < 3; attempt++)
        {
            var sizeResult = GetDisplayConfigBufferSizes(
                QdcOnlyActivePaths, out var pathCount, out var modeCount);
            if (sizeResult != 0)
                throw new Win32Exception(sizeResult, "GetDisplayConfigBufferSizes failed.");

            var paths = new PathInfo[pathCount];
            var modes = new ModeInfo[modeCount];
            var queryResult = QueryDisplayConfig(
                QdcOnlyActivePaths, ref pathCount, paths, ref modeCount, modes, IntPtr.Zero);

            if (queryResult == ErrorInsufficientBuffer)
                continue;
            if (queryResult != 0)
                throw new Win32Exception(queryResult, "QueryDisplayConfig failed.");

            var result = new Dictionary<string, List<MonitorDescriptor>>(StringComparer.OrdinalIgnoreCase);
            foreach (var path in paths.Take(checked((int)pathCount)))
            {
                var source = new SourceDeviceName
                {
                    Header = new DeviceInfoHeader
                    {
                        Type = GetSourceName,
                        Size = (uint)Marshal.SizeOf<SourceDeviceName>(),
                        AdapterId = path.SourceInfo.AdapterId,
                        Id = path.SourceInfo.Id
                    },
                    ViewGdiDeviceName = string.Empty
                };
                if (DisplayConfigGetDeviceInfo(ref source) != 0 ||
                    string.IsNullOrWhiteSpace(source.ViewGdiDeviceName))
                    continue;

                var target = new TargetDeviceName
                {
                    Header = new DeviceInfoHeader
                    {
                        Type = GetTargetName,
                        Size = (uint)Marshal.SizeOf<TargetDeviceName>(),
                        AdapterId = path.TargetInfo.AdapterId,
                        Id = path.TargetInfo.Id
                    },
                    MonitorFriendlyDeviceName = string.Empty,
                    MonitorDevicePath = string.Empty
                };
                if (DisplayConfigGetDeviceInfo(ref target) != 0 ||
                    string.IsNullOrWhiteSpace(target.MonitorDevicePath))
                    continue;

                if (!result.TryGetValue(source.ViewGdiDeviceName, out var descriptors))
                {
                    descriptors = new List<MonitorDescriptor>();
                    result.Add(source.ViewGdiDeviceName, descriptors);
                }

                if (descriptors.Any(d => d.DevicePath.Equals(target.MonitorDevicePath, StringComparison.OrdinalIgnoreCase)))
                    continue;

                int? dpi = null;
                int? scale = null;
                if (screenBoundsByGdi.TryGetValue(source.ViewGdiDeviceName, out var bounds))
                {
                    var (effectiveDpi, scalePercent) = QueryEffectiveDpi(bounds);
                    dpi = effectiveDpi;
                    scale = scalePercent;
                }

                var friendly = string.IsNullOrWhiteSpace(target.MonitorFriendlyDeviceName)
                    ? null
                    : target.MonitorFriendlyDeviceName.Trim();

                descriptors.Add(new MonitorDescriptor
                {
                    DevicePath = target.MonitorDevicePath.Trim(),
                    GdiName = source.ViewGdiDeviceName.Trim(),
                    FriendlyName = friendly,
                    EdidManufacturer = DecodeEdidManufacturer(target.EdidManufactureId),
                    EdidProductCode = target.EdidProductCodeId == 0 ? null : $"0x{target.EdidProductCodeId:X4}",
                    OutputTechnology = MapOutputTechnology(target.OutputTechnology),
                    Orientation = MapOrientation(path.TargetInfo.Rotation),
                    RefreshRateHz = ComputeRefreshRateHz(path.TargetInfo.RefreshRate),
                    Dpi = dpi,
                    ScalePercent = scale,
                    Available = path.TargetInfo.TargetAvailable,
                });
            }

            return result.ToDictionary(
                pair => pair.Key,
                pair => (IReadOnlyList<MonitorDescriptor>)pair.Value.AsReadOnly(),
                StringComparer.OrdinalIgnoreCase);
        }

        throw new InvalidOperationException(
            "Display topology changed repeatedly while enumerating active monitors.");
    }

    public static IReadOnlyDictionary<string, IReadOnlyList<string>> GetMonitorPathsByGdiName()
    {
        return GetMonitorDescriptorsByGdiName().ToDictionary(
            pair => pair.Key,
            pair => (IReadOnlyList<string>)pair.Value.Select(d => d.DevicePath).ToList().AsReadOnly(),
            StringComparer.OrdinalIgnoreCase);
    }
}
