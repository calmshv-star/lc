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
