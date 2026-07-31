function tagName(line) {
    var trimmed = line.trim();
    var colon = trimmed.indexOf(':');
    return (colon === -1 ? trimmed : trimmed.substring(0, colon)).toUpperCase();
}

function isWhitespace(character) {
    var code = character.charCodeAt(0);
    return code === 9 || code === 11 || code === 12 || code === 32;
}

function isAttributeKeyCharacter(character) {
    var code = character.charCodeAt(0);
    return (code >= 48 && code <= 57) ||
        (code >= 65 && code <= 90) ||
        (code >= 97 && code <= 122) ||
        character === '-';
}

function parseAttributeList(line) {
    var colon = line.indexOf(':');
    if (colon < 0) {
        return null;
    }

    var text = line.substring(colon + 1);
    var attributes = {};
    var cursor = 0;

    function skipWhitespace() {
        while (cursor < text.length && isWhitespace(text.charAt(cursor))) {
            cursor++;
        }
    }

    skipWhitespace();
    if (cursor >= text.length) {
        return null;
    }

    while (cursor < text.length) {
        var keyStart = cursor;
        while (cursor < text.length && isAttributeKeyCharacter(text.charAt(cursor))) {
            cursor++;
        }

        if (cursor === keyStart) {
            return null;
        }

        var key = text.substring(keyStart, cursor).toUpperCase();
        skipWhitespace();
        if (cursor >= text.length || text.charAt(cursor) !== '=') {
            return null;
        }

        cursor++;
        skipWhitespace();
        if (cursor >= text.length) {
            return null;
        }

        var quoted = text.charAt(cursor) === '"';
        var value;

        if (quoted) {
            cursor++;
            var quotedStart = cursor;
            while (cursor < text.length && text.charAt(cursor) !== '"') {
                cursor++;
            }

            if (cursor >= text.length) {
                return null;
            }

            value = text.substring(quotedStart, cursor);
            cursor++;
            skipWhitespace();
            if (cursor < text.length && text.charAt(cursor) !== ',') {
                return null;
            }
        } else {
            var valueStart = cursor;
            while (cursor < text.length && text.charAt(cursor) !== ',') {
                var character = text.charAt(cursor);
                if (character === '"' || character === "'") {
                    return null;
                }

                cursor++;
            }

            value = text.substring(valueStart, cursor).trim();
            if (value === '') {
                return null;
            }
        }

        if (Object.prototype.hasOwnProperty.call(attributes, key)) {
            return null;
        }

        attributes[key] = { value: value, quoted: quoted };

        if (cursor >= text.length) {
            return attributes;
        }

        cursor++;
        skipWhitespace();
        if (cursor >= text.length) {
            return null;
        }
    }

    return Object.keys(attributes).length > 0 ? attributes : null;
}

function resolutionHeight(attributes) {
    if (!Object.prototype.hasOwnProperty.call(attributes, 'RESOLUTION') ||
        attributes.RESOLUTION.quoted) {
        return 0;
    }

    var match = /^([0-9]+)[xX]([0-9]+)$/.exec(attributes.RESOLUTION.value);

    if (!match) {
        return 0;
    }

    var width = Number(match[1]);
    var height = Number(match[2]);
    return Number.isSafeInteger(width) && width > 0 && width <= 65535 &&
        Number.isSafeInteger(height) && height > 0 && height <= 65535
        ? height
        : 0;
}

function isAudioCodec(codec) {
    var value = codec.trim().toLowerCase();
    return /^mp4a(?:\.[0-9a-f]{2}(?:\.[0-9]+)?)?$/i.test(value) ||
        value === 'ac-3' || value === 'ec-3' || value === 'opus' ||
        value === 'vorbis' || value === 'flac';
}

