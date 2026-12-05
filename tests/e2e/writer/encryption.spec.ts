import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

const model = <T,>(page: Page, f: string) => page.evaluate(`(() => { const c = globalThis.__writer; const nodes = c.sh.m_pDoc.GetNodes(); const paras = () => { const o = []; for (let n = nodes.FirstTextNode(); n; n = nodes.GoNext(n.GetIndex())) o.push(n); return o; }; return (${f}); })()`) as Promise<T>;
const texts = (page: Page) => model<string[]>(page, 'paras().map((n) => n.GetText())');

async function fresh(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    if (localStorage.getItem('writer:ui-mode') === null) localStorage.setItem('writer:ui-mode', 'classic');
  });
  await page.goto('./');
  await expect(page.getByTestId('document-canvas')).toBeVisible();
  await expect(page.locator('#splash')).toBeHidden();
  await page.getByTestId('document-input').focus();
  return errors;
}

test('a password set in Properties protects the stored document, which asks for it again', async ({ page }) => {
  const errors = await fresh(page);
  await page.keyboard.type('Top secret');
  await page.evaluate(() => (globalThis as any).__writer.setDialog('docinfo'));
  const props = page.getByRole('dialog', { name: /Properties/ });
  await props.getByRole('button', { name: 'Change Password' }).click();
  const set = page.getByRole('dialog', { name: 'Set Password' });
  // A confirmation that does not match clears both fields.
  await set.getByLabel('Enter password to open').fill('one');
  await set.getByLabel('Confirm password').fill('two');
  await set.getByRole('button', { name: 'OK' }).click();
  await expect(set).toContainText('did not match');
  await expect(set.getByLabel('Enter password to open')).toHaveValue('');
  await set.getByLabel('Enter password to open').fill('Geheim');
  await set.getByLabel('Confirm password').fill('Geheim');
  await set.getByRole('button', { name: 'OK' }).click();
  await expect(set).toBeHidden();
  // Properties stays open over it, and says so.
  await expect(props).toContainText('saved with a password');
  await props.getByRole('button', { name: 'OK' }).click();
  await expect.poll(() => model<boolean>(page, 'c.hasPassword && !c.savePending')).toBe(true);
  // The stored package is encrypted: its content.xml is stored (method 0), not deflated, and the text is not in it.
  const stored = await page.evaluate(async () => {
    const c = (globalThis as any).__writer;
    const b: Uint8Array = (await c.storage.getDoc(c.docId)).bytes;
    const s = new TextDecoder('latin1').decode(b);
    const at = s.indexOf('content.xml') - 30;
    return { plain: s.includes('Top secret'), method: b[at + 8] };
  });
  expect(stored).toEqual({ plain: false, method: 0 });

  await page.reload();
  const ask = page.getByRole('dialog', { name: 'Enter Password' });
  await expect(ask).toContainText('is password-protected');
  await ask.getByLabel('Password').fill('geheim');
  await ask.getByRole('button', { name: 'OK' }).click();
  await expect(ask).toContainText('The password is incorrect');
  await ask.getByLabel('Password').fill('Geheim');
  await ask.getByRole('button', { name: 'OK' }).click();
  await expect(ask).toBeHidden();
  await expect.poll(() => texts(page)).toEqual(['Top secret']);
  expect(await model<boolean>(page, 'c.hasPassword')).toBe(true);
  expect(errors).toEqual([]);
});

test('an encrypted Word document opens after its password, and a cancelled request opens nothing', async ({ page }) => {
  const errors = await fresh(page);
  const data = readFileSync(new URL('data/Encrypted_MSO2013_abc.docx', import.meta.url)).toString('base64');
  const open = () => page.evaluate((b64) => {
    const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    void (globalThis as any).__writer.openFile(new File([bytes], 'Encrypted.docx'), null);
  }, data);
  const ask = page.getByRole('dialog', { name: 'Enter Password' });
  await open();
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(ask).toBeHidden();
  expect(await model<string>(page, 'c.name')).not.toBe('Encrypted');
  await open();
  await ask.getByLabel('Password').fill('abc');
  await ask.getByRole('button', { name: 'OK' }).click();
  await expect.poll(() => model<string>(page, 'c.name')).toBe('Encrypted');
  expect((await texts(page)).join('')).toBe('ABC');
  expect(await model<boolean>(page, 'c.hasPassword')).toBe(true);
  // Download As offers to keep the password.
  await page.evaluate(() => (globalThis as any).__writer.setDialog('download'));
  await expect(page.getByRole('dialog', { name: 'Download As' }).getByLabel('Save with password')).toBeChecked();
  expect(errors).toEqual([]);
});
