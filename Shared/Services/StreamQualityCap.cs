using System;
using System.Text.RegularExpressions;

namespace Shared.Services;

/// <summary>
/// Shared parsing rules for the per-provider maximum video-height policy.
/// Unknown qualities are rejected when a cap is active.
/// </summary>
public static class StreamQualityCap
{
    public const int MaximumSupportedHeight = 4320;

    static readonly Regex ExplicitHeightRegex = new(
        @"(?<![A-Za-z0-9])(?<height>144|240|360|480|576|720|1080|1440|2160|4320)\s*p(?![A-Za-z0-9])",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled
    );

    static readonly Regex ResolutionRegex = new(
        @"(?<![0-9])[0-9]{2,5}\s*[x×]\s*(?<height>144|240|360|480|576|720|1080|1440|2160|4320)(?![0-9])",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled
    );

    static readonly Regex AliasRegex = new(
        @"(?<![A-Za-z0-9])(?<alias>SD|HD|FHD|QHD|UHD|2K|4K|8K)(?![A-Za-z0-9])",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled
    );

    static readonly Regex ExactHeightRegex = new(
        @"^\s*(?<height>144|240|360|480|576|720|1080|1440|2160|4320)\s*$",
        RegexOptions.CultureInvariant | RegexOptions.Compiled
    );

    public static bool IsEnabled(int maxquality)
        => maxquality > 0;

    public static bool IsValid(int maxquality)
        => maxquality > 0 && maxquality <= MaximumSupportedHeight;

    internal static int ClampRequestedMaximum(int serverMaximum, int requestedMaximum)
    {
        if (serverMaximum <= 0)
            return requestedMaximum;

        if (requestedMaximum <= 0)
            return serverMaximum;

        return Math.Min(serverMaximum, requestedMaximum);
    }

    public static bool Allows(int height, int maxquality)
        => !IsEnabled(maxquality) || (height > 0 && height <= maxquality);

    public static bool Allows(string quality, int maxquality)
    {
        if (!IsEnabled(maxquality))
            return true;

        return TryParseHeight(quality, out int height) && height <= maxquality;
    }

    public static string DisplayMaximum(int advertisedHeight, int maxquality)
    {
        int effectiveHeight = IsValid(maxquality)
            ? Math.Min(advertisedHeight, maxquality)
            : advertisedHeight;

        return $"{effectiveHeight}p";
    }

    public static bool TryParseHeight(string quality, out int height)
    {
        height = 0;
        if (string.IsNullOrWhiteSpace(quality))
            return false;

        int candidate = 0;
        bool ambiguous = false;

        void add(int value)
        {
            if (candidate == 0)
                candidate = value;
            else if (candidate != value)
                ambiguous = true;
        }

        foreach (Match match in ExplicitHeightRegex.Matches(quality))
            add(int.Parse(match.Groups["height"].Value));

        foreach (Match match in ResolutionRegex.Matches(quality))
            add(int.Parse(match.Groups["height"].Value));

        foreach (Match match in AliasRegex.Matches(quality))
        {
            add(match.Groups["alias"].Value.ToUpperInvariant() switch
            {
                "SD" => 480,
                "HD" => 720,
                "FHD" => 1080,
                "QHD" or "2K" => 1440,
                "UHD" or "4K" => 2160,
                "8K" => 4320,
                _ => 0
            });
        }

        Match exact = ExactHeightRegex.Match(quality);
        if (exact.Success)
            add(int.Parse(exact.Groups["height"].Value));

        if (ambiguous || candidate <= 0 || candidate > MaximumSupportedHeight)
            return false;

        height = candidate;
        return true;
    }
}
