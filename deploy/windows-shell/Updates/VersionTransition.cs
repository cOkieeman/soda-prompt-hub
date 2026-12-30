using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Win32;

namespace SodaPromptHub.Updates;

// The 1.4.0 updater can install the new launcher and application code, but cannot
// move distribution metadata across versions. Finish that narrow step before
// any services run. The additional signature binds the exact metadata and both
// package manifests. It has a separate product id and is never an update feed.
internal static class VersionTransition
{
    private const string Marker = "desktop-ui/transition-1.4.1.sodameta";
    private const string Manifest = "PACKAGE_MANIFEST.sha256";
    private const int MaxExpanded = 10 * 1024 * 1024;
    private sealed record Transition(string OldManifest, Dictionary<string, string> Before,
        Dictionary<string, byte[]> After, byte[] FinalManifest);

    private static string Hash(byte[] bytes) => Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();

    private static string SafePath(string root, string name)
    {
        var path = root;
        foreach (var part in name.Split('/'))
        {
            path = Path.Combine(path, part);
            try
            {
                if (File.GetAttributes(path).HasFlag(FileAttributes.ReparsePoint))
                    throw new InvalidDataException($"版本文件指向其他位置，已停止升级：{name}");
            }
            catch (FileNotFoundException) { }
            catch (DirectoryNotFoundException) { }
        }
        return path;
    }

    private static HashSet<string> Files(bool desktop, string version)
    {
        var paths = new HashSet<string>(StringComparer.Ordinal)
            { "INSTALL_MODE.json", "worker/RELEASE.json", "updates/revision.txt" };
        if (desktop)
        {
            paths.UnionWith(new[] { "core/RELEASE.json", "core/pyproject.toml", "core/README.md" });
            foreach (var name in new[] { "METADATA", "RECORD", "entry_points.txt", "WHEEL", "REQUESTED", "INSTALLER" })
                paths.Add($"runtime/python/Lib/site-packages/prompt_hub-{version}.dist-info/{name}");
        }
        return paths;
    }

    private static void Replace(string path, byte[] content)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var temp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            using (var file = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                file.Write(content);
                file.Flush(true);
            }
            File.Move(temp, path, true);
        }
        finally { File.Delete(temp); }
    }

    internal static void Finish(string root, string product)
    {
        if (!File.Exists(Path.Combine(root, Marker))) return;
        var desktop = product == "desktop";
        if (!desktop && product != "worker") throw new InvalidDataException("无法识别更新产品。");
        var marker = SafePath(root, Marker);
        if (new FileInfo(marker).Length > UpdateCatalog.MaxSize) throw new InvalidDataException("版本资料过大。");
        var signed = File.ReadAllBytes(marker);
        var (info, payload) = UpdateCatalog.Open(signed, product + "-metadata", "1.4.1");
        using var input = new GZipStream(new MemoryStream(payload), CompressionMode.Decompress);
        using var output = new MemoryStream();
        var buffer = new byte[65536];
        int read;
        while ((read = input.Read(buffer)) > 0)
        {
            if (output.Length + read > MaxExpanded) throw new InvalidDataException("版本资料超出限制。");
            output.Write(buffer, 0, read);
        }
        var plan = JsonSerializer.Deserialize<Transition>(output.ToArray());
        if (plan is null || info.Revision != 1 || !Files(desktop, "1.4.0").SetEquals(plan.Before.Keys) ||
            !Files(desktop, "1.4.1").SetEquals(plan.After.Keys))
            throw new InvalidDataException("版本资料与安装包不匹配。");

        var manifest = SafePath(root, Manifest);
        var current = File.ReadAllBytes(manifest);
        var complete = current.AsSpan().SequenceEqual(plan.FinalManifest);
        if (!complete)
        {
            var line = $"{Hash(signed)}  {Marker}\n";
            var prior = Encoding.UTF8.GetString(current);
            if (!prior.EndsWith(line, StringComparison.Ordinal) ||
                Hash(Encoding.UTF8.GetBytes(prior[..^line.Length])) != plan.OldManifest)
                throw new InvalidDataException("程序清单与本次升级不匹配。");
        }

        // Preflight the entire closed set before writing. A stopped migration
        // can resume only from known old/new bytes, never from a local edit.
        var writes = new List<(string Path, byte[] Contents)>();
        var obsolete = new List<string>();
        foreach (var name in plan.Before.Keys.Union(plan.After.Keys))
        {
            var path = SafePath(root, name);
            var found = File.Exists(path) ? Hash(File.ReadAllBytes(path)) : null;
            var had = plan.Before.TryGetValue(name, out var old);
            var keep = plan.After.TryGetValue(name, out var updated);
            if (found == (keep ? Hash(updated!) : null)) continue;
            if (complete || found != (had ? old : null))
                throw new InvalidDataException($"本机版本文件有变动，已保留原件：{name}");
            if (keep) writes.Add((path, updated!));
            else obsolete.Add(path);
        }
        foreach (var item in writes) Replace(item.Path, item.Contents);
        foreach (var path in obsolete) File.Delete(path);
        if (desktop)
        {
            var legacy = SafePath(root, "runtime/python/Lib/site-packages/prompt_hub-1.4.0.dist-info");
            if (Directory.Exists(legacy) && !Directory.EnumerateFileSystemEntries(legacy).Any())
                Directory.Delete(legacy);
        }
        if (!complete) Replace(manifest, plan.FinalManifest);
        UpdateRegistration(root, desktop);
        File.Delete(marker);
    }

    private static void UpdateRegistration(string root, bool desktop)
    {
        if (!OperatingSystem.IsWindows()) return;
        var id = desktop ? "{D85005E7-FC6D-47D4-9C08-AD92C2AD32D0}" : "{05E960F7-13CC-4383-8A57-06559F3CC409}";
        using var key = Registry.CurrentUser.OpenSubKey(
            @"Software\Microsoft\Windows\CurrentVersion\Uninstall\" + id + "_is1", writable: true);
        if (key?.GetValue("InstallLocation") is not string directory ||
            !string.Equals(Path.TrimEndingDirectorySeparator(directory), Path.TrimEndingDirectorySeparator(root),
                StringComparison.OrdinalIgnoreCase)) return;
        key.SetValue("DisplayVersion", "1.4.1");
        key.SetValue("DisplayName", (desktop ? "Soda Prompt Hub" : "Soda Compute Worker") + " version 1.4.1");
    }
}
