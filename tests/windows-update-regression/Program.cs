using SodaPromptHub.Updates;

if (args.Length == 4 && args[0] == "--transition")
{
    TransitionTests.Finish(args[1], args[2], args[3] == "faults");
    return;
}

// Supply the locally built release directory. No network, real settings, key or launcher required.
if (args.Length != 2) throw new ArgumentException("Expected a release folder and its base version.");
var directory = Path.GetFullPath(args[0]);
var version = args[1];
var temp = Directory.CreateTempSubdirectory("SodaUpdates-");
try
{
    ErrorLogTests.Run(temp.FullName);
    foreach (var product in new[] { "desktop", "worker" })
    {
        var now = DateTimeOffset.UtcNow;
        var downloads = 0;
        var corrupt = false;
        var asset = $"Soda-{product}-{version}";
        var feed = File.ReadAllBytes(Path.Combine(directory, asset + ".json"));
        foreach (var fallback in new[] { false, true })
        {
            var source = new ReleaseSource(fallback, feed);
            var response = await UpdateCatalog.FetchAsync(version, asset + ".json",
                UpdateCatalog.HeaderLimit, default, null, source);
            Check(UpdateCatalog.Verify(response, product, version).Revision > 0, "signed release");
            Check(source.Paths[0] == $"/cOkieeman/soda-prompt-hub/releases/download/v{version}/{asset}.json", "version tag");
            Check(source.Paths.Count == (fallback ? 2 : 1), "one fallback on 404");
            if (fallback) Check(source.Paths[1] == $"/cOkieeman/soda-prompt-hub/releases/latest/download/{asset}.json", "latest");
        }
        async Task<byte[]> Fetch(string name, int limit, CancellationToken token, IProgress<long>? progress)
        {
            var data = await File.ReadAllBytesAsync(Path.Combine(directory, name), token);
            Check(data.Length <= limit, "download cap");
            if (name.EndsWith(".sodapatch"))
            {
                downloads++;
                progress?.Report(data.Length);
                if (corrupt) data[^1] ^= 1;
            }
            return data;
        }

        var missing = new UpdateCache(product, version, temp.FullName, (name, limit, token, progress) =>
            UpdateCatalog.FetchAsync(version, name, limit, token, progress, new MissingAsset()));
        Check(await missing.CheckAsync(default) == null, "both catalog URLs absent");
        var offline = new UpdateCache(product, version, temp.FullName, (_, _, _, _) =>
            throw new HttpRequestException("offline", null, System.Net.HttpStatusCode.ServiceUnavailable));
        try
        {
            await offline.CheckAsync(default);
            throw new Exception("Service outage reported as an empty catalog");
        }
        catch (HttpRequestException error) when (error.StatusCode == System.Net.HttpStatusCode.ServiceUnavailable) { }
        var cache = new UpdateCache(product, version, temp.FullName, Fetch);
        Check(cache.Preferences.Due(now), "initial check");
        var offer = await cache.CheckAsync(default) ?? throw new Exception("Missing signed catalog");
        Check(downloads == 0, "checking must not start a download");
        cache.SetPreferences(cache.Preferences with { NextCheck = now.AddDays(1) });
        cache.Snooze(offer.Revision, now);
        var saved = new UpdateCache(product, version, temp.FullName, Fetch);
        Check(!saved.Preferences.Due(now.AddHours(23)), "24 hour throttle");
        Check(saved.Preferences.Due(now.AddDays(1)), "next check");
        Check(!saved.Preferences.CanNotify(offer.Revision, now), "defer through restart");
        Check(saved.Preferences.CanNotify(offer.Revision + 1, now), "defer only this revision");

        var progress = new Progress<long>();
        await Reject(() => missing.DownloadAsync(offer, progress, default));
        try
        {
            await saved.DownloadAsync(offer, progress, new CancellationToken(canceled: true));
            throw new Exception("canceled download completed");
        }
        catch (OperationCanceledException) { }
        var old = offer.Revision - 1;
        Check(await saved.PendingAsync(old, default) == null, "no partial download");
        await saved.DownloadAsync(offer, progress, default);
        var restarted = new UpdateCache(product, version, temp.FullName, Fetch);
        Check(await restarted.PendingAsync(old, default) == offer, "offline resume");
        var current = Version.Parse(version);
        var nextVersion = new Version(current.Major, current.Minor, current.Build + 1).ToString();
        var next = new UpdateCache(product, nextVersion, temp.FullName, Fetch);
        Check(await next.PendingAsync(0, default) == null, "new version must not offer the previous patch");
        var wrongFeed = new UpdateCache(product, nextVersion, temp.FullName, (_, _, _, _) => Task.FromResult(feed));
        await Reject(() => wrongFeed.CheckAsync(default));
        await Reject(() => next.ImportAsync(Path.Combine(directory, $"{asset}-r{offer.Revision}.sodapatch"), 0, default));
        Check(await restarted.PendingAsync(old, default) == offer, "new version leaves old cache intact");
        Check((await restarted.PayloadAsync(offer, default)).Length == offer.Size, "verified payload");
        Check(downloads == 1, "no duplicate download");
        corrupt = true;
        await Reject(() => restarted.DownloadAsync(offer, progress, default));
        Check(await restarted.PendingAsync(old, default) == offer, "retain previous good file");
        var file = Path.Combine(directory, $"{asset}-r{offer.Revision}.sodapatch");
        await Reject(() => restarted.ImportAsync(file, offer.Revision, default));
        var other = new UpdateCache(product == "worker" ? "desktop" : "worker", version, temp.FullName);
        await Reject(() => other.ImportAsync(file, old, default));
        Check(await restarted.PendingAsync(offer.Revision, default) == null, "remove installed package");
        Check(await restarted.ImportAsync(file, old, default) == offer, "manual import");
        var cached = Directory.EnumerateFiles(temp.FullName, "pending.sodapatch", SearchOption.AllDirectories).Single();
        using (var stream = File.OpenWrite(cached)) stream.SetLength(5);
        await Reject(() => restarted.PayloadAsync(offer, default));
        Check(await restarted.PendingAsync(old, default) == null && !File.Exists(cached), "clear corrupt cache");
        restarted.SetPreferences(restarted.Preferences with { Automatic = false });
        var off = new UpdateCache(product, version, temp.FullName);
        Check(!off.Preferences.Due(now.AddMonths(1)), "remember opt out");
        if (version == "1.4.0")
        {
            var upgraded = new UpdateCache(product, "1.4.1", temp.FullName);
            Check(!upgraded.Preferences.Automatic, "preserve opt-out across releases");
            Check(upgraded.Preferences.DeferredRevision == 0, "reset old revision snooze");
        }
        Console.WriteLine($"PASS {product} r{offer.Revision}");
    }
}
finally { temp.Delete(recursive: true); }

static void Check(bool ok, string label)
{
    if (!ok) throw new InvalidOperationException(label);
}

static async Task Reject(Func<Task> action)
{
    try { await action(); }
    catch (InvalidDataException) { return; }
    throw new InvalidOperationException("Invalid patch was accepted.");
}

internal sealed class MissingAsset : HttpMessageHandler
{
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token) =>
        Task.FromResult(new HttpResponseMessage(System.Net.HttpStatusCode.NotFound));
}

internal sealed class ReleaseSource(bool fallback, byte[] feed) : HttpMessageHandler
{
    internal List<string> Paths { get; } = new();

    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
    {
        if (request.RequestUri?.Host != "github.com") throw new InvalidOperationException("unexpected host");
        Paths.Add(request.RequestUri.AbsolutePath);
        return Task.FromResult(fallback && Paths.Count == 1
            ? new HttpResponseMessage(System.Net.HttpStatusCode.NotFound)
            : new HttpResponseMessage(System.Net.HttpStatusCode.OK) { Content = new ByteArrayContent(feed) });
    }
}
