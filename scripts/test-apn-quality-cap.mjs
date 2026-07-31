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

console.log('APN quality-cap fixtures passed');
