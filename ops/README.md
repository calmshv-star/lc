# Operations layer

These files mirror the tested production layout without credentials.

## Required local values

1. Generate one APN secret with `openssl rand -hex 32`.
2. Put the same value in `HeaderAwareApn.secret` and
   `/etc/nginx/apn.secret` on a standalone server.
3. Set `/etc/nginx/apn.secret` to `root:www-data` mode `0640`.
4. Set `HeaderAwareApn.host` to the public APN endpoint.
5. Add the Alloha credentials only to the server-side `init.conf`.

Never commit the generated files or runtime databases.

## Layout

- `nginx/` contains the Nginx and njs APN data plane;
- `systemd/`, `sysctl/`, `nftables/` and `resolved/` contain host templates;
- `lampa-plugin/modification.js` sorts preferred voice tracks first;
- `init.conf.example` contains only placeholders.

The `lampac.service.example` currently uses Chromium. On hosts with Google
Chrome, change `CHROMIUM_PATH` to `/usr/bin/google-chrome-stable` before
installation.

Run `nginx -t` before every reload. Deploy module source and operational files
from the same Git tag so the APN token format and Nginx decoder stay in sync.

## Strict quality cap and an override worker

Set `maxquality` in each provider section to enforce a maximum video height.
The production profile uses `720` for `HDVB`, `Zetflix`, `ZetflixDB`,
`VideoDB`, `CDNvideohub`, `VkMovie`, `RutubeMovie`, `Kinotochka` and `Vibix`.
Explicit MP4/HLS quality lists are filtered before a default is selected. For
master HLS playlists the signed APN context carries the cap and njs removes
higher variants. A master with only higher or unknown-resolution variants is
rejected; ordinary media playlists, audio tracks and subtitles are unchanged.

Deploy both `nginx/njs/apn.js` and `nginx/njs/hls-quality.js` to
`/etc/nginx/njs/`. Run `node scripts/test-apn-quality-cap.mjs` before reload.

To process a provider on another Lampac instance, configure the public-facing
instance with the remote Lampac origin only:

```json
"Zetflix": {
  "overridehost": "https://REMOTE_LAMPAC_ORIGIN",
  "overridepasswd": "REMOTE_PASSWD_VALUE",
  "maxquality": 720
}
```

`overridepasswd` is the value of the remote Lampac `passwd` file, not an
account/database password. Set the same `maxquality` on the worker (and under
`VideoDB` for `ZetflixDB`). Restrict the worker port to the gateway address and
use HTTPS or a private tunnel. Password-bearing override requests do not follow
external redirects, so the credential is not forwarded to a media CDN.
