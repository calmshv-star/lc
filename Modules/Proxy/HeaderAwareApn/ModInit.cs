using Shared.Models.Base;
using Shared.Models.Events;
using Shared.Models.Module;
using Shared.Models.Module.Interfaces;
using Shared.Services;
using System;
using System.Buffers.Text;
using System.Collections.Generic;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace HeaderAwareApn;

public sealed class ModInit : IModuleLoaded
{
    const int MaxHeaderValueBytes = 4_096;
    const int MaxHeadersBytes = 12_288;
    const int MaxTokenChars = 24_000;

    static readonly HashSet<string> allowedPlugins = new(StringComparer.OrdinalIgnoreCase)
    {
        "Zetflix",
        "ZetflixDB",
        "VideoDB",
        "HDVB",
        "Kinobase",
        "Spectre",
        "Phantom",
        "Collaps",
        "Vibix",
        "Alloha",
        "showyeng",
        "RutubeMovie",
        "VkMovie",
        "CDNvideohub",
        "Kinotochka"
    };

    static readonly HashSet<string> allowedHeaders = new(StringComparer.OrdinalIgnoreCase)
    {
        "accept",
        "accept-language",
        "accepts-controls",
        "authorizations",
        "cache-control",
        "cookie",
        "dnt",
        "origin",
        "pragma",
        "priority",
        "referer",
        "sec-ch-ua",
        "sec-ch-ua-mobile",
        "sec-ch-ua-platform",
        "sec-fetch-dest",
        "sec-fetch-mode",
        "sec-fetch-site",
        "sec-fetch-storage-access",
        "sec-fetch-user",
        "upgrade-insecure-requests",
        "user-agent",
        "x-csrf-token"
    };

    static RuntimeState state;

    public void Loaded(InitspaceModel baseconf)
    {
        updateConf();
        EventListener.UpdateInitFile += updateConf;
        EventListener.HostStreamProxy += Rewrite;
    }

    public void Dispose()
    {
        EventListener.UpdateInitFile -= updateConf;
        EventListener.HostStreamProxy -= Rewrite;
    }

    void updateConf()
    {
        try
        {
            var conf = ModuleInvoke.Init("HeaderAwareApn", new HeaderAwareApnConf());
            string host = conf?.host?.Trim().TrimEnd('/');
            string secret = conf?.secret?.Trim();

            if (conf?.enable != true ||
                string.IsNullOrEmpty(host) ||
                string.IsNullOrEmpty(secret) ||
                secret.Length < 32 ||
                !Uri.TryCreate(host, UriKind.Absolute, out Uri hostUri) ||
                (hostUri.Scheme != Uri.UriSchemeHttp && hostUri.Scheme != Uri.UriSchemeHttps))
            {
                state = null;
                return;
            }

            state = new RuntimeState(
                host,
                Encoding.UTF8.GetBytes(secret),
                SHA256.HashData(Encoding.UTF8.GetBytes(secret)),
                Math.Clamp(conf.ttl, 300, 21_600)
            );
        }
        catch
        {
            state = null;
        }
    }

    static string Rewrite(EventHostStreamProxy e)
    {
        try
        {
            RuntimeState current = state;
            string plugin = e?.conf?.plugin;

            if (current == null || string.IsNullOrEmpty(plugin) || !allowedPlugins.Contains(plugin))
                return null;

            plugin = CanonicalPlugin(e, plugin);

            bool hlsHint =
                HasTypeMarker(e.uri, ".m3u8") ||
                IsAllohaPlugin(plugin) ||
                plugin.Equals("RutubeMovie", StringComparison.OrdinalIgnoreCase) ||
                plugin.Equals("CDNvideohub", StringComparison.OrdinalIgnoreCase) ||
                plugin.Equals("Phantom", StringComparison.OrdinalIgnoreCase) ||
                plugin.Equals("Spectre", StringComparison.OrdinalIgnoreCase);
            if (HasTypeMarker(e.uri, ".mpd"))
                return null;

            if (!TryTargets(e.uri, IsAllohaPlugin(plugin), out Uri target, out Uri reserve))
                return null;

            Dictionary<string, string> headers = BuildHeaders(e);
            if (headers == null)
                return null;

            if ((plugin.Equals("Phantom", StringComparison.OrdinalIgnoreCase) ||
                 plugin.Equals("Spectre", StringComparison.OrdinalIgnoreCase)) &&
                (!headers.ContainsKey("accepts-controls") ||
                 !headers.ContainsKey("authorizations")))
            {
                return null;
            }

            if (!TryBuildMetadata(e, plugin, out Dictionary<string, string> metadata))
                return null;

            var tokenObject = new InitialToken
            {
                v = 3,
                p = plugin,
                o = target.GetLeftPart(UriPartial.Authority),
                h = headers.Count > 0 ? headers : null,
                m = metadata,
                u = target.AbsoluteUri,
                r = reserve?.AbsoluteUri
            };

            byte[] cleartext = JsonSerializer.SerializeToUtf8Bytes(tokenObject);
            byte[] nonce = RandomNumberGenerator.GetBytes(12);
            byte[] ciphertext = new byte[cleartext.Length];
            byte[] tag = new byte[16];

            using (var aes = new AesGcm(current.encryptionKey, tag.Length))
                aes.Encrypt(nonce, cleartext, ciphertext, tag);

            byte[] envelope = new byte[nonce.Length + ciphertext.Length + tag.Length];
            Buffer.BlockCopy(nonce, 0, envelope, 0, nonce.Length);
            Buffer.BlockCopy(ciphertext, 0, envelope, nonce.Length, ciphertext.Length);
            Buffer.BlockCopy(tag, 0, envelope, nonce.Length + ciphertext.Length, tag.Length);

            string opaque = Base64Url.EncodeToString(envelope);

            if (opaque.Length == 0 || opaque.Length > MaxTokenChars)
                return null;

            string kind =
                hlsHint ||
                target.AbsolutePath.EndsWith(".m3u8", StringComparison.OrdinalIgnoreCase) ||
                target.AbsolutePath.EndsWith(".m3u", StringComparison.OrdinalIgnoreCase)
                ? "hls"
                : "media";

            long expires = DateTimeOffset.UtcNow.AddSeconds(current.ttl).ToUnixTimeSeconds();
            string canonical = $"v3\ninit\n{kind}\n{expires}\n{opaque}";
            string signature = Base64Url.EncodeToString(HMACSHA256.HashData(
                current.key,
                Encoding.UTF8.GetBytes(canonical)
            ));

            string suffix = kind == "hls" ? ".m3u8" : MediaSuffix(target);
            return $"{current.host}/apn/v3/init/{kind}/{expires}/{signature}/{opaque}{suffix}";
        }
        catch
        {
            return null;
        }
    }

