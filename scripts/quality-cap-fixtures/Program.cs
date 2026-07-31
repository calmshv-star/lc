using Shared.Services;
using Vibix;

static void Check(bool condition, string name)
{
    if (!condition)
        throw new InvalidOperationException($"fixture failed: {name}");
}

Check(StreamQualityCap.TryParseHeight("4K", out int fourK) && fourK == 2160, "4K maps to 2160");
Check(StreamQualityCap.TryParseHeight("2K", out int twoK) && twoK == 1440, "2K maps to 1440");
Check(StreamQualityCap.TryParseHeight("8K", out int eightK) && eightK == 4320, "8K maps to 4320");
Check(StreamQualityCap.TryParseHeight("SD", out int sd) && sd == 480, "SD maps to 480");
Check(StreamQualityCap.TryParseHeight("HD", out int hd) && hd == 720, "HD maps to 720");
Check(StreamQualityCap.TryParseHeight("FHD", out int fhd) && fhd == 1080, "FHD maps to 1080");
Check(StreamQualityCap.TryParseHeight("UHD", out int uhd) && uhd == 2160, "UHD maps to 2160");
Check(StreamQualityCap.TryParseHeight("h264 1080p", out int h264) && h264 == 1080, "codec digits ignored");
Check(!StreamQualityCap.Allows("4K", 720), "4K denied by 720 cap");
Check(!StreamQualityCap.Allows("h264 1080p", 720), "1080p denied by 720 cap");
Check(StreamQualityCap.Allows("720p", 720), "720p allowed by 720 cap");
Check(!StreamQualityCap.TryParseHeight("h264", out _), "unknown label rejected");
Check(!StreamQualityCap.TryParseHeight("720p 1080p", out _), "ambiguous label rejected");
Check(StreamQualityCap.ClampRequestedMaximum(720, 0) == 720, "zero cannot disable server cap");
Check(StreamQualityCap.ClampRequestedMaximum(720, -1) == 720, "negative cannot disable server cap");
Check(StreamQualityCap.ClampRequestedMaximum(720, 1080) == 720, "request cannot raise server cap");
Check(StreamQualityCap.ClampRequestedMaximum(720, 360) == 360, "request may narrow server cap");
Check(StreamQualityCap.ClampRequestedMaximum(0, 1080) == 1080, "request controls disabled server cap");

var playlistUri = new Uri("https://fixture.invalid/master.m3u8");
foreach (string codec in new[] { "mp4a.40.2", "ac-3", "ec-3", "opus", "vorbis", "flac" })
{
    string audioMaster = $"#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=192000,CODECS=\"{codec}\"\naudio.m3u8";
    string rewritten = HlsPlaylistRewriter.Rewrite(audioMaster, playlistUri, value => value, 720);
    Check(rewritten.Contains("audio.m3u8", StringComparison.Ordinal), $"audio-only {codec} preserved");
}

string firstResolution = "#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=1280x720,BANDWIDTH=4000000\n720-first.m3u8";
string firstResolutionResult = HlsPlaylistRewriter.Rewrite(firstResolution, playlistUri, value => value, 720);
Check(firstResolutionResult.Contains("720-first.m3u8", StringComparison.Ordinal), "first RESOLUTION 720 preserved");

string firstCodecs = "#EXTM3U\n#EXT-X-STREAM-INF:CODECS=\"mp4a.40.2\",BANDWIDTH=192000\naudio-first.m3u8";
string firstCodecsResult = HlsPlaylistRewriter.Rewrite(firstCodecs, playlistUri, value => value, 720);
Check(firstCodecsResult.Contains("audio-first.m3u8", StringComparison.Ordinal), "first CODECS audio preserved");

string unknownMaster = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000\nunknown.m3u8";
CheckThrows(unknownMaster, "unknown no-resolution variant rejected");

string videoMaster = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2500000,CODECS=\"avc1.640028,mp4a.40.2\"\nvideo.m3u8";
CheckThrows(videoMaster, "video no-resolution variant rejected");

string malformedBareCodecs = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2500000,CODECS=mp4a.40.2,avc1.640028\nvideo.m3u8";
CheckThrows(malformedBareCodecs, "malformed bare mixed codecs rejected");

