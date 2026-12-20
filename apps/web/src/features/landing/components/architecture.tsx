/**
 * The system for someone who doesn't write code: what happens to a document and to a
 * question, and what keeps each company's data private. Plain words first; the grey tags name
 * the technology for technical readers. The detailed diagrams are in docs/diagrams.
 */

interface Step {
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  lines: string[];
  tag: string;
  accent?: boolean;
}

const COL1 = 215;
const COL2 = 485;
const COL3 = 755;
const STEP_W = 240;
const ROW_UPLOAD = 44;
const ROW_ASK = 274;
const STEP_H = 86;

const steps: Step[] = [
  {
    x: 0,
    y: ROW_UPLOAD,
    w: 170,
    h: ROW_ASK + STEP_H - ROW_UPLOAD,
    title: 'Your team',
    lines: ['Upload documents', 'Ask questions'],
    tag: 'in the browser',
    accent: true,
  },
  // When you upload a document
  {
    x: COL1,
    y: ROW_UPLOAD,
    w: STEP_W,
    h: STEP_H,
    title: 'Read the document',
    lines: ['Split into short passages'],
    tag: 'PDF · Word · Markdown · text',
  },
  {
    x: COL2,
    y: ROW_UPLOAD,
    w: STEP_W,
    h: STEP_H,
    title: 'Remember who may see it',
    lines: ['Each passage keeps its sharing'],
    tag: 'groups · people · workspace',
  },
  {
    x: COL3,
    y: ROW_UPLOAD,
    w: STEP_W,
    h: STEP_H,
    title: 'Make it searchable',
    lines: ['By meaning and by keyword'],
    tag: 'OpenAI embeddings',
  },
  // In between: where it all lives
  {
    x: COL1,
    y: 166,
    w: COL3 + STEP_W - COL1,
    h: 64,
    title: 'Your company’s private library',
    lines: ['Documents, passages and conversations, walled off from every other company'],
    tag: '',
    accent: true,
  },
  // When you ask a question
  {
    x: COL1,
    y: ROW_ASK,
    w: STEP_W,
    h: STEP_H,
    title: 'Find what you may read',
    lines: ['Only passages shared with you'],
    tag: 'hybrid search + reranking',
  },
  {
    x: COL2,
    y: ROW_ASK,
    w: STEP_W,
    h: STEP_H,
    title: 'Write the answer',
    lines: ['Every sentence cites a source'],
    tag: 'OpenAI · Google · xAI',
  },
  {
    x: COL3,
    y: ROW_ASK,
    w: STEP_W,
    h: STEP_H,
    title: 'Check every citation',
    lines: ['Each source is verified'],
    tag: 'a second AI model',
  },
];

const UPLOAD_MID = ROW_UPLOAD + STEP_H / 2;
const ASK_MID = ROW_ASK + STEP_H / 2;
const RETURN_Y = ROW_ASK + STEP_H + 26;

/** Arrows as SVG path data. */
const arrows: string[] = [
  `M170 ${UPLOAD_MID} H${COL1}`,
  `M${COL1 + STEP_W} ${UPLOAD_MID} H${COL2}`,
  `M${COL2 + STEP_W} ${UPLOAD_MID} H${COL3}`,
  `M${COL3 + STEP_W / 2} ${ROW_UPLOAD + STEP_H} V166`, // into the library
  `M170 ${ASK_MID} H${COL1}`,
  `M${COL1 + STEP_W / 2} 230 V${ROW_ASK}`, // the search reads the library
  `M${COL1 + STEP_W} ${ASK_MID} H${COL2}`,
  `M${COL2 + STEP_W} ${ASK_MID} H${COL3}`,
  // The answer goes back to the person who asked.
  `M${COL3 + STEP_W / 2} ${ROW_ASK + STEP_H} V${RETURN_Y} H85 V${ROW_ASK + STEP_H}`,
];

const guarantees: string[][] = [
  ['Each company’s data', 'walled off'],
  ['Permissions checked', 'before the AI'],
  ['Every sentence', 'cited and checked'],
  ['Spending limits on', 'every AI call'],
  ['Accuracy measured,', '0 leaks in tests'],
];
const CHIP_Y = 432;
const CHIP_GAP = 12;
const CHIP_W = (COL3 + STEP_W - 4 * CHIP_GAP) / 5;

