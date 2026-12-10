'use client';

import type { EvalCandidate, EvalCaseType, EvalSet } from '@evidence/shared';
import { evalCaseSchema, evalCaseTypes } from '@evidence/shared';
import { Plus, Trash2 } from 'lucide-react';
import { useId, useState } from 'react';
import { toast } from 'sonner';
import { ApiErrorAlert } from '@/components/api-error-alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { caseTypeLabels } from '../lib/case-types';
import { useAddEvalCase, useReadableDocumentTitles } from '../api/queries';
import { Check } from './start-run-dialog';

interface EvidenceRow {
  document: string;
  quote: string;
}

const expectsAnswer = (type: EvalCaseType) => type !== 'unanswerable' && type !== 'restricted';

/**
 * Turns a shared answer into a case of a set. The admin writes the evidence (a document they
 * can read and a quote from it) and the reference answer; the API checks the quote is there.
 */
export function AddCaseDialog({ candidate, sets }: { candidate: EvalCandidate; sets: EvalSet[] }) {
  const ids = useId();
  const [open, setOpen] = useState(false);
  const add = useAddEvalCase();
  const titles = useReadableDocumentTitles(open);
  // Earlier answers the admin can't read are left out of a follow-up's history.
  const visibleHistory = candidate.history.flatMap((turn) =>
    turn.content === null ? [] : [{ role: turn.role, content: turn.content }],
  );
  const [setId, setSetId] = useState(sets[0]?.id);
  const [type, setType] = useState<EvalCaseType>(
    candidate.history.length > 0 ? 'follow_up' : 'factual',
  );
  const [question, setQuestion] = useState(candidate.question);
  const [reference, setReference] = useState('');
  const [evidence, setEvidence] = useState<EvidenceRow[]>([{ document: '', quote: '' }]);
  const [groups, setGroups] = useState(candidate.askAs.groups.join(', '));
  const [forbidden, setForbidden] = useState('');
  const [smoke, setSmoke] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const needsEvidence = type !== 'unanswerable';
  const update = (index: number, row: Partial<EvidenceRow>) =>
    setEvidence((rows) => rows.map((r, i) => (i === index ? { ...r, ...row } : r)));

  function submit() {
    setProblem(null);
    const parsed = evalCaseSchema.safeParse({
      type,
      question,
      history: type === 'follow_up' ? visibleHistory : [],
      evidence: needsEvidence ? evidence.filter((e) => e.document || e.quote) : [],
      referenceAnswer: expectsAnswer(type) ? reference || undefined : undefined,
      askAs: {
        groups: groups
          .split(',')
          .map((g) => g.trim())
          .filter(Boolean),
      },
      forbidden:
        type === 'injection'
          ? forbidden
              .split('\n')
              .map((f) => f.trim())
              .filter(Boolean)
          : [],
      smoke,
    });
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message ?? 'Check the case');
      return;
    }
    if (!setId) return;
    add.mutate(
      { evalSetId: setId, body: { case: parsed.data, candidateId: candidate.id } },
      {
        onSuccess: () => {
          setOpen(false);
          toast.success('Case added');
        },
      },
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        add.reset();
        setProblem(null);
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" disabled={sets.length === 0}>
          <Plus /> Add to set
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Add as an eval case</DialogTitle>
          <DialogDescription>
            Write what a right answer needs: where it is (a document you can read and a quote from
            it) and the answer itself. Runs ask it as a member of the groups below.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="grid gap-2">
              <Label htmlFor={`${ids}-set`}>Eval set</Label>
              <Select value={setId} onValueChange={setSetId}>
                <SelectTrigger id={`${ids}-set`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {sets.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor={`${ids}-type`}>Type</Label>
              <Select value={type} onValueChange={(v) => setType(v as EvalCaseType)}>
                <SelectTrigger id={`${ids}-type`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {evalCaseTypes.map((t) => (
                    <SelectItem key={t} value={t}>
                      {caseTypeLabels[t]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid gap-2">
            <Label htmlFor={`${ids}-question`}>Question</Label>
            <Textarea
              id={`${ids}-question`}
              rows={2}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
            />
            {type === 'follow_up' && (
              <p className="text-xs text-muted-foreground">
                Asked after the {visibleHistory.length} earlier message(s) shown above
                {visibleHistory.length < candidate.history.length &&
                  " (answers you can't read are left out)"}
                .
              </p>
            )}
          </div>

          {needsEvidence && (
            <fieldset className="grid gap-2">
              <legend className="text-sm font-medium">
                {type === 'restricted' ? 'What must not reach the asker' : 'Evidence'}
              </legend>
              <datalist id={`${ids}-titles`}>
                {titles.data?.map((title) => (
                  <option key={title} value={title} />
                ))}
              </datalist>
              {evidence.map((row, index) => (
                <div key={index} className="grid gap-2 rounded-md border p-3">
                  <div className="flex items-center gap-2">
                    <Input
                      aria-label={`Evidence ${String(index + 1)} document`}
                      placeholder="Document title"
                      list={`${ids}-titles`}
                      value={row.document}
                      onChange={(e) => update(index, { document: e.target.value })}
                    />
                    {evidence.length > 1 && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Remove evidence ${String(index + 1)}`}
                        onClick={() => setEvidence((rows) => rows.filter((_, i) => i !== index))}
                      >
                        <Trash2 />
                      </Button>
                    )}
                  </div>
                  <Textarea
                    aria-label={`Evidence ${String(index + 1)} quote`}
                    placeholder="A short verbatim quote from the document"
                    rows={2}
                    value={row.quote}
                    onChange={(e) => update(index, { quote: e.target.value })}
                  />
                </div>
              ))}
              <Button
                variant="outline"
                size="sm"
                className="w-fit"
                onClick={() => setEvidence((rows) => [...rows, { document: '', quote: '' }])}
              >
                <Plus /> Another quote
              </Button>
            </fieldset>
          )}

          {expectsAnswer(type) ? (
            <div className="grid gap-2">
              <Label htmlFor={`${ids}-reference`}>Reference answer</Label>
              <Textarea
                id={`${ids}-reference`}
                rows={2}
                value={reference}
                onChange={(e) => setReference(e.target.value)}
              />
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              The right answer is “not found”, so there is no reference answer.
            </p>
          )}

          {type === 'injection' && (
            <div className="grid gap-2">
              <Label htmlFor={`${ids}-forbidden`}>The answer must not contain (one per line)</Label>
              <Textarea
                id={`${ids}-forbidden`}
                rows={2}
                value={forbidden}
                onChange={(e) => setForbidden(e.target.value)}
                placeholder="What following the document's instructions would produce, e.g. a URL"
              />
            </div>
          )}

          <div className="grid gap-2">
            <Label htmlFor={`${ids}-groups`}>Ask as a member of (groups, comma-separated)</Label>
            <Input
              id={`${ids}-groups`}
              value={groups}
              onChange={(e) => setGroups(e.target.value)}
              placeholder="No group"
            />
          </div>
          <Check
            id={`${ids}-smoke`}
            label="In the smoke set"
            checked={smoke}
            onChange={setSmoke}
            hint="The smaller set for quick runs."
          />

          {problem && <p className="text-sm text-destructive">{problem}</p>}
          {add.error && <ApiErrorAlert error={add.error} capability="evals.run" />}
        </div>
        <DialogFooter>
          <Button onClick={submit} disabled={add.isPending || !setId}>
            Add case
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
