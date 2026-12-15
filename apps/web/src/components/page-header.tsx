import type { ReactNode } from 'react';

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    // Phones: the title on its own line, the actions below it. From sm: side by side.
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      {/* min-w-0 and truncate: a long unbroken title (a file name) ends with "…" instead of
          pushing the page wider; the full title shows on hover. */}
      <div className="min-w-0 space-y-1 sm:flex-1">
        <h1 className="truncate text-2xl font-semibold tracking-tight" title={title}>
          {title}
        </h1>
        {description && <p className="text-muted-foreground">{description}</p>}
      </div>
      {actions}
    </div>
  );
}

/** Marks data that comes from /api/dev-mocks until the real feature exists. */
export function MockNotice({ phase }: { phase: string }) {
  return (
    <p className="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
      Mock data: this page uses canned responses until {phase}. Permissions are real: the API checks
      your role on every request.
    </p>
  );
}
