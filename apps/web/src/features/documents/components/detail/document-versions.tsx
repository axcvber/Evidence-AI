'use client';

import type { DocumentDetail } from '@evidence/shared';
import { LocalTime } from '@/components/local-time';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { StatusBadge } from '../status/document-status';

/**
 * Every version of the document: file, status, upload time and who uploaded it, and a button to
 * show its passages.
 */
export function DocumentVersions({
  document,
  shownId,
  onShow,
}: {
  document: DocumentDetail;
  shownId: string | null;
  onShow: (versionId: string) => void;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Versions</CardTitle>
        <CardDescription>
          Search uses the current version. Earlier ones are kept with their passages.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Version</TableHead>
              <TableHead>File</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Uploaded</TableHead>
              <TableHead>
                <span className="sr-only">Passages</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {document.versions.map((version) => (
              <TableRow key={version.id}>
                <TableCell>
                  v{version.version}
                  {version.id === document.currentVersionId && (
                    <Badge variant="secondary" className="ml-2">
                      Current
                    </Badge>
                  )}
                </TableCell>
                <TableCell className="max-w-56 truncate">{version.fileName}</TableCell>
                <TableCell>
                  <StatusBadge status={version.status} />
                  {version.error && (
                    <p className="mt-1 text-xs text-destructive">{version.error}</p>
                  )}
                </TableCell>
                <TableCell className="text-sm text-muted-foreground">
                  <LocalTime iso={version.createdAt} format="dateTime" />
                  {version.uploadedBy && ` · ${version.uploadedBy}`}
                </TableCell>
                <TableCell className="text-right">
                  {version.status === 'ready' && (
                    <Button
                      size="sm"
                      variant={version.id === shownId ? 'secondary' : 'ghost'}
                      aria-pressed={version.id === shownId}
                      aria-label={`Show passages of v${String(version.version)}`}
                      onClick={() => onShow(version.id)}
                    >
                      Passages
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
