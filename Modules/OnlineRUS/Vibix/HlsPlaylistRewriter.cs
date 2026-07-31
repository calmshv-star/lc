using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using Shared.Services;

namespace Vibix;

public static class HlsPlaylistRewriter
{
    static readonly Regex UriAttributeRegex = new(
        @"(?<prefix>(?:^|[:,])\s*URI\s*=\s*)(?:(?<quote>[""'])(?<quoted>.*?)\k<quote>|(?<unquoted>[^,\s]+))",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled
    );

    static readonly Regex ResolutionValueRegex = new(
        @"^(?<width>[0-9]+)[xX](?<height>[0-9]+)$",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled
    );

    static readonly Regex Mp4aCodecRegex = new(
        @"^mp4a(?:\.[0-9a-f]{2}(?:\.[0-9]+)?)?$",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled
    );

    const int MaximumDimension = 65535;

    readonly record struct HlsAttribute(string Value, bool Quoted);

    public static string Rewrite(
        string playlist,
        Uri playlistUri,
        Func<string, string> rewrite,
        int maxquality = 0)
    {
        if (string.IsNullOrEmpty(playlist))
            return playlist;

        if (playlistUri == null || !playlistUri.IsAbsoluteUri ||
            !IsHttp(playlistUri))
        {
            throw new ArgumentException("An absolute HTTP(S) playlist URI is required.", nameof(playlistUri));
        }

        ArgumentNullException.ThrowIfNull(rewrite);

        playlist = FilterMasterPlaylist(playlist, maxquality);

        var output = new StringBuilder(playlist.Length + 256);
        int cursor = 0;

        while (cursor < playlist.Length)
        {
            int lineEnd = cursor;
            while (lineEnd < playlist.Length &&
                   playlist[lineEnd] != '\r' &&
                   playlist[lineEnd] != '\n')
            {
                lineEnd++;
            }

            output.Append(RewriteLine(playlist[cursor..lineEnd], playlistUri, rewrite));

            if (lineEnd < playlist.Length)
            {
                if (playlist[lineEnd] == '\r' &&
                    lineEnd + 1 < playlist.Length &&
                    playlist[lineEnd + 1] == '\n')
                {
                    output.Append("\r\n");
                    cursor = lineEnd + 2;
                }
                else
                {
                    output.Append(playlist[lineEnd]);
                    cursor = lineEnd + 1;
                }
            }
            else
            {
                cursor = lineEnd;
            }
        }

        return output.ToString();
    }

    static string FilterMasterPlaylist(string playlist, int maxquality)
    {
        if (!StreamQualityCap.IsEnabled(maxquality))
            return playlist;

        string newline = playlist.Contains("\r\n", StringComparison.Ordinal) ? "\r\n" : "\n";
        string[] lines = Regex.Split(playlist, "\r?\n");
        bool hasPrimary = false;
        bool hasIframe = false;

        foreach (string line in lines)
        {
            string tag = TagName(line);
            hasPrimary |= tag == "#EXT-X-STREAM-INF";
            hasIframe |= tag == "#EXT-X-I-FRAME-STREAM-INF";
        }

        if (!hasPrimary && !hasIframe)
            return playlist;

        var output = new List<string>(lines.Length);
        int keptPrimary = 0;
        int keptIframe = 0;

        for (int i = 0; i < lines.Length; i++)
        {
            string line = lines[i];
            string tag = TagName(line);

            if (tag == "#EXT-X-STREAM-INF")
            {
                int uriIndex = VariantUriIndex(lines, i);
                bool parsed = TryParseAttributeList(line, out Dictionary<string, HlsAttribute> attributes);
                bool hasResolution = parsed && attributes.ContainsKey("RESOLUTION");
                int height = 0;
                bool validResolution = hasResolution && TryResolutionHeight(attributes, out height);
                if (parsed &&
                    ((validResolution && StreamQualityCap.Allows(height, maxquality)) ||
                     (!hasResolution && IsAudioOnlyVariant(attributes))))
                {
                    keptPrimary++;
                    output.Add(line);
                }
                else
                {
                    i = uriIndex;
                }

                continue;
            }

            if (tag == "#EXT-X-I-FRAME-STREAM-INF")
            {
                if (TryParseAttributeList(line, out Dictionary<string, HlsAttribute> attributes) &&
                    TryResolutionHeight(attributes, out int height) &&
                    StreamQualityCap.Allows(height, maxquality))
                {
                    keptIframe++;
                    output.Add(line);
                }

                continue;
            }

            output.Add(line);
        }

        if ((hasPrimary && keptPrimary == 0) ||
            (!hasPrimary && hasIframe && keptIframe == 0))
        {
            throw new InvalidOperationException("HLS master has no variant within the configured quality cap.");
        }

        return string.Join(newline, output);
    }

