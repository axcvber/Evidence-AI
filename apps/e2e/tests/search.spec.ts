import { randomUUID } from 'node:crypto';
import { createDb } from '@evidence/db';
import { expect, test } from '@playwright/test';
import { signIn } from '../support/accounts.ts';
import { SEED_PASSWORD, testDatabaseOwnerUrl } from '../support/env.ts';

// No worker runs during e2e, so the test writes an indexed document itself (as the worker
// would) in the seeded "Acme (dev)" workspace. The API embeds questions with fake vectors
// (EMBEDDINGS_PROVIDER=fake), so a match here comes from the keyword list.

async function ownerQuery(text: string, params: unknown[]) {
  const owner = createDb(testDatabaseOwnerUrl(), { max: 1 });
  try {
    return await owner.pool.query(text, params);
  } finally {
    await owner.pool.end();
  }
}

/** A ready, current document with one passage on page 3, shared as given. */
async function indexedDocument(title: string, text: string, shared: 'workspace' | 'group') {
  const documentId = randomUUID();
  const versionId = randomUUID();
  const { rows } = await ownerQuery(
    `select t.id as tenant_id, c.id as collection_id
     from tenants t join collections c on c.tenant_id = t.id
     where t.slug = 'acme-dev' order by c.created_at limit 1`,
    [],
  );
  const { tenant_id: tenantId, collection_id: collectionId } = rows[0] as {
    tenant_id: string;
    collection_id: string;
  };
  // A group nobody is in: the passage must never be found by the viewer.
  const principal = shared === 'workspace' ? 'workspace' : `group:${randomUUID()}`;
  await ownerQuery(
    `insert into documents (id, tenant_id, collection_id, title) values ($1, $2, $3, $4)`,
    [documentId, tenantId, collectionId, title],
  );
  await ownerQuery(
    `insert into document_versions (id, tenant_id, document_id, version, s3_key, file_name,
                                    mime_type, size_bytes, content_hash, status)
     values ($1, $2, $3, 1, $4, 'remote-work.pdf', 'application/pdf', 10, repeat('a', 64),
             'ready')`,
    [versionId, tenantId, documentId, `e2e/${versionId}`],
  );
  if (shared === 'workspace') {
    await ownerQuery(
      `insert into document_acl (tenant_id, document_id, principal_type)
       values ($1, $2, 'workspace')`,
      [tenantId, documentId],
    );
  }
  await ownerQuery(
    `insert into chunks (tenant_id, document_id, version_id, chunk_index, text, text_hash,
                         token_count, char_start, char_end, page_start, page_end, embedding,
                         embedding_model, allowed_principals)
     values ($1, $2, $3, 0, $4, repeat('b', 64), 10, 0, length($4), 3, 3,
             array_fill(0.01::real, array[1536])::vector, 'fake-embedding', array[$5])`,
    [tenantId, documentId, versionId, text, principal],
  );
  await ownerQuery('update documents set current_version_id = $1 where id = $2', [
    versionId,
    documentId,
  ]);
  return documentId;
}

test('a viewer searches, filters and opens a passage, never seeing what is not shared', async ({
  page,
}) => {
  // A made-up word, so only this test's passages match it.
  const word = `quokka${randomUUID()
    .replace(/[^a-f]/g, '')
    .slice(0, 6)}`;
  const title = `Remote work ${word}`;
  const hidden = `Board notes ${word}`;
  const ids = [
    await indexedDocument(title, `The ${word} stipend covers a desk and a chair.`, 'workspace'),
    await indexedDocument(hidden, `The ${word} budget is confidential.`, 'group'),
  ];

  try {
    await signIn(page, 'viewer@acme.test', SEED_PASSWORD);
    await page.goto('/w/acme-dev/search');
    await page.getByRole('textbox', { name: 'Question' }).fill(`${word} stipend`);
    await page.getByRole('button', { name: 'Search' }).click();

    const card = page.getByTestId('search-result').filter({ hasText: title });
    await expect(card).toBeVisible();
    await expect(card.locator('mark').filter({ hasText: word })).toBeVisible();
    await expect(card.getByText(/PDF · updated .* · p\. 3/)).toBeVisible();
    await expect(page.getByText(hidden)).toHaveCount(0);

    // A type filter that excludes it, then clearing the filters.
    await page.getByRole('combobox', { name: 'Type' }).click();
    await page.getByRole('option', { name: 'Word' }).click();
    await expect(
      page.getByText('No passages match. Try other words or clear the filters.'),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(card).toBeVisible();

    // The result opens the document at that passage.
    await card.getByRole('link', { name: title }).click();
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    const passage = page.locator('li[aria-current="true"]');
    await expect(passage).toContainText(`${word} stipend covers a desk`);
    await expect(passage).toContainText('p. 3');
  } finally {
    await ownerQuery('delete from documents where id = any($1)', [ids]);
  }
});