    static Dictionary<string, string> BuildHeaders(EventHostStreamProxy e)
    {
        var result = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);

        bool exactBrowserHeaders =
            e?.conf?.plugin?.Equals("Phantom", StringComparison.OrdinalIgnoreCase) == true ||
            e?.conf?.plugin?.Equals("Spectre", StringComparison.OrdinalIgnoreCase) == true;

        if (!exactBrowserHeaders)
        {
            AddHeaders(result, e.conf.headers);
            AddHeaders(result, e.conf.headers_stream);
        }

        if (e.headers != null)
        {
            foreach (HeadersModel header in e.headers)
                AddHeader(result, header?.name, header?.val);
        }

        int totalBytes = 0;
        var normalized = new Dictionary<string, string>(result.Count, StringComparer.Ordinal);

        foreach (var header in result)
        {
            string name = header.Key.ToLowerInvariant();
            string value = header.Value;
            int valueBytes = Encoding.UTF8.GetByteCount(value);

            if (valueBytes > MaxHeaderValueBytes)
                return null;

            totalBytes += Encoding.UTF8.GetByteCount(name) + valueBytes;
            if (totalBytes > MaxHeadersBytes)
                return null;

            normalized[name] = value;
        }

        return normalized;
    }

    static void AddHeaders(Dictionary<string, string> target, IReadOnlyDictionary<string, string> source)
    {
        if (source == null)
            return;

        foreach (var header in source)
            AddHeader(target, header.Key, header.Value);
    }

    static void AddHeader(Dictionary<string, string> target, string name, string value)
    {
        if (string.IsNullOrWhiteSpace(name) || !allowedHeaders.Contains(name))
            return;

        if (string.IsNullOrWhiteSpace(value) ||
            value.StartsWith("encrypt:", StringComparison.OrdinalIgnoreCase) ||
            value.Contains('{') ||
            value.IndexOfAny(['\0', '\r', '\n']) >= 0)
        {
            target.Remove(name);
            return;
        }

        target[name] = value.Trim();
    }

    static bool TryTarget(string link, out Uri target)
    {
        if (!Uri.TryCreate(link, UriKind.Absolute, out target))
            return false;

        if ((target.Scheme != Uri.UriSchemeHttp && target.Scheme != Uri.UriSchemeHttps) ||
            !string.IsNullOrEmpty(target.UserInfo) ||
            string.IsNullOrEmpty(target.Host))
        {
            target = null;
            return false;
        }

        return true;
    }

    static bool TryTargets(string uri, bool allowReserve, out Uri target, out Uri reserve)
    {
        target = null;
        reserve = null;

        if (string.IsNullOrWhiteSpace(uri))
            return false;

        int separator = uri.IndexOf(" or ", StringComparison.OrdinalIgnoreCase);
        if (!allowReserve || separator < 0)
            return TryTarget(CleanStreamUri(uri), out target);

        // Alloha emits exactly "<primary> or <reserve>". Reject ambiguous input
        // so a malformed fallback cannot silently be sent to a different host.
        if (uri.IndexOf(" or ", separator + 4, StringComparison.OrdinalIgnoreCase) >= 0)
            return false;

        string primaryLink = CleanStreamUri(uri[..separator]);
        string reserveLink = CleanStreamUri(uri[(separator + 4)..]);

        if (!TryTarget(primaryLink, out target) || !TryTarget(reserveLink, out reserve))
        {
            target = null;
            reserve = null;
            return false;
        }

        if (target.AbsoluteUri.Equals(reserve.AbsoluteUri, StringComparison.Ordinal))
            reserve = null;

        return true;
    }

    static bool IsAllohaPlugin(string plugin)
        => plugin.Equals("alloha", StringComparison.OrdinalIgnoreCase) ||
           plugin.Equals("showyeng", StringComparison.OrdinalIgnoreCase);

    static string CanonicalPlugin(EventHostStreamProxy e, string plugin)
    {
        if (plugin.Equals("showyeng", StringComparison.OrdinalIgnoreCase))
            return "showyeng";

        if (!plugin.Equals("alloha", StringComparison.OrdinalIgnoreCase))
            return plugin;

        string path = e?.httpContext?.Request?.Path.Value;
        return path?.StartsWith("/lite/showyeng", StringComparison.OrdinalIgnoreCase) == true
            ? "showyeng"
            : "alloha";
    }

    static string CleanStreamUri(string uri)
    {
        if (string.IsNullOrWhiteSpace(uri))
            return null;

        int fragment = uri.IndexOf('#');
        int separator = uri.IndexOf(' ');
        int cut = fragment < 0 ? separator :
                  separator < 0 ? fragment :
                  Math.Min(fragment, separator);

        return (cut > 0 ? uri[..cut] : uri).Trim();
    }

    static bool HasTypeMarker(string uri, string marker)
    {
        if (string.IsNullOrWhiteSpace(uri) || string.IsNullOrEmpty(marker))
            return false;

        int separator = uri.IndexOf(" or ", StringComparison.OrdinalIgnoreCase);
        string first = separator > 0 ? uri[..separator] : uri;
        int fragment = first.IndexOf('#');

        if (fragment < 0)
            return false;

        return first[(fragment + 1)..]
            .Trim()
            .StartsWith(marker, StringComparison.OrdinalIgnoreCase);
    }

    static bool TryBuildMetadata(
        EventHostStreamProxy e,
        string plugin,
        out Dictionary<string, string> metadata)
    {
        var values = new Dictionary<string, string>(StringComparer.Ordinal);
        metadata = null;

        if (e?.conf?.maxquality > 0)
        {
            if (!StreamQualityCap.IsValid(e.conf.maxquality))
                return false;

            values["q"] = e.conf.maxquality.ToString(CultureInfo.InvariantCulture);
        }

        if (!plugin.Equals("Spectre", StringComparison.OrdinalIgnoreCase))
        {
            metadata = values.Count > 0 ? values : null;
            return true;
        }

        bool hasSpectreMetadata = false;

        if (e?.headers != null)
        {
            foreach (HeadersModel header in e.headers)
            {
                string key = header?.name?.ToLowerInvariant() switch
                {
                    "x-apn-session" => "s",
                    "x-apn-control" => "t",
                    "x-apn-resolution" => "r",
                    _ => null
                };

                if (key == null)
                    continue;

                hasSpectreMetadata = true;
                string value = header.val?.Trim();
                int maxLength = key == "r" ? 16 : 128;

                if (!IsSafeMetadataValue(value, maxLength))
                    return false;

                values[key] = value;
            }
        }

        if (hasSpectreMetadata &&
            (!values.ContainsKey("s") ||
             !values.ContainsKey("t") ||
             !values.ContainsKey("r")))
        {
            return false;
        }

        metadata = values.Count > 0 ? values : null;
        return true;
    }

    static bool IsSafeMetadataValue(string value, int maxLength)
    {
        if (string.IsNullOrEmpty(value) || value.Length > maxLength)
            return false;

        foreach (char c in value)
        {
            if (!char.IsAsciiLetterOrDigit(c) &&
                c != '-' && c != '_' && c != '.' && c != ':')
            {
                return false;
            }
        }

        return true;
    }

    static string MediaSuffix(Uri target)
    {
        string path = target?.AbsolutePath;
        if (string.IsNullOrEmpty(path))
            return string.Empty;

        int slash = path.LastIndexOf('/');
        int dot = path.LastIndexOf('.');
        if (dot <= slash || path.Length - dot > 9)
            return string.Empty;

        string suffix = path[dot..].ToLowerInvariant();
        return suffix is ".ts" or ".m4s" or ".mp4" or ".m4a" or
            ".aac" or ".mp3" or ".webm" or ".vtt" or ".srt" or
            ".key" or ".bin"
            ? suffix
            : string.Empty;
    }

    sealed record RuntimeState(string host, byte[] key, byte[] encryptionKey, int ttl);

    sealed class InitialToken
    {
        public int v { get; set; }

        public string p { get; set; }

        public string o { get; set; }

        public Dictionary<string, string> h { get; set; }

        public Dictionary<string, string> m { get; set; }

        public string u { get; set; }

        public string r { get; set; }
    }
}