    static string TagName(string line)
    {
        string trimmed = line.Trim();
        int colon = trimmed.IndexOf(':');
        return (colon < 0 ? trimmed : trimmed[..colon]).ToUpperInvariant();
    }

    static int VariantUriIndex(string[] lines, int streamInfoIndex)
    {
        for (int i = streamInfoIndex + 1; i < lines.Length; i++)
        {
            string trimmed = lines[i].Trim();
            if (trimmed.Length == 0)
                continue;

            if (trimmed[0] == '#')
                break;

            return i;
        }

        throw new InvalidOperationException("HLS variant is missing its URI.");
    }

    static bool TryParseAttributeList(
        string line,
        out Dictionary<string, HlsAttribute> attributes)
    {
        attributes = new Dictionary<string, HlsAttribute>(StringComparer.OrdinalIgnoreCase);

        int colon = line.IndexOf(':');
        if (colon < 0)
            return false;

        ReadOnlySpan<char> text = line.AsSpan(colon + 1);
        int cursor = 0;
        SkipWhitespace(text, ref cursor);

        if (cursor >= text.Length)
            return false;

        while (cursor < text.Length)
        {
            int keyStart = cursor;
            while (cursor < text.Length && IsAttributeKeyCharacter(text[cursor]))
                cursor++;

            if (cursor == keyStart)
                return false;

            string key = text[keyStart..cursor].ToString();
            SkipWhitespace(text, ref cursor);

            if (cursor >= text.Length || text[cursor] != '=')
                return false;

            cursor++;
            SkipWhitespace(text, ref cursor);
            if (cursor >= text.Length)
                return false;

            bool quoted = text[cursor] == '"';
            string value;

            if (quoted)
            {
                char quote = text[cursor++];
                int valueStart = cursor;
                while (cursor < text.Length && text[cursor] != quote)
                    cursor++;

                if (cursor >= text.Length)
                    return false;

                value = text[valueStart..cursor].ToString();
                cursor++;
                SkipWhitespace(text, ref cursor);

                if (cursor < text.Length && text[cursor] != ',')
                    return false;
            }
            else
            {
                int valueStart = cursor;
                while (cursor < text.Length && text[cursor] != ',')
                {
                    if (text[cursor] is '"' or '\'')
                        return false;

                    cursor++;
                }

                value = text[valueStart..cursor].Trim().ToString();
                if (value.Length == 0)
                    return false;
            }

            if (!attributes.TryAdd(key, new HlsAttribute(value, quoted)))
                return false;

            if (cursor >= text.Length)
                return true;

            cursor++;
            SkipWhitespace(text, ref cursor);
            if (cursor >= text.Length)
                return false;
        }

        return attributes.Count > 0;
    }

    static void SkipWhitespace(ReadOnlySpan<char> text, ref int cursor)
    {
        while (cursor < text.Length && char.IsWhiteSpace(text[cursor]))
            cursor++;
    }

    static bool IsAttributeKeyCharacter(char value)
    {
        return value is >= 'A' and <= 'Z' or >= 'a' and <= 'z' or >= '0' and <= '9' or '-';
    }

