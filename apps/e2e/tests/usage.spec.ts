import { randomUUID } from 'node:crypto';
import { expect, test } from '../support/test.ts';
import { signIn } from '../support/accounts.ts';
import { ownerQuery } from '../support/documents.ts';
import { SEED_PASSWORD } from '../support/env.ts';

/** A viewer's question the documents couldn't answer, as the chat would save it. */
async function unansweredQuestion(question: string): Promise<string> {
  const { rows } = await ownerQuery(
    `select t.id as tenant_id, u.id as user_id
     from tenants t, users u where t.slug = 'acme-dev' and u.email = 'viewer@acme.test'`,
    [],
  );
  const { tenant_id: tenantId, user_id: userId } = rows[0] as {
    tenant_id: string;
    user_id: string;
  };
  const conversationId = randomUUID();
  await ownerQuery(
    `insert into conversations (id, tenant_id, user_id, title) values ($1, $2, $3, $4)`,
    [conversationId, tenantId, userId, question],
  );
  await ownerQuery(
    `insert into messages (tenant_id, conversation_id, user_id, role, content, status, search_query)
     values ($1, $2, $3, 'assistant', 'Not found.', 'not_found', $4)`,
    [tenantId, conversationId, userId, question],
  );
  return conversationId;
}

test("an admin sees the workspace's usage and its unanswered questions, without who asked", async ({
  page,
}) => {
  const question = `Where is the ${randomUUID().slice(0, 8)} parking policy?`;
  const conversationId = await unansweredQuestion(question);
  try {
    await signIn(page, 'admin@acme.test', SEED_PASSWORD);
    await page.goto('/w/acme-dev/ask');
    await page.getByRole('link', { name: 'Usage' }).click();
    await expect(page.getByRole('heading', { name: 'Usage' })).toBeVisible();
    for (const section of ['Monthly spend', 'Cost per day', 'By purpose', 'Spend per member']) {
      await expect(page.getByText(section, { exact: true })).toBeVisible();
    }
    const unanswered = page.getByRole('row').filter({ hasText: question });
    await expect(unanswered).toBeVisible();
    await expect(unanswered).not.toContainText('viewer');

    // An earlier month has its own figures, kept in the URL.
    await page.getByRole('combobox', { name: 'Month' }).click();
    await page.getByRole('option').nth(1).click();
    await expect(page).toHaveURL(/[?&]month=\d{4}-\d{2}/);
    await expect(page.getByRole('row').filter({ hasText: question })).toHaveCount(0);
  } finally {
    await ownerQuery('delete from conversations where id = $1', [conversationId]);
  }
});

test('the Ask page tells members that unanswered questions reach admins anonymously', async ({
  page,
}) => {
  await signIn(page, 'viewer@acme.test', SEED_PASSWORD);
  await page.goto('/w/acme-dev/ask');
  await expect(
    page.getByText(
      "Questions the documents can't answer are shown to workspace admins, without your name.",
    ),
  ).toBeVisible();
});
