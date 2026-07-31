import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const productionModule = await readFile(
    new URL('../ops/nginx/njs/hls-quality.js', import.meta.url),
    'utf8'
);
const { filterPlaylistByHeight } = await import(
    `data:text/javascript;base64,${Buffer.from(productionModule).toString('base64')}`
);

const mixedMaster = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="RU",URI="audio/index.m3u8"
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="RU",URI="subs/index.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=7000000,RESOLUTION=1920x1080,AUDIO="audio",SUBTITLES="subs"
1080/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1280x720,AUDIO="audio",SUBTITLES="subs"
720/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=1800000,RESOLUTION=854x480,AUDIO="audio",SUBTITLES="subs"
480/index.m3u8`;

const capped = filterPlaylistByHeight(mixedMaster, 720);
assert.doesNotMatch(capped, /1920x1080|1080\/index/);
assert.match(capped, /1280x720/);
assert.match(capped, /854x480/);
assert.match(capped, /TYPE=AUDIO[^\n]+audio\/index\.m3u8/);
assert.match(capped, /TYPE=SUBTITLES[^\n]+subs\/index\.m3u8/);

const firstResolution = filterPlaylistByHeight(`#EXTM3U
#EXT-X-STREAM-INF:RESOLUTION=1280x720,BANDWIDTH=4000000
720-first/index.m3u8`, 720);
assert.match(firstResolution, /720-first\/index\.m3u8/);

const firstAudioCodecs = filterPlaylistByHeight(`#EXTM3U
#EXT-X-STREAM-INF:CODECS="mp4a.40.2",BANDWIDTH=192000
audio-first/index.m3u8`, 720);
assert.match(firstAudioCodecs, /audio-first\/index\.m3u8/);

assert.throws(
    () => filterPlaylistByHeight(`#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=7000000,RESOLUTION=1920x1080
1080/index.m3u8`, 720),
    /no variant within/
);

assert.throws(
    () => filterPlaylistByHeight(`#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=1000000
unknown/index.m3u8`, 720),
    /no variant within/
);

for (const codec of ['mp4a.40.2', 'ac-3', 'ec-3', 'opus', 'vorbis', 'flac']) {
    const audioOnly = filterPlaylistByHeight(`#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=192000,CODECS="${codec}"
audio/index.m3u8`, 720);
    assert.match(audioOnly, /audio\/index\.m3u8/);
}

assert.throws(
    () => filterPlaylistByHeight(`#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=2500000,CODECS="avc1.640028,mp4a.40.2"
video/index.m3u8`, 720),
    /no variant within/
);

assert.throws(
    () => filterPlaylistByHeight(`#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=2500000,CODECS=mp4a.40.2,avc1.640028
malformed-video/index.m3u8`, 720),
    /no variant within/
);

for (const attribute of [
    'VIDEO="video"',
    'FRAME-RATE=25',
    'VIDEO-RANGE=SDR',
    'HDCP-LEVEL=TYPE-0',
    'SUPPLEMENTAL-CODECS="dvh1.08.01"',
    'REQ-VIDEO-LAYOUT="CH-STEREO"'
]) {
    assert.throws(
        () => filterPlaylistByHeight(`#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=192000,CODECS="mp4a.40.2",${attribute}
not-audio-only/index.m3u8`, 720),
        /no variant within/
    );
}

for (const attribute of [
    'VIDEO="video"',
    'FRAME-RATE=25',
    'VIDEO-RANGE=SDR',
    'HDCP-LEVEL=TYPE-0',
    'SUPPLEMENTAL-CODECS="dvh1.08.01"',
    'REQ-VIDEO-LAYOUT="CH-STEREO"'
]) {
    assert.throws(
        () => filterPlaylistByHeight(`#EXTM3U
#EXT-X-STREAM-INF:${attribute},CODECS="mp4a.40.2",BANDWIDTH=192000
first-video-attribute/index.m3u8`, 720),
        /no variant within/
    );
}

const quotedFakeVideoAttribute = filterPlaylistByHeight(`#EXTM3U
#EXT-X-STREAM-INF:NAME="x,VIDEO=video",CODECS="mp4a.40.2",BANDWIDTH=192000
quoted-fake-video/index.m3u8`, 720);
assert.match(quotedFakeVideoAttribute, /quoted-fake-video\/index\.m3u8/);

for (const attributes of [
    'BANDWIDTH=192000,NAME="x,CODECS=mp4a.40.2"',
    'BANDWIDTH=192000,NAME="x,CODECS=\'mp4a.40.2\'"',
    'BANDWIDTH=192000,NAME="x,RESOLUTION=1280x720"',
    'BANDWIDTH=192000,NAME="broken,CODECS=mp4a.40.2',
    'RESOLUTION=1280x720,RESOLUTION=3840x2160',
    'RESOLUTION=1280x720x2160',
    'RESOLUTION=0x720',
    'RESOLUTION=999999999999999999999x720',
    'RESOLUTION=bogus,CODECS="mp4a.40.2"',
    'CODECS="mp4a.40.2,,ac-3"',
    'CODECS="mp4a."',
    'CODECS="mp4a.40.2;avc1.640028"',
    'CODECS="mp4a.40.2",codecs="ac-3"',
    'RESOLUTION=1920x1080,BANDWIDTH=7000000'
]) {
    assert.throws(
        () => filterPlaylistByHeight(`#EXTM3U
#EXT-X-STREAM-INF:${attributes}
adversarial/index.m3u8`, 720),
        /no variant within/
    );
}

const mediaPlaylist = `#EXTM3U\r
#EXT-X-TARGETDURATION:6\r
#EXTINF:6.0,\r
segment-1.ts\r
#EXT-X-ENDLIST\r
`;
assert.equal(filterPlaylistByHeight(mediaPlaylist, 720), mediaPlaylist);

const iframeMaster = `#EXTM3U
#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=900000,RESOLUTION=1280x720,URI="iframe-720.m3u8"
#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=1800000,RESOLUTION=1920x1080,URI="iframe-1080.m3u8"`;
const cappedIframe = filterPlaylistByHeight(iframeMaster, 720);
assert.match(cappedIframe, /iframe-720/);
assert.doesNotMatch(cappedIframe, /iframe-1080/);

const firstIframeResolution = filterPlaylistByHeight(`#EXTM3U
#EXT-X-I-FRAME-STREAM-INF:RESOLUTION=1280x720,BANDWIDTH=900000,URI="iframe-first-720.m3u8"`, 720);
assert.match(firstIframeResolution, /iframe-first-720/);

assert.throws(
    () => filterPlaylistByHeight(`#EXTM3U
#EXT-X-I-FRAME-STREAM-INF:RESOLUTION=1920x1080,BANDWIDTH=1800000,URI="iframe-first-1080.m3u8"`, 720),
    /no variant within/
);

assert.throws(
    () => filterPlaylistByHeight(`#EXTM3U
#EXT-X-I-FRAME-STREAM-INF:NAME="x,RESOLUTION=1280x720",URI="fake-iframe.m3u8"`, 720),
    /no variant within/
);

assert.throws(
    () => filterPlaylistByHeight(`#EXTM3U
#EXT-X-I-FRAME-STREAM-INF:RESOLUTION=1280x720,RESOLUTION=1920x1080,URI="duplicate.m3u8"`, 720),
    /no variant within/
);

console.log('APN quality-cap fixtures passed');
