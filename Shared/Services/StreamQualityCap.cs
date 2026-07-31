using System;

namespace Shared.Services;

/// <summary>
/// Shared parsing rules for the per-provider maximum video-height policy.
/// Unknown qualities are rejected when a cap is active.
/// </summary>
public static class StreamQualityCap
{
    public const int MaximumSupportedHeight = 4320;

    public static bool IsEnabled(int maxquality)
        => maxquality > 0;

    public static bool IsValid(int maxquality)
        => maxquality > 0 && maxquality <= MaximumSupportedHeight;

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

        int value = 0;
        int digits = 0;

        foreach (char c in quality)
        {
            if (char.IsAsciiDigit(c))
            {
                if (digits == 4)
                    return false;

                value = checked((value * 10) + (c - '0'));
                digits++;
                continue;
            }

            if (digits > 0)
                break;
        }

        if (digits == 0 || value <= 0 || value > MaximumSupportedHeight)
            return false;

        height = value;
        return true;
    }
}