function isAudioOnlyVariant(attributes) {
    if (!Object.prototype.hasOwnProperty.call(attributes, 'CODECS') ||
        !attributes.CODECS.quoted ||
        Object.prototype.hasOwnProperty.call(attributes, 'VIDEO') ||
        Object.prototype.hasOwnProperty.call(attributes, 'FRAME-RATE') ||
        Object.prototype.hasOwnProperty.call(attributes, 'VIDEO-RANGE') ||
        Object.prototype.hasOwnProperty.call(attributes, 'HDCP-LEVEL') ||
        Object.prototype.hasOwnProperty.call(attributes, 'SUPPLEMENTAL-CODECS') ||
        Object.prototype.hasOwnProperty.call(attributes, 'REQ-VIDEO-LAYOUT')) {
        return false;
    }

    var codecs = attributes.CODECS.value
        .split(',')
        .map(function (codec) { return codec.trim(); });

    return codecs.length > 0 && codecs.every(function (codec) {
        return codec !== '' && isAudioCodec(codec);
    });
}

function variantUriIndex(lines, streamInfoIndex) {
    for (var i = streamInfoIndex + 1; i < lines.length; i++) {
        var trimmed = lines[i].trim();

        if (trimmed === '') {
            continue;
        }

        if (trimmed.charAt(0) === '#') {
            throw new Error('HLS variant is missing its URI');
        }

        return i;
    }

    throw new Error('HLS variant is missing its URI');
}

/**
 * Enforces a strict maximum frame height on an HLS master playlist.
 * Media playlists are returned byte-for-byte unchanged. Unknown master
 * variants are discarded; a master without a permitted variant is rejected.
 */
function filterPlaylistByHeight(text, maximumHeight) {
    var cap = Number(maximumHeight);

    if (!Number.isInteger(cap) || cap <= 0) {
        return text;
    }

    var separator = text.indexOf('\r\n') >= 0 ? '\r\n' : '\n';
    var lines = text.split(/\r?\n/);
    var hasPrimaryVariant = false;
    var hasIframeVariant = false;

    for (var scan = 0; scan < lines.length; scan++) {
        var scanTag = tagName(lines[scan]);
        hasPrimaryVariant = hasPrimaryVariant || scanTag === '#EXT-X-STREAM-INF';
        hasIframeVariant = hasIframeVariant || scanTag === '#EXT-X-I-FRAME-STREAM-INF';
    }

    // A media playlist has no variant declarations and must not be altered.
    if (!hasPrimaryVariant && !hasIframeVariant) {
        return text;
    }

    var output = [];
    var keptPrimary = 0;
    var keptIframe = 0;

    for (var i = 0; i < lines.length; i++) {
        var line = lines[i];
        var tag = tagName(line);

        if (tag === '#EXT-X-STREAM-INF') {
            var uriIndex = variantUriIndex(lines, i);
            var attributes = parseAttributeList(line);
            var hasResolution = attributes !== null &&
                Object.prototype.hasOwnProperty.call(attributes, 'RESOLUTION');
            var height = attributes === null ? 0 : resolutionHeight(attributes);

            if (attributes !== null &&
                ((hasResolution && height > 0 && height <= cap) ||
                 (!hasResolution && isAudioOnlyVariant(attributes)))) {
                keptPrimary++;
                output.push(line);
            } else {
                // Discard the declaration, optional blank lines and its URI.
                i = uriIndex;
            }

            continue;
        }

        if (tag === '#EXT-X-I-FRAME-STREAM-INF') {
            var iframeAttributes = parseAttributeList(line);
            var iframeHeight = iframeAttributes === null ? 0 : resolutionHeight(iframeAttributes);

            if (iframeAttributes !== null && iframeHeight > 0 && iframeHeight <= cap) {
                keptIframe++;
                output.push(line);
            }

            continue;
        }

        output.push(line);
    }

    if ((hasPrimaryVariant && keptPrimary === 0) ||
        (!hasPrimaryVariant && hasIframeVariant && keptIframe === 0)) {
        throw new Error('HLS master has no variant within the configured quality cap');
    }

    return output.join(separator);
}

export { filterPlaylistByHeight };
