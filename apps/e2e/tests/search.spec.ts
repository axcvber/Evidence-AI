import { randomUUID } from 'node:crypto';
import { expect, test } from '../support/test.ts';
import { signIn } from '../support/accounts.ts';
import { indexedDocument, ownerQuery } from '../support/documents.ts';
import { SEED_PASSWORD } from '../support/env.ts';

// The API embeds questions with fake vectors (EMBEDDINGS_PROVIDER=fake), so a match here
// comes from the keyword list.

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
