'use client';

import type { ChatModelId, EvalRetrievalMode, EvalSet } from '@evidence/shared';
import { DEFAULT_EVAL_JUDGE_MODEL, evalRetrievalModes } from '@evidence/shared';
import { Play } from 'lucide-react';
import { useState } from 'react';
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
import { useAvailableModels, useStartEvalRun } from '../api/queries';

/** Rough cost of a run with answers, from the real handbook runs (4.5): ≈ $0.008 a case. */
const USD_PER_ANSWERED_CASE = 0.008;

export function Check({
  id,
  label,
  checked,
  onChange,
  hint,
}: {
  id: string;
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  hint?: string;
}) {
  return (
    <div className="flex items-start gap-2">
      <input
        id={id}
        type="checkbox"
        className="mt-1 size-4 accent-primary"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <div>
        <Label htmlFor={id}>{label}</Label>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
    </div>
  );
}

/** Starts a run of a set; the worker runs it and the runs list follows it. */
export function StartRunDialog({ sets, defaultSetId }: { sets: EvalSet[]; defaultSetId?: string }) {
  const [open, setOpen] = useState(false);
  const models = useAvailableModels();
  const start = useStartEvalRun();
  const [setId, setSetId] = useState<string | undefined>(defaultSetId);
  const [model, setModel] = useState<ChatModelId | undefined>();
  const [judgeModel, setJudgeModel] = useState<ChatModelId>(DEFAULT_EVAL_JUDGE_MODEL);
  const [retrieval, setRetrieval] = useState<EvalRetrievalMode>('hybrid');
  const [rerank, setRerank] = useState(true);
  const [answer, setAnswer] = useState(true);
  const [smokeOnly, setSmokeOnly] = useState(true);
  const [k, setK] = useState(10);
  // The Cohere trial key allows 10 rerank calls a minute; blank means no pacing.
  const [rerankPerMinute, setRerankPerMinute] = useState('10');

  const set = sets.find((s) => s.id === (setId ?? defaultSetId)) ?? sets[0];
  const cases = set ? (smokeOnly ? set.smokeCount : set.caseCount) : 0;
  const available = models.data?.availableModels ?? [];
  const chosenModel = model ?? models.data?.chatModel;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        start.reset();
      }}
    >
      <DialogTrigger asChild>
        <Button disabled={sets.length === 0}>
          <Play /> Run eval
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Run an eval</DialogTitle>
          <DialogDescription>
            Every case goes through the same pipeline as the Ask page. The worker runs it; this page
            follows its progress.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="eval-set">Eval set</Label>
            <Select value={set?.id} onValueChange={setSetId}>
              <SelectTrigger id="eval-set">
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
          <div className="grid grid-cols-2 gap-4">
            <div className="grid gap-2">
              <Label htmlFor="eval-retrieval">Retrieval</Label>
              <Select value={retrieval} onValueChange={(v) => setRetrieval(v as EvalRetrievalMode)}>
                <SelectTrigger id="eval-retrieval">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {evalRetrievalModes.map((mode) => (
                    <SelectItem key={mode} value={mode}>
                      {mode === 'hybrid'
                        ? 'Hybrid'
                        : mode === 'vector'
                          ? 'Vector only'
                          : 'Keyword only'}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="eval-k">Passages scored (k)</Label>
              <Input
                id="eval-k"
                type="number"
                min={5}
                max={50}
                value={k}
                onChange={(event) => setK(Number(event.target.value))}
              />
            </div>
          </div>
          <Check id="eval-rerank" label="Rerank" checked={rerank} onChange={setRerank} />
          {rerank && (
            <div className="grid gap-2">
              <Label htmlFor="eval-rerank-pace">Rerank calls per minute</Label>
              <Input
                id="eval-rerank-pace"
                type="number"
                min={1}
                placeholder="No limit"
                value={rerankPerMinute}
                onChange={(event) => setRerankPerMinute(event.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                10 for a Cohere trial key; over its limit, reranking falls back and the run says so.
                Leave blank for no limit.
              </p>
            </div>
          )}
          <Check
            id="eval-smoke"
            label="Smoke cases only"
            checked={smokeOnly}
            onChange={setSmokeOnly}
            hint="The smaller set CI runs."
          />
          <Check
            id="eval-answer"
            label="Answer and judge"
            checked={answer}
            onChange={setAnswer}
            hint="Off: retrieval only, which costs embeddings only."
          />
          {answer && (
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="eval-model">Answer model</Label>
                <Select value={chosenModel} onValueChange={(v) => setModel(v as ChatModelId)}>
                  <SelectTrigger id="eval-model">
                    <SelectValue placeholder="Workspace model" />
                  </SelectTrigger>
                  <SelectContent>
                    {available.map((m) => (
                      <SelectItem key={m.id} value={m.id}>
                        {m.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="eval-judge">Judge model</Label>
                <Select value={judgeModel} onValueChange={(v) => setJudgeModel(v as ChatModelId)}>
                  <SelectTrigger id="eval-judge">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {available.map((m) => (
                      <SelectItem key={m.id} value={m.id}>
                        {m.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}
          <p className="text-sm text-muted-foreground">
            {cases} case{cases === 1 ? '' : 's'} ·{' '}
            {answer
              ? `about $${(cases * USD_PER_ANSWERED_CASE).toFixed(2)} in model calls`
              : 'embeddings only (well under a cent)'}
          </p>
          {start.error && <ApiErrorAlert error={start.error} capability="evals.run" />}
        </div>
        <DialogFooter>
          <Button
            disabled={!set || start.isPending}
            onClick={() => {
              if (!set) return;
              start.mutate(
                {
                  evalSetId: set.id,
                  config: {
                    model: answer ? chosenModel : undefined,
                    judgeModel,
                    retrieval,
                    rerank,
                    answer,
                    smokeOnly,
                    k,
                    rerankPerMinute:
                      rerank && rerankPerMinute.trim() !== '' ? Number(rerankPerMinute) : undefined,
                  },
                },
                {
                  onSuccess: () => {
                    toast.success(`Queued ${String(cases)} case(s) of "${set.name}"`);
                    setOpen(false);
                  },
                },
              );
            }}
          >
            Start run
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
