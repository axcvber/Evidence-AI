import { randomUUID } from 'node:crypto';
import { createDb } from '@evidence/db';
import { expect, test, type Page } from '../support/test.ts';
import { signIn } from '../support/accounts.ts';
import { indexedDocument, ownerQuery as fixtureQuery } from '../support/documents.ts';
import { SEED_PASSWORD, testDatabaseOwnerUrl } from '../support/env.ts';

// The seeded "Acme (dev)" workspace (pnpm db:seed:dev). Uploads go to the real MinIO; no
// worker runs during e2e, so documents stay queued unless a test changes them.

async function openDocuments(page: Page, role: 'editor' | 'viewer') {
  await signIn(page, `${role}@acme.test`, SEED_PASSWORD);
  await page.goto('/w/acme-dev/documents');
  await expect(page.getByRole('heading', { name: 'Documents' })).toBeVisible();
}

async function ownerQuery(text: string, params: unknown[]) {
  const owner = createDb(testDatabaseOwnerUrl(), { max: 1 });
  try {
    return await owner.pool.query(text, params);
  } finally {
    await owner.pool.end();
  }
}

// Each upload test makes a collection of its own (reruns against the same database never
// collide) and removes it afterwards, documents first, pass or fail. Leftovers would fill the
// upload dialog's list, which shows the first 100 collections by name.
const createdCollections: string[] = [];

async function newCollection(page: Page): Promise<string> {
  const name = `E2E ${randomUUID().slice(0, 8)}`;
  expect((await page.request.post('/api/collections', { data: { name } })).status()).toBe(201);
  createdCollections.push(name);
  return name;
}

test.afterEach(async () => {
  for (const name of createdCollections.splice(0)) {
    await ownerQuery(
      'delete from documents where collection_id in (select id from collections where name = $1)',
      [name],
    );
    await ownerQuery('delete from collections where name = $1', [name]);
  }
});

test('an editor uploads, retries a failure, opens and deletes a document', async ({ page }) => {
  await signIn(page, 'editor@acme.test', SEED_PASSWORD);
  const collection = await newCollection(page);
  await page.goto('/w/acme-dev/documents');
  const name = `handbook-${randomUUID().slice(0, 8)}`;

  // Upload through the dropzone.
  await page.getByRole('button', { name: 'Upload' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('input[type=file]').setInputFiles({
    name: `${name}.md`,
    mimeType: 'text/markdown',
    buffer: Buffer.from(`# ${name}\n\nEveryone gets 25 days of leave.\n`),
  });
  await dialog.getByRole('combobox').click();
  await page.getByRole('option', { name: collection }).click();
  await dialog.getByRole('button', { name: 'Upload', exact: true }).click();
  await expect(page.getByText('Uploaded and queued for indexing')).toBeVisible();

  // Its status card: queued, waiting for a worker.
  const card = page.locator('[data-slot="card"]').filter({ hasText: name });
  await expect(card.getByText('Queued')).toBeVisible();
  await expect(card.getByText('Waiting for a worker')).toBeVisible();

  // The list keeps polling while it's queued, so a failure shows up with its reason.
  await ownerQuery(
    `update document_versions set status = 'failed', error = 'This PDF looks scanned.'
     where document_id = (select id from documents where title = $1)`,
    [name],
  );
  await expect(card.getByText('This PDF looks scanned.')).toBeVisible();
  await card.getByRole('button', { name: 'Retry' }).click();
  await expect(card.getByText('Queued')).toBeVisible();

  // The detail page shows its version; deleting it returns to the list without it.
  await card.getByRole('link', { name }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'v1' })).toBeVisible();
  await expect(page.getByText('No version is ready yet')).toBeVisible();
  await page.getByRole('button', { name: `Delete ${name}` }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page).toHaveURL(/\/w\/acme-dev\/documents$/);
  await expect(page.locator('[data-slot="card"]').filter({ hasText: name })).toHaveCount(0);

  const { rows } = await ownerQuery('select count(*)::int as n from documents where title = $1', [
    name,
  ]);
  expect(rows).toEqual([{ n: 0 }]);
});

