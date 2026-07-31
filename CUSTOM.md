# LC production edition

This branch is the reproducible source for the tested Lampac deployment. It is
based on upstream Lampac `1.43.0` (`926f0b7`) and keeps the custom work in
small, reviewable commits.

Included changes:

- header-aware APN v3 URL generation;
- an Nginx/njs media data plane with CORS normalization and bounded retries;
- source fixes for Alloha/ShowyENG, HDVB, Zetflix/ZetflixDB, Vibix and
  CDNVideoHub;
- per-provider `maxquality`, strict 720p APN filtering and hardened password-override redirect handling;
- a voice-priority Lampa plugin;
- hardened Nginx, systemd, sysctl, nftables and resolver templates.

Spectre and Phantom are intentionally disabled in the example configuration.
Their upstream implementations remain in the tree, but the unproven
browser-session experiments are not part of this release.

No live server configuration is stored here. Copy `ops/init.conf.example`,
replace every `REPLACE_ME` value locally and keep the resulting `init.conf`
outside Git.

See [ops/README.md](ops/README.md) for deployment notes and
[UPSTREAM_SYNC.md](UPSTREAM_SYNC.md) for the update policy.