    static bool TryResolutionHeight(
        Dictionary<string, HlsAttribute> attributes,
        out int height)
    {
        height = 0;
        if (!attributes.TryGetValue("RESOLUTION", out HlsAttribute resolution) || resolution.Quoted)
            return false;

        Match match = ResolutionValueRegex.Match(resolution.Value);
        return match.Success &&
            int.TryParse(match.Groups["width"].Value, out int width) &&
            width is > 0 and <= MaximumDimension &&
            int.TryParse(match.Groups["height"].Value, out height) &&
            height is > 0 and <= MaximumDimension;
    }

    static bool IsAudioOnlyVariant(Dictionary<string, HlsAttribute> attributes)
    {
        if (!attributes.TryGetValue("CODECS", out HlsAttribute codecsAttribute) ||
            !codecsAttribute.Quoted ||
            attributes.ContainsKey("VIDEO") ||
            attributes.ContainsKey("FRAME-RATE") ||
            attributes.ContainsKey("VIDEO-RANGE") ||
            attributes.ContainsKey("HDCP-LEVEL") ||
            attributes.ContainsKey("SUPPLEMENTAL-CODECS") ||
            attributes.ContainsKey("REQ-VIDEO-LAYOUT"))
        {
            return false;
        }

        string[] values = codecsAttribute.Value.Split(',', StringSplitOptions.TrimEntries);
        return values.Length > 0 && values.All(value => value.Length > 0 && IsAudioCodec(value));
    }

    static bool IsAudioCodec(string codec)
    {
        return Mp4aCodecRegex.IsMatch(codec) ||
            codec.Equals("ac-3", StringComparison.OrdinalIgnoreCase) ||
            codec.Equals("ec-3", StringComparison.OrdinalIgnoreCase) ||
            codec.Equals("opus", StringComparison.OrdinalIgnoreCase) ||
            codec.Equals("vorbis", StringComparison.OrdinalIgnoreCase) ||
            codec.Equals("flac", StringComparison.OrdinalIgnoreCase);
    }

    static string RewriteLine(
        string line,
        Uri playlistUri,
        Func<string, string> rewrite)
    {
        int start = 0;
        while (start < line.Length && char.IsWhiteSpace(line[start]))
            start++;

        if (start < line.Length && line[start] == '\uFEFF')
            start++;

        if (start >= line.Length)
            return line;

        if (line[start] == '#')
        {
            return UriAttributeRegex.Replace(line, match =>
            {
                Group quoted = match.Groups["quoted"];
                string reference = quoted.Success
                    ? quoted.Value
                    : match.Groups["unquoted"].Value;
                string replacement = RewriteReference(reference, playlistUri, rewrite);

                if (replacement == reference)
                    return match.Value;

                string prefix = match.Groups["prefix"].Value;
                string quote = match.Groups["quote"].Value;
                return quote.Length == 0
                    ? prefix + replacement
                    : prefix + quote + replacement + quote;
            });
        }

        int end = line.Length;
        while (end > start && char.IsWhiteSpace(line[end - 1]))
            end--;

        string reference = line[start..end];
        string rewritten = RewriteReference(reference, playlistUri, rewrite);
        return rewritten == reference
            ? line
            : line[..start] + rewritten + line[end..];
    }

    static string RewriteReference(
        string reference,
        Uri playlistUri,
        Func<string, string> rewrite)
    {
        if (string.IsNullOrWhiteSpace(reference) ||
            reference.Contains("{$", StringComparison.Ordinal) ||
            !Uri.TryCreate(playlistUri, reference, out Uri resolved) ||
            !IsHttp(resolved))
        {
            return reference;
        }

        string rewritten = rewrite(resolved.AbsoluteUri);
        return string.IsNullOrWhiteSpace(rewritten) ? reference : rewritten;
    }

    static bool IsHttp(Uri uri)
        => uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps;
}
