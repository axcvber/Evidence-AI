import { describe, expect, it } from 'vitest';
import {
  aclToPrincipals,
  groupPrincipal,
  PRINCIPAL_WORKSPACE,
  principalsForUser,
  userPrincipal,
} from './principals.js';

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
