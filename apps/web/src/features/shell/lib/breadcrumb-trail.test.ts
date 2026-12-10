import { ROUTES } from '@evidence/shared';
import { describe, expect, it } from 'vitest';
import { breadcrumbTrail } from './breadcrumb-trail';

const routes = ROUTES.WORKSPACE('acme');

describe('breadcrumbTrail', () => {
  it('shows a section page as one crumb without a link', () => {
    expect(breadcrumbTrail(routes, ['documents'])).toEqual({ crumbs: [{ label: 'Documents' }] });
  });

  it('links the section above a record and names the record to look up', () => {
    expect(breadcrumbTrail(routes, ['documents', 'doc-1'])).toEqual({
      crumbs: [{ label: 'Documents', href: routes.DOCUMENTS }, { label: 'Document' }],
      record: { kind: 'document', id: 'doc-1' },
    });
    expect(breadcrumbTrail(routes, ['evals', 'runs', 'run-1']).record).toEqual({
      kind: 'evalRun',
      id: 'run-1',
    });
    expect(breadcrumbTrail(routes, ['evals', 'sets', 'set-1']).record).toEqual({
      kind: 'evalSet',
      id: 'set-1',
    });
  });

  it('puts settings pages under an unlinked Settings crumb', () => {
    expect(breadcrumbTrail(routes, ['settings', 'usage'])).toEqual({
      crumbs: [{ label: 'Settings' }, { label: 'Usage' }],
    });
  });

  it('names the compare page under Evals', () => {
    expect(breadcrumbTrail(routes, ['evals', 'compare']).crumbs).toEqual([
      { label: 'Evals', href: routes.EVALS },
      { label: 'Compare runs' },
    ]);
  });

  it('has no crumbs for an unknown path', () => {
    expect(breadcrumbTrail(routes, ['nope'])).toEqual({ crumbs: [] });
  });
});
