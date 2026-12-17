// Appended only to the synthetic collector sources in daily-installer.test.cjs.
// These types shadow the OS boundaries so the real tray entry points run
// without opening a tray, starting a process, or connecting to a socket.
static class Fixture {
    public static string Mode = System.Environment.GetEnvironmentVariable("FIXTURE_MODE");
    public static void Log(string entry) {
        File.AppendAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "fixture.log"), entry + "\n");
    }
}

static class Environment {
    public enum SpecialFolder { UserProfile, LocalApplicationData, ApplicationData, ProgramFiles }
    public static string GetFolderPath(SpecialFolder folder) {
        return System.Environment.GetEnvironmentVariable("FIXTURE_HOME");
    }
    public static string GetEnvironmentVariable(string name) { return ""; }
}

class Process : IDisposable {
    public static Process Child;
    public ProcessStartInfo StartInfo;
    public Action OutputDataReceived, ErrorDataReceived;
    public int Id = 101, ExitCode = 1;
    bool started, exited;
    public bool HasExited {
        get { if (!started) throw new InvalidOperationException("No associated process"); return exited; }
        set { exited = value; }
    }
    public static void Start(ProcessStartInfo info) { throw new InvalidOperationException("Unexpected shell launch"); }
    public void Start() {
        if (Fixture.Mode == "start-failed") throw new IOException("Synthetic Node launch failure");
        started = true;
        Child = this;
        Fixture.Log("node " + StartInfo.FileName);
        Fixture.Log("args " + StartInfo.Arguments);
        Fixture.Log("cwd " + StartInfo.WorkingDirectory);
        Fixture.Log("port " + StartInfo.EnvironmentVariables["CLAUDE_PACER_PORT"]);
    }
    public void BeginOutputReadLine() {}
    public void BeginErrorReadLine() {}
    public bool WaitForExit(int ms) { return HasExited; }
    public void Kill() { HasExited = true; }
    public void Dispose() {}
}

class WebClient : IDisposable {
    public System.Text.Encoding Encoding;
    public Dictionary<string, string> Headers = new Dictionary<string, string>();
    public string DownloadString(string url) { return Request(url); }
    public string UploadString(string url, string method, string body) { return Request(url); }
    string Request(string url) {
        Fixture.Log("request " + new Uri(url).AbsolutePath);
        if (Fixture.Mode == "occupied") return "{}";
        if (Fixture.Mode == "paused-exit" && Process.Child != null && !Process.Child.HasExited)
            return "{\"paused\":true}";
        throw new WebException("Fixture offline");
    }
    public void Dispose() {}
}

class NotifyIcon : IDisposable {
    public ContextMenuStrip ContextMenuStrip;
    public EventHandler DoubleClick;
    public Icon Icon;
    public bool Visible;
    public string Text;
    public void ShowBalloonTip(int duration, string title, string body, ToolTipIcon icon) {}
    public void Dispose() {}
}

class FixtureTimer {
    public int Interval;
    public static FixtureTimer Active;
    public EventHandler Tick;
    public void Start() { Active = this; }
    public void Stop() { Active = null; }
    public void Dispose() {}
}

class ApplicationContext : IDisposable {
    public void ExitThread() { Fixture.Log("exit"); }
    protected virtual void Dispose(bool disposing) {}
    public void Dispose() { Dispose(true); }
}

static class Application {
    public static void EnableVisualStyles() {}
    public static void Run(ApplicationContext context) {
        if (Fixture.Mode == "crash" || Fixture.Mode == "quit-after-crash" || Fixture.Mode == "paused-exit")
            Process.Child.HasExited = true;
        if (Fixture.Mode != "quit-after-crash") {
            for (int i = 0; i < 3 && FixtureTimer.Active != null; ++i) FixtureTimer.Active.Tick(null, EventArgs.Empty);
        }
        Fixture.Log("end of loop");
    }
}
