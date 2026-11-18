// Shared editing: two users in two browsers edit one document through the collaboration server
// (workspace-collab-server/), which the test runs itself.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { addUser, createCollabServer } from '../../../workspace-collab-server/server.ts';

const model = <T,>(page: Page, f: string) => page.evaluate(`(() => { const c = globalThis.__writer; const sh = c.sh; const nodes = sh.m_pDoc.GetNodes(); const paras = () => { const o = []; for (let n = nodes.FirstTextNode(); n; n = nodes.GoNext(n.GetIndex())) o.push(n); return o; }; return (${f}); })()`) as Promise<T>;
const texts = (page: Page) => model<string[]>(page, 'paras().map((n) => n.GetText())');

let server: Server;
let serverUrl = '';
let dir = '';
test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'collab-e2e-'));
  server = createCollabServer({ dir });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  serverUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.afterAll(() => { server.closeAllConnections(); server.close(); rmSync(dir, { recursive: true, force: true }); });

/** A user with a browser of their own (their own storage), on Writer's page. */
async function user(browser: Browser, path = './') {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    if (localStorage.getItem('writer:ui-mode') === null) localStorage.setItem('writer:ui-mode', 'classic');
  });
  await page.goto(path);
  await expect(page.getByTestId('document-canvas')).toBeVisible();
  await expect(page.locator('#splash')).toBeHidden();
  return { page, errors, context };
}

