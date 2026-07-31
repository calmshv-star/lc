using System;
using System.Text;
using System.Text.RegularExpressions;

namespace Vibix;

public static class HlsPlaylistRewriter
{
    static readonly Regex UriAttributeRegex = new(
        @"(?<prefix>(?:^|[:,])\s*URI\s*=\s*)(?:(?<quote>[""'])(?<quoted>.*?)\k<quote>|(?<unquoted>[^,\s]+))",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled
    );

    public static string Rewrite(
        string playlist,
        Uri playlistUri,
        Func<string, string> rewrite)
    {
        if (string.IsNullOrEmpty(playlist))
            return playlist;

        if (playlistUri == null || !playlistUri.IsAbsoluteUri ||
            !IsHttp(playlistUri))
        {
            throw new ArgumentException("An absolute HTTP(S) playlist URI is required.", nameof(playlistUri));
        }

        ArgumentNullException.ThrowIfNull(rewrite);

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
