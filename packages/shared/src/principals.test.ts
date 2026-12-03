import { describe, expect, it } from 'vitest';
import {
  aclToPrincipals,
  groupPrincipal,
  PRINCIPAL_WORKSPACE,
  principalsForUser,
  sharingToAcl,
  userPrincipal,
} from './principals.js';
import { documentSharingSchema } from './contracts/documents.js';

const hr = '00000000-0000-4000-8000-0000000064a0';
const alice = '00000000-0000-4000-8000-0000000a11ce';

describe('aclToPrincipals', () => {
  it('encodes each entry type', () => {
    expect(
      aclToPrincipals([
        { principalType: 'workspace' },
        { principalType: 'group', groupId: hr },
        { principalType: 'user', userId: alice },
      ]),
    ).toEqual([`group:${hr}`, `user:${alice}`, 'workspace']);
  });

  it('removes duplicates', () => {
    const entry = { principalType: 'group', groupId: hr } as const;
    expect(aclToPrincipals([entry, entry])).toEqual([groupPrincipal(hr)]);
  });

  it('gives nobody access for an empty ACL', () => {
    expect(aclToPrincipals([])).toEqual([]);
  });
});

describe('principalsForUser', () => {
  it('holds the workspace, the user and their groups', () => {
    expect(principalsForUser({ userId: alice, groupIds: [hr] })).toEqual([
      PRINCIPAL_WORKSPACE,
      userPrincipal(alice),
      groupPrincipal(hr),
    ]);
  });

  it("never matches another user's or group's principal", () => {
    const held = principalsForUser({ userId: alice, groupIds: [] });
    expect(held).not.toContain(groupPrincipal(hr));
    expect(held).not.toContain(userPrincipal(hr));
  });
});

describe('sharingToAcl', () => {
  it('is one workspace entry for workspace sharing', () => {
    expect(sharingToAcl({ type: 'workspace' })).toEqual([{ principalType: 'workspace' }]);
  });

  it('lists groups then people, without duplicates', () => {
    expect(
      sharingToAcl({ type: 'restricted', groupIds: [hr, hr], userIds: [alice, alice] }),
    ).toEqual([
      { principalType: 'group', groupId: hr },
      { principalType: 'user', userId: alice },
    ]);
  });
});

describe('documentSharingSchema', () => {
  it('accepts groups only, people only, or both', () => {
    for (const body of [
      { type: 'restricted', groupIds: [hr] },
      { type: 'restricted', userIds: [alice] },
      { type: 'restricted', groupIds: [hr], userIds: [alice] },
    ]) {
      expect(documentSharingSchema.safeParse(body).success).toBe(true);
    }
  });

  it('refuses restricted sharing with nobody in it', () => {
    expect(documentSharingSchema.safeParse({ type: 'restricted' }).success).toBe(false);
    expect(
      documentSharingSchema.safeParse({ type: 'restricted', groupIds: [], userIds: [] }).success,
    ).toBe(false);
  });

  it('refuses the old groups-only shape', () => {
    expect(documentSharingSchema.safeParse({ type: 'groups', groupIds: [hr] }).success).toBe(false);
  });
});