function StepBox({ step }: { step: Step }) {
  const cx = step.x + step.w / 2;
  const top = step.y + (step.tag ? 28 : 26);
  return (
    <g>
      <rect
        x={step.x}
        y={step.y}
        width={step.w}
        height={step.h}
        rx={12}
        className={step.accent ? 'fill-secondary stroke-primary' : 'fill-card stroke-border'}
        strokeWidth={1.5}
      />
      <text
        x={cx}
        y={step.accent && step.h > STEP_H ? step.y + step.h / 2 - 30 : top}
        textAnchor="middle"
        className="fill-foreground text-[15px] font-semibold"
      >
        {step.title}
      </text>
      {step.lines.map((line, index) => (
        <text
          key={line}
          x={cx}
          y={(step.accent && step.h > STEP_H ? step.y + step.h / 2 - 6 : top + 21) + index * 19}
          textAnchor="middle"
          className="fill-muted-foreground text-[13px]"
        >
          {line}
        </text>
      ))}
      {step.tag && (
        <text
          x={cx}
          y={step.accent && step.h > STEP_H ? step.y + step.h / 2 + 46 : step.y + step.h - 14}
          textAnchor="middle"
          className="fill-muted-foreground/70 text-[11px] tracking-wide uppercase"
        >
          {step.tag}
        </text>
      )}
    </g>
  );
}

export function Architecture() {
  return (
    <section className="border-y bg-muted/40">
      <div className="mx-auto max-w-6xl px-6 py-20">
        <h2 className="text-3xl font-semibold tracking-tight">Architecture</h2>
        <p className="mt-3 max-w-2xl text-muted-foreground">
          What happens to your documents and your questions, and what keeps each company’s data
          private. Under the hood: Next.js, NestJS and a background worker over PostgreSQL with
          pgvector, with every AI call checked against spending limits first.
        </p>
        <div className="mt-10 overflow-x-auto rounded-xl border bg-card p-6">
          <svg
            viewBox="-2 16 999 472"
            role="img"
            aria-labelledby="architecture-title architecture-desc"
            className="h-auto w-full min-w-[720px]"
          >
            <title id="architecture-title">Evidence AI architecture</title>
            <desc id="architecture-desc">
              When your team uploads a document, Evidence AI reads it, splits it into passages,
              remembers who may see each passage and makes it searchable, then stores it in your
              company’s private library, walled off from every other company. When someone asks a
              question, it finds only the passages that person may read, an AI model writes an
              answer citing a source for every sentence, a second model checks every citation, and
              the answer comes back with sources you can open. Each company’s data is walled off,
              permissions are checked before the AI sees any text, every sentence is cited and
              checked, every AI call has a spending limit, and accuracy is measured with no leaks in
              the tests.
            </desc>
            <defs>
              <marker
                id="architecture-arrow"
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="7"
                markerHeight="7"
                orient="auto-start-reverse"
              >
                <path d="M0 0 L10 5 L0 10 z" className="fill-muted-foreground" />
              </marker>
            </defs>

            <text
              x={COL1}
              y={ROW_UPLOAD - 14}
              className="fill-primary text-[12px] font-semibold tracking-wider uppercase"
            >
              When you upload
            </text>
            <text
              x={COL1}
              y={ROW_ASK - 14}
              className="fill-primary text-[12px] font-semibold tracking-wider uppercase"
            >
              When you ask
            </text>

            {arrows.map((d) => (
              <path
                key={d}
                d={d}
                fill="none"
                className="stroke-muted-foreground"
                strokeWidth={1.5}
                markerEnd="url(#architecture-arrow)"
              />
            ))}
            <text
              x={(85 + COL3 + STEP_W / 2) / 2}
              y={RETURN_Y - 8}
              textAnchor="middle"
              className="fill-foreground text-[13px] font-medium"
            >
              The answer, with sources you can open
            </text>

            {steps.map((step) => (
              <StepBox key={step.title} step={step} />
            ))}

            <text
              x={0}
              y={CHIP_Y - 14}
              className="fill-primary text-[12px] font-semibold tracking-wider uppercase"
            >
              What keeps it safe
            </text>
            {guarantees.map(([first, second], index) => {
              const x = index * (CHIP_W + CHIP_GAP);
              return (
                <g key={first}>
                  <rect
                    x={x}
                    y={CHIP_Y}
                    width={CHIP_W}
                    height={54}
                    rx={10}
                    className="fill-success/10 stroke-success/40"
                    strokeWidth={1}
                  />
                  <circle cx={x + 22} cy={CHIP_Y + 27} r={10} className="fill-success" />
                  <path
                    d={`M${x + 17} ${CHIP_Y + 27} l3.5 3.5 l6.5 -7`}
                    fill="none"
                    className="stroke-white"
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <text x={x + 42} y={CHIP_Y + 23} className="fill-foreground text-[13px]">
                    {first}
                  </text>
                  <text x={x + 42} y={CHIP_Y + 40} className="fill-foreground text-[13px]">
                    {second}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </div>
    </section>
  );
}
