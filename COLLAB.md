# Shared editing

Several people edit one document at the same time: each sees the others' changes as they type,
their cursors and selections, and their comments and replies. Writer for now; Calc will follow.

LibreOffice edits documents together with others in Collabora Online, where the document runs on
the server. Workspace Office does it differently: every browser keeps the whole document, and a
small collaboration server ([`workspace-collab-server/`](workspace-collab-server/README.md),
Node or Bun, no dependencies) only puts the changes in order. Everything here is new in Workspace
Office; [DIFFERENCES.md](DIFFERENCES.md) lists the other ways it differs from LibreOffice.

## Running a server

```sh
npm run collab:server                      # http://localhost:8787, documents in workspace-collab-server/data
cd workspace-collab-server && npm start    # the same; `bun main.ts` runs it on Bun
```

The server's [README](workspace-collab-server/README.md) has its settings (port, data directory,
CORS, reverse proxies), its log (`-v` what happens, `-vv` also who and sizes, `-vvv` also
addresses and content) and its protocol.

### Accounts

By default anyone who can reach the server can share documents on it. With `REQUIRE_LOGIN=1`,
sharing needs an account (joining a shared document never does). Accounts are added on the
server's machine; passwords are stored as scrypt hashes in `users.json` of the data directory:

```sh
cd workspace-collab-server
node main.ts add-user ann@example.org     # asks for the password (or takes $PASSWORD); again to change it
node main.ts remove-user ann@example.org
node main.ts list-users
```

A login lasts 30 days, in the browser that logged in (Sign out in the Share dialog ends it).

## Sharing a document

**File > Share…** (after Create Copy) uploads the open document to a collaboration server and opens
it from there:

- **Your name**: how the others see you (Tools > Options > User Data's name).
- **Collaboration server**: the last one used, or `collabServer` of `defaultSettings.json`.
- **Email** and **Account password**: only when the server requires a login, and only until this
  browser is signed in there.
- **Protect with a password** (off unless you check it): the document's password, made up for you
  as six uppercase letters and digits (**New** makes another). You can type your own instead, of at
  least six characters and as long as you like (up to 200). **Show** shows it, **Copy** puts it on
  the clipboard. Send it to those you invite separately from the link.

Once shared, the dialog shows the **invitation link** (the app's page with `?openSharedUrl=` and the
document's address on the server; it never contains the password), the password with Show and
Copy, who has the document open, the connection, and a link to download the server's copy. The
address bar shows the invitation link too. The badge beside the document's title shows the
connection and the others' initials; a click opens the dialog.

## Joining

Opening an invitation link opens the shared document. A protected document first asks for its
password (and your name); a wrong one is refused, and after ten wrong ones from the same address
within 15 minutes the server refuses for a while. A document without a password opens at once,
and the Share dialog asks for your name if Tools > Options > User Data has none.

The browser remembers its access to the document (a token, not the password): opening the link
again does not ask again.

## Editing together

- Everyone sees the others' changes as they are made, their cursors and selections with their
  names, and their initials beside the title.
- Two people changing the same paragraph at the same time are merged character by character. When
  both change the same characters, or one changes what the other deletes, the change that reached
  the server first wins and the other user is told.
- Undo undoes your own last action, but an undo step that touched what someone else has changed
  since, and every step before it, can no longer be undone. Others' changes empty the redo list,
  and others' changes to styles, list styles and objects the undo list too.
- Ids of new comments and footnotes start with a few characters of the user's session, so that
  two users inserting a comment at the same moment never make the same id.
- A change that cannot be sent piece by piece (none of LibreOffice's 1,663 test documents has
  one) sends the whole document instead: the others lose their changes not yet sent, and are told.

## Comments and replies

Comments are part of the text, so they are shared like any other change. LibreOffice's replies
(Reply Comment, Resolve Comment Thread, Delete Comment Thread) are ported: a comment and its
replies are **one card**, the comment with its replies under it and a **Reply** field at the end
(Enter sends). The top comment's ✓ resolves the thread, its × deletes it. A reply answers the
thread's last comment. Threads are kept in ODT as LibreOffice keeps them (`loext:parent-name`).

## Saving and downloading

A shared document is not stored in the browser: it is saved on the server as it is edited. Save
says so; the ● before the title shows while your changes have not reached the server. File >
Download gives the document as it is at that moment; the Share dialog also offers the server's
copy (its last snapshot, at most a few seconds behind).

## Leaving and stopping

- **Leave Share** (everyone): the document stays open as a document of this browser, stored as a
  new one; the others go on without you, and this browser gives its access back (opening the link
  again joins anew, with the password).
- **Stop Sharing** (whoever shared the document): ends sharing for everyone. The server deletes
  the document; everyone who has it open keeps it as a document of their browser and is told.
  It stops at once, without asking.
- When the one who shared the document leaves it, anyone still in it may stop sharing it.

## Not yet

- Permissions beyond the password (read-only access, removing a single person), and changing a
  shared document's password.
- Calc and Impress.
- Comment threads in DOCX: replies are written as comments of their own.
- Editing a shared document offline, beyond a dropped connection (changes made while the
  connection is down are sent when it is back, as long as the page stays open).
- The server keeps tokens and passwords safe (hashes only), but it speaks plain HTTP: run it
  behind HTTPS (a reverse proxy) anywhere but on your own machine.
