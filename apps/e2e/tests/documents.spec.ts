import { randomUUID } from 'node:crypto';
import { createDb } from '@evidence/db';
import { expect, test, type Page } from '@playwright/test';
import { signIn } from '../support/accounts.ts';
import { SEED_PASSWORD, testDatabaseOwnerUrl } from '../support/env.ts';

// The seeded "Acme (dev)" workspace (pnpm db:seed:dev). Uploads go to the real MinIO.

async function openDocuments(page: Page, role: 'editor' | 'viewer') {
  await signIn(page, `${role}@acme.test`, SEED_PASSWORD);
  await page.goto('/w/acme-dev/documents');
  await expect(page.getByRole('heading', { name: 'Documents' })).toBeVisible();
}

test('an editor uploads a file and it is queued for indexing', async ({ page }) => {
  await openDocuments(page, 'editor');
  // A collection of its own, so reruns against the same database never collide.
  const collection = `E2E ${randomUUID().slice(0, 8)}`;
  const created = await page.request.post('/api/collections', { data: { name: collection } });
  expect(created.status()).toBe(201);
  const title = `E2E handbook ${randomUUID().slice(0, 8)}`;

  await page.getByRole('button', { name: 'Upload' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('File').setInputFiles({
    name: 'handbook.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from(`# ${title}\n\nEveryone gets 25 days of leave.\n`),
  });
  await dialog.getByLabel('Title').fill(title);
  await dialog.getByRole('combobox').click();
  await page.getByRole('option', { name: collection }).click();
  await dialog.getByRole('button', { name: 'Upload' }).click();

  await expect(page.getByText(`"${title}" uploaded and queued for indexing`)).toBeVisible();

  const owner = createDb(testDatabaseOwnerUrl(), { max: 1 });
  try {
    const { rows } = await owner.pool.query<{ status: string; collection: string }>(
      `select v.status, c.name as collection
       from documents d
       join document_versions v on v.document_id = d.id
       join collections c on c.id = d.collection_id
       where d.title = $1`,
      [title],
    );
    expect(rows).toEqual([{ status: 'queued', collection }]);
  } finally {
    await owner.pool.end();
  }
});

test('a viewer cannot upload', async ({ page }) => {
  await openDocuments(page, 'viewer');
  await expect(page.getByRole('button', { name: 'Upload' })).toHaveCount(0);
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
