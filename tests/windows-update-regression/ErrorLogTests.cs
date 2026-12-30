using SodaPromptHub.ComputeWorker;

internal static class ErrorLogTests
{
    internal static void Run(string root)
    {
        var desktop = Directory.CreateDirectory(Path.Combine(root, "desktop-logs")).FullName;
        var worker = Directory.CreateDirectory(Path.Combine(root, "worker-logs")).FullName;
        var workerFile = Path.Combine(worker, "worker.log");
        var none = ErrorLog.Create(root, 4, "", null, worker);
        Require(File.ReadAllText(none).Contains("未找到错误"), "empty");

        File.WriteAllText(Path.Combine(desktop, "core.log"), """
            [2026-12-28T10:12:00.1234567+08:00] INFO: "GET /api/jobs?token=secret HTTP/1.1" 200 OK
            [2026-12-28T10:13:00.1234567+08:00] INFO: "POST /api/studio/workflows?filename=secret.json HTTP/1.1" 422 Unprocessable Entity
            Traceback (most recent call last):
              File "C:\Users\secret\prompt_hub\workflow_import.py", line 122, in load
                print("private prompt")
            ValueError: password=secret
            """);
        File.WriteAllText(Path.Combine(desktop, "unrelated.log"), "KeyError: secret");
        File.WriteAllText(Path.Combine(desktop, "update.log"), "[2026-12-28T11:30:00Z] 更新失败 RestoreError 部分文件被占用");
        File.WriteAllText(workerFile, "IndexError\n" + new string(' ', 530000) + "\n"
            + string.Concat(Enumerable.Repeat("WorkerError: token=secret\n", 75))
            + "[2026-12-28T10:15:00+00:00] 任务 secret failed：无法访问 ComfyUI https://secret/ HTTP Error 404\n");
        File.WriteAllText(Path.Combine(worker, "self-test.log"), "[2026-12-28T10:14:00Z]\nworker 无法启动：secret [WinError 5]");
        using var writer = new FileStream(workerFile, FileMode.Append, FileAccess.Write, FileShare.ReadWrite);
        var update = ErrorLog.UpdateFailure("下载",
            new HttpRequestException("Authorization: Bearer secret", null, System.Net.HttpStatusCode.BadGateway));
        var report = ErrorLog.Create(root, 4, "", update, worker, desktop);
        var text = File.ReadAllText(report);
        Require(text.Contains("r4") && text.Contains("导入工作流 · POST HTTP 422"), "API status");
        Require(text.Contains("ValueError · workflow_import.py:122"), "traceback");
        Require(text.Contains("10:13:00") && text.Contains("10:15:00") && text.Contains("10:14:00"), "timestamps");
        Require(text.Contains("无法访问 ComfyUI") && text.Contains("WinError 5"), "worker");
        Require(text.Contains("HTTP 502") && text.Contains("RestoreError"), "update");
        Require(!text.Contains("secret") && !text.Contains("private") && !text.Contains("Users"), "privacy");
        Require(!text.Contains("KeyError") && !text.Contains("200 OK"), "ignore unrelated logs");
        Require(!text.Contains("IndexError") && text.Split("WorkerError").Length == 50, "bounded tail");
        var standalone = ErrorLog.Create(root, 4, "", null, worker);
        Require(standalone != none && File.Exists(none), "unique export");
        Require(!File.ReadAllText(standalone).Contains("core.log"), "separate worker");
        Console.WriteLine("Error log export passed.");
    }

    private static void Require(bool condition, string name)
    {
        if (!condition) throw new InvalidOperationException("Log regression: " + name);
    }
}