test('an editor uploads a new version; search keeps the old one until it is ready', async ({
  page,
  browser,
}) => {
  await signIn(page, 'editor@acme.test', SEED_PASSWORD);
  const collection = await newCollection(page);
  await page.goto('/w/acme-dev/documents');
  const name = `policy-${randomUUID().slice(0, 8)}`;

  await page.getByRole('button', { name: 'Upload' }).click();
  const upload = page.getByRole('dialog');
  await upload.locator('input[type=file]').setInputFiles({
    name: `${name}.md`,
    mimeType: 'text/markdown',
    buffer: Buffer.from(`# ${name}\n\nVersion one.\n`),
  });
  await upload.getByRole('combobox').click();
  await page.getByRole('option', { name: collection }).click();
  await upload.getByRole('button', { name: 'Upload', exact: true }).click();
  await expect(page.getByText('Uploaded and queued for indexing')).toBeVisible();

  // No worker runs during e2e: mark version 1 indexed, as the worker would.
  await ownerQuery(
    `with v as (update document_versions set status = 'ready', indexed_at = now()
                where document_id = (select id from documents where title = $1)
                returning id, document_id)
     update documents set current_version_id = v.id from v where documents.id = v.document_id`,
    [name],
  );
  await page.locator('[data-slot="card"]').filter({ hasText: name }).getByRole('link').click();
  await expect(page.getByRole('heading', { name })).toBeVisible();

  await page.getByRole('button', { name: 'New version' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('input[type=file]').setInputFiles({
    name: `${name}-v2.md`,
    mimeType: 'text/markdown',
    buffer: Buffer.from(`# ${name}\n\nVersion two.\n`),
  });
  await dialog.getByRole('button', { name: 'Upload as version 2' }).click();
  await expect(page.getByText('Version 2 queued for indexing')).toBeVisible();

  const v2 = page.getByRole('row').filter({ hasText: 'v2' });
  await expect(v2.getByText('Queued')).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'v1' }).getByText('Current')).toBeVisible();
  await expect(page.getByText('Version 2 is being indexed · search uses version 1')).toBeVisible();
  // Another version waits until this one finishes.
  await expect(page.getByRole('button', { name: 'New version' })).toBeDisabled();

  // A viewer sees the versions but can't upload one.
  const viewerContext = await browser.newContext();
  const viewerPage = await viewerContext.newPage();
  await signIn(viewerPage, 'viewer@acme.test', SEED_PASSWORD);
  await viewerPage.goto(page.url());
  await expect(viewerPage.getByRole('heading', { name })).toBeVisible();
  await expect(viewerPage.getByRole('cell', { name: /^v2/ })).toBeVisible();
  await expect(viewerPage.getByRole('button', { name: 'New version' })).toHaveCount(0);
  await viewerContext.close();

  await page.getByRole('button', { name: `Delete ${name}` }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page).toHaveURL(/\/w\/acme-dev\/documents$/);
});

test('a viewer reads documents but cannot upload, retry or delete', async ({ page }) => {
  await openDocuments(page, 'viewer');
  await expect(page.getByRole('button', { name: 'Upload' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Delete / })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(0);

  const refused = await page.request.post('/api/documents/uploads', {
    data: {
      fileName: 'a.md',
      mimeType: 'text/markdown',
      sizeBytes: 1,
      contentHash: '0'.repeat(64),
    },
  });
  expect(refused.status()).toBe(403);
});

test('opening a document from a scrolled list starts at the top of the page', async ({ page }) => {
  // A short window, so the list scrolls. The breadcrumbs, a parallel route in the sticky
  // header, are always on screen: Next took that as "the new page is visible" and kept the
  // list's scroll position, so the document opened half way down.
  await page.setViewportSize({ width: 1280, height: 400 });
  const title = `Scroll test ${randomUUID().slice(0, 8)}`;
  const documentId = await indexedDocument(title, 'A passage to open.', 'workspace');
  try {
    await openDocuments(page, 'viewer');
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);

    await page.getByRole('link', { name: title }).click();
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  } finally {
    await fixtureQuery('delete from documents where id = $1', [documentId]);
  }
});
