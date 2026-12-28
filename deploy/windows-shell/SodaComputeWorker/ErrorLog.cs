using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

namespace SodaPromptHub.ComputeWorker;

// Only export known technical markers. A traceback, URL, task id or arbitrary
// exception message may include the caller's prompt, paths or credentials.
internal static partial class ErrorLog
{
    private const int MaxEntriesPerFile = 50;
    private static readonly string[] Reasons =
    [
        "端口被其他服务占用", "本机 Core 没有响应", "Core 启动后退出", "Worker 无法启动",
        "Worker 配置不可用", "Worker 操作没有完成", "Worker 协议不兼容", "Bridge 目录不可用",
        "ComfyUI 尚未就绪", "无法访问 ComfyUI", "ComfyUI workflow 校验失败", "无法连接 ComfyUI",
        "部分文件被占用", "已恢复原程序", "任务协议版本不匹配", "任务格式不受支持", "配置文件不存在",
        "没有响应", "无法读取 Worker 配置", "自检失败", "运行环境失败", "依赖校验没有通过",
        "更新签名无效", "校验失败", "更新包不完整", "更新与当前产品或基础版本不匹配",
        "没有匹配的增量包", "本地文件有变动", "空间不足", "程序仍在运行", "下载过大",
        "超时", "拒绝访问", "out of memory", "address already in use", "access is denied",
        "permission denied", "timed out", "no space left", "connection refused", "database is locked",
    ];

    [GeneratedRegex(@"(?i)\b(?:error|failed|fatal|critical|traceback|[a-z]{1,40}(?:error|exception))\b|失败|异常|超时|无法启动|无法打开")]
    private static partial Regex Failure();

    [GeneratedRegex(@"(?i)\b(?:(?:winerror|errno|exit code) -?\d{1,10}|[a-z]{1,40}(?:error|exception)|0x[0-9a-f]{8})\b")]
    private static partial Regex Code();

    [GeneratedRegex(@"^\[(\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)?)\]")]
    private static partial Regex Timestamp();

    [GeneratedRegex(@"^ *(?:File )?""[^""]*[\\/]prompt_hub[\\/]([a-z_0-9]{1,64}\.py)"", line (\d{1,6})")]
    private static partial Regex Frame();

