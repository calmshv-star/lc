import nodeCrypto from 'crypto';
import fs from 'fs';
import { filterPlaylistByHeight } from './hls-quality.js';

var SECRET = fs.readFileSync('/etc/nginx/apn.secret', 'utf8').trim();

if (SECRET.length < 32) {
    throw new Error('APN secret is missing or too short');
}

var MAX_TTL = 21600;
var CLOCK_SKEW = 30;
var MAX_TOKEN = 24000;
var MAX_MANIFEST = 1024 * 1024;
var MEDIA_SUFFIXES = {
    '.ts': true,
    '.m4s': true,
    '.mp4': true,
    '.m4a': true,
    '.aac': true,
    '.mp3': true,
    '.webm': true,
    '.vtt': true,
    '.srt': true,
    '.key': true,
    '.bin': true
};

var DECRYPTION_KEY;

async function getDecryptionKey() {
    if (DECRYPTION_KEY) {
        return DECRYPTION_KEY;
    }

    var digest = await globalThis.crypto.subtle.digest(
        'SHA-256',
        Buffer.from(SECRET, 'utf8')
    );

    DECRYPTION_KEY = await globalThis.crypto.subtle.importKey(
        'raw',
        digest,
        { name: 'AES-GCM' },
        false,
        ['decrypt']
    );

    return DECRYPTION_KEY;
}

var PLUGINS = {
    Zetflix: true,
    ZetflixDB: true,
    VideoDB: true,
    HDVB: true,
    Kinobase: true,
    Spectre: true,
    Phantom: true,
    Collaps: true,
    Vibix: true,
    Alloha: true,
    alloha: true,
    ShowyENG: true,
    showyeng: true,
    RutubeMovie: true,
    VkMovie: true,
    CDNvideohub: true,
    Kinotochka: true
};

var CACHEABLE_MEDIA_PLUGINS = {
    Zetflix: true,
    ZetflixDB: true,
    VideoDB: true,
    RutubeMovie: true,
    CDNvideohub: true
};

var HEADER_MAP = {
    'accept':                    ['Accept', 'apn_h_accept'],
    'accept-language':           ['Accept-Language', 'apn_h_accept_language'],
    'accepts-controls':          ['Accepts-Controls', 'apn_h_accepts_controls'],
    'authorizations':            ['Authorizations', 'apn_h_authorizations'],
    'cache-control':             ['Cache-Control', 'apn_h_cache_control'],
    'cookie':                    ['Cookie', 'apn_h_cookie'],
    'dnt':                       ['DNT', 'apn_h_dnt'],
    'origin':                    ['Origin', 'apn_h_origin'],
    'pragma':                    ['Pragma', 'apn_h_pragma'],
    'priority':                  ['Priority', 'apn_h_priority'],
    'referer':                   ['Referer', 'apn_h_referer'],
    'sec-ch-ua':                 ['sec-ch-ua', 'apn_h_sec_ch_ua'],
    'sec-ch-ua-mobile':          ['sec-ch-ua-mobile', 'apn_h_sec_ch_ua_mobile'],
    'sec-ch-ua-platform':        ['sec-ch-ua-platform', 'apn_h_sec_ch_ua_platform'],
    'sec-fetch-dest':            ['Sec-Fetch-Dest', 'apn_h_sec_fetch_dest'],
    'sec-fetch-mode':            ['Sec-Fetch-Mode', 'apn_h_sec_fetch_mode'],
    'sec-fetch-site':            ['Sec-Fetch-Site', 'apn_h_sec_fetch_site'],
    'sec-fetch-storage-access':  ['Sec-Fetch-Storage-Access', 'apn_h_sec_fetch_storage'],
    'sec-fetch-user':            ['Sec-Fetch-User', 'apn_h_sec_fetch_user'],
    'upgrade-insecure-requests': ['Upgrade-Insecure-Requests', 'apn_h_upgrade_insecure'],
    'user-agent':                ['User-Agent', 'apn_h_user_agent'],
    'x-csrf-token':              ['X-CSRF-Token', 'apn_h_csrf']
};

var SAME_ORIGIN_HEADERS = {
    'accepts-controls': true,
    'authorizations': true,
    'cookie': true,
    'x-csrf-token': true
};

function cors(r) {
    r.headersOut['Access-Control-Allow-Origin'] = '*';
    r.headersOut['Access-Control-Allow-Methods'] = 'GET, HEAD, OPTIONS';
    r.headersOut['Access-Control-Allow-Headers'] = 'Range, If-Range';
    r.headersOut['Access-Control-Expose-Headers'] =
        'Content-Length, Content-Range, Accept-Ranges, Content-Type';
    r.headersOut['Cross-Origin-Resource-Policy'] = 'cross-origin';
}

function hmac(value) {
    return nodeCrypto.createHmac('sha256', SECRET)
        .update(value)
        .digest('base64url');
}

function initialSignature(kind, exp, opaqueText) {
    return hmac(
        'v3\ninit\n' + kind + '\n' + exp + '\n' + opaqueText
    );
}

