'use client';

import type { EvalSet } from '@evidence/shared';
import { evalCaseTypes, evalSetFileSchema, ROUTES } from '@evidence/shared';
import { Download, Trash2, Upload } from 'lucide-react';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { ApiErrorAlert } from '@/components/api-error-alert';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { exportEvalSet, useDeleteEvalSet, useImportEvalSet } from './queries';

export const caseTypeLabels: Record<(typeof evalCaseTypes)[number], string> = {
  factual: 'Factual',
  multi_hop: 'Multi-hop',
  follow_up: 'Follow-up',
  unanswerable: 'Unanswerable',
  restricted: 'Restricted',
  injection: 'Injection',
};

function download(name: string, data: unknown) {
  const url = URL.createObjectURL(
    new Blob([`${JSON.stringify(data, null, 2)}\n`], { type: 'application/json' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = `${name.replace(/[^\w.-]+/g, '-').toLowerCase()}.json`;
  link.click();
  URL.revokeObjectURL(url);
}

/** Eval sets: import from and export to their JSON file, open their cases, delete them. */
export function DatasetsPanel({ sets }: { sets: EvalSet[] }) {
  const routes = ROUTES.WORKSPACE(useWorkspace().workspace.slug);
  const importSet = useImportEvalSet();
  const remove = useDeleteEvalSet();
  const input = useRef<HTMLInputElement>(null);
  const [fileError, setFileError] = useState<string | null>(null);

  async function onFile(file: File) {
    setFileError(null);
    importSet.reset();
    let parsed: unknown;
    try {
      parsed = JSON.parse(await file.text());
    } catch {
      setFileError(`${file.name} isn't valid JSON.`);
      return;
    }
    // The API validates it again; this catches a wrong file before uploading it.
    const result = evalSetFileSchema.safeParse(parsed);
    if (!result.success) {
      const issue = result.error.issues[0];
      setFileError(
        `${file.name} isn't an eval set file: ${issue ? `${issue.path.join('.')} ${issue.message}` : 'invalid'}`,
      );
      return;
    }
    importSet.mutate(result.data, {
      onSuccess: (set) => toast.success(`Imported "${set.name}" (${String(set.caseCount)} cases)`),
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <input
          ref={input}
          type="file"
          accept="application/json,.json"
          className="sr-only"
          aria-label="Eval set file"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void onFile(file);
          }}
        />
        <Button
          variant="outline"
          disabled={importSet.isPending}
          onClick={() => input.current?.click()}
        >
          <Upload /> Import JSON
        </Button>
      </div>
      {fileError && (
        <p className="text-sm text-destructive" role="alert">
          {fileError}
        </p>
      )}
      {importSet.error && <ApiErrorAlert error={importSet.error} capability="evals.run" />}
      {sets.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No eval sets yet. Import one (the demo seed imports the handbook set).
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Set</TableHead>
              <TableHead className="text-right">Cases</TableHead>
              {evalCaseTypes.map((type) => (
                <TableHead key={type} className="text-right">
                  {caseTypeLabels[type]}
                </TableHead>
              ))}
              <TableHead className="text-right">Smoke</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {sets.map((set) => (
              <TableRow key={set.id}>
                <TableCell>
                  <Link className="font-medium hover:underline" href={routes.EVAL_SET(set.id)}>
                    {set.name}
                  </Link>
                  {set.description && (
                    <div className="max-w-md truncate text-xs text-muted-foreground">
                      {set.description}
                    </div>
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">{set.caseCount}</TableCell>
                {evalCaseTypes.map((type) => (
                  <TableCell key={type} className="text-right tabular-nums">
                    {set.typeCounts[type]}
                  </TableCell>
                ))}
                <TableCell className="text-right tabular-nums">{set.smokeCount}</TableCell>
                <TableCell>
                  <div className="flex justify-end gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Export ${set.name}`}
                      onClick={() => {
                        exportEvalSet(set.id).then(
                          (file) => download(set.name, file),
                          (error: unknown) =>
                            toast.error(error instanceof Error ? error.message : 'Export failed'),
                        );
                      }}
                    >
                      <Download />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Delete ${set.name}`}
                      disabled={remove.isPending}
                      onClick={() => {
                        if (
                          !window.confirm(`Delete "${set.name}" with its cases, runs and results?`)
                        )
                          return;
                        remove.mutate(set.id, {
                          onSuccess: () => toast.success(`Deleted "${set.name}"`),
                          onError: (error) => toast.error(error.message),
                        });
                      }}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
