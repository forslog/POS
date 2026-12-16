using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Linq;
using System.Runtime.InteropServices;

namespace Pos.Signage;

/// <summary>
/// Maps the WinForms/GDI source name to the stable monitor device path reported
/// by Windows DisplayConfig. GDI names such as \\.\\DISPLAY1 are enumeration
/// labels and must never be persisted as physical monitor identity.
/// </summary>
internal static class DisplayConfig
{
    private const uint QdcOnlyActivePaths = 0x00000002;
    private const int GetSourceName = 1;
    private const int GetTargetName = 2;
    private const int ErrorInsufficientBuffer = 122;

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

    public static IReadOnlyDictionary<string, IReadOnlyList<string>> GetMonitorPathsByGdiName()
    {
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

            var result = new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);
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

                if (!result.TryGetValue(source.ViewGdiDeviceName, out var devicePaths))
                {
                    devicePaths = new List<string>();
                    result.Add(source.ViewGdiDeviceName, devicePaths);
                }

                if (!devicePaths.Contains(target.MonitorDevicePath, StringComparer.OrdinalIgnoreCase))
                    devicePaths.Add(target.MonitorDevicePath);
            }

            return result.ToDictionary(
                pair => pair.Key,
                pair => (IReadOnlyList<string>)pair.Value.AsReadOnly(),
                StringComparer.OrdinalIgnoreCase);
        }

        throw new InvalidOperationException(
            "Display topology changed repeatedly while enumerating active monitors.");
    }
}
