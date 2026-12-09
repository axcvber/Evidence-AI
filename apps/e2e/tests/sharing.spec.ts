import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '../support/test.ts';
import { signIn } from '../support/accounts.ts';
import { indexedDocument, ownerQuery } from '../support/documents.ts';
import { SEED_PASSWORD } from '../support/env.ts';

// No worker runs during e2e: the test copies the new sharing onto the chunks itself, as the
// worker's ACL job would, once it has checked the document is hidden while it waits.

async function searchFinds(page: Page, query: string, documentId: string): Promise<boolean> {
  const res = await page.request.post('/api/search', { data: { query } });
  expect(res.status()).toBe(200);
  const body = (await res.json()) as { results: { documentId: string }[] };
  return body.results.some((result) => result.documentId === documentId);
}

test('an editor restricts a document; the viewer loses it and search waits for the change', async ({
  page,
  browser,
}) => {
  const word = `wombat${randomUUID()
    .replace(/[^a-f]/g, '')
    .slice(0, 6)}`;
  const title = `Salary bands ${word}`;
  const documentId = await indexedDocument(
    title,
    `The ${word} salary bands for 2026.`,
    'workspace',
  );

  const viewerContext = await browser.newContext();
  const viewerPage = await viewerContext.newPage();
  try {
    await signIn(viewerPage, 'viewer@acme.test', SEED_PASSWORD);
    expect(await searchFinds(viewerPage, `${word} salary`, documentId)).toBe(true);

    await signIn(page, 'editor@acme.test', SEED_PASSWORD);
    await page.goto(`/w/acme-dev/documents/${documentId}`);
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await expect(page.getByText('Everyone in the workspace')).toBeVisible();

    await page.getByRole('button', { name: 'Share' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Only selected groups and people').check();
    // The editor is selected for them, so they keep access.
    await expect(dialog.getByRole('checkbox', { name: /editor@acme\.test/ })).toBeChecked();
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText(/^Sharing saved/)).toBeVisible();
    await expect(page.getByText('Updating access…')).toBeVisible();

    // Reading follows the new sharing at once; search leaves the document out until the
    // chunks carry it, even for the editor who can read it.
    await viewerPage.goto(`/w/acme-dev/documents/${documentId}`);
    await expect(viewerPage.getByText("isn't shared with you")).toBeVisible();
    expect(await searchFinds(page, `${word} salary`, documentId)).toBe(false);

    // What the worker's ACL job does.
    await ownerQuery(
      `update chunks set allowed_principals = array(
         select 'user:' || user_id from document_acl where document_id = $1 and user_id is not null)
       where document_id = $1`,
      [documentId],
    );
    await ownerQuery(
      'update documents set acl_pending = false, acl_pending_since = null where id = $1',
      [documentId],
    );

    await expect(page.getByText('Updating access…')).toHaveCount(0);
    expect(await searchFinds(page, `${word} salary`, documentId)).toBe(true);
    expect(await searchFinds(viewerPage, `${word} salary`, documentId)).toBe(false);
  } finally {
    await viewerContext.close();
    await ownerQuery('delete from documents where id = $1', [documentId]);
  }
});
