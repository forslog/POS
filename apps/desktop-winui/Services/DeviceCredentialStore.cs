using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

namespace ForslogPOS.Desktop.Services;

/// <summary>
/// Persists the local terminal credential in the current Windows user's
/// Credential Manager. Device tokens are never written to a plaintext file.
/// </summary>
public sealed class DeviceCredentialStore
{
    private const uint GenericCredential = 1;
    private const uint PersistLocalMachine = 2;
    private const int ErrorNotFound = 1168;
    private const string TargetPrefix = "FORSLOG.POS.Device.";

    public void Save(string deviceId, string deviceToken)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(deviceId);
        ArgumentException.ThrowIfNullOrWhiteSpace(deviceToken);

        var target = TargetPrefix + deviceId;
        var blob = Marshal.StringToCoTaskMemUni(deviceToken);
        var blobSize = checked((uint)Encoding.Unicode.GetByteCount(deviceToken));

        try
        {
            var credential = new NativeCredential
            {
                Type = GenericCredential,
                TargetName = target,
                Comment = "FORSLOG POS local terminal credential",
                CredentialBlobSize = blobSize,
                CredentialBlob = blob,
                Persist = PersistLocalMachine,
                UserName = deviceId
            };

            if (!CredWriteW(ref credential, 0))
            {
                throw new Win32Exception(
                    Marshal.GetLastWin32Error(),
                    "Impossible d'enregistrer le justificatif du terminal dans le Gestionnaire d'identifiants Windows.");
            }
        }
        finally
        {
            ZeroAndFree(blob, blobSize);
        }
    }

    public string? Load(string deviceId)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(deviceId);

        var target = TargetPrefix + deviceId;
        if (!CredReadW(target, GenericCredential, 0, out var credentialPointer))
        {
            var error = Marshal.GetLastWin32Error();
            if (error == ErrorNotFound)
            {
                return null;
            }

            throw new Win32Exception(
                error,
                "Impossible de lire le justificatif du terminal dans le Gestionnaire d'identifiants Windows.");
        }

        try
        {
            var credential = Marshal.PtrToStructure<NativeCredential>(credentialPointer);
            if (credential.CredentialBlob == IntPtr.Zero ||
                credential.CredentialBlobSize == 0 ||
                credential.CredentialBlobSize % sizeof(char) != 0)
            {
                throw new InvalidOperationException("Le justificatif du terminal enregistré est invalide.");
            }

            var characterCount = checked((int)(credential.CredentialBlobSize / sizeof(char)));
            return Marshal.PtrToStringUni(credential.CredentialBlob, characterCount);
        }
        finally
        {
            CredFree(credentialPointer);
        }
    }

    public void Delete(string deviceId)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(deviceId);
        if (CredDeleteW(TargetPrefix + deviceId, GenericCredential, 0))
        {
            return;
        }

        var error = Marshal.GetLastWin32Error();
        if (error != ErrorNotFound)
        {
            throw new Win32Exception(error, "Impossible de supprimer le justificatif du terminal.");
        }
    }

    private static void ZeroAndFree(IntPtr buffer, uint byteCount)
    {
        if (buffer == IntPtr.Zero)
        {
            return;
        }

        for (var offset = 0; offset < byteCount; offset += sizeof(char))
        {
            Marshal.WriteInt16(buffer, checked((int)offset), 0);
        }

        Marshal.FreeCoTaskMem(buffer);
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct NativeCredential
    {
        public uint Flags;
        public uint Type;
        [MarshalAs(UnmanagedType.LPWStr)] public string? TargetName;
        [MarshalAs(UnmanagedType.LPWStr)] public string? Comment;
        public long LastWritten;
        public uint CredentialBlobSize;
        public IntPtr CredentialBlob;
        public uint Persist;
        public uint AttributeCount;
        public IntPtr Attributes;
        [MarshalAs(UnmanagedType.LPWStr)] public string? TargetAlias;
        [MarshalAs(UnmanagedType.LPWStr)] public string? UserName;
    }

    [DllImport("Advapi32.dll", EntryPoint = "CredWriteW", CharSet = CharSet.Unicode, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CredWriteW(ref NativeCredential credential, uint flags);

    [DllImport("Advapi32.dll", EntryPoint = "CredReadW", CharSet = CharSet.Unicode, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CredReadW(string target, uint type, uint flags, out IntPtr credential);

    [DllImport("Advapi32.dll", EntryPoint = "CredDeleteW", CharSet = CharSet.Unicode, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CredDeleteW(string target, uint type, uint flags);

    [DllImport("Advapi32.dll", EntryPoint = "CredFree")]
    private static extern void CredFree(IntPtr credential);
}
