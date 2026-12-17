using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

// Invoked only when Windows has delivered a registered Pacer hotkey.
// Observe that chord until release, without installing an input hook.
internal static class ShortcutRelease {
    [DllImport("user32.dll")]
    private static extern short GetAsyncKeyState(int key);
    private static int Main(string[] args) {
        if (args.Length < 2 || args.Length > 5) return 2;
        int pid;
        if (!int.TryParse(args[0], out pid)) return 2;
        int[] keys = new int[args.Length - 1];
        for (int i = 0; i < keys.Length; i++) {
            int key;
            if (!int.TryParse(args[i + 1], out key) ||
                !(key == 16 || key == 17 || key == 18 || key == 32 ||
                (key >= 48 && key <= 57) || (key >= 65 && key <= 90) || (key >= 112 && key <= 135) ||
                (key >= 219 && key <= 221))) return 2;
            keys[i] = key;
        }
        try {
            using (Process parent = Process.GetProcessById(pid)) {
                while (!parent.HasExited) {
                    foreach (int key in keys) if ((GetAsyncKeyState(key) & 0x8000) == 0) return 0;
                    Thread.Sleep(16);
                }
            }
        } catch (ArgumentException) { return 0; }
        return 0;
    }
}
