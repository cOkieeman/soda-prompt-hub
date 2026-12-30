using System.Net;
using System.Security.Cryptography;
using System.Text.Json;

namespace SodaPromptHub.Updates;

// The public key is built into the launcher. No key or download URL is accepted
// from a WebView message, local settings, or an unsigned release description.
internal sealed record UpdateCatalog(
    string Product, string Version, int Revision, string Notes, long Size, string Sha256)
{
    internal const int HeaderLimit = 16 * 1024;
    internal const int MaxSize = 32 * 1024 * 1024;
    internal const string PublicKey = "MIIBojANBgkqhkiG9w0BAQEFAAOCAY8AMIIBigKCAYEAuCghG7lVlD0n/c4GgQ9c3wW9e4FkjAdar/i7p8POpiri826dz7kJUsOtkxjehLlGtrI5oBVqJCpci+Vn5lsxhIvc42rTe6AmHO+UsnDiUB3O/fbdDTZzUrRYk+1F9w0VpWsY1MLcf7Au30xOMd4ZyNTlPPracW7VryO3LufQLfvrv3cRn8JUigG1D2uT/5uLGEcEmeAbi/uURoe1+7bcwajsROAXns0KHtZRn2e3r5WmUoy/9KstiaovOUwwvd5zf63Hp2fxS4eDyEUfrEYx1fEWwjKoa2TBcwxtoyrzOTVb5gwm1fGgrF3bUeZimIPblfrBqrtZyBfvJsGJxI1nuU3wPQuRtGSwNf0doVv0rNgY5MECZTsOdqk3NogEoV6VpG+NAntVyTz5mnkUgD4o1PyetEQ6wOLU8pW3DWXvGhIMlonQYvH/FnOgFaA3SML4+ZQvQQaRpClD1BbOSfhCFHwxovyi0uqkIAowQRUNHTrS9JamNjyMsg2cWkh2qd9FAgMBAAE=";
    private const string Releases = "https://github.com/cOkieeman/soda-prompt-hub/releases/";

    internal static UpdateCatalog Verify(byte[] header, string product, string version)
    {
        if (header.Length > HeaderLimit) throw new InvalidDataException("更新说明过大。");
        using var doc = JsonDocument.Parse(header);
        var signed = doc.RootElement.GetProperty("data").GetBytesFromBase64();
        var signature = doc.RootElement.GetProperty("signature").GetBytesFromBase64();
        using var key = RSA.Create();
        key.ImportSubjectPublicKeyInfo(Convert.FromBase64String(PublicKey), out _);
        if (!key.VerifyData(signed, signature, HashAlgorithmName.SHA256, RSASignaturePadding.Pss))
            throw new InvalidDataException("更新签名无效，已停止。");
        var info = JsonSerializer.Deserialize<UpdateCatalog>(signed);
        if (info is null || info.Product != product || info.Version != version || info.Revision <= 0 ||
            info.Size is <= 0 or > MaxSize || info.Sha256?.Length != 64 ||
            !info.Sha256.All(Uri.IsHexDigit) || info.Notes is null || info.Notes.Length > 1500)
            throw new InvalidDataException("更新与当前产品或基础版本不匹配。");
        return info;
    }

    internal static (UpdateCatalog Info, byte[] Payload) Open(byte[] file, string product, string version)
    {
        var separator = Array.IndexOf(file, (byte)'\n');
        if (separator < 1 || separator > HeaderLimit) throw new InvalidDataException("请选择有效的 .sodapatch 文件。");
        var info = Verify(file[..separator], product, version);
        var zip = file[(separator + 1)..];
        if (zip.Length != info.Size || !Convert.ToHexString(SHA256.HashData(zip)).Equals(info.Sha256, StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("更新包不完整或校验失败，未修改任何文件。");
        return (info, zip);
    }

    internal static async Task<byte[]> FetchAsync(string version, string name, int limit,
        CancellationToken cancellation, IProgress<long>? progress, HttpMessageHandler? transport = null)
    {
        using var client = new HttpClient(transport ?? new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false });
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellation);
        timeout.CancelAfter(TimeSpan.FromSeconds(limit == HeaderLimit ? 15 : 120));
        var token = timeout.Token;
        client.DefaultRequestHeaders.UserAgent.ParseAdd("SodaPromptHub-Update/1");
        // Pre-releases may not be GitHub's Latest. Keep the old feed as a
        // fallback only for a missing asset, never for a bad signature or hash.
        var latest = false;
        var uri = new Uri($"{Releases}download/v{version}/{name}");
        for (int hop = 0; hop < 8; hop++)
        {
            if (uri.Scheme != Uri.UriSchemeHttps || !uri.IsDefaultPort || uri.UserInfo.Length > 0 ||
                (uri.Host != "github.com" && !uri.Host.EndsWith(".githubusercontent.com", StringComparison.OrdinalIgnoreCase)))
                throw new InvalidDataException("更新下载地址不受支持。");
            using var response = await client.GetAsync(uri, HttpCompletionOption.ResponseHeadersRead, token);
            if ((int)response.StatusCode is >= 300 and < 400 && response.Headers.Location is { } location)
            {
                uri = new Uri(uri, location);
                continue;
            }
            if (response.StatusCode == HttpStatusCode.NotFound && !latest)
            {
                latest = true;
                uri = new Uri($"{Releases}latest/download/{name}");
                continue;
            }
            // An absent catalog is normal before the first patch. A missing advertised package is an error.
            if (response.StatusCode == HttpStatusCode.NotFound && !name.EndsWith(".json", StringComparison.Ordinal))
                throw new InvalidDataException("发行页尚未提供这个版本的更新文件。可以从托盘菜单选择本地更新包。");
            response.EnsureSuccessStatusCode();
            if (response.Content.Headers.ContentLength > limit) throw new InvalidDataException("下载大小超出限制。");
            await using var input = await response.Content.ReadAsStreamAsync(token);
            using var bytes = new MemoryStream();
            var buffer = new byte[65536];
            int count;
            while ((count = await input.ReadAsync(buffer, token)) > 0)
            {
                if (bytes.Length + count > limit) throw new InvalidDataException("下载过大，已停止。");
                bytes.Write(buffer, 0, count);
                progress?.Report(bytes.Length);
            }
            return bytes.ToArray();
        }
        throw new InvalidDataException("更新地址跳转次数过多。");
    }
}
