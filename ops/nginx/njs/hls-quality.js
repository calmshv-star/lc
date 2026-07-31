function tagName(line) {
    var trimmed = line.trim();
    var colon = trimmed.indexOf(':');
    return (colon === -1 ? trimmed : trimmed.substring(0, colon)).toUpperCase();
}

function resolutionHeight(line) {
    var match = /(?:^|,)\s*RESOLUTION\s*=\s*["']?([0-9]+)\s*x\s*([0-9]+)["']?/i.exec(line);

    if (!match) {
        return 0;
    }

    var height = Number(match[2]);
    return Number.isInteger(height) && height > 0 ? height : 0;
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
            var height = resolutionHeight(line);

            if (height > 0 && height <= cap) {
                keptPrimary++;
                output.push(line);
            } else {
                // Discard the declaration, optional blank lines and its URI.
                i = uriIndex;
            }

            continue;
        }

        if (tag === '#EXT-X-I-FRAME-STREAM-INF') {
            var iframeHeight = resolutionHeight(line);

            if (iframeHeight > 0 && iframeHeight <= cap) {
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