    [GeneratedRegex(@"""(GET|POST|PATCH|PUT|DELETE) /api/[^""]* HTTP/[\d.]+"" ([45]\d\d)\b")]
    private static partial Regex ApiFailure();

    internal static string Describe(string message)
    {
        var parts = Code().Matches(message).Take(3).Select(match => match.Value)
            .Concat(Reasons.Where(reason => message.Contains(reason, StringComparison.OrdinalIgnoreCase)).Take(2))
            .Distinct(StringComparer.OrdinalIgnoreCase);
        var summary = string.Join(" · ", parts);
        return summary.Length > 0 ? summary : "发生错误，原始内容已省略";
    }

    internal static string UpdateFailure(string stage, Exception error)
    {
        var code = error is HttpRequestException { StatusCode: { } status } ? $" HTTP {(int)status}" : "";
        return $"{DateTimeOffset.Now:O}  更新 / {stage}{code} · {Describe(error.GetType().Name + " " + error.Message)}";
    }

    internal static async Task<string> ExportAsync(
        int revision, Func<Task<Dictionary<string, object?>>> readStatus,
        string? updateFailure, string workerLogs, string? coreLogs = null)
    {
        string status;
        try
        {
            var data = await readStatus().WaitAsync(TimeSpan.FromSeconds(4));
            var title = Convert.ToString(data.GetValueOrDefault("errorTitle"), CultureInfo.InvariantCulture);
            status = string.IsNullOrEmpty(title) ? "" : Describe($"{title} {data.GetValueOrDefault("errorDetail")}");
        }
        catch (Exception error) when (error is IOException or InvalidOperationException or HttpRequestException
            or TimeoutException or OperationCanceledException or UnauthorizedAccessException or System.Text.Json.JsonException)
        {
            status = $"读取运行状态失败 · {error.GetType().Name}";
        }
        var path = await Task.Run(() => Create(DiagnosticBundle.ExportDirectory(), revision, status,
            updateFailure, workerLogs, coreLogs));
        DiagnosticBundle.Reveal(path);
        return path;
    }

    internal static string Create(string directory, int revision, string status, string? updateFailure,
        string workerLogs, string? coreLogs = null)
    {
        var now = DateTimeOffset.Now;
        var product = coreLogs == null ? "Soda Compute Worker" : "Soda Prompt Hub";
        var version = typeof(ErrorLog).Assembly.GetName().Version?.ToString(3);
        var report = new StringBuilder()
            .AppendLine($"{product} {version} r{revision} · 错误日志")
            .AppendLine($"导出时间 {now:O}")
            .AppendLine("每份日志仅检查末尾 512 KiB，最多列出最近 50 条。仅保留技术摘要，原文已省略。")
            .AppendLine();
        if (status.Length > 0) report.AppendLine("启动器 · " + status);
        if (updateFailure != null) report.AppendLine(updateFailure);
        var found = status.Length > 0 || updateFailure != null;
        if (coreLogs != null)
        {
            found |= Append(report, coreLogs, "core.log");
            found |= Append(report, coreLogs, "setup.log");
        }
        found |= Append(report, coreLogs ?? workerLogs, "update.log");
        found |= Append(report, workerLogs, "worker.log");
        found |= Append(report, workerLogs, "self-test.log");
        if (!found) report.AppendLine("在可读取的近期日志中未找到错误。工作台任务失败时，请在右下角任务面板导出。");
        var name = $"{product.Replace(' ', '-')}-错误日志-{now:yyyyMMdd-HHmmss-fff}-{Guid.NewGuid().ToString("N")[..6]}.txt";
        var path = Path.Combine(directory, name);
        using var stream = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None);
        using var writer = new StreamWriter(stream, new UTF8Encoding(true));
        writer.Write(report.ToString());
        return path;
    }

    private static bool Append(StringBuilder report, string root, string name)
    {
        var path = Path.Combine(root, name);
        try
        {
            var file = new FileInfo(path);
            if (!file.Exists || file.Attributes.HasFlag(FileAttributes.ReparsePoint)) return false;
            var lines = Entries(DiagnosticBundle.ReadTail(path)).TakeLast(MaxEntriesPerFile).ToArray();
            if (lines.Length == 0) return false;
            report.AppendLine().AppendLine($"[{name}]  文件最后写入 {file.LastWriteTime:yyyy-MM-dd HH:mm:ss zzz}");
            foreach (var line in lines) report.AppendLine(line);
            return true;
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            report.AppendLine($"[{name}]  读取失败 · {error.GetType().Name}");
            return false;
        }
    }

    private static IEnumerable<string> Entries(string tail)
    {
        using var reader = new StringReader(tail);
        string? frame = null;
        string? selfTestTime = null;
        while (reader.ReadLine() is { } line)
        {
            var when = Timestamp().Match(line);
            if (when.Success)
            {
                line = line[when.Length..];
                if (line.Length == 0) { selfTestTime = when.Value + " "; continue; }
                if (line.StartsWith(' ')) line = line[1..];
            }
            var prefix = when.Success ? when.Value + " " : selfTestTime ?? "";
            if (line.Contains("HTTP/", StringComparison.Ordinal))
            {
                var request = ApiFailure().Match(line);
                if (request.Success)
                {
                    var action = line.Contains("/api/studio/workflows") ? "导入工作流" :
                        line.Contains("/lora-catalog/sync") ? "同步 LoRA 清单" :
                        line.Contains("/model-catalog/sync") ? "同步底模清单" : "工作台接口";
                    yield return $"{prefix}{action} · {request.Groups[1].Value} HTTP {request.Groups[2].Value}";
                }
                if (line.Contains(" HTTP/")) continue;
            }
            var source = Frame().Match(line);
            if (source.Success)
            {
                frame = $"{source.Groups[1].Value}:{source.Groups[2].Value}";
                continue;
            }
            if (line.StartsWith("Traceback (")) { frame = null; continue; }
            if (!Failure().IsMatch(line)) continue;
            var location = frame == null ? "" : $" · {frame}";
            var context = line.StartsWith("任务 ") && line.Contains(" failed") ? "Worker 任务失败 · " : "";
            yield return prefix + context + Describe(line) + location;
            frame = null;
        }
    }
}
