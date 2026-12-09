import { randomUUID } from 'node:crypto';
import { expect, test } from '../support/test.ts';
import { signIn } from '../support/accounts.ts';
import { indexedDocument, ownerQuery } from '../support/documents.ts';
import { SEED_PASSWORD } from '../support/env.ts';

// The seeded "Acme (dev)" workspace.

test('an admin sees a sharing change in the audit log', async ({ page, browser }) => {
  const title = `Board pay ${randomUUID().slice(0, 8)}`;
  const documentId = await indexedDocument(title, 'Board pay bands.', 'workspace');

  const editorContext = await browser.newContext();
  try {
    const editorPage = await editorContext.newPage();
    await signIn(editorPage, 'editor@acme.test', SEED_PASSWORD);
    const { rows } = await ownerQuery(`select id from users where email = 'editor@acme.test'`, []);
    const editorId = (rows[0] as { id: string }).id;
    const shared = await editorPage.request.put(`/api/documents/${documentId}/sharing`, {
      data: { type: 'restricted', userIds: [editorId] },
    });
    expect(shared.status()).toBe(200);

    await signIn(page, 'admin@acme.test', SEED_PASSWORD);
    await page.goto('/w/acme-dev/settings/access');
    const log = page.getByRole('list', { name: 'Audit log' });
    await expect(log.getByText(`Eddie Editor shared “${title}” with Eddie Editor`)).toBeVisible();

    // Filtering by another action leaves it out.
    await page.getByRole('combobox', { name: 'Action' }).click();
    await page.getByRole('option', { name: 'Added to group' }).click();
    await expect(log.getByText(`shared “${title}”`)).toHaveCount(0);
  } finally {
    await editorContext.close();
    await ownerQuery('delete from documents where id = $1', [documentId]);
  }
});

test('editors do not see the audit log', async ({ page }) => {
  await signIn(page, 'editor@acme.test', SEED_PASSWORD);
  await page.goto('/w/acme-dev/settings/access');
  await expect(page.getByRole('heading', { name: 'Access' })).toBeVisible();
  // The capability table still lists "View the audit log" as not allowed; the log itself is absent.
  await expect(page.getByText('Audit log', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Action' })).toHaveCount(0);
  expect((await page.request.get('/api/audit-log')).status()).toBe(403);
});
