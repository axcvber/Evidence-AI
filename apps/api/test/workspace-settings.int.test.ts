import { createFakeChatProviders } from '@evidence/ai';
import { createDb } from '@evidence/db';
import type { WorkspaceSettingsResponse } from '@evidence/shared';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, TestApp } from './support/app.js';
import {
  Agent,
  createWorkspace,
  expectSignedIn,
  inviteAndJoin,
  JoinedMember,
  signUpVerified,
  uniqueEmail,
  uniqueSlug,
} from './support/auth.js';
import { testEnv } from './support/env.js';

// The test app's chat providers are fakes for every model (OpenAI, Google and xAI); the second
// app below has OpenAI only, like a server without the other keys.
let t: TestApp;
let tenantId: string;
let otherTenantId: string;
let ownerAgent: Agent;
let otherOwner: Agent;
let admin: JoinedMember;
let editor: JoinedMember;
let viewer: JoinedMember;
const owner = createDb(testEnv.TEST_DATABASE_OWNER_URL, { max: 1 });

const getSettings = (agent: Agent) => agent.get('/api/workspace/settings');
const setModel = (agent: Agent, chatModel: string) =>
  agent.patch('/api/workspace/settings').send({ chatModel });

beforeAll(async () => {
  t = await createTestApp();
  ownerAgent = await signUpVerified(t.server, t.emails, uniqueEmail('settings-owner'));
  tenantId = await createWorkspace(ownerAgent, 'Settings', uniqueSlug('settings'));
  await expectSignedIn(ownerAgent);
  admin = await inviteAndJoin(t.server, t.emails, ownerAgent, 'admin');
  editor = await inviteAndJoin(t.server, t.emails, ownerAgent, 'editor');
  viewer = await inviteAndJoin(t.server, t.emails, ownerAgent, 'viewer');

  otherOwner = await signUpVerified(t.server, t.emails, uniqueEmail('settings-other'));
  otherTenantId = await createWorkspace(otherOwner, 'Other settings', uniqueSlug('settings-o'));
  await expectSignedIn(otherOwner);
});

afterAll(async () => {
  await owner.db.execute(sql`delete from tenants where id in (${tenantId}, ${otherTenantId})`);
  await owner.pool.end();
  await t.app.close();
});

describe('workspace AI settings', () => {
  it('shows every member the default model and the configured ones, with prices', async () => {
    const res = await getSettings(viewer.agent).expect(200);
    const body = res.body as WorkspaceSettingsResponse;

    expect(body.chatModel).toBe('openai:gpt-6.2-sol');
    expect(body.availableModels.map((m) => m.provider)).toEqual([
      'openai',
      'openai',
      'google',
      'google',
      'xai',
      'xai',
    ]);
    expect(body.availableModels[0]).toMatchObject({
      label: 'GPT-6.2 Sol',
      inputUsdPerMillion: 2,
      outputUsdPerMillion: 10,
    });
  });

  it('lets an admin change the model, for this workspace only', async () => {
    const res = await setModel(admin.agent, 'xai:grok-4.7').expect(200);
    expect((res.body as WorkspaceSettingsResponse).chatModel).toBe('xai:grok-4.7');
    expect(((await getSettings(viewer.agent)).body as WorkspaceSettingsResponse).chatModel).toBe(
      'xai:grok-4.7',
    );

    const other = await getSettings(otherOwner).expect(200);
    expect((other.body as WorkspaceSettingsResponse).chatModel).toBe('openai:gpt-6.2-sol');
    // Other settings in the JSON are kept.
    const { rows } = await owner.db.execute<{ settings: Record<string, unknown> }>(
      sql`select settings from tenants where id = ${tenantId}`,
    );
    expect(rows[0]?.settings).toEqual({ chatModel: 'xai:grok-4.7' });
  });

  it('refuses editors and viewers', async () => {
    for (const member of [editor, viewer]) {
      const res = await setModel(member.agent, 'openai:gpt-6-luna').expect(403);
      expect(res.body).toMatchObject({ code: 'INSUFFICIENT_ROLE' });
    }
  });

  it('refuses a model that is not in the catalogue', async () => {
    const res = await setModel(admin.agent, 'anthropic:claude').expect(400);
    expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('needs a session', async () => {
    await request(t.server).get('/api/workspace/settings').expect(401);
  });
});

describe('on a server with OpenAI only', () => {
  it('offers OpenAI models, refuses others and falls back to the default', async () => {
    const fake = createFakeChatProviders();
    const openaiOnly = await createTestApp({ chatProviders: { openai: fake.providers.openai } });
    try {
      const agent = await signUpVerified(
        openaiOnly.server,
        openaiOnly.emails,
        uniqueEmail('settings-openai'),
      );
      const ownTenant = await createWorkspace(agent, 'OpenAI only', uniqueSlug('openai-only'));
      await expectSignedIn(agent);

      const res = await getSettings(agent).expect(200);
      expect((res.body as WorkspaceSettingsResponse).availableModels.map((m) => m.id)).toEqual([
        'openai:gpt-6.2-sol',
        'openai:gpt-6-luna',
      ]);
      const refused = await setModel(agent, 'xai:grok-4.7').expect(400);
      expect(refused.body).toMatchObject({ code: 'MODEL_NOT_AVAILABLE' });

      // A model saved while its provider was configured isn't used once it's gone.
      await owner.db.execute(
        sql`update tenants set settings = '{"chatModel":"google:gemini-4-hydrogen"}' where id = ${ownTenant}`,
      );
      const fallback = await getSettings(agent).expect(200);
      expect((fallback.body as WorkspaceSettingsResponse).chatModel).toBe('openai:gpt-6.2-sol');
      await owner.db.execute(sql`delete from tenants where id = ${ownTenant}`);
    } finally {
      await openaiOnly.app.close();
    }
  });
});
