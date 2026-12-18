# Pacer sync server

The sync server lets a small team share Pacer snapshots. Each member's Pacer sends its own snapshot, and any member can read the whole team's. It is a Cloudflare Worker with one Durable Object for the team. The same handler runs in Node for tests.

| File | Contents |
| --- | --- |
| `sync-core.cjs` | The HTTP API. It uses only web-standard `Request`, `Response` and `crypto`, never Node built-ins |
| `local.cjs` | A local runner on `127.0.0.1` with data in memory, for tests and trials |
| `worker.js`, `wrangler.json` | The Worker entry and its deploy settings |

## API

Send tokens as `Authorization: Bearer <token>`. Bodies are JSON, at most 64 KB (65536 bytes).

| Request | Token | Result |
| --- | --- | --- |
| `GET /v1/health` | None | `{ ok, service, api }` |
| `POST /v1/members` `{ name }` | Admin | `201 { name, token }` |
| `GET /v1/members` | Admin | `{ members: [{ name, addedAt, hasToken, tokenIssuedAt }] }` |
| `POST /v1/members/<name>/token` | Admin | `{ name, token }`. Rotates: the old token stops working |
| `DELETE /v1/members/<name>/token` | Admin | Revokes the token. The member and their last snapshot stay |
| `DELETE /v1/members/<name>` | Admin | Removes the member and their snapshot |
| `PUT /v1/snapshots/<name>` `{ version, reportedAt, data }` | That member | `{ name, version, reportedAt, receivedAt }` |
| `GET /v1/snapshots` | Any member, or admin | `{ serverTime, members: [{ name, snapshot }] }` |
| `GET /v1/snapshots/<name>` | Any member, or admin | `{ serverTime, name, snapshot }` |

`snapshot` is `null` until the member first sends one. Otherwise it is `{ version, reportedAt, receivedAt, data }`. `version` is the snapshot schema version, a whole number from 1. The server stores `data` as sent and accepts any version, so readers decide what they understand. `reportedAt` is the sender's clock, a full ISO 8601 timestamp with seconds and a zone (for example `2026-10-13T20:00:00Z`), at most 5 minutes ahead of the server. `receivedAt` is the server's clock.

Member names use 1 to 64 lowercase letters, digits, `_` or `-`, with no dots. They match the member's agent-mail name.

Errors return `{ error, message }`:

| Status | `error` | Cause |
| --- | --- | --- |
| 400 | `invalid_name`, `invalid_json`, `invalid_snapshot` | A malformed name or body |
| 401 | `unauthorized` | No token, or an unknown, revoked or replaced one. Any request except the health check gets this without a bearer token |
| 403 | `forbidden` | A member writing another member's snapshot, the admin writing any snapshot, or a member managing members |
| 404 | `unknown_member`, `not_found` | No such member or endpoint |
| 405 | `method_not_allowed` | Wrong method for the endpoint |
| 409 | `member_exists` | The name is taken |
| 413 | `too_large` | A body over 64 KB |

Member tokens are random, shown once when issued and stored only as SHA-256 hashes. The admin token is a deploy secret, `PACER_ADMIN_TOKEN`, so changing members never needs a redeploy. Member changes run one at a time, so only one add of a name succeeds and only the most recently issued token works.

The Worker answers the health check, and any request without a bearer token, before it reaches the Durable Object, so that traffic does not use the Durable Object's free quota.

The server keeps each member's latest snapshot until a newer one replaces it or the admin removes the member. It never trims the history inside a snapshot, so the 8 days that Pacer sends are kept. Storage keys are grouped by kind (`member/`, `token/`, `snapshot/`), and future reservations can use their own group in the same Durable Object.

## Run it in a test

Use made-up tokens only.

```js
const { startServer, spawnServer } = require('../../server/local.cjs');

// Same process: call it with fetch.
const server = await startServer({ adminToken: 'made-up-admin-token' });
t.after(() => server.close());

// Child process: use this when the test runs commands with spawnSync, which blocks the test's own event loop.
const child = await spawnServer({ adminToken: 'made-up-admin-token' });
t.after(() => child.stop()); // Stops only this server, by its own process.
```

Both pick a free port and return its `url`. If the child has not started within `startTimeoutMs` (default 10000), `spawnServer` stops it and rejects. Each start has an empty store, so a test creates its members with the admin token first.

To try it by hand, set `PACER_ADMIN_TOKEN` to a made-up value and run `node server/local.cjs --port 8787`.

## Deploy

Deployment to Cloudflare is not set up or tested yet. `wrangler.json` names the Worker, its Durable Object and a SQLite-backed migration, which the free plan requires. Set the admin token with `wrangler secret put PACER_ADMIN_TOKEN`, never in `wrangler.json`. Keep local secrets in `.dev.vars`, which Git ignores.
