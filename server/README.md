# Pacer sync server

The sync server lets a small team share Pacer snapshots. Each member's Pacer sends its own snapshot, and any member can read the whole team's. It is a Cloudflare Worker with one Durable Object for the team. The same handler runs in Node for tests.

| File | Contents |
| --- | --- |
| `sync-core.cjs` | The HTTP API. It uses only web-standard `Request`, `Response` and `crypto`, never Node built-ins |
| `local.cjs` | A local runner on `127.0.0.1` with data in memory, for tests and trials |
| `worker.js`, `wrangler.json` | The Worker entry and its deploy settings |
| `admin.cjs` | The admin command that adds, rotates, revokes and removes a member in this server and in agent-mail together |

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

## Manage members in both services

Each member has one name in Pacer and in agent-mail. `admin.cjs` changes both at once, so use it instead of calling either admin API by hand:

```sh
node server/admin.cjs add <name>      # adds the member and prints a Pacer token and an agent-mail token
node server/admin.cjs rotate <name>   # replaces both member tokens and prints the new ones
node server/admin.cjs revoke <name>   # stops both member tokens
node server/admin.cjs remove <name>   # removes the member from both services
```

Set `PACER_SYNC_URL` and `AGENT_MAIL_URL` to the two services. Set `PACER_ADMIN_TOKEN` and `AGENT_MAIL_ADMIN_TOKEN` to the admin tokens, or leave them unset and type them at the hidden prompt. The command never takes a token on the command line and never prints an admin token. It prints each member token once, on standard output.

A name must suit both services: 1 to 32 lowercase letters, digits, `_` or `-`, starting with a letter or digit, with no dots, and not `team` or `agent-mail` (agent-mail keeps those). The command checks the name, then reads both member lists to check that both services answer and accept their admin tokens. It changes neither service unless all of these pass.

| Command | If the change in agent-mail fails after Pacer has changed |
| --- | --- |
| `add` | The member is removed from Pacer again, so neither service changes. If that removal also fails, the command says the member is in Pacer only |
| `rotate` | The new Pacer token is printed, and the old agent-mail token still works. Run `rotate` again to replace both |
| `revoke` | The Pacer token no longer works, and the agent-mail token still works. Run `revoke` again to finish |
| `remove` | The member is out of Pacer and still in agent-mail. Run `remove` again to finish |

`revoke` and `remove` skip what is already done, so running them again is safe. A rotated, revoked or removed token cannot be brought back, so those three are finished rather than undone.

agent-mail has no revoke that keeps the member: `revoke` removes the member there, and agent-mail keeps their mail. Pacer keeps the member and their last snapshot. To let a revoked member back in, run `remove`, then `add`.

Exit codes: 0 done; 1 refused, nothing changed; 2 a bad command, name or setting, nothing changed; 3 the two services now differ, and the message says how and what to run next.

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

The admin command's tests (`tests/server/admin-both.test.cjs`) run against a small stand-in for agent-mail's admin API. To run them against agent-mail itself, set `AGENT_MAIL_DIR` to a clone of agent-mail with its dependencies installed. The tests then start it with `wrangler dev` on this computer, which needs no Cloudflare account.

## Deploy

Deployment to Cloudflare is not set up or tested yet. `wrangler.json` names the Worker, its Durable Object and a SQLite-backed migration, which the free plan requires. Set the admin token with `wrangler secret put PACER_ADMIN_TOKEN`, never in `wrangler.json`. Keep local secrets in `.dev.vars`, which Git ignores.