function childSignature(kind, exp, contextId, baseId, referenceText) {
    return hmac(
        'v3\n' + kind + '\n' + exp + '\n' +
        contextId + '\n' + baseId + '\n' + referenceText
    );
}

function safeEqual(a, b) {
    if (a.length !== b.length) {
        return false;
    }

    var diff = 0;

    for (var i = 0; i < a.length; i++) {
        diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    }

    return diff === 0;
}

function parseAbsoluteUrl(input) {
    if (typeof input !== 'string' ||
        input.length === 0 ||
        input.length > 8192 ||
        /[\x00-\x20\x7f]/.test(input)) {
        throw new Error('bad url');
    }

    var match = /^(https?):\/\/([A-Za-z0-9.-]+)(?::([0-9]{1,5}))?([/?][^#]*)?(?:#.*)?$/i.exec(input);

    if (!match) {
        throw new Error('bad url syntax');
    }

    var scheme = match[1].toLowerCase();
    var host = match[2].toLowerCase();
    var port = match[3] || '';
    var pathQuery = match[4] || '/';

    if (pathQuery.charAt(0) === '?') {
        pathQuery = '/' + pathQuery;
    }

    if (host.length > 253 ||
        host.indexOf('.') <= 0 ||
        host.charAt(0) === '.' ||
        host.charAt(host.length - 1) === '.' ||
        host.indexOf('..') !== -1 ||
        host === 'localhost' ||
        host.endsWith('.localhost') ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        host.endsWith('.lan') ||
        /^[0-9.]+$/.test(host)) {
        throw new Error('forbidden host');
    }

    var labels = host.split('.');

    for (var i = 0; i < labels.length; i++) {
        if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(labels[i])) {
            throw new Error('bad hostname');
        }
    }

    if (port !== '' && port !== '80' && port !== '443') {
        throw new Error('forbidden port');
    }

    var authority = host + (port !== '' ? ':' + port : '');
    var queryIndex = pathQuery.indexOf('?');
    var path = queryIndex === -1 ? pathQuery : pathQuery.substring(0, queryIndex);

    return {
        scheme: scheme,
        host: host,
        authority: authority,
        origin: scheme + '://' + authority,
        path: path || '/',
        url: scheme + '://' + authority + pathQuery
    };
}

var COLLAPS_MARKER = '/x-en-x/';
var COLLAPS_SOURCE_ALPHABET =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
var COLLAPS_TARGET_ALPHABET =
    'DlChEXitLONYRkFjAsnBbymWzSHMqKPgQZpvwerofJTVdIuUcxaG';
var COLLAPS_FORWARD = {};
var COLLAPS_REVERSE = {};

for (var collapsIndex = 0;
     collapsIndex < COLLAPS_SOURCE_ALPHABET.length;
     collapsIndex++) {
    COLLAPS_FORWARD[
        COLLAPS_SOURCE_ALPHABET.charAt(collapsIndex)
    ] = COLLAPS_TARGET_ALPHABET.charAt(collapsIndex);
    COLLAPS_REVERSE[
        COLLAPS_TARGET_ALPHABET.charAt(collapsIndex)
    ] = COLLAPS_SOURCE_ALPHABET.charAt(collapsIndex);
}

function collapsMap(value, table) {
    return value.replace(/[A-Za-z]/g, function (character) {
        return table[character];
    });
}

function collapsHour(milliseconds) {
    var hour = Math.floor(milliseconds / 3600000);
    var remainder = milliseconds - hour * 3600000;

    if (remainder < 1800000) {
        return hour;
    }

    if (remainder > 1800000) {
        return hour + 1;
    }

    return hour % 2 === 0 ? hour : hour + 1;
}

function collapsEncodeLogical(url, milliseconds) {
    var parsed = parseAbsoluteUrl(url);
    var pathQuery = parsed.url.substring(parsed.origin.length);
    var cleartext =
        String(collapsHour(
            milliseconds === undefined ? Date.now() : milliseconds
        )) +
        '/' +
        pathQuery;
    var encoded = Buffer.from(cleartext, 'utf8').toString('base64');

    return parsed.origin +
        COLLAPS_MARKER +
        collapsMap(encoded, COLLAPS_FORWARD);
}

function collapsDecodeTransport(url) {
    var parsed = parseAbsoluteUrl(url);

    if (parsed.path.indexOf(COLLAPS_MARKER) !== 0 ||
        parsed.url.substring(parsed.origin.length) !== parsed.path) {
        throw new Error('bad collaps transport');
    }

    var mapped = parsed.path.substring(COLLAPS_MARKER.length);
    var encoded = collapsMap(mapped, COLLAPS_REVERSE);
    var raw = Buffer.from(encoded, 'base64');

    if (raw.toString('base64') !== encoded) {
        throw new Error('bad collaps base64');
    }

    var cleartext = raw.toString('utf8');

    if (Buffer.from(cleartext, 'utf8').toString('base64') !== encoded) {
        throw new Error('bad collaps utf8');
    }

    var match = /^([0-9]+)\/(\/[^#]*)$/.exec(cleartext);

    if (!match) {
        throw new Error('bad collaps cleartext');
    }

    var logical = parseAbsoluteUrl(parsed.origin + match[2]).url;

    return {
        logical: logical,
        transport: parsed.url,
        encodedHour: Number(match[1])
    };
}

function collapsPair(plugin, url) {
    var parsed = parseAbsoluteUrl(url);

    if (String(plugin).toLowerCase() !== 'collaps') {
        return {
            logical: parsed.url,
            transport: parsed.url
        };
    }

    if (parsed.path.indexOf(COLLAPS_MARKER) !== -1) {
        return collapsDecodeTransport(parsed.url);
    }

    return {
        logical: parsed.url,
        transport: collapsEncodeLogical(parsed.url)
    };
}

function normalizePath(path) {
    var trailing = path.length > 1 && path.charAt(path.length - 1) === '/';
    var parts = path.split('/');
    var out = [];

    for (var i = 0; i < parts.length; i++) {
        var part = parts[i];

        if (part === '' || part === '.') {
            continue;
        }

        if (part === '..') {
            if (out.length > 0) {
                out.pop();
            }
            continue;
        }

        out.push(part);
    }

    var result = '/' + out.join('/');

    if (trailing && result !== '/') {
        result += '/';
    }

    return result;
}

function resolveUrl(baseUrl, reference) {
    if (typeof reference !== 'string') {
        return null;
    }

    var ref = reference.trim();

    if (ref === '') {
        return null;
    }

    if (/^https?:\/\//i.test(ref)) {
        return parseAbsoluteUrl(ref).url;
    }

    var base = parseAbsoluteUrl(baseUrl);

    if (ref.indexOf('//') === 0) {
        return parseAbsoluteUrl(base.scheme + ':' + ref).url;
    }

    if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(ref)) {
        return null;
    }

    var hashIndex = ref.indexOf('#');

    if (hashIndex !== -1) {
        ref = ref.substring(0, hashIndex);
    }

    if (ref === '') {
        return base.url;
    }

    if (ref.charAt(0) === '?') {
        return parseAbsoluteUrl(base.origin + base.path + ref).url;
    }

    var query = '';
    var queryIndex = ref.indexOf('?');

    if (queryIndex !== -1) {
        query = ref.substring(queryIndex);
        ref = ref.substring(0, queryIndex);
    }

    var path;

    if (ref.charAt(0) === '/') {
        path = normalizePath(ref);
    } else {
        var slash = base.path.lastIndexOf('/');
        var directory = slash === -1 ? '/' : base.path.substring(0, slash + 1);
        path = normalizePath(directory + ref);
    }

    return parseAbsoluteUrl(base.origin + path + query).url;
}

function decodeToken(encoded) {
    if (encoded.length === 0 || encoded.length > MAX_TOKEN) {
        throw new Error('bad token length');
    }

    var raw = Buffer.from(encoded, 'base64url');

    if (raw.toString('base64url') !== encoded) {
        throw new Error('non-canonical token');
    }

    return raw;
}

function decodeText(encoded) {
    return decodeToken(encoded).toString('utf8');
}

async function decryptInitial(encoded) {
    var envelope = decodeToken(encoded);

    if (envelope.length < 29) {
        throw new Error('bad encrypted token');
    }

    var nonce = envelope.subarray(0, 12);
    var ciphertextAndTag = envelope.subarray(12);
    var key = await getDecryptionKey();
    var cleartext = await globalThis.crypto.subtle.decrypt(
        {
            name: 'AES-GCM',
            iv: nonce,
            tagLength: 128
        },
        key,
        ciphertextAndTag
    );

    return JSON.parse(Buffer.from(cleartext).toString('utf8'));
}

function sanitizeHeaders(source) {
    var clean = {};

    if (source === undefined || source === null) {
        return clean;
    }

    if (typeof source !== 'object' || Array.isArray(source)) {
        throw new Error('bad headers');
    }

    var total = 0;

    for (var originalName in source) {
        if (!Object.prototype.hasOwnProperty.call(source, originalName)) {
            continue;
        }

        var name = String(originalName).toLowerCase();

        if (!HEADER_MAP[name]) {
            continue;
        }

        var value = source[originalName];

        if (typeof value !== 'string' ||
            value.length > 4096 ||
            /[\x00-\x1f\x7f]/.test(value)) {
            throw new Error('bad header');
        }

        total += name.length + value.length;

        if (total > 12288) {
            throw new Error('headers too large');
        }

        clean[name] = value;
    }

    return clean;
}

function safeMetadataValue(value, maximumLength) {
    return typeof value === 'string' &&
        value.length > 0 &&
        value.length <= maximumLength &&
        /^[A-Za-z0-9._:-]+$/.test(value);
}

function normalizeMetadata(plugin, source) {
    if (source === undefined || source === null) {
        return undefined;
    }

    if (typeof source !== 'object' ||
        Array.isArray(source)) {
        throw new Error('bad metadata');
    }

    var allowedKeys = { q: true, s: true, t: true, r: true };
    for (var sourceKey in source) {
        if (!Object.prototype.hasOwnProperty.call(source, sourceKey) ||
            allowedKeys[sourceKey] !== true) {
            throw new Error('bad metadata key');
        }
    }

    var normalized = {};

    if (source.q !== undefined) {
        if (typeof source.q !== 'string' || !/^[1-9][0-9]{0,3}$/.test(source.q)) {
            throw new Error('bad quality cap');
        }

        var qualityCap = Number(source.q);
        if (!Number.isInteger(qualityCap) || qualityCap <= 0 || qualityCap > 4320) {
            throw new Error('bad quality cap');
        }

        normalized.q = String(qualityCap);
    }

    var hasSpectreFields = source.s !== undefined ||
        source.t !== undefined ||
        source.r !== undefined;

    if (plugin !== 'Spectre' && hasSpectreFields) {
        throw new Error('unexpected spectre metadata');
    }

    if (plugin === 'Spectre' && hasSpectreFields) {
        if (!safeMetadataValue(source.s, 128) ||
            !safeMetadataValue(source.t, 128) ||
            !safeMetadataValue(source.r, 16)) {
            throw new Error('bad spectre metadata');
        }

        normalized.s = source.s;
        normalized.t = source.t;
        normalized.r = source.r;
    }

    return Object.keys(normalized).length > 0 ? normalized : undefined;
}

function isAllohaPlugin(plugin) {
    return plugin === 'Alloha' ||
        plugin === 'alloha' ||
        plugin === 'ShowyENG' ||
        plugin === 'showyeng';
}

function normalizeReserve(plugin, source) {
    if (source === undefined || source === null) {
        return undefined;
    }

    if (!isAllohaPlugin(plugin) || typeof source !== 'string') {
        throw new Error('bad reserve target');
    }

    return parseAbsoluteUrl(source).url;
}

function normalizeContext(payload) {
    if (!payload ||
        typeof payload !== 'object' ||
        payload.v !== 3 ||
        typeof payload.o !== 'string' ||
        typeof payload.p !== 'string' ||
        PLUGINS[payload.p] !== true) {
        throw new Error('bad context');
    }

    var origin = parseAbsoluteUrl(payload.o);

    if (origin.origin !== payload.o) {
        throw new Error('bad origin');
    }

    var cleanHeaders = sanitizeHeaders(payload.h);
    var metadata = normalizeMetadata(payload.p, payload.m);
    var reserveUrl = normalizeReserve(payload.p, payload.r);

    if ((payload.p === 'Phantom' || payload.p === 'Spectre') &&
        (!cleanHeaders['accepts-controls'] ||
         !cleanHeaders.authorizations)) {
        throw new Error('missing protected stream headers');
    }

    var normalized = {
        v: 3,
        p: payload.p,
        o: origin.origin,
        h: cleanHeaders
    };

    if (metadata) {
        normalized.m = metadata;
    }

    if (reserveUrl) {
        normalized.r = reserveUrl;
    }

    return {
        payload: normalized,
        origin: normalized.o,
        cleanHeaders: cleanHeaders,
        metadata: metadata
    };
}

function contextId(opaqueText, exp) {
    return hmac('v3\ncontext\n' + exp + '\n' + opaqueText);
}

function ttlMilliseconds(exp) {
    var now = Math.floor(Date.now() / 1000);
    return Math.max(1000, (Number(exp) - now + CLOCK_SKEW) * 1000);
}

function saveContext(opaqueText, context, exp) {
    var id = contextId(opaqueText, exp);

    ngx.shared.apn_contexts.add(
        'c:' + id,
        JSON.stringify(context.payload),
        ttlMilliseconds(exp)
    );

    return id;
}

function loadContext(id) {
    var raw = ngx.shared.apn_contexts.get('c:' + id);

    if (!raw) {
        throw new Error('context expired');
    }

    return normalizeContext(JSON.parse(raw));
}

function saveBase(contextIdValue, exp, baseUrl) {
    var normalized = parseAbsoluteUrl(baseUrl).url;
    var id = hmac(
        'v3\nbase\n' + exp + '\n' + contextIdValue + '\n' + normalized
    );
    var value = JSON.stringify({
        c: contextIdValue,
        e: exp,
        u: normalized
    });

    ngx.shared.apn_contexts.add(
        'b:' + id,
        value,
        ttlMilliseconds(exp)
    );

    return id;
}

function loadBase(id, contextIdValue, exp) {
    var raw = ngx.shared.apn_contexts.get('b:' + id);

    if (!raw) {
        throw new Error('base expired');
    }

    var value = JSON.parse(raw);

    if (value.c !== contextIdValue || value.e !== exp) {
        throw new Error('bad base context');
    }

    return parseAbsoluteUrl(value.u).url;
}

function validateRoute(kind, suffix) {
    if ((kind === 'hls' && suffix !== '.m3u8') ||
        (kind === 'media' && suffix !== '' && MEDIA_SUFFIXES[suffix] !== true)) {
        throw new Error('bad route suffix');
    }
}

function mediaSuffix(targetUrl) {
    var parsed = parseAbsoluteUrl(targetUrl);
    var match = /(\.[A-Za-z0-9]{1,8})$/.exec(parsed.path.toLowerCase());

    if (!match || MEDIA_SUFFIXES[match[1]] !== true) {
        return '';
    }

    return match[1];
}

function cacheableMediaRequest(r, ctx) {
    if (r.method !== 'GET' ||
        CACHEABLE_MEDIA_PLUGINS[ctx.payload.p] !== true ||
        r.headersIn.Range ||
        r.headersIn.range) {
        return false;
    }

    var suffix = mediaSuffix(ctx.logicalUrl);

    if (suffix !== '.ts' && suffix !== '.m4s') {
        return false;
    }

    for (var name in SAME_ORIGIN_HEADERS) {
        if (ctx.cleanHeaders[name]) {
            return false;
        }
    }

    return true;
}

function validateTargetSuffix(kind, suffix, targetUrl) {
    if (kind === 'media' && suffix !== '' && suffix !== mediaSuffix(targetUrl)) {
        throw new Error('bad target suffix');
    }
}

function validateExpiry(expText) {
    var exp = Number(expText);
    var now = Math.floor(Date.now() / 1000);

    if (!Number.isInteger(exp) ||
        exp < now - CLOCK_SKEW ||
        exp > now + MAX_TTL + CLOCK_SKEW) {
        throw new Error('expired');
    }
}

async function authorizeInitial(match) {
    var kind = match[1];
    var exp = match[2];
    var suppliedSig = match[3];
    var opaqueText = match[4];
    var suffix = match[5] || '';

    validateRoute(kind, suffix);
    validateExpiry(exp);

    if (!safeEqual(
        suppliedSig,
        initialSignature(kind, exp, opaqueText)
    )) {
        throw new Error('bad signature');
    }

    var payload = await decryptInitial(opaqueText);

    if (typeof payload.u !== 'string') {
        throw new Error('bad target');
    }

    var context = normalizeContext(payload);
    var contextIdValue = saveContext(opaqueText, context, exp);
    var pair = collapsPair(context.payload.p, payload.u);
    var parsedUrl = parseAbsoluteUrl(pair.transport);
    validateTargetSuffix(kind, suffix, pair.logical);

    if (context.payload.r) {
        var reservePair = collapsPair(context.payload.p, context.payload.r);
        validateTargetSuffix(kind, suffix, reservePair.logical);
        context.reserveUrl = reservePair.logical;
    }

    context.kind = kind;
    context.exp = exp;
    context.contextId = contextIdValue;
    context.url = pair.logical;
    context.logicalUrl = pair.logical;
    context.transportUrl = pair.transport;
    context.parsedUrl = parsedUrl;

    return context;
}

function authorizeChild(match) {
    var kind = match[1];
    var exp = match[2];
    var contextIdValue = match[3];
    var baseId = match[4];
    var suppliedSig = match[5];
    var referenceText = match[6];
    var suffix = match[7] || '';

    validateRoute(kind, suffix);
    validateExpiry(exp);

    if (!safeEqual(
        suppliedSig,
        childSignature(
            kind,
            exp,
            contextIdValue,
            baseId,
            referenceText
        )
    )) {
        throw new Error('bad signature');
    }

    var context = loadContext(contextIdValue);
    var baseUrl = loadBase(baseId, contextIdValue, exp);
    var reference = decodeText(referenceText);
    var targetUrl = resolveUrl(baseUrl, reference);

    if (!targetUrl) {
        throw new Error('bad reference');
    }

    var pair = collapsPair(context.payload.p, targetUrl);
    var parsedUrl = parseAbsoluteUrl(pair.transport);
    validateTargetSuffix(kind, suffix, pair.logical);

    context.kind = kind;
    context.exp = exp;
    context.contextId = contextIdValue;
    context.url = pair.logical;
    context.logicalUrl = pair.logical;
    context.transportUrl = pair.transport;
    context.parsedUrl = parsedUrl;

    return context;
}

async function authorize(r) {
    var initial = /^\/apn\/v3\/init\/(hls|media)\/([0-9]{10})\/([A-Za-z0-9_-]{43})\/([A-Za-z0-9_-]{1,24000})(\.[A-Za-z0-9]{1,8})?$/.exec(r.uri);

    if (initial) {
        return await authorizeInitial(initial);
    }

    var child = /^\/apn\/v3\/(hls|media)\/([0-9]{10})\/([A-Za-z0-9_-]{43})\/([A-Za-z0-9_-]{43})\/([A-Za-z0-9_-]{43})\/([A-Za-z0-9_-]{1,24000})(\.[A-Za-z0-9]{1,8})?$/.exec(r.uri);

    if (child) {
        return authorizeChild(child);
    }

    throw new Error('bad route');
}

function fetchHeadersFor(ctx, targetUrl) {
    var parsed = parseAbsoluteUrl(targetUrl);
    var headers = {};

    for (var name in ctx.cleanHeaders) {
        if (SAME_ORIGIN_HEADERS[name] === true &&
            parsed.origin !== ctx.origin) {
            continue;
        }

        headers[HEADER_MAP[name][0]] = ctx.cleanHeaders[name];
    }

    headers['Accept-Encoding'] = 'identity';
    return headers;
}

function setProxyVariables(r, ctx) {
    r.variables.apn_url = ctx.transportUrl;
    r.variables.apn_authority = ctx.parsedUrl.authority;
    r.variables.apn_sni = ctx.parsedUrl.host;
    r.variables.apn_exp = ctx.exp;
    r.variables.apn_cid = ctx.contextId;
    r.variables.apn_plugin = ctx.payload.p;

    for (var name in HEADER_MAP) {
        var mapping = HEADER_MAP[name];
        var value = Object.prototype.hasOwnProperty.call(ctx.cleanHeaders, name)
            ? ctx.cleanHeaders[name]
            : '';

        if (SAME_ORIGIN_HEADERS[name] === true &&
            ctx.parsedUrl.origin !== ctx.origin) {
            value = '';
        }

        r.variables[mapping[1]] = value;
    }
}

function requestPublicBase(r) {
    var host = String(r.headersIn.host || '');

    if (!/^(?:[A-Za-z0-9.-]+|\[[0-9A-Fa-f:]+\])(?::[0-9]{1,5})?$/.test(host)) {
        throw new Error('bad public host');
    }

    var scheme = r.variables.scheme === 'https' ? 'https' : 'http';
    return scheme + '://' + host;
}

function signedPath(ctx, kind, baseId, baseUrl, reference) {
    var resolvedUrl = resolveUrl(baseUrl, reference);

    if (!resolvedUrl) {
        return reference;
    }

    var targetUrl = collapsPair(ctx.payload.p, resolvedUrl).logical;
    var referenceText = Buffer.from(reference, 'utf8').toString('base64url');

    if (referenceText.length === 0 || referenceText.length > MAX_TOKEN) {
        throw new Error('reference too large');
    }

    var sig = childSignature(
        kind,
        ctx.exp,
        ctx.contextId,
        baseId,
        referenceText
    );

    var suffix = kind === 'hls' ? '.m3u8' : mediaSuffix(targetUrl);

    return '/apn/v3/' + kind + '/' + ctx.exp + '/' +
        ctx.contextId + '/' + baseId + '/' + sig + '/' +
        referenceText + suffix;
}

function signedUrl(ctx, kind, baseId, baseUrl, reference) {
    var path = signedPath(ctx, kind, baseId, baseUrl, reference);

    if (path === reference) {
        return reference;
    }

    return ctx.publicBase + path;
}

function isManifestReference(reference) {
    var clean = reference.split('#')[0].split('?')[0].toLowerCase();
    return clean.endsWith('.m3u8') || clean.endsWith('.m3u');
}

function rewritePlaylist(text, baseUrl, ctx) {
    if (text.length > MAX_MANIFEST ||
        !/^\uFEFF?\s*#EXTM3U/.test(text)) {
        throw new Error('not an HLS manifest');
    }

    var qualityCap = ctx.payload.m && ctx.payload.m.q
        ? Number(ctx.payload.m.q)
        : 0;
    var filteredText = filterPlaylistByHeight(text, qualityCap);
    var lines = filteredText.split(/\r?\n/);
    var nextIsManifest = false;
    var baseId = saveBase(ctx.contextId, ctx.exp, baseUrl);

    for (var i = 0; i < lines.length; i++) {
        var line = lines[i];
        var trimmed = line.trim();

        if (trimmed === '') {
            continue;
        }

        if (trimmed.charAt(0) === '#') {
            var colon = trimmed.indexOf(':');
            var tag = (colon === -1 ? trimmed : trimmed.substring(0, colon)).toUpperCase();

            if (tag === '#EXT-X-STREAM-INF') {
                nextIsManifest = true;
            }

            var attributeIsManifest =
                tag === '#EXT-X-MEDIA' ||
                tag === '#EXT-X-I-FRAME-STREAM-INF' ||
                tag === '#EXT-X-IMAGE-STREAM-INF' ||
                tag === '#EXT-X-RENDITION-REPORT';

            lines[i] = line.replace(
                /([:,]\s*URI\s*=\s*)(["'])([^"']*)\2/ig,
                function (whole, prefix, quote, reference) {
                    var kind = attributeIsManifest || isManifestReference(reference)
                        ? 'hls'
                        : 'media';

                    return prefix + quote +
                        signedUrl(ctx, kind, baseId, baseUrl, reference) +
                        quote;
                }
            );

            continue;
        }

        var leading = line.match(/^\s*/)[0];
        var trailing = line.match(/\s*$/)[0];
        var kind = nextIsManifest || isManifestReference(trimmed)
            ? 'hls'
            : 'media';

        lines[i] = leading +
            signedUrl(ctx, kind, baseId, baseUrl, trimmed) +
            trailing;

        nextIsManifest = false;
    }

    return lines.join('\n');
}

function subrequestHeader(reply, name) {
    var value = reply.headersOut[name];

    if (Array.isArray(value)) {
        return value.length > 0 ? String(value[0]) : null;
    }

    return value === undefined || value === null || value === ''
        ? null
        : String(value);
}

async function nativePlaylistFetch(r, ctx, pair) {
    ctx.transportUrl = pair.transport;
    ctx.logicalUrl = pair.logical;
    ctx.url = pair.logical;
    ctx.parsedUrl = parseAbsoluteUrl(pair.transport);
    setProxyVariables(r, ctx);

    var reply = await r.subrequest('/_apn_manifest_fetch', {
        method: r.method
    });

    return {
        status: reply.status,
        headers: {
            get: function (name) {
                return subrequestHeader(reply, name);
            }
        },
        text: async function () {
            return reply.responseText || '';
        }
    };
}

function usesNativePlaylistProxy(ctx) {
    return ctx.payload.p === 'Phantom' ||
        ctx.payload.p === 'Spectre' ||
        ctx.payload.p === 'Zetflix' ||
        ctx.payload.p === 'ZetflixDB' ||
        ctx.payload.p === 'VideoDB' ||
        ctx.payload.p === 'HDVB' ||
        ctx.payload.p === 'Collaps' ||
        ctx.payload.p === 'RutubeMovie' ||
        ctx.payload.p === 'CDNvideohub' ||
        ctx.payload.p === 'Alloha' ||
        ctx.payload.p === 'alloha' ||
        ctx.payload.p === 'ShowyENG' ||
        ctx.payload.p === 'showyeng';
}

async function fetchPlaylistAttempt(r, ctx, startUrl) {
    var currentPair = collapsPair(ctx.payload.p, startUrl);
    var response = null;
    var useNativeProxy = usesNativePlaylistProxy(ctx);

    for (var redirectCount = 0; redirectCount < 4; redirectCount++) {
        if (useNativeProxy) {
            response = await nativePlaylistFetch(r, ctx, currentPair);
        } else {
            response = await ngx.fetch(currentPair.transport, {
                method: r.method,
                headers: fetchHeadersFor(ctx, currentPair.transport),
                redirect: 'manual',
                verify: true
            });
        }

        if (response.status < 300 || response.status >= 400) {
            break;
        }

        var location = response.headers.get('Location');

        if (!location) {
            throw new Error('redirect without location');
        }

        var next = resolveUrl(currentPair.transport, location);

        if (!next) {
            throw new Error('bad redirect');
        }

        currentPair = collapsPair(ctx.payload.p, next);
        response = null;
    }

    if (response === null) {
        throw new Error('too many redirects');
    }

    return {
        response: response,
        pair: currentPair
    };
}

async function fetchPlaylist(r, ctx) {
    var startUrl = ctx.transportUrl;
    var fetched = null;
    var lastError = null;
    // Native subrequests already have an Nginx upstream retry.  Two bounded
    // attempts prevent a stalled manifest from multiplying into a long pause.
    var maxAttempts = usesNativePlaylistProxy(ctx) ? 2 : 3;

    var targets = [startUrl];

    if (ctx.reserveUrl && ctx.reserveUrl !== startUrl) {
        targets.push(ctx.reserveUrl);
    }

    // The legacy Alloha proxy probes primary once, then immediately uses the
    // reserve CDN on a network error or 502/503/504. Keeping one attempt per
    // target avoids multiplying the bounded manifest timeout before failover.
    var attemptsPerTarget = targets.length > 1 ? 1 : maxAttempts;

    for (var targetIndex = 0; targetIndex < targets.length; targetIndex++) {
        for (var attempt = 0; attempt < attemptsPerTarget; attempt++) {
            try {
                fetched = await fetchPlaylistAttempt(r, ctx, targets[targetIndex]);

                if (fetched.response.status !== 502 &&
                    fetched.response.status !== 503 &&
                    fetched.response.status !== 504) {
                    break;
                }

                fetched = null;
                lastError = new Error('retryable playlist response');
            } catch (e) {
                fetched = null;
                lastError = e;
            }
        }

        if (fetched !== null) {
            break;
        }
    }

    if (fetched === null) {
        throw lastError || new Error('playlist unavailable');
    }

    var response = fetched.response;
    var currentPair = fetched.pair;
    cors(r);

    var contentType = response.headers.get('Content-Type');

    if (r.method === 'HEAD') {
        if (contentType) {
            r.headersOut['Content-Type'] = contentType;
        }

        r.headersOut['Cache-Control'] = 'no-store';
        r.return(response.status);
        return;
    }

    var body = await response.text();

    if (response.status < 200 || response.status >= 300) {
        if (contentType) {
            r.headersOut['Content-Type'] = contentType;
        }

        r.return(response.status, body);
        return;
    }

    var playlistBase = currentPair.logical;
    var rewritten = rewritePlaylist(body, playlistBase, ctx);

    r.headersOut['Content-Type'] = 'application/vnd.apple.mpegurl';
    r.headersOut['Cache-Control'] = 'no-store';
    r.return(response.status, rewritten);
}

async function touchSpectre(r, ctx) {
    if (ctx.payload.p !== 'Spectre' ||
        r.method !== 'GET' ||
        !ctx.payload.m ||
        !ctx.payload.m.s ||
        !ctx.payload.m.t ||
        !ctx.payload.m.r) {
        return;
    }

    var metadata = ctx.payload.m;
    var throttleKey = 's:' + hmac(
        'v3\nspectre-touch\n' + metadata.s + '\n' + metadata.r
    );

    if (!ngx.shared.apn_contexts.add(throttleKey, '1', 15000)) {
        return;
    }

    var segmentMatch = /\/seg-([0-9]+)-/.exec(
        parseAbsoluteUrl(ctx.logicalUrl).path
    );

    r.variables.apn_control_session = metadata.s;
    r.variables.apn_control_token = metadata.t;
    r.variables.apn_control_resolution = metadata.r;
    r.variables.apn_control_segment =
        segmentMatch ? segmentMatch[1] : '0';

    try {
        var result = await r.subrequest('/_apn_spectre_touch', {
            method: 'GET'
        });

        if (result.status !== 204) {
            ngx.shared.apn_contexts.delete(throttleKey);
        }
    } catch (e) {
        ngx.shared.apn_contexts.delete(throttleKey);
    }
}

async function route(r) {
    cors(r);

    if (r.method === 'OPTIONS') {
        r.return(204);
        return;
    }

    if (r.method !== 'GET' && r.method !== 'HEAD') {
        r.headersOut['Allow'] = 'GET, HEAD, OPTIONS';
        r.return(405);
        return;
    }

    var ctx;

    try {
        ctx = await authorize(r);
        r.variables.apn_plugin = ctx.payload.p;
        ctx.publicBase = requestPublicBase(r);
    } catch (e) {
        r.return(e.message.indexOf('expired') !== -1 ? 410 : 403);
        return;
    }

    if (ctx.kind === 'media') {
        try {
            if (!r.variables.apn_retry_path) {
                r.variables.apn_retry_path = r.uri;
                r.variables.apn_retry_count = '0';
            }

            await touchSpectre(r, ctx);
            setProxyVariables(r, ctx);
            var mediaLocation = cacheableMediaRequest(r, ctx)
                ? '@apn_media_cache'
                : '@apn_media';
            r.variables.apn_retry_location = mediaLocation;
            r.internalRedirect(mediaLocation);
        } catch (e) {
            r.return(403);
        }

        return;
    }

    try {
        await fetchPlaylist(r, ctx);
    } catch (e) {
        r.warn('APN HLS upstream failure: ' + e.message);
        cors(r);
        r.return(502);
    }
}

function redirect(r) {
    cors(r);

    try {
        var contextIdValue = r.variables.apn_cid;
        var exp = r.variables.apn_exp;
        var ctx = loadContext(contextIdValue);
        var location = r.variables.upstream_http_location;

        if (!location) {
            throw new Error('redirect without location');
        }

        ctx.exp = exp;
        ctx.contextId = contextIdValue;

        var baseUrl = r.variables.apn_url;
        var baseId = saveBase(contextIdValue, exp, baseUrl);
        var target = resolveUrl(baseUrl, location);
        var pair = collapsPair(ctx.payload.p, target);
        var kind = isManifestReference(pair.logical) ? 'hls' : 'media';

        if (!r.variables.apn_retry_path) {
            r.variables.apn_retry_path = r.uri;
            r.variables.apn_retry_count = '0';
        }

        var redirectPath = signedPath(
            ctx,
            kind,
            baseId,
            baseUrl,
            location
        );
        r.headersOut['Cache-Control'] = 'no-store';
        r.internalRedirect(redirectPath);
    } catch (e) {
        r.return(502);
    }
}

function retry(r) {
    cors(r);

    var path = String(r.variables.apn_retry_path || '');
    var count = Number(r.variables.apn_retry_count || '0');
    var location = String(r.variables.apn_retry_location || '');

    if (/^\/apn\/v3\//.test(path) &&
        Number.isInteger(count) &&
        count >= 0 &&
        // Each upstream location has its own retry.  Permit one additional
        // signed-request retry while keeping the worst-case idle wait bounded.
        count < 1 &&
        (location === '@apn_media' ||
         location === '@apn_media_cache')) {
        r.variables.apn_retry_count = String(count + 1);
        r.internalRedirect(location);
        return;
    }

    var upstreamStatus = String(r.variables.upstream_status || '');
    var statusMatch = /([0-9]{3})\s*$/.exec(upstreamStatus);
    var status = statusMatch ? Number(statusMatch[1]) : 504;

    r.return(
        status === 502 || status === 503 || status === 504
            ? status
            : 504
    );
}

export default { route, redirect, retry };