test('two users edit a shared document and its comments together', async ({ browser }) => {
  test.setTimeout(90_000);
  const ann = await user(browser);
  const a = ann.page;
  await a.getByTestId('document-input').focus();
  await a.keyboard.type('Shared text');

  // File > Share: Ann's name, the server and a generated password (six letters and digits); the
  // dialog then shows the invitation link and the password.
  await a.getByRole('menuitem', { name: 'File' }).click();
  await a.getByRole('menuitem', { name: 'Share...' }).click();
  const dialog = a.getByRole('dialog', { name: 'Share Document' });
  await dialog.getByLabel('Your name').fill('Ann');
  await dialog.getByLabel('Collaboration server').fill(serverUrl);
  await expect(dialog.getByRole('checkbox', { name: 'Protect with a password' })).toBeChecked();
  const password = await dialog.getByLabel('Password', { exact: true }).inputValue();
  expect(password).toMatch(/^[A-Za-z0-9]{6}$/);
  await expect(dialog.getByLabel('Password', { exact: true })).toHaveAttribute('type', 'password');
  await dialog.getByRole('button', { name: 'Show' }).click();
  await expect(dialog.getByLabel('Password', { exact: true })).toHaveAttribute('type', 'text');
  await dialog.getByRole('button', { name: 'Share', exact: true }).click();
  const link = await dialog.getByRole('textbox', { name: 'Invitation link' }).inputValue();
  expect(link).toContain('?url=');
  expect(link).not.toContain(password);
  expect(a.url()).toBe(link);
  await expect(dialog.getByLabel('Password', { exact: true })).toHaveValue(password);
  await expect(dialog.getByRole('button', { name: 'Stop Sharing' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Leave Share' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).click();

  // Bob opens the link: the document asks for its password (a wrong one is refused) and his name.
  const bob = await user(browser, link);
  const b = bob.page;
  const join = b.getByRole('dialog', { name: 'Protected Document' });
  await join.getByLabel('Your name').fill('Bob');
  await join.getByLabel('Password', { exact: true }).fill('wrong1');
  await join.getByRole('button', { name: 'Open' }).click();
  await expect(join.getByRole('alert')).toHaveText('Wrong password');
  await join.getByLabel('Password', { exact: true }).fill(password);
  await join.getByRole('button', { name: 'Open' }).click();
  await expect(join).toBeHidden();
  await expect.poll(() => texts(b)).toEqual(['Shared text']);

  // Each sees the other's typing, and the other's cursor with their name.
  await b.getByTestId('document-input').focus();
  await b.keyboard.press('End');
  await b.keyboard.type(' from Bob');
  await expect.poll(() => texts(a)).toEqual(['Shared text from Bob']);
  await expect(a.locator('.remote-name', { hasText: 'Bob' })).toBeVisible();
  await expect(a.locator('.collab-badge .avatar', { hasText: 'B' })).toBeVisible();
  await a.getByTestId('document-input').focus();
  await a.keyboard.press('Home');
  await a.keyboard.type('Our ');
  await expect.poll(() => texts(b)).toEqual(['Our Shared text from Bob']);
  await expect(b.locator('.remote-name', { hasText: 'Ann' })).toBeVisible();

  // Both type in the same paragraph at the same time: both keep their text.
  await Promise.all([
    (async () => { await a.keyboard.press('End'); await a.keyboard.type(' and Ann', { delay: 15 }); })(),
    (async () => { await b.keyboard.press('Home'); await b.keyboard.type('Hello. ', { delay: 15 }); })(),
  ]);
  await expect.poll(() => texts(a)).toEqual(['Hello. Our Shared text from Bob and Ann']);
  await expect.poll(() => texts(b)).toEqual(['Hello. Our Shared text from Bob and Ann']);

  // A comment by Ann, a reply by Bob in its thread.
  await a.keyboard.press('Home');
  await a.keyboard.press('Shift+End');
  await a.evaluate(() => (globalThis as any).__dispatch('.uno:InsertAnnotation'));
  await expect(a.getByRole('textbox', { name: 'Comment text' })).toBeFocused();
  await a.keyboard.type('Please check');
  await a.getByTestId('document-input').focus();
  const thread = b.getByRole('article', { name: 'Comment by Ann' });
  await expect(thread.getByRole('textbox', { name: 'Comment text' })).toHaveValue('Please check');
  await thread.getByRole('textbox', { name: 'Reply' }).fill('Looks good');
  await thread.getByRole('textbox', { name: 'Reply' }).press('Enter');
  const annThread = a.getByRole('article', { name: 'Comment by Ann' });
  await expect(annThread.getByRole('textbox', { name: 'Comment text' })).toHaveCount(2);
  await expect(annThread.getByRole('textbox', { name: 'Comment text' }).nth(1)).toHaveValue('Looks good');
  await expect(annThread.locator('.note.reply strong')).toHaveText('Bob');

  // Download gives the current state.
  const [download] = await Promise.all([b.waitForEvent('download'), b.evaluate(() => (globalThis as any).__dispatch('.uno:SaveACopy'))]);
  expect(download.suggestedFilename()).toMatch(/\.odt$/);

  // The models are the same.
  const same = 'JSON.stringify(paras().map((n) => [n.GetText(), n.m_aHints.map((h) => [h.nStart, h.nEnd, Object.keys(h.aAttrs)])]))';
  expect(await model(b, same)).toBe(await model(a, same));

  // Bob joined: he can leave, not stop. Once Ann leaves, he can stop sharing, for everyone.
  await b.locator('.collab-badge').click();
  const bobDialog = b.getByRole('dialog', { name: 'Share Document' });
  await expect(bobDialog.getByRole('button', { name: 'Leave Share' })).toBeVisible();
  await expect(bobDialog.getByRole('button', { name: 'Stop Sharing' })).toHaveCount(0);
  await a.locator('.collab-badge').click();
  await a.getByRole('dialog', { name: 'Share Document' }).getByRole('button', { name: 'Leave Share' }).click();
  await expect(a.locator('.collab-badge')).toHaveCount(0);
  expect(a.url()).not.toContain('?url=');
  await expect(bobDialog.getByRole('button', { name: 'Stop Sharing' })).toBeVisible();
  await bobDialog.getByRole('button', { name: 'Stop Sharing' }).click();
  await bobDialog.getByRole('button', { name: 'Stop for Everyone?' }).click();
  await expect(bobDialog).toBeHidden();
  await expect(b.locator('.collab-badge')).toHaveCount(0);
  // Both keep the document.
  expect((await texts(a))[0]).toContain('Shared text from Bob and Ann');
  expect(await texts(b)).toEqual(await texts(a));
  expect(ann.errors).toEqual([]);
  expect(bob.errors).toEqual([]);
  await ann.context.close();
  await bob.context.close();
});

test('a server that requires a login asks for one before sharing', async ({ browser }) => {
  const adir = mkdtempSync(join(tmpdir(), 'collab-e2e-auth-'));
  await addUser(adir, 'ann@example.org', 'correct horse');
  const srv = createCollabServer({ dir: adir, requireLogin: true });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  try {
    const ann = await user(browser);
    const a = ann.page;
    await a.getByRole('menuitem', { name: 'File' }).click();
    await a.getByRole('menuitem', { name: 'Share...' }).click();
    const dialog = a.getByRole('dialog', { name: 'Share Document' });
    await dialog.getByLabel('Your name').fill('Ann');
    await dialog.getByLabel('Collaboration server').fill(url);
    await expect(dialog.getByText('This server needs an account to share documents.')).toBeVisible();
    await dialog.getByRole('checkbox', { name: 'Protect with a password' }).uncheck();
    await dialog.getByLabel('Email').fill('ann@example.org');
    await dialog.getByLabel('Account password').fill('wrong');
    await dialog.getByRole('button', { name: 'Share', exact: true }).click();
    await expect(dialog.getByRole('alert')).toHaveText('Wrong email or password');
    await dialog.getByLabel('Account password').fill('correct horse');
    await dialog.getByRole('button', { name: 'Share', exact: true }).click();
    await expect(dialog.getByRole('textbox', { name: 'Invitation link' })).toBeVisible();
    // Unprotected: whoever has the link joins without a password.
    const bob = await user(browser, a.url());
    await expect(bob.page.getByRole('dialog', { name: 'Share Document' })).toBeVisible();
    await expect(bob.page.locator('.collab-badge')).toBeVisible();
    expect(ann.errors).toEqual([]);
    await ann.context.close();
    await bob.context.close();
  } finally {
    srv.closeAllConnections();
    srv.close();
    rmSync(adir, { recursive: true, force: true });
  }
});
