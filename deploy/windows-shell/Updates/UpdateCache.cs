using System.Text.Json;

namespace SodaPromptHub.Updates;

internal sealed record UpdatePreferences(
    bool Automatic = true, DateTimeOffset NextCheck = default,
    int DeferredRevision = 0, DateTimeOffset RemindAfter = default)
{
    internal bool Due(DateTimeOffset now) => Automatic && now >= NextCheck;
    internal bool CanNotify(int revision, DateTimeOffset now) =>
        Automatic && (revision != DeferredRevision || now >= RemindAfter);
}

// Store the original signed file, not an executable or an extracted payload.
// Every use, including after a restart, verifies the signature and the whole body.
internal sealed class UpdateCache
{
    private readonly string product;
    private readonly string version;
    private readonly string directory;
    private readonly Func<string, int, CancellationToken, IProgress<long>?, Task<byte[]>> fetch;
    private string SettingsFile => Path.Combine(directory, "preferences.json");
    private string PackageFile => Path.Combine(directory, "pending.sodapatch");
    internal UpdatePreferences Preferences { get; private set; }

    internal UpdateCache(string product, string version, string localData,
        Func<string, int, CancellationToken, IProgress<long>?, Task<byte[]>>? fetch = null)
    {
        this.product = product;
        this.version = version;
        this.fetch = fetch ?? ((name, limit, token, progress) =>
            UpdateCatalog.FetchAsync(version, name, limit, token, progress));
        directory = Path.Combine(localData, "Soda Prompt Hub", "Updates", product, version);
        Preferences = new();
        try
        {
            if (File.Exists(SettingsFile) && new FileInfo(SettingsFile).Length < 8192)
                Preferences = JsonSerializer.Deserialize<UpdatePreferences>(File.ReadAllBytes(SettingsFile)) ?? new();
            else if (!File.Exists(SettingsFile) && version == "1.4.1")
            {
                // Keep the opt-out, but never inherit a pending package, snooze or timer from a different version.
                var previous = Path.Combine(localData, "Soda Prompt Hub", "Updates", product, "1.4.0", "preferences.json");
                if (File.Exists(previous) && new FileInfo(previous).Length < 8192 &&
                    JsonSerializer.Deserialize<UpdatePreferences>(File.ReadAllBytes(previous)) is { Automatic: false })
                    Preferences = new UpdatePreferences(Automatic: false);
            }
        }
        catch (Exception e) when (e is IOException or JsonException or UnauthorizedAccessException) { }
    }

    private static void Save(string path, byte[] data, CancellationToken token)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var temp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            File.WriteAllBytes(temp, data);
            token.ThrowIfCancellationRequested();
            File.Move(temp, path, true);
        }
        finally { File.Delete(temp); }
    }

    internal void SetPreferences(UpdatePreferences value)
    {
        Preferences = value;
        Save(SettingsFile, JsonSerializer.SerializeToUtf8Bytes(value), CancellationToken.None);
    }

    internal void Snooze(int revision, DateTimeOffset now) =>
        SetPreferences(Preferences with { DeferredRevision = revision, RemindAfter = now.AddDays(1) });

    internal async Task<UpdateCatalog?> CheckAsync(CancellationToken token)
    {
        byte[] data;
        try
        {
            data = await fetch($"Soda-{product}-{version}.json", UpdateCatalog.HeaderLimit, token, null);
        }
        catch (HttpRequestException error) when (error.StatusCode == System.Net.HttpStatusCode.NotFound)
        {
            return null;
        }
        token.ThrowIfCancellationRequested();
        return UpdateCatalog.Verify(data, product, version);
    }

    private static byte[] ReadPackage(string path)
    {
        using var stream = File.OpenRead(path);
        if (stream.Length > UpdateCatalog.MaxSize + UpdateCatalog.HeaderLimit + 1)
            throw new InvalidDataException("更新包过大。");
        var bytes = new byte[checked((int)stream.Length)];
        stream.ReadExactly(bytes);
        return bytes;
    }

    internal Task<UpdateCatalog?> PendingAsync(int revision, CancellationToken token) => Task.Run(() =>
    {
        if (!File.Exists(PackageFile)) return null;
        UpdateCatalog info;
        try { info = UpdateCatalog.Open(ReadPackage(PackageFile), product, version).Info; }
        catch (Exception e) when (e is InvalidDataException or FormatException or JsonException
            or KeyNotFoundException or InvalidOperationException or System.Security.Cryptography.CryptographicException)
        {
            File.Delete(PackageFile);
            return null;
        }
        if (info.Revision > revision) return info;
        File.Delete(PackageFile);
        return null;
    }, token);

    internal async Task DownloadAsync(UpdateCatalog offered, IProgress<long> progress, CancellationToken token)
    {
        var name = $"Soda-{product}-{version}-r{offered.Revision}.sodapatch";
        var bytes = await fetch(name, checked((int)offered.Size + UpdateCatalog.HeaderLimit + 1), token, progress);
        await Task.Run(() =>
        {
            if (UpdateCatalog.Open(bytes, product, version).Info != offered)
                throw new InvalidDataException("发行页已更新，请重新检查。");
            Save(PackageFile, bytes, token);
        }, token);
    }

    internal Task<UpdateCatalog> ImportAsync(string path, int revision, CancellationToken token) =>
        Task.Run(() =>
        {
            var bytes = ReadPackage(path);
            var info = UpdateCatalog.Open(bytes, product, version).Info;
            if (info.Revision <= revision) throw new InvalidDataException("已包含这次更新，无需重复安装。");
            Save(PackageFile, bytes, token);
            return info;
        }, token);

    internal Task<byte[]> PayloadAsync(UpdateCatalog selected, CancellationToken token) => Task.Run(() =>
    {
        var package = UpdateCatalog.Open(ReadPackage(PackageFile), product, version);
        if (selected != package.Info) throw new InvalidDataException("已下载的文件发生变化，请重新检查更新。");
        return package.Payload;
    }, token);
}
