# Workspace Office collaboration server

Lets several people edit one document of Workspace Office at the same time: each sees the
others' changes as they type, their cursors and selections, and their comments and replies.
Writer for now; the server knows nothing of Writer, so Calc and Impress can use it as they are.

A single file of TypeScript (`server.ts`) without dependencies: `node:http`, `node:fs` and
`node:crypto`. It runs on Node 24 (which runs TypeScript as it is) and on Bun. How to use shared
editing in the suite is in [COLLAB.md](../COLLAB.md).

```sh
cd workspace-collab-server
npm start            # node main.ts
npm run start:bun    # bun main.ts
```

| Variable | Default | |
| --- | --- | --- |
| `PORT` | `8787` | |
| `HOST` | all interfaces | |
| `DATA_DIR` | `./data` | where documents are stored, a directory per document, and the accounts (`users.json`, `sessions.json`) |
| `CORS_ORIGIN` | `*` | the origin the suite is served from |
| `APP_URL` | — | where the suite is served (`https://office.example/`): a document URL opened in a browser then redirects to the document's app |
| `REQUIRE_LOGIN` | — | `1`: only users with an account can share documents |
| `VERBOSE` | `0` | `1` to `3`, as `-v` to `-vvv` |

What the server logs (errors always):

| Option | |
| --- | --- |
| `-v` | what happens: documents shared, joins (and refused passwords), logins and logouts, connections and disconnections, renames, leaving, stopping, downloads |
| `-vv` | also who (the names users give, emails, client ids), sizes, the kinds of changes (a Writer change's `steps`, `state`, `graphics`, `reset`) and the files' types; every accepted or refused change and snapshot |
| `-vvv` | also the client's address, the content of every change and presence, and every request with its status, size and timing |

`npm start -- -vv` passes it through npm. Passwords and tokens are never logged (`?token=` shows
as `token=…`); at `-vvv` the log holds the documents' content, so keep it as private as the data
directory.

In the suite, **File > Share…** uploads the open document to a server (the dialog remembers the
last one; `collabServer` in `defaultSettings.json` sets the default for everyone) and shows the
invitation link: the app's page with `?openSharedUrl=<the document's URL>`. Whoever opens the link edits the
same document. File > Download gives the document as it is at that moment.

Behind a reverse proxy, pass `X-Forwarded-Proto`, `X-Forwarded-Host` (and `X-Forwarded-Prefix` for
a sub-path) so that the server gives out its public URLs, and do not buffer the event streams
(the server sends `X-Accel-Buffering: no` for nginx).

## Access

- **Accounts** (with `REQUIRE_LOGIN=1`): `node main.ts add-user <email>` (asks for the password, or
  takes `$PASSWORD`; again to change it), `remove-user <email>`, `list-users`. Passwords are kept as
  scrypt hashes. `POST /login` gives a login token for 30 days; sharing a document needs it.
  Joining never needs an account.
- **Documents**: sharing gives the **owner** token; joining (`POST /doc/:id/join`, with the
  document's password when it has one) an **editor** token. Every other request about a document
  needs one, as `Authorization: Bearer <token>`, or `?token=` where a browser cannot send
  headers (the event stream, a download link). The server keeps SHA-256 hashes of tokens and
  scrypt hashes of passwords, never the tokens or passwords themselves.
- **Guessing**: ten wrong passwords (login or document) from one address in 15 minutes, and the
  server answers 429 until the 15 minutes are over. Behind a proxy, it takes the address from
  `X-Forwarded-For`.
- **Stopping**: the owner can stop sharing (`DELETE /doc/:id`): the document is deleted and
  everyone with it open receives `closed`. When the owner leaves (`POST /doc/:id/leave` gives the
  token back), any editor may stop it.

Tokens travel in requests: run the server behind HTTPS anywhere but on your own machine.

## How it works

The server orders changes; the clients do everything else. This is the central authority of
ProseMirror's collaboration model:

1. A shared document is a **snapshot** (the document's own file, ODT for Writer) taken at some
   **version**, and the **log** of the changes made after it. The version counts the changes since
   the document was shared.
2. A client loads the snapshot, then opens the **event stream**, which sends every change after
   the snapshot's version and then every new one as it is accepted.
3. A client sends its changes together with the version it made them on. The server accepts them
   only when that is its latest version, and streams them to everyone, the sender included (which is
   how the sender learns they were accepted). Otherwise it answers 409: the changes the client
   missed are on their way in the stream; the client rebases its own on them and sends them again.
4. Every so often, the client whose change was accepted last uploads the document as a new
   snapshot (after five seconds without changes), so that joining takes fewer changes and the
   server's download is current.

What a change is, and how two changes made at the same time are put one after the other, is the
app's business (`src/writer/collabsteps.ts` for Writer: replacements of node ranges, merged
character by character when two people type in the same paragraphs).

Transport is plain HTTP: requests go up, one Server-Sent Events stream per client comes down.
Browsers reconnect such a stream by themselves and resume after the last event they saw (each
change's event id is its version), so a dropped connection loses nothing.

## API

| Request | |
| --- | --- |
| `GET /` | `{server, loginRequired}` |
| `POST /login` `{email, password}` | `{token, email, expires}`, or 401 |
| `POST /logout` (login token) | ends the login |
| `GET /me` (login token) | `{email}`, or 401 |
| `POST /doc?app=writer&name=Report` (body: the document's file; `X-Share-Password`: its password, URI-encoded, optional; the login token when the server requires one) | shares a document: `201 {id, url, version: 0, token, role: 'owner', owned: true}` |
| `GET /doc/:id` | with a token: `{id, app, name, mime, version, snapshotVersion, clients, protected, owned, role}`; without: `{id, app, protected}`. A browser asking for HTML is redirected to the app when `APP_URL` is set |
| `POST /doc/:id/join` `{password}` | `{token, role: 'editor', owned}`, or `401 {password: true}` |
| `POST /doc/:id/leave` | gives the token back |
| `DELETE /doc/:id` | stops sharing: the owner, or anyone once the owner has left (else 403) |
| `PATCH /doc/:id` `{name}` | renames the document |
| `GET /doc/:id/snapshot` | the snapshot; `X-Collab-Version` is its version |
| `GET /doc/:id/download` | the same, as a download named after the document |
| `PUT /doc/:id/snapshot?version=N` (body: the document's file) | a newer snapshot |
| `POST /doc/:id/changes` `{client, base, changes: [...]}` | `200 {version}`, or `409 {version}` when `base` is not the latest version |
| `POST /doc/:id/presence` `{client, name, color, data}` | where a user is (their cursor, the app's `data`), passed on to the others |
| `GET /doc/:id/events?client=…&since=N` | the event stream (`Last-Event-ID` overrides `since`) |

The requests about a document other than `GET /doc/:id` and `join` answer 401 without a token.

Events of the stream: `change` (`{v, client, time, change}`, id `v`), `presence`
(`{client, name, color, data}`), `leave` (`{client}`), `meta` (`{name, owned}`: renamed, or the
owner left), `ready` (the changes since `since` have been sent), `reset` (the changes since
`since` are no longer kept: load the snapshot again), `closed` (sharing was stopped).

Storage, per document: `meta.json` (with the hashes of its password and tokens), `snapshot.bin`
and `log.jsonl` (one change per line). A new
snapshot drops the changes before it from the log, keeping the last 200 for clients that are a
little behind.
