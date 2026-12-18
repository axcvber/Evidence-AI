'use client';

import type { DocumentSharing } from '@evidence/shared';
import { useGroups } from '@/features/groups/api/queries';
import { authClient } from '@/lib/auth-client';

/** The sharing form's state: kept apart from DocumentSharing so switching modes keeps picks. */
export interface SharingChoice {
  mode: 'workspace' | 'restricted';
  groupIds: string[];
  userIds: string[];
}

export const WORKSPACE_CHOICE: SharingChoice = { mode: 'workspace', groupIds: [], userIds: [] };

export function toSharing(choice: SharingChoice): DocumentSharing {
  return choice.mode === 'workspace'
    ? { type: 'workspace' }
    : { type: 'restricted', groupIds: choice.groupIds, userIds: choice.userIds };
}

/** Restricted sharing needs at least one group or person. */
export function isCompleteChoice(choice: SharingChoice): boolean {
  return choice.mode === 'workspace' || choice.groupIds.length + choice.userIds.length > 0;
}

const toggle = (list: string[], id: string, on: boolean) =>
  on ? [...list, id] : list.filter((item) => item !== id);

function CheckList({
  label,
  items,
  selected,
  disabled,
  onChange,
}: {
  label: string;
  items: { id: string; name: string; hint?: string | undefined }[];
  selected: string[];
  disabled: boolean;
  onChange: (ids: string[]) => void;
}) {
  return (
    <div className="space-y-1">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <div className="max-h-36 space-y-1 overflow-y-auto rounded-md border p-2">
        {items.map((item) => (
          <label key={item.id} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={selected.includes(item.id)}
              disabled={disabled}
              onChange={(e) => onChange(toggle(selected, item.id, e.target.checked))}
            />
            <span className="min-w-0 truncate">{item.name}</span>
            {item.hint && (
              <span className="min-w-0 truncate text-muted-foreground">{item.hint}</span>
            )}
          </label>
        ))}
      </div>
    </div>
  );
}

function RestrictedPicker({
  choice,
  disabled,
  onChange,
}: {
  choice: SharingChoice;
  disabled: boolean;
  onChange: (choice: SharingChoice) => void;
}) {
  const groups = useGroups();
  const { data: organization, isPending: membersPending } = authClient.useActiveOrganization();
  const groupItems = (groups.data?.pages.flatMap((page) => page.items) ?? []).map((group) => ({
    id: group.id,
    name: group.name,
  }));
  const memberItems = (organization?.members ?? [])
    .map((member) => ({ id: member.userId, name: member.user.name, hint: member.user.email }))
    .sort((a, b) => a.name.localeCompare(b.name));

  if (groups.isPending || membersPending) {
    return <p className="text-sm text-muted-foreground">Loading groups and people…</p>;
  }
  return (
    <div className="space-y-3">
      {groupItems.length > 0 ? (
        <CheckList
          label="Groups"
          items={groupItems}
          selected={choice.groupIds}
          disabled={disabled}
          onChange={(groupIds) => onChange({ ...choice, groupIds })}
        />
      ) : (
        <p className="text-sm text-muted-foreground">
          This workspace has no groups yet. An admin can create them in settings.
        </p>
      )}
      <CheckList
        label="People"
        items={memberItems}
        selected={choice.userIds}
        disabled={disabled}
        onChange={(userIds) => onChange({ ...choice, userIds })}
      />
      <p className="text-xs text-muted-foreground">
        You must stay able to see it: include yourself or one of your groups.
      </p>
    </div>
  );
}

/** Everyone in the workspace, or only chosen groups and people. */
export function SharingPicker({
  choice,
  disabled = false,
  onChange,
}: {
  choice: SharingChoice;
  disabled?: boolean;
  onChange: (choice: SharingChoice) => void;
}) {
  const { data: session } = authClient.useSession();
  const myId = session?.user.id;

  function restrict() {
    // Starts with the person choosing, so they don't lock themselves out by accident.
    const userIds =
      choice.groupIds.length + choice.userIds.length === 0 && myId ? [myId] : choice.userIds;
    onChange({ ...choice, mode: 'restricted', userIds });
  }

  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">Who can see it</legend>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="radio"
          name="share-with"
          checked={choice.mode === 'workspace'}
          disabled={disabled}
          onChange={() => onChange({ ...choice, mode: 'workspace' })}
        />
        Everyone in the workspace
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="radio"
          name="share-with"
          checked={choice.mode === 'restricted'}
          disabled={disabled}
          onChange={restrict}
        />
        Only selected groups and people
      </label>
      {choice.mode === 'restricted' && (
        <RestrictedPicker choice={choice} disabled={disabled} onChange={onChange} />
      )}
    </fieldset>
  );
}