foreach (string attribute in new[]
{
    "VIDEO=\"video\"",
    "FRAME-RATE=25",
    "VIDEO-RANGE=SDR",
    "HDCP-LEVEL=TYPE-0",
    "SUPPLEMENTAL-CODECS=\"dvh1.08.01\"",
    "REQ-VIDEO-LAYOUT=\"CH-STEREO\""
})
{
    string attributedVideo = $"#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=192000,CODECS=\"mp4a.40.2\",{attribute}\nvideo.m3u8";
    CheckThrows(attributedVideo, $"audio codec with {attribute} rejected");

    string firstAttributedVideo = $"#EXTM3U\n#EXT-X-STREAM-INF:{attribute},CODECS=\"mp4a.40.2\",BANDWIDTH=192000\nvideo.m3u8";
    CheckThrows(firstAttributedVideo, $"first {attribute} with audio codec rejected");
}

string quotedFakeVideo = "#EXTM3U\n#EXT-X-STREAM-INF:NAME=\"x,VIDEO=video\",CODECS=\"mp4a.40.2\",BANDWIDTH=192000\nquoted-fake-video.m3u8";
string quotedFakeVideoResult = HlsPlaylistRewriter.Rewrite(quotedFakeVideo, playlistUri, value => value, 720);
Check(quotedFakeVideoResult.Contains("quoted-fake-video.m3u8", StringComparison.Ordinal), "quoted fake VIDEO ignored");

foreach (string attributes in new[]
{
    "BANDWIDTH=192000,NAME=\"x,CODECS=mp4a.40.2\"",
    "BANDWIDTH=192000,NAME=\"x,CODECS='mp4a.40.2'\"",
    "BANDWIDTH=192000,NAME=\"x,RESOLUTION=1280x720\"",
    "BANDWIDTH=192000,NAME=\"broken,CODECS=mp4a.40.2",
    "RESOLUTION=1280x720,RESOLUTION=3840x2160",
    "RESOLUTION=1280x720x2160",
    "RESOLUTION=0x720",
    "RESOLUTION=999999999999999999999x720",
    "RESOLUTION=bogus,CODECS=\"mp4a.40.2\"",
    "CODECS=\"mp4a.40.2,,ac-3\"",
    "CODECS=\"mp4a.\"",
    "CODECS=\"mp4a.40.2;avc1.640028\"",
    "CODECS=\"mp4a.40.2\",codecs=\"ac-3\"",
    "RESOLUTION=1920x1080,BANDWIDTH=7000000"
})
{
    string adversarialMaster = $"#EXTM3U\n#EXT-X-STREAM-INF:{attributes}\nadversarial.m3u8";
    CheckThrows(adversarialMaster, $"adversarial attributes rejected: {attributes}");
}

string fakeIframeResolution = "#EXTM3U\n#EXT-X-I-FRAME-STREAM-INF:NAME=\"x,RESOLUTION=1280x720\",URI=\"fake-iframe.m3u8\"";
CheckThrows(fakeIframeResolution, "quoted fake iframe RESOLUTION rejected");

string duplicateIframeResolution = "#EXTM3U\n#EXT-X-I-FRAME-STREAM-INF:RESOLUTION=1280x720,RESOLUTION=1920x1080,URI=\"duplicate.m3u8\"";
CheckThrows(duplicateIframeResolution, "duplicate iframe RESOLUTION rejected");

string firstIframeResolution = "#EXTM3U\n#EXT-X-I-FRAME-STREAM-INF:RESOLUTION=1280x720,BANDWIDTH=900000,URI=\"iframe-first-720.m3u8\"";
string firstIframeResolutionResult = HlsPlaylistRewriter.Rewrite(firstIframeResolution, playlistUri, value => value, 720);
Check(firstIframeResolutionResult.Contains("iframe-first-720.m3u8", StringComparison.Ordinal), "first iframe RESOLUTION 720 preserved");

string firstHighIframeResolution = "#EXTM3U\n#EXT-X-I-FRAME-STREAM-INF:RESOLUTION=1920x1080,BANDWIDTH=1800000,URI=\"iframe-first-1080.m3u8\"";
CheckThrows(firstHighIframeResolution, "first iframe RESOLUTION 1080 rejected");

Console.WriteLine("C# quality-cap fixtures passed");

void CheckThrows(string playlist, string name)
{
    try
    {
        HlsPlaylistRewriter.Rewrite(playlist, playlistUri, value => value, 720);
    }
    catch (InvalidOperationException)
    {
        return;
    }

    throw new InvalidOperationException($"fixture failed: {name}");
}
