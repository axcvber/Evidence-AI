'use client';

import type { Capability } from '@evidence/shared';
import { accessCheckEndpoints, can, capabilities } from '@evidence/shared';
import { Check, X } from 'lucide-react';
import { useState } from 'react';
import { PageHeader } from '@/components/page-header';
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
import { AuditLog } from '@/features/access/components/audit-log';
import { Can, useWorkspace } from '@/features/workspace/context/workspace-context';
import { isApiError } from '@/lib/api/api-error';
import { browserApi } from '@/lib/api/browser-api';

type Outcome = { status: 'allowed' } | { status: 'refused'; code: string } | { status: 'error' };

/**
 * "Try it": the API checks the caller's role against the capability's minimum role, the same
 * check the real endpoint's @Roles makes, and performs nothing (`GET /access/capabilities/:id`).
 */
function TryIt({ capability }: { capability: Capability }) {
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  async function run() {
    try {
      await browserApi(accessCheckEndpoints.check, { params: { capability } });
      setOutcome({ status: 'allowed' });
    } catch (error) {
      setOutcome(
        isApiError(error) && error.status === 403
          ? { status: 'refused', code: error.code }
          : { status: 'error' },
      );
    }
  }

  return (
    <div className="flex items-center justify-end gap-2">
      {outcome?.status === 'allowed' && <Badge variant="secondary">API: 200 allowed</Badge>}
      {outcome?.status === 'refused' && (
        <Badge variant="destructive">API: 403 {outcome.code}</Badge>
      )}
      {outcome?.status === 'error' && <Badge variant="outline">API error</Badge>}
      <Button size="sm" variant="outline" onClick={() => void run()}>
        Try it
      </Button>
    </div>
  );
}

export function AccessPage() {
  const { workspace, user } = useWorkspace();
  const rows = Object.entries(capabilities) as [Capability, (typeof capabilities)[Capability]][];

  return (
    <>
      <PageHeader
        title="Access"
        description="What your role can do here. “Try it” asks the API to check your role, the same check the real action makes."
      />
      <Card>
        <CardHeader>
          <CardTitle className="capitalize">{workspace.role}</CardTitle>
          <CardDescription>
            {user.email} in {workspace.name}. Roles rank owner › admin › editor › viewer; each role
            can do everything the roles below it can.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Capability</TableHead>
                <TableHead className="hidden sm:table-cell">Needs</TableHead>
                <TableHead>You</TableHead>
                <TableHead className="text-right">Check with the API</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(([id, capability]) => (
                <TableRow key={id}>
                  <TableCell className="font-medium whitespace-normal">
                    {capability.label}
                    {/* Narrow screens: the role it needs goes under the capability. */}
                    <div className="text-xs font-normal text-muted-foreground capitalize sm:hidden">
                      {capability.minRole}+
                    </div>
                  </TableCell>
                  <TableCell className="hidden capitalize sm:table-cell">
                    {capability.minRole}+
                  </TableCell>
                  <TableCell>
                    {can(workspace.role, id) ? (
                      <Check className="size-4 text-success" aria-label="allowed" />
                    ) : (
                      <X className="size-4 text-muted-foreground" aria-label="not allowed" />
                    )}
                  </TableCell>
                  <TableCell>
                    <TryIt capability={id} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <Can capability="audit.view">
        <AuditLog />
      </Can>
    </>
  );
}
