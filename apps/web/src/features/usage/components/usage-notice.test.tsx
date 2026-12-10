import type { MyUsage, UsageLevel } from '@evidence/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { UsageNotice } from './usage-notice';

const usage = (member: UsageLevel, workspace: UsageLevel, spentUsd = 0.85): MyUsage => ({
  month: '2026-12',
  resetsAt: '2027-01-01T00:00:00.000Z',
  member: { spentUsd, limitUsd: member === 'unlimited' ? null : 1, level: member },
  workspace: { level: workspace },
});

const render = (u: MyUsage) => renderToStaticMarkup(<UsageNotice usage={u} />);

describe('UsageNotice', () => {
  it('says nothing below 80% of both limits', () => {
    expect(render(usage('ok', 'ok'))).toBe('');
    expect(render(usage('unlimited', 'unlimited'))).toBe('');
  });

  it("warns with the member's own share, or the workspace's", () => {
    const own = render(usage('warning', 'ok'));
    expect(own).toContain('You have used 85% of your AI allowance');
    expect(own).toContain('1 January');
    expect(render(usage('ok', 'warning'))).toContain('This workspace has used over 80%');
  });

  it('says questions are refused at the limit, whichever is reached', () => {
    expect(render(usage('exceeded', 'ok'))).toContain('You have used your AI allowance');
    const workspace = render(usage('warning', 'exceeded'));
    expect(workspace).toContain('This workspace has used its AI budget');
    expect(workspace).toContain('refused until 1 January');
  });
});
