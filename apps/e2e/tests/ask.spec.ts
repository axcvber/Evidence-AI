import { randomUUID } from 'node:crypto';
import { expect, test } from '../support/test.ts';
import { signIn } from '../support/accounts.ts';
import { indexedDocument, ownerQuery } from '../support/documents.ts';
import { SEED_PASSWORD } from '../support/env.ts';

// The API answers with offline fake models (CHAT_PROVIDER=fake): every answer is one sentence
// citing [1], the best passage found, and the citation check finds it supported.

test('a viewer asks, opens the cited passage, rates the answer and finds it in History', async ({
  page,
}) => {
  // A made-up word, so this test's passage is the best match.
  const word = `wombat${randomUUID()
    .replace(/[^a-f]/g, '')
    .slice(0, 6)}`;
  const title = `Desk policy ${word}`;
  const question = `What does the ${word} stipend cover?`;
  const documentId = await indexedDocument(
    title,
    `The ${word} stipend covers a desk and a chair.`,
    'workspace',
  );

  try {
    await signIn(page, 'viewer@acme.test', SEED_PASSWORD);
    await page.goto('/w/acme-dev/ask');
    await page.getByRole('textbox', { name: 'Your question' }).fill(question);
    const chat = page.waitForResponse((res) => res.url().endsWith('/api/chat'));
    await page.keyboard.press('Enter');
    // Through Next's proxy the stream must reach the browser uncompressed: gzip buffers it.
    expect((await chat).headers()['content-encoding']).toBeUndefined();

    // The answer streams, then its citation is checked.
    const answer = page.getByTestId('answer');
    await expect(answer).toContainText('This is an offline answer from the first passage found');
    const chip = answer.getByRole('button', { name: 'Source 1 backs this sentence' });
    await expect(chip).toBeVisible();
    await expect(chip).toHaveAttribute('data-verdict', 'supported');
    await expect(answer.getByTestId('unsupported-flag')).toHaveCount(0);
    await expect(page).toHaveURL(/\/w\/acme-dev\/ask\?c=[0-9a-f-]{36}$/);
    const conversationUrl = page.url();

    // The chip opens the passage in the side panel.
    await chip.click();
    const panel = page.getByRole('dialog');
    await expect(panel.getByRole('heading', { name: title })).toBeVisible();
    await expect(panel.locator('[data-cited]')).toContainText(`${word} stipend covers a desk`);
    await expect(panel.getByRole('link', { name: 'Open document' })).toHaveAttribute(
      'href',
      new RegExp(`/documents/${documentId}\\?version=.+&passage=0$`),
    );
    await page.keyboard.press('Escape');

    // Thumbs-down asks why.
    await answer.getByRole('button', { name: 'Bad answer' }).click();
    await page.getByRole('radio', { name: 'Incomplete' }).click();
    await page.getByLabel('Comment (optional)').fill('It skips the monitor.');
    await page.getByRole('button', { name: 'Send feedback' }).click();
    await expect(answer.getByText('Thanks for the feedback')).toBeVisible();
    await expect(answer.getByRole('button', { name: 'Bad answer' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // History lists it; it reopens with its verdicts and rating.
    await page.getByRole('link', { name: 'History' }).click();
    await page.getByRole('searchbox', { name: 'Search conversations' }).fill(word);
    const row = page.getByRole('listitem').filter({ hasText: question });
    await expect(row).toHaveCount(1);
    await row.getByRole('link').click();
    await expect(page).toHaveURL(conversationUrl);
    await expect(
      page.getByTestId('answer').getByRole('button', { name: 'Source 1 backs this sentence' }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Bad answer' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // Deleting it removes it from History and the Ask page.
    await page.getByRole('link', { name: 'History' }).click();
    await page.getByRole('searchbox', { name: 'Search conversations' }).fill(word);
    await expect(row).toHaveCount(1);
    await row.getByRole('button', { name: 'Delete' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByText('No conversations match.')).toBeVisible();
    await page.goto(conversationUrl);
    await expect(page.getByText("This conversation doesn't exist or was deleted.")).toBeVisible();
  } finally {
    await ownerQuery('delete from documents where id = $1', [documentId]);
  }
});
