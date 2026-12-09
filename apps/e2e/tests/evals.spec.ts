import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '../support/test.ts';
import { signIn } from '../support/accounts.ts';
import { indexedDocument, ownerQuery } from '../support/documents.ts';
import { SEED_PASSWORD } from '../support/env.ts';
import { chunkOf, finishedRun } from '../support/evals.ts';

// The seeded "Acme (dev)" workspace. Each test uses its own set (unique name) and deletes it.

const setFile = (name: string) => ({
  version: 1,
  name,
  cases: [
    {
      type: 'factual',
      question: 'How long is parental leave?',
      evidence: [{ document: 'Leave policy', quote: 'Parental leave lasts sixteen weeks.' }],
      referenceAnswer: 'Sixteen weeks.',
      askAs: { groups: [] },
      smoke: true,
    },
    {
      type: 'factual',
      question: 'When are expenses paid?',
      evidence: [{ document: 'Expenses', quote: 'Expenses are paid monthly by Finance.' }],
      referenceAnswer: 'Monthly.',
      askAs: { groups: [] },
    },
  ],
});

const deleteSet = (name: string) => ownerQuery('delete from eval_sets where name = $1', [name]);

test('an admin imports a set, exports it and starts a run', async ({ page }) => {
  const name = `E2E import ${randomUUID().slice(0, 8)}`;
  const path = join(tmpdir(), `${name.replace(/\W+/g, '-')}.json`);
  await writeFile(path, JSON.stringify(setFile(name)));
  try {
    await signIn(page, 'admin@acme.test', SEED_PASSWORD);
    await page.goto('/w/acme-dev/evals');
    await page.getByRole('tab', { name: 'Datasets' }).click();
    await page.getByLabel('Eval set file').setInputFiles(path);
    const row = page.getByRole('row', { name: new RegExp(name) });
    await expect(row).toBeVisible();
    await expect(row.getByRole('cell').nth(1)).toHaveText('2');

    const download = page.waitForEvent('download');
    await row.getByRole('button', { name: `Export ${name}` }).click();
    const file = JSON.parse(await readFile(await (await download).path(), 'utf8')) as {
      name: string;
      cases: unknown[];
    };
    expect(file).toMatchObject({ name, version: 1 });
    expect(file.cases).toHaveLength(2);

    await page.getByRole('tab', { name: 'Runs' }).click();
    await page.getByRole('combobox', { name: 'Eval set' }).click();
    await page.getByRole('option', { name }).click();
    await page.getByRole('button', { name: 'Run eval' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Answer and judge').uncheck();
    await expect(dialog.getByText('1 case · embeddings only')).toBeVisible();
    await dialog.getByRole('button', { name: 'Start run' }).click();
    // No worker in e2e: it stays queued.
    await expect(page.getByText('queued 0/1')).toBeVisible();
  } finally {
    await deleteSet(name);
  }
});

test('an admin reads trends, a run’s results and a comparison, and deletes a run', async ({
  page,
}) => {
  const name = `E2E runs ${randomUUID().slice(0, 8)}`;
  const documentId = await indexedDocument(
    `Leave policy ${randomUUID().slice(0, 8)}`,
    'Parental leave lasts sixteen weeks.',
    'workspace',
  );
  const chunkId = await chunkOf(documentId);
  try {
    await signIn(page, 'admin@acme.test', SEED_PASSWORD);
    const imported = await page.request.post('/api/eval-sets/import', { data: setFile(name) });
    expect(imported.status()).toBe(201);
    const setId = ((await imported.json()) as { id: string }).id;
    await finishedRun(
      setId,
      60,
      { recall: 0.5, correctness: 0.75 },
      {
        0: {
          scores: { recallAt10: 1, mrr: 1, correctness: 0.5 },
          judge: 'Misses that it is paid.',
        },
        1: { scores: { recallAt10: 1, mrr: 1, correctness: 1 }, judge: 'Same facts.' },
      },
      chunkId,
    );
    const target = await finishedRun(
      setId,
      5,
      { recall: 0.5, correctness: 0.75 },
      {
        0: {
          scores: { recallAt10: 1, mrr: 1, correctness: 1 },
          judge: 'States the sixteen weeks.',
        },
        1: {
          scores: { recallAt10: 0, mrr: 0, correctness: 0 },
          judge: 'Says it cannot find the answer.',
          rank1: 'Travel policy',
        },
      },
      chunkId,
    );

    await page.goto('/w/acme-dev/evals');
    await page.getByRole('combobox', { name: 'Eval set' }).click();
    await page.getByRole('option', { name }).click();
    const trends = page.getByRole('region', { name: 'Metric trends' });
    await expect(trends.getByText('Correctness')).toBeVisible();
    await expect(trends.getByRole('img', { name: 'Recall@10 over 2 runs' })).toBeVisible();

    // Run detail: expected vs retrieved, and the judge's reasoning.
    await page.goto(`/w/acme-dev/evals/runs/${target}`);
    await page.getByText('When are expenses paid?').click();
    await expect(page.getByText('not retrieved')).toBeVisible();
    await expect(page.getByText('Says it cannot find the answer.')).toBeVisible();
    await page.getByText('How long is parental leave?').click();
    await expect(page.getByText('found at rank 1')).toBeVisible();

    // Compare the two runs: one regressed, one improved.
    await page.goto('/w/acme-dev/evals');
    await page.getByRole('combobox', { name: 'Eval set' }).click();
    await page.getByRole('option', { name }).click();
    // Wait for this set's two runs (the list switches sets after the pick) before ticking.
    const boxes = page.getByRole('checkbox', { name: /to compare/ });
    await expect(page.getByRole('row', { name: new RegExp(name) })).toHaveCount(2);
    await expect(boxes).toHaveCount(2);
    await boxes.nth(0).check();
    await boxes.nth(1).check();
    await expect(page.getByRole('button', { name: 'Compare' })).toBeEnabled();
    await page.getByRole('button', { name: 'Compare' }).click();
    await expect(page.getByRole('tab', { name: 'Regressed (1)' })).toBeVisible();
    await expect(page.getByRole('cell', { name: /When are expenses paid\?/ })).toBeVisible();
    await page.getByRole('tab', { name: 'Improved (1)' }).click();
    await expect(page.getByRole('cell', { name: /How long is parental leave\?/ })).toBeVisible();

    // Delete the newer run.
    await page.goto('/w/acme-dev/evals');
    await page.getByRole('combobox', { name: 'Eval set' }).click();
    await page.getByRole('option', { name }).click();
    page.once('dialog', (dialog) => void dialog.accept());
    await page.getByRole('button', { name: 'Run actions' }).first().click();
    await page.getByRole('menuitem', { name: 'Delete run' }).click();
    await expect(page.getByText('Run deleted')).toBeVisible();
    expect((await page.request.get(`/api/eval-runs/${target}`)).status()).toBe(404);
  } finally {
    await deleteSet(name);
    await ownerQuery('delete from documents where id = $1', [documentId]);
  }
});

test('a viewer shares a downvoted answer and an admin adds it to a set', async ({ browser }) => {
  const word = `quokka${randomUUID()
    .replace(/[^a-f]/g, '')
    .slice(0, 6)}`;
  const title = `Desk policy ${word}`;
  const quote = `The ${word} stipend covers a desk and a chair.`;
  const question = `What does the ${word} stipend cover?`;
  const name = `E2E feedback ${randomUUID().slice(0, 8)}`;
  const documentId = await indexedDocument(title, quote, 'workspace');
  const viewer = await browser.newPage();
  const admin = await browser.newPage();
  try {
    // The viewer asks (offline models), gives a thumbs-down and shares it.
    await signIn(viewer, 'viewer@acme.test', SEED_PASSWORD);
    await viewer.goto('/w/acme-dev/ask');
    await viewer.getByRole('textbox', { name: 'Your question' }).fill(question);
    await viewer.keyboard.press('Enter');
    const answer = viewer.getByTestId('answer');
    await expect(answer).toContainText('offline answer');
    await answer.getByRole('button', { name: 'Bad answer' }).click();
    await viewer.getByRole('radio', { name: 'Incomplete' }).click();
    await viewer.getByRole('button', { name: 'Send feedback' }).click();
    await answer.getByRole('button', { name: 'Share with admins' }).click();
    await viewer.getByRole('button', { name: 'Share', exact: true }).click();
    await expect(answer.getByText('Shared with admins')).toBeVisible();

    // The admin finds it under Feedback and turns it into a case.
    await signIn(admin, 'admin@acme.test', SEED_PASSWORD);
    expect(
      (await admin.request.post('/api/eval-sets/import', { data: setFile(name) })).status(),
    ).toBe(201);
    await admin.goto('/w/acme-dev/evals');
    await admin.getByRole('tab', { name: 'Feedback' }).click();
    const shared = admin.getByRole('listitem', { name: question });
    await expect(shared).toContainText('Incomplete');
    await expect(shared).toContainText(title);
    await shared.getByRole('button', { name: 'Add to set' }).click();
    const dialog = admin.getByRole('dialog');
    await dialog.getByLabel('Eval set').click();
    await admin.getByRole('option', { name }).click();
    await dialog.getByLabel('Evidence 1 document').fill(title);
    await dialog.getByLabel('Evidence 1 quote').fill(quote);
    await dialog.getByLabel('Reference answer').fill('A desk and a chair.');
    await dialog.getByRole('button', { name: 'Add case' }).click();
    await expect(admin.getByText('Case added')).toBeVisible();
    await expect(shared).toHaveCount(0);

    // The set now ends with it.
    const { rows } = await ownerQuery('select id from eval_sets where name = $1', [name]);
    await admin.goto(`/w/acme-dev/evals/sets/${(rows[0] as { id: string }).id}`);
    await expect(admin.getByText(question)).toBeVisible();
    await expect(admin.getByText('3 cases, 1 in the smoke set')).toBeVisible();
  } finally {
    await deleteSet(name);
    await ownerQuery('delete from eval_candidates where question = $1', [question]);
    await ownerQuery(
      'delete from conversations where id in (select conversation_id from messages where content = $1)',
      [question],
    );
    await ownerQuery('delete from documents where id = $1', [documentId]);
    await viewer.close();
    await admin.close();
  }
});

test('editors do not see evals', async ({ page }) => {
  await signIn(page, 'editor@acme.test', SEED_PASSWORD);
  await page.goto('/w/acme-dev/evals');
  await expect(page.getByRole('tab', { name: 'Datasets' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Run eval' })).toHaveCount(0);
  expect((await page.request.get('/api/eval-runs')).status()).toBe(403);
});
