import { randomUUID } from 'node:crypto';
import { createDb } from '@evidence/db';
import { expect, test, type Page } from '@playwright/test';
import { signIn } from '../support/accounts.ts';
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

test('an editor uploads, retries a failure, opens and deletes a document', async ({ page }) => {
  // A collection of its own, so reruns against the same database never collide.
  const collection = `E2E ${randomUUID().slice(0, 8)}`;
  await signIn(page, 'editor@acme.test', SEED_PASSWORD);
  expect(
    (await page.request.post('/api/collections', { data: { name: collection } })).status(),
  ).toBe(201);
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
