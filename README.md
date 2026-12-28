# SurfStats - CS:GO Surf Statistics Web Interface

A modern, fast, and responsive web interface for displaying player statistics, map records, and live server status for CS:GO surf servers running the ckSurf timer plugin.

![Dashboard](docs/images/surf-dashboard-split.webp)

## Features

* **Dashboard:** Real-time statistics including total players, map completions, bonus completions, stage completions, total points, and recent records display.
* **Player Leaderboards:** Browse top players ranked by points or finished maps with pagination support.
* **Player Profiles:** Detailed individual player pages with Steam integration displaying avatars, country flags, and personal statistics.
* **Map Records:** Browse all available maps with advanced filtering:
  * Search by map name or mapper name
  * Filter by type (Linear/Staged)
  * Filter by bonus count (0, 1, 2, 3, 4+)
  * Filter by difficulty tier (T1-T10)
* **Map Details:** View top completion times, bonus records, and stage times for each map.
* **Live Server Status:** Real-time server monitoring showing current map, player count, and active player list.
* **Global Search:** Quickly find players by name or SteamID, search for specific maps.
* **Steam Integration:** Fetches player avatars and profile links directly from the Steam API.
* **Performance:** Intelligent caching with Valkey.
* **Player Analytics:** Utilizes [a fork of Player Analytics](https://github.com/sneak-it/PlayerAnalytics/tree/accountid) for **optional** play time display.

## Requirements

* **MySQL** database populated by the ckSurf timer plugin.
* **Valkey** (or Redis). Every query is served through the cache, and when Valkey is unreachable the app serves a "temporarily unavailable" page instead of running uncached queries against your database.
* **A reverse proxy** in front of the app, setting `x-forwarded-for` (or another client-IP header named by `TRUSTED_CLIENT_IP_HEADER`).
* **Node.js >= 24** for a non-Docker deployment (see `.nvmrc`).

> [!IMPORTANT]
> In production, **strip `x-prerender-revalidate` from all incoming requests** at the reverse proxy and block direct public access to the app port. The published Docker image contains the preview ID that Next.js uses to recognize [on-demand revalidation requests](https://nextjs.org/docs/app/guides/incremental-static-regeneration#caveats). These requests skip `proxy.ts`, including the rate limiter and API origin check.
>
> Also **don't forward WebSocket upgrades**: strip the `Upgrade` header. The app uses none, and when Next.js refuses or cannot route an upgrade it leaves the connection open, so each such request holds a socket until the app restarts. Traefik, Caddy and HAProxy forward upgrades by default; nginx does only if your config sets `proxy_set_header Upgrade`.

## Configuration

The application is configured using environment variables. You can set these in a `.env` file for local development or in your `docker-compose.yml` for production.

### Database Settings

| Env var | Required | Default | Description |
| --- | --- | --- | --- |
| `MYSQL_HOST` | Yes | | MySQL host (e.g. `localhost` or `db`). |
| `MYSQL_PORT` | No | `3306` | MySQL port. |
| `MYSQL_USER` | Yes | | MySQL user. |
| `MYSQL_PASSWORD` | Yes | | MySQL password. |
| `MYSQL_DATABASE` | Yes | | ckSurf database name (usually `cksurf`). |
| `MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL` | No | `false` | MySQL 8 and later only (MariaDB ignores it). `true` lets the app log in with the default `caching_sha2_password` after a MySQL restart, by fetching the server's RSA key; without it every login fails with `PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED` until someone logs in with that account over TLS. The key arrives unencrypted, so enable it only when the database is on the same host or a trusted network. Applies to the analytics database too. |

Give the app its own read-only account: it runs only `SELECT` (plus `SET SESSION` for the statement timeout) on both databases. Run `sql/player_analytics_setup.sql` with an admin account, not this one.

```sql
CREATE USER 'surfstats_web'@'APP_HOST' IDENTIFIED BY '...';
GRANT SELECT ON cksurf.* TO 'surfstats_web'@'APP_HOST';
GRANT SELECT ON player_analytics_surf.* TO 'surfstats_web'@'APP_HOST'; -- only with analytics
```

### Cache (required)

| Env var | Required | Default | Description |
| --- | --- | --- | --- |
| `VALKEY_URL` | No | `redis://localhost:6379` | Connection URL; `redis://valkey:6379` with the example compose file. Put the password in `VALKEY_PASSWORD`, not in the URL. |
| `VALKEY_USERNAME` | No | | Username, if the server requires auth. |
| `VALKEY_PASSWORD` | No | | Password, if the server requires auth. Required with the example compose file, which sets `requirepass`. |
| `VALKEY_TLS` | No | `false` | `true` to connect over TLS; needs `rediss://` `VALKEY_URL`. |
| `VALKEY_TLS_REJECT_UNAUTHORIZED` | No | `true` | `false` to accept self-signed certificates. |
| `VALKEY_CONNECT_TIMEOUT` | No | `5000` | Connection timeout in ms. |

### Player Analytics database (optional)

Powers play-time and activity displays. Requires [the PlayerAnalytics fork](https://github.com/sneak-it/PlayerAnalytics/tree/accountid).

On a stock PlayerAnalytics database, run [`sql/player_analytics_setup.sql`](sql/player_analytics_setup.sql) once against it:

```bash
mysql -u USER -p player_analytics_surf < sql/player_analytics_setup.sql
```

It creates the `player_analytics_summary` table the play-time display reads (without it, play-time reads as unavailable) and adds the two indexes the map time-on-server graph and the activity heatmap need. Safe to re-run; use a low-traffic window, since the indexes and the backfill each take minutes on a large table.

Analytics is opt-in: it is enabled only when `ANALYTICS_MYSQL_HOST` or `ANALYTICS_MYSQL_DATABASE` is set. Leave both unset and the feature is off, with no connection attempts.

| Env var | Required | Default | Description |
| --- | --- | --- | --- |
| `ANALYTICS_MYSQL_HOST` | No | `MYSQL_HOST` | Analytics DB host. Setting it (or `ANALYTICS_MYSQL_DATABASE`) enables analytics. |
| `ANALYTICS_MYSQL_PORT` | No | `MYSQL_PORT` | Analytics DB port. |
| `ANALYTICS_MYSQL_USER` | No | `MYSQL_USER` | Analytics DB user. |
| `ANALYTICS_MYSQL_PASSWORD` | No | `MYSQL_PASSWORD` | Analytics DB password. |
| `ANALYTICS_MYSQL_DATABASE` | No | `player_analytics_surf` | Analytics DB name. Setting it (or `ANALYTICS_MYSQL_HOST`) enables analytics. |
| `ANALYTICS_HEALTHCHECK_INTERVAL_MS` | No | `60000` | Connection re-check interval in ms; `0` disables, minimum `10000`. |

### Application

| Env var | Required | Default | Description |
| --- | --- | --- | --- |
| `STEAM_API_KEY` | No | | [Steam Web API key](https://steamcommunity.com/dev/apikey). Without it, avatars and Steam names are unavailable. |
| `SERVERS_JSON` | No | | JSON array of game servers for the live status page; each entry needs `name`, `ip`, `port`. Unset (or invalid), the Servers page, its nav link and the home page's Play Now button are hidden. Example: `'[{"name":"Main Surf Server","ip":"192.168.1.100","port":27015}]'`. The whole list is ignored (with a logged error) if any entry is malformed. |
| `MAP_IMAGES_URL` | No | GameTracker's image repository | Base URL for map thumbnails. |
| `DISPLAY_TZ` | No | `UTC` | IANA timezone for rendered dates and heatmap buckets. The container's `TZ` must match the database server's for `timestamp` columns to read correctly. |
| `MAX_TIER` | No | `10` | Highest tier shown on the player Tier Distribution radar. |
| `LOG_LEVEL` | No | `info` | `trace`, `debug`, `info`, `warn`, `error`, `fatal`, or `silent`. |

### Security and limits

| Env var | Required | Default | Description |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SITE_URL` | Yes | | Canonical public base URL, e.g. `https://stats.example.com` (`http://localhost:3000` locally). Used by the `/api/*` origin guard and for absolute `robots.txt` / `sitemap.xml` / OpenGraph links. Not derived from request headers, which are client-settable. |
| `TRUSTED_CLIENT_IP_HEADER` | No | `x-forwarded-for` | Header your proxy sets with the client IP, used for rate-limit keys. Use `cf-connecting-ip` or `true-client-ip` behind a CDN. `x-real-ip` is the fallback when absent. Only name a header your proxy always overwrites. |
| `RATE_LIMIT_MAX` | No | `120` | Max `/api/*` requests per window per IP. |
| `RATE_LIMIT_PAGE_MAX` | No | `300` | Max page requests per window per IP, counted separately from the API budget. |
| `RATE_LIMIT_PREFETCH_MAX` | No | `900` | Max router link prefetches per window per IP. This, not `RATE_LIMIT_PAGE_MAX`, is the effective per-IP ceiling on full page renders, since the scope comes from the client-settable `Sec-Fetch-Dest`. |
| `RATE_LIMIT_WINDOW_SECONDS` | No | `60` | Window length in seconds for the three limits above. |
| `RATE_LIMIT_DAILY_MAX` | No | `2000` | Max `/api/*` requests per IP in 24 hours, counted from its first one. Limits how much of the database one address can copy. |
| `RATE_LIMIT_PAGE_DAILY_MAX` | No | `5000` | Max page requests per IP in 24 hours, client navigations included. Point uptime monitors at `/api/health`, which is never counted. |
| `RATE_LIMIT_BLOCK_SECONDS` | No | `0` (disabled) | How long an IP over a per-window limit stays blocked, timed from when it blew the budget and replacing that window's reset. The daily limits ignore it. Reported via `Retry-After`. |

`/api/health` is a public liveness probe that returns `{"status":"ok"}` and nothing else. It has no configuration. It deliberately does not check MySQL or Valkey: a failing Docker `HEALTHCHECK` restarts the web container, which cannot fix a database outage and would only flap while the app is otherwise serving its graceful "temporarily unavailable" page. Each dependency has its own healthcheck for that. Note that "healthy" means the process is answering, not that the cache has finished warming.

Rate limiting uses [`rate-limiter-flexible`](https://github.com/animir/node-rate-limiter-flexible) against Valkey, keyed `surfstats:ratelimit:<budget>:<ip>`, with an IPv6 client counted by its /64 (one host usually holds the whole block). If Valkey is unreachable it falls back to an in-process counter with the same budget, so an outage degrades the limiter to per-instance accounting rather than dropping it. The limits depend on `TRUSTED_CLIENT_IP_HEADER`: if it holds the address of your proxy or CDN instead of the visitor's, all visitors share one budget and the daily limits lock everyone out. The IP in a `[RateLimit]` log line shows which address is counted.

`/api/*` answers only the site's own pages. That stops other websites and simple scripts, but it isn't access control: a script can send the same headers a browser does. The limits above slow such a script down per address; one that spreads its requests over many addresses needs bot protection in front of the app.

### Database load

| Env var | Required | Default | Description |
| --- | --- | --- | --- |
| `DB_MAX_CONCURRENT_EXPENSIVE` | No | `6` | Max concurrent expensive scans. |
| `DB_MAX_QUEUED_EXPENSIVE` | No | 2x the above | Max callers queued for one of those slots; past it the request is shed with a 503. |
| `DB_CONNECTION_LIMIT` | No | `20` | Max pool connections. |
| `DB_QUEUE_LIMIT` | No | `100` | Max queued connection requests; `0` = unlimited. |
| `DB_CONNECT_TIMEOUT_MS` | No | `5000` | Initial connection timeout in ms, for both databases. |
| `DB_STATEMENT_TIMEOUT_MS` | No | `8000` | Server-side cap per statement (`max_statement_time` on MariaDB, `max_execution_time` on MySQL); `0` disables. The app stops waiting 2 seconds after it (30 seconds when disabled), answers 503 and replaces the connection. Also bounds the [expensive-query queue](lib/db-semaphore.ts), where a waiter sits behind at most two of these. |
| `PLAYERS_LIST_WARM_PAGES` | No | `10` | Leading players-list pages kept cache-hot. |
| `PLAYERS_LIST_WARM_INTERVAL_MS` | No | `300000` | How often to refresh them, in ms. |

### Site branding

| Env var | Required | Default | Description |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SITE_TITLE` | No | `SurfStats - CS:GO Surf Community` | Home page browser tab / metadata title and heading. |
| `NEXT_PUBLIC_SITE_NAME` | No | `SurfStats` | Site name in the nav bar, page-title suffix and metadata, and in the home page's `WebSite` structured data, which Google can show as the site name. |
| `NEXT_PUBLIC_SITE_DESCRIPTION` | No | built-in blurb | Meta description and home page subtitle. |
| `NEXT_PUBLIC_MAIN_SITE_URL` | No | | Footer link to your community's main site; hidden when unset. |
| `NEXT_PUBLIC_MAIN_SITE_NAME` | No | `Main Site` | Text for that link. |
| `ORG_NAME` | No | | Organization that runs the site, named as `publisher` in the home page's `WebSite` structured data. Left out unless an organization URL is also set. |
| `ORG_URL` | No | `NEXT_PUBLIC_MAIN_SITE_URL` | That organization's own website, where its full structured data (logo, profiles) lives; its `@id` is this URL plus `#organization`. |
| `NEXT_PUBLIC_FOOTER_LINK_URL` | No | | One extra footer link (e.g. Discord); hidden when unset. |
| `NEXT_PUBLIC_FOOTER_LINK_TEXT` | No | `Link` | Text for that link. |
| `NEXT_PUBLIC_MAP_DOWNLOAD_URL_PREFIX` | No | | Prefix wrapping a map name into a download URL; leave blank to hide the download icon. |
| `NEXT_PUBLIC_MAP_DOWNLOAD_URL_SUFFIX` | No | | Suffix for that URL (e.g. `.bsp.bz2`). |

### Theme

Colors are injected as CSS variables at render time. `THEME_PRIMARY` and `THEME_SECONDARY` set both modes; the per-mode variables override them.

Color families: `emerald`, `green`, `teal`, `cyan`, `sky`, `blue`, `indigo`, `violet`, `purple`, `fuchsia`, `pink`, `rose`, `red`, `orange`, `amber`, `yellow`, `lime`. Background families: `slate`, `gray`, `zinc`, `neutral`, `stone`.

| Env var | Required | Default | Description |
| --- | --- | --- | --- |
| `THEME_PRIMARY` | No | `emerald` | Primary color family, both modes. |
| `THEME_SECONDARY` | No | `cyan` | Secondary color family, both modes. |
| `THEME_LIGHT_PRIMARY` | No | `THEME_PRIMARY` | Primary in light mode. |
| `THEME_LIGHT_SECONDARY` | No | `THEME_SECONDARY` | Secondary in light mode. |
| `THEME_DARK_PRIMARY` | No | `THEME_PRIMARY` | Primary in dark mode. |
| `THEME_DARK_SECONDARY` | No | `THEME_SECONDARY` | Secondary in dark mode. |
| `THEME_LIGHT_BACKGROUND` | No | `gray` | Background family in light mode. |
| `THEME_DARK_BACKGROUND` | No | `zinc` | Background family in dark mode. |

Surface, border, and text colors are derived from the background family. An unrecognized value fails validation at boot.

### AI Disclaimer

This project was developed with AI assistance. All code has been reviewed, best practices adhered to, and security practices have been taken seriously.

## Getting Started

### Using Docker (Recommended)

The easiest way to run the application is using the provided Docker Compose configuration.

1. Clone the repository.
2. Copy `docker-compose.yml.example` to `docker-compose.yml` and `.env.example` to `.env`, then fill in your database credentials, server list, and a `VALKEY_PASSWORD`.
3. Point `VALKEY_URL` at the Valkey service (`redis://valkey:6379`). It is not published to the host.
4. Start the containers in the background:

```bash
docker compose up -d
```

The application listens on port 3000. Put your reverse proxy in front of it (see [Requirements](#requirements)) rather than exposing that port publicly.

### Local Development

If you prefer to run the application directly using Node.js:

1. Install dependencies:
   ```bash
   npm install
   ```
2. Start a Valkey (or Redis) instance the app can reach.
3. Create a `.env.local` file in the root directory and add your configuration variables.
4. Start the development server:
   ```bash
   npm run dev
   ```
5. Open `http://localhost:3000` in your browser.

### Tests

`npm test` runs the unit tests, which need no services. `npm run test:integration` runs the database tests against a real MariaDB or MySQL server with synthetic fixtures (`tests/integration/fixtures.ts`); it creates a `surfstats_it` database and a read-only `surfstats_ro` account. For example:

```bash
docker run -d --rm --name surfstats-it-db -e MARIADB_ROOT_PASSWORD=test -p 3306:3306 mariadb:11.4
npm run test:integration
```

`INTEGRATION_DB_HOST`, `INTEGRATION_DB_PORT` and `INTEGRATION_DB_ROOT_PASSWORD` override the defaults (`127.0.0.1`, `3306`, `test`). CI runs them against MariaDB 11.4, MariaDB 12.3 and MySQL 8.4.

`npm run test:e2e` runs the Playwright browser tests against the production build (`npm run build` first), seeding the fixtures into a `surfstats_e2e` database and serving on port 3100; `E2E_DB_HOST`, `E2E_DB_PORT`, `E2E_DB_USER`, `E2E_DB_PASSWORD` and `E2E_VALKEY_URL` point it at MariaDB and Valkey. They cover search, filters, tabs, sorting, retries, navigation and theme switching, axe accessibility checks and horizontal overflow at 320, 375 and 768 px, and screenshots of four pages in both themes. Screenshots depend on installed fonts, so they compare only in CI or with `E2E_SCREENSHOTS=1` inside the Playwright image; to update them after an intended visual change:

```bash
docker run --rm --network <network with the database and Valkey> --ipc=host -v "$PWD:/work" -w /work \
  -e E2E_DB_HOST=<db> -e E2E_VALKEY_URL=redis://<valkey>:6379 -e E2E_SCREENSHOTS=1 \
  mcr.microsoft.com/playwright:v1.66.1-noble npx playwright test --update-snapshots
```

`scripts/bench.ts` measures a running instance: a cached pass (a fixed set of pages and API calls, warmed then repeated) and an uncached pass (deep players pages, new searches and other maps' leaderboards, each a new cache key), with p50/p95/max latency, status counts, response bytes and, given `BENCH_DB_*`, `SHOW GLOBAL STATUS` deltas. Run it against a read-only database copy, a fresh Valkey and raised `RATE_LIMIT_*` limits, or the limiter answers 429:

```bash
BASE_URL=http://127.0.0.1:3100 CONCURRENCY=10 REQUESTS=300 node scripts/bench.ts
```

`scripts/smoke-image.sh` runs a built image the way the Compose example does, against a seeded MariaDB and a password-protected Valkey. It checks pages and the API, then stops and pauses Valkey, stops the database, restarts the app, stops it with SIGTERM and, with `ROLLBACK_IMAGE`, starts the previous image on the same data. CI runs it on every build:

```bash
docker build --target production -t surfstats-web-next:test .
IMAGE=surfstats-web-next:test ROLLBACK_IMAGE=ghcr.io/sneaks-community/surfstats-web-next:latest scripts/smoke-image.sh
```

## Running in production

### Upgrades and rollback

An image is published to `ghcr.io/sneaks-community/surfstats-web-next` only after every CI job passes on the commit it is built from, and it is the same image the smoke test ran, copied without a rebuild. The weekly rebuild of a release skips the database and browser tests, which that commit already passed.

| Tag | Contents |
| --- | --- |
| `X.Y.Z`, `latest` | A release. The newest one is rebuilt weekly with base-image security fixes, so its tags move while the app code stays the same. |
| `dev` | The latest commit on `main`, unreleased. |

Since tags move, deploy by digest and keep the previous one as the known-good image. Read the digest of the image you run:

```bash
docker image inspect --format '{{index .RepoDigests 0}}' ghcr.io/sneaks-community/surfstats-web-next:X.Y.Z
```

To upgrade, record the current digest, set `image:` to the new release pinned as `X.Y.Z@sha256:<digest>`, then run `docker compose pull && docker compose up -d`. To roll back, set `image:` back to the known-good digest and run `docker compose up -d`.

### Secrets

The secrets are `MYSQL_PASSWORD`, `ANALYTICS_MYSQL_PASSWORD`, `VALKEY_PASSWORD` and `STEAM_API_KEY`, all in `.env`. They are read at startup: to rotate one, change it at its source, update `.env` and run `docker compose up -d`, which recreates the containers whose configuration changed (both, for `VALKEY_PASSWORD`).

### Logs

Logs are JSON on stdout. No log line prints a password or the Steam key (it is redacted from errors), and query logs show SQL with placeholders, not values; rate-limit blocks do log the client IP and referer. The example compose file keeps at most 5 files of 10 MB for the app; set retention to match your privacy policy.
