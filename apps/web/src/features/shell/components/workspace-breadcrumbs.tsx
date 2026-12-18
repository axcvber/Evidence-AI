import Link from 'next/link';
import { Fragment } from 'react';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import type { Crumb } from '../lib/breadcrumb-trail';

/**
 * The header's trail: the workspace, then the page's crumbs. Rendered on the server (the
 * `@breadcrumbs` slot), so it arrives with the page. Narrow screens show only the last crumb.
 */
export function WorkspaceBreadcrumbs({ workspace, crumbs }: { workspace: Crumb; crumbs: Crumb[] }) {
  const all = [workspace, ...crumbs];
  return (
    <Breadcrumb className="min-w-0">
      <BreadcrumbList className="flex-nowrap">
        {all.map((crumb, i) => {
          const last = i === all.length - 1;
          return (
            <Fragment key={`${String(i)}-${crumb.label}`}>
              {i > 0 && <BreadcrumbSeparator className="hidden sm:block" />}
              <BreadcrumbItem className={last ? 'min-w-0' : 'hidden shrink-0 sm:inline-flex'}>
                {last ? (
                  <BreadcrumbPage className="truncate">{crumb.label}</BreadcrumbPage>
                ) : !crumb.href ? (
                  <span>{crumb.label}</span>
                ) : (
                  <BreadcrumbLink asChild>
                    <Link href={crumb.href}>{crumb.label}</Link>
                  </BreadcrumbLink>
                )}
              </BreadcrumbItem>
            </Fragment>
          );
        })}
      </BreadcrumbList>
    </Breadcrumb>
  );
}
