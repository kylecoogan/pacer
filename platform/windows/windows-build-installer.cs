using System;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;
using System.Windows.Forms;

internal static class Setup {
    const string Name = "Pacer Preview";

    // WScript.Shell rejects target paths outside the active ANSI code page.
    // IShellLinkW uses Unicode. Keep the vtable order from shobjidl_core.h.
    [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
    sealed class ShellLink {}

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown),
     Guid("000214F9-0000-0000-C000-000000000046")]
    interface IShellLinkW {
        void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder path, int size, IntPtr data, uint flags);
        void GetIDList(out IntPtr list);
        void SetIDList(IntPtr list);
        void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder text, int size);
        void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string text);
        void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder path, int size);
        void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string path);
        void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder args, int size);
        void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string args);
        void GetHotkey(out ushort hotkey);
        void SetHotkey(ushort hotkey);
        void GetShowCmd(out int command);
        void SetShowCmd(int command);
        void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder path, int size, out int index);
        void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string path, int index);
        void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string path, uint reserved);
        void Resolve(IntPtr window, uint flags);
        void SetPath([MarshalAs(UnmanagedType.LPWStr)] string path);
    }

    static void SaveShortcut(string pending, string target) {
        var shortcut = (IShellLinkW)(object)new ShellLink();
        try {
            shortcut.SetPath(Path.Combine(target, "PacerPreview.exe"));
            shortcut.SetWorkingDirectory(target);
            shortcut.SetDescription(Name);
            ((IPersistFile)shortcut).Save(pending, true);
        } finally {
            Marshal.ReleaseComObject(shortcut);
        }
    }

    [STAThread]
    static int Main(string[] args) {
        bool fixture = args.Length == 2 && args[0] == "--fixture";
        if (!fixture && args.Length != 0) return 2;
        try {
            string parent = fixture ? Path.GetFullPath(args[1]) :
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs");
            string shortcuts = fixture ? parent : Environment.GetFolderPath(Environment.SpecialFolder.Programs);
            if (String.IsNullOrEmpty(shortcuts)) throw new IOException("Start menu unavailable.");
            string target = Path.Combine(parent, Name);
            string link = Path.Combine(shortcuts, Name + ".lnk");
            if (!fixture && MessageBox.Show("Install " + Name + " for this user in " + target +
                " and add a Start menu shortcut?", Name, MessageBoxButtons.OKCancel) != DialogResult.OK) return 0;
            if (Directory.Exists(target) || File.Exists(target) || File.Exists(link))
                throw new IOException("An existing installation or shortcut was found. No files were changed. " + target);
            Directory.CreateDirectory(parent);
            Directory.CreateDirectory(shortcuts);
            string stage = Path.Combine(parent, ".pacer-" + Guid.NewGuid().ToString("N"));
            string pending = Path.Combine(shortcuts, Guid.NewGuid().ToString("N") + ".lnk");
            bool moved = false;
            try {
                Directory.CreateDirectory(stage);
                using (Stream data = Assembly.GetExecutingAssembly().GetManifestResourceStream("payload"))
                using (ZipArchive archive = new ZipArchive(data, ZipArchiveMode.Read)) {
                    foreach (ZipArchiveEntry entry in archive.Entries) {
                        string path = Path.GetFullPath(Path.Combine(stage, entry.FullName));
                        if (!path.StartsWith(stage + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                            throw new InvalidDataException("Invalid path in payload.");
                        Directory.CreateDirectory(Path.GetDirectoryName(path));
                        entry.ExtractToFile(path);
                    }
                }
                Directory.Move(stage, target);
                moved = true;
                SaveShortcut(pending, target);
                File.Move(pending, link);
            } catch {
                if (moved) Directory.Move(target, stage);
                throw;
            } finally {
                if (Directory.Exists(stage)) Directory.Delete(stage, true);
                if (File.Exists(pending)) File.Delete(pending);
            }
            if (!fixture) MessageBox.Show("Installed. Open Pacer Preview from the Start menu.", Name);
            return 0;
        } catch (Exception error) {
            if (!fixture) MessageBox.Show(error.Message, Name, MessageBoxButtons.OK, MessageBoxIcon.Error);
            else Console.Error.WriteLine(error);
            return 1;
        }
    }
}
