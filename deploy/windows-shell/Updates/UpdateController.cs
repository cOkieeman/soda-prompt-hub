using System.Diagnostics;
using System.Text;
using System.Text.Json;

namespace SodaPromptHub.Updates;

internal sealed class UpdateController : IDisposable
{
    private enum Phase { Idle, Checking, Available, Downloading, Ready, Installing, Current, Failed }
    private static readonly string Root = AppContext.BaseDirectory;
    private static readonly string Version = typeof(UpdateController).Assembly.GetName().Version!.ToString(3);
    private readonly string product;
    private readonly UpdateCache cache;
    private readonly System.Windows.Forms.Timer timer = new() { Interval = 20000 };
    private readonly CancellationTokenSource lifetime = new();
    private CancellationTokenSource? download;
    private readonly ToolStripMenuItem menuItem = new("检查程序更新…");
    private readonly ToolStripMenuItem automatic = new("自动检查程序更新") { CheckOnClick = true };
    private UpdateDialog? dialog;
    private Form owner = null!;
    private Func<Task<bool>> stop = null!;
    private Action exit = null!;
    private UpdateCatalog? candidate;
    private Phase phase;
    private bool disposed;
    private bool requested;

    internal UpdateController(string product, UpdateCache? storage = null)
    {
        this.product = product;
        cache = storage ?? new UpdateCache(product, Version, Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData));
    }

    internal static int Revision
    {
        get
        {
            var path = Path.Combine(Root, "updates", "revision.txt");
            try { return File.Exists(path) && int.TryParse(File.ReadAllText(path), out var value) ? value : 0; }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException) { return 0; }
        }
    }

    internal string? LastFailure { get; private set; }

    private void RecordFailure(Exception error)
    {
        var stage = phase switch
        {
            Phase.Downloading => "下载", Phase.Installing => "安装",
            Phase.Checking => "检查", _ => "程序更新",
        };
        LastFailure = ComputeWorker.ErrorLog.UpdateFailure(stage, error);
    }

    internal string ActionLabel => phase switch
    {
        Phase.Checking => "检查中",
        Phase.Downloading => "下载进度",
        Phase.Ready => "更新就绪",
        Phase.Available => "有新版本",
        Phase.Installing => "安装中",
        _ => "检查更新"
    };

    private UpdateDialog Window
    {
        get
        {
            if (dialog != null) return dialog;
            dialog = new UpdateDialog(product == "worker", owner.Icon ?? SystemIcons.Application);
            dialog.Confirmed += async () =>
            {
                switch (phase)
                {
                    case Phase.Available: await DownloadAsync(); break;
                    case Phase.Ready: await InstallAsync(); break;
                    case Phase.Failed: await RunAsync(false); break;
                    default: Dismiss(); break;
                }
            };
            dialog.Secondary += () =>
            {
                if (phase == Phase.Downloading) download?.Cancel();
                else Dismiss();
            };
            dialog.Dismissed += Dismiss;
            return dialog;
        }
    }

    internal void Attach(Form owner, ContextMenuStrip menu, Func<Task<bool>> stop, Action exit)
    {
        this.owner = owner;
        this.stop = stop;
        this.exit = exit;
        menuItem.Click += async (_, _) => await RunAsync(false);
        menu.Items.Add(menuItem);
        menu.Items.Add("从文件更新…", null, async (_, _) => await RunAsync(true));
        automatic.Checked = cache.Preferences.Automatic;
        automatic.Click += (_, _) =>
        {
            try { cache.SetPreferences(cache.Preferences with { Automatic = automatic.Checked }); }
            catch (Exception error) { ShowFailure(error); }
            timer.Stop();
            if (automatic.Checked) Schedule();
        };
        menu.Items.Add(automatic);
        menu.Items.Add(new ToolStripSeparator());
        timer.Tick += async (_, _) =>
        {
            timer.Stop();
            try
            {
                if (!disposed && cache.Preferences.Automatic && dialog?.Visible != true &&
                    phase is not (Phase.Installing or Phase.Downloading or Phase.Checking))
                    await CheckAsync(background: true);
            }
            finally { if (!disposed) Schedule(); }
        };
        owner.Shown += (_, _) =>
        {
            if (File.Exists(Path.Combine(Root, "INSTALL_MODE.json")) && cache.Preferences.Automatic)
                timer.Start();
        };
    }

    private void Schedule()
    {
        if (!cache.Preferences.Automatic || disposed) return;
        var now = DateTimeOffset.UtcNow;
        var delay = cache.Preferences.NextCheck - now;
        if (candidate != null && !cache.Preferences.CanNotify(candidate.Revision, now))
            delay = cache.Preferences.RemindAfter - now;
        else if (phase == Phase.Ready)
        {
            // The verified package is already local. Avoid rereading it every minute.
            delay = TimeSpan.FromDays(1);
        }
        timer.Interval = (int)Math.Clamp(delay.TotalMilliseconds, 60000, TimeSpan.FromDays(1).TotalMilliseconds);
        timer.Start();
    }

    private void SetPhase(Phase next)
    {
        phase = next;
        menuItem.Text = next is Phase.Idle or Phase.Current or Phase.Failed ? "检查程序更新…" : ActionLabel + "…";
    }

    private void Dismiss()
    {
        if (phase == Phase.Installing) return;
        requested = false;
        dialog?.Hide();
        if (phase is Phase.Available or Phase.Ready && candidate != null)
        {
            try
            {
                cache.Snooze(candidate.Revision, DateTimeOffset.UtcNow);
                timer.Stop();
                Schedule();
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
        }
    }

    private static string Size(long bytes) => bytes < 1048576
        ? $"{bytes / 1024.0:N1} KB" : $"{bytes / 1048576.0:N2} MB";

    private string Description
    {
        get
        {
            var revision = Revision;
            var installed = revision == 0 ? Version : $"{Version}  ·  修订 {revision}";
            return candidate == null ? $"当前版本 {installed}" :
                $"{installed}  →  修订 {candidate.Revision}     /     {Size(candidate.Size)}";
        }
    }

    private string InstalledNotes(UpdateCatalog? catalog)
    {
        var revision = Revision;
        if (catalog?.Revision == revision) return catalog.Notes;
        if (revision > 1) return "可以继续使用当前版本。";
        // Only a full installation carries the base version's notes.
        var folder = product == "desktop" ? "core" : "worker";
        try
        {
            using var release = JsonDocument.Parse(File.ReadAllBytes(Path.Combine(Root, folder, "RELEASE.json")));
            if (release.RootElement.ValueKind == JsonValueKind.Object &&
                release.RootElement.TryGetProperty("release_notes", out var notes) &&
                notes.ValueKind == JsonValueKind.String && notes.GetString() is { Length: > 0 } text)
                return text;
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or JsonException) { }
        return "可以继续使用当前版本。";
    }

    private void Offer(bool ready, string? message = null)
    {
        SetPhase(ready ? Phase.Ready : Phase.Available);
        Window.Render(ready ? "更新已就绪" : "有新版本可用", Description, candidate!.Notes,
            message ?? (ready ? "已验证签名。请保存编辑内容，安装时将重启程序。" :
                "下载期间可以继续工作。只有点击安装后才会重启。"),
            ready ? "安装并重启" : "后台下载", "稍后提醒");
    }

    private void ShowFailure(Exception error)
    {
        if (disposed) return;
        RecordFailure(error);
        SetPhase(Phase.Failed);
        candidate = null;
        var detail = error is HttpRequestException or TaskCanceledException
            ? "暂时连不上 GitHub。请检查网络连接，或稍后再试。" : error.Message;
        Window.Render("更新未完成", Description, detail,
            "也可以在托盘菜单中选择“从文件更新”。", "重新检查", "关闭");
        Window.Present(false);
    }

    internal async Task RunAsync(bool local)
    {
        if (disposed) return;
        if (phase is Phase.Installing or Phase.Checking or Phase.Downloading ||
            (!local && phase is Phase.Available or Phase.Ready))
        {
            if (phase == Phase.Checking && !requested) Checking(true);
            requested = true;
            Window.Present(false);
            return;
        }
        if (!local)
        {
            await CheckAsync(background: false);
            return;
        }
        try
        {
            using var picker = new OpenFileDialog { Title = "选择程序更新包", Filter = "Soda 更新包 (*.sodapatch)|*.sodapatch", CheckFileExists = true };
            if (picker.ShowDialog(owner) != DialogResult.OK || disposed) return;
            Checking(true);
            candidate = await cache.ImportAsync(picker.FileName, Revision, lifetime.Token);
            if (!disposed) Offer(true);
        }
        catch (Exception error) { ShowFailure(error); }
    }

    private void Checking(bool visible)
    {
        requested = visible;
        SetPhase(Phase.Checking);
        candidate = null;
        if (!visible) return;
        Window.Render("正在检查更新", Description, "正在核对更新说明、版本和签名。", "检查不会中断正在进行的任务。", "转到后台", "");
        Window.Present(false);
    }

    private async Task CheckAsync(bool background)
    {
        var now = DateTimeOffset.UtcNow;
        try
        {
            if (!File.Exists(Path.Combine(Root, "INSTALL_MODE.json")))
                throw new InvalidDataException("此入口用于 Windows 安装版。");
            Checking(!background);
            var pending = await cache.PendingAsync(Revision, lifetime.Token);
            if (disposed) return;
            UpdateCatalog? catalog = null;
            var due = cache.Preferences.Due(now);
            if (pending == null && (due || requested))
            {
                cache.SetPreferences(cache.Preferences with { NextCheck = now.AddDays(1) });
                catalog = await cache.CheckAsync(lifetime.Token);
                if (disposed) return;
                if (catalog != null && catalog.Revision > Revision) candidate = catalog;
            }
            else candidate = pending;
            if (candidate == null)
            {
                SetPhase(Phase.Current);
                if (requested)
                    Window.Render(catalog == null ? "暂无可用更新" : "已是最新版本", Description,
                        InstalledNotes(catalog), catalog == null ? $"发行页暂未提供 {Version} 的增量更新。" :
                        "当前发行页没有更新的修订版。", "完成", "");
                return;
            }
            Offer(pending != null);
            if (requested || (background && cache.Preferences.CanNotify(candidate.Revision, now)))
                Window.Present(!requested);
        }
        catch (Exception error)
        {
            if (disposed) return;
            if (requested) ShowFailure(error);
            else { RecordFailure(error); SetPhase(Phase.Idle); }
        }
    }

    private async Task DownloadAsync()
    {
        if (candidate is not { } info || phase != Phase.Available) return;
        SetPhase(Phase.Downloading);
        using var cancel = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
        download = cancel;
        Window.Render("正在下载更新", Description, info.Notes,
            "正在连接 GitHub…", "转到后台", "取消下载", downloading: true);
        var progress = new Progress<long>(bytes =>
        {
            if (disposed || download != cancel) return;
            var percent = (int)Math.Min(100, bytes * 100 / info.Size);
            Window.Report(percent, $"{percent}%    {Size(Math.Min(bytes, info.Size))} / {Size(info.Size)}     ·     下载时可以继续工作");
        });
        try
        {
            await cache.DownloadAsync(info, progress, cancel.Token);
            if (disposed) return;
            Offer(true);
            timer.Stop();
            Schedule();
            Window.Present(!Window.Visible || Window.WindowState == FormWindowState.Minimized);
        }
        catch (OperationCanceledException) when (cancel.IsCancellationRequested)
        {
            if (!disposed) Offer(false, "已取消下载。可以随时重新下载。");
        }
        catch (Exception error)
        {
            if (disposed) return;
            if (error is InvalidDataException)
            {
                ShowFailure(error);
                return;
            }
            RecordFailure(error);
            Offer(false, error is HttpRequestException or TaskCanceledException
                ? "下载中断。请检查网络连接后重新下载。" : error.Message);
            Window.Present(true);
        }
        finally { download = null; }
    }

    private static ProcessStartInfo Helper(params string[] arguments)
    {
        var start = new ProcessStartInfo(Path.Combine(Root, "runtime", "python", "pythonw.exe"))
        {
            WorkingDirectory = Root, UseShellExecute = false, CreateNoWindow = true
        };
        foreach (var arg in new[] { "-I", "-B", "-X", "utf8", Path.Combine(Root, "updates", "apply.py") }.Concat(arguments))
            start.ArgumentList.Add(arg);
        return start;
    }

    private static async Task ValidateAsync(string file, UpdateCatalog info)
    {
        var start = Helper("--check", "--root", Root, "--product", info.Product, "--patch", file, "--sha256", info.Sha256);
        start.RedirectStandardError = true;
        start.StandardErrorEncoding = Encoding.UTF8;
        using var process = Process.Start(start) ?? throw new IOException("无法启动更新检查。");
        var errors = process.StandardError.ReadToEndAsync();
        await process.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(60));
        if (process.ExitCode != 0)
        {
            var detail = (await errors).Trim();
            throw new InvalidDataException(detail.Length == 0 ? "安装文件与更新包不匹配。" : detail);
        }
    }

    private async Task InstallAsync()
    {
        if (candidate is not { } info || phase != Phase.Ready) return;
        SetPhase(Phase.Installing);
        Window.Render("正在准备安装", Description, info.Notes,
            "正在核对下载文件和任务状态，请不要退出启动器。", "请稍候", "", installing: true);
        string? staged = null;
        try
        {
            var zip = await cache.PayloadAsync(info, lifetime.Token);
            staged = Path.Combine(Path.GetTempPath(), $"SodaPatch-{Guid.NewGuid():N}.zip");
            await File.WriteAllBytesAsync(staged, zip, lifetime.Token);
            await ValidateAsync(staged, info);
            if (disposed) return;
            if (!await stop())
            {
                if (!disposed) Offer(true, "还有任务或外部服务在运行。更新已保留，请在空闲时再次点击安装。");
                return;
            }
            var start = Helper("--apply", "--root", Root, "--product", product, "--patch", staged, "--sha256", info.Sha256,
                "--wait-pid", Environment.ProcessId.ToString(), "--relaunch");
            using var helper = Process.Start(start) ?? throw new IOException("无法启动更新程序，请重新打开启动器。");
            staged = null;
            exit();
        }
        catch (Exception error) { ShowFailure(error); }
        finally
        {
            if (staged != null)
            {
                try { File.Delete(staged); }
                catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
            }
        }
    }

    public void Dispose()
    {
        if (disposed) return;
        disposed = true;
        timer.Dispose();
        lifetime.Cancel();
        lifetime.Dispose();
        dialog?.Dispose();
    }
}
