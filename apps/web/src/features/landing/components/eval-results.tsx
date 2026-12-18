import { calendarDate } from '@/lib/time';
import { landingEvalRun } from '../lib/eval-results';

/** The reference eval run's headline numbers. */
export function EvalResults() {
  const run = landingEvalRun;
  return (
    <section className="mx-auto max-w-6xl px-6 py-20">
      <h2 className="text-3xl font-semibold tracking-tight">Measured, not promised</h2>
      <p className="mt-3 max-w-2xl text-muted-foreground">
        An eval suite runs the same pipeline users get against questions with known answers:
        factual, multi-step, follow-ups, questions the documents can’t answer, documents the asker
        isn’t allowed to see, and pages that try to hijack the model.
      </p>
      <dl className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {run.metrics.map((metric) => (
          <div key={metric.label} className="rounded-xl border p-6">
            <dt className="text-sm font-medium">{metric.label}</dt>
            <dd className="mt-2 text-4xl font-semibold tracking-tight text-primary">
              {metric.value}
            </dd>
            <dd className="mt-1 text-sm text-muted-foreground">{metric.hint}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-4 text-sm text-muted-foreground">
        {run.setName} eval set, {run.cases} smoke cases, answered by {run.model} (run {run.runId},{' '}
        {calendarDate(`${run.date}T12:00:00Z`, 'UTC')}).
      </p>
    </section>
  );
}
