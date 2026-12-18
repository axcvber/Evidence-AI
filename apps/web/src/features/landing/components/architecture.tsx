/**
 * A simple picture of the system, drawn for this page. The Excalidraw diagrams (PHASES 5.9)
 * replace it.
 */

interface Box {
  x: number;
  y: number;
  w: number;
  title: string;
  lines: string[];
  app?: boolean;
}

const H = 84;

const boxes: Box[] = [
  { x: 10, y: 20, w: 150, title: 'Browser', lines: ['Ask, search, upload'] },
  {
    x: 220,
    y: 20,
    w: 190,
    title: 'Web · Next.js',
    lines: ['Access gate, CSP', 'proxies /api'],
    app: true,
  },
  {
    x: 470,
    y: 20,
    w: 190,
    title: 'API · NestJS',
    lines: ['Auth, roles, RLS context', 'rate and usage limits'],
    app: true,
  },
  { x: 720, y: 20, w: 190, title: 'AI providers', lines: ['OpenAI, Google, xAI', 'Cohere rerank'] },
  {
    x: 220,
    y: 200,
    w: 190,
    title: 'Postgres + pgvector',
    lines: ['RLS per workspace', 'ACLs on every chunk'],
  },
  {
    x: 470,
    y: 200,
    w: 190,
    title: 'Worker · BullMQ',
    lines: ['Parse, chunk, embed', 'eval runs'],
    app: true,
  },
  { x: 720, y: 200, w: 190, title: 'Object storage', lines: ['S3 / R2 uploads'] },
  { x: 10, y: 200, w: 150, title: 'Redis', lines: ['Queues, sessions', 'limits, cache'] },
];

/** Arrows between box edges: [x1, y1, x2, y2]. */
const arrows: [number, number, number, number][] = [
  [160, 62, 220, 62], // browser → web
  [410, 62, 470, 62], // web → api
  [660, 62, 720, 62], // api → AI
  [530, 104, 360, 200], // api → postgres
  [565, 104, 565, 200], // api → worker (jobs)
  [600, 104, 790, 200], // api → storage (presigned)
  [470, 242, 410, 242], // worker → postgres
  [660, 242, 720, 242], // worker → storage
  [640, 200, 760, 104], // worker → AI (embeddings)
  [480, 104, 160, 210], // api → redis
];

export function Architecture() {
  return (
    <section className="border-y bg-muted/40">
      <div className="mx-auto max-w-6xl px-6 py-20">
        <h2 className="text-3xl font-semibold tracking-tight">Architecture</h2>
        <p className="mt-3 max-w-2xl text-muted-foreground">
          A TypeScript monorepo: a Next.js app, a NestJS API and a BullMQ worker over PostgreSQL
          with pgvector. Every model call goes through one package that checks the usage limits
          first and records cost and a Langfuse trace after.
        </p>
        <div className="mt-10 overflow-x-auto rounded-xl border bg-card p-4">
          <svg
            viewBox="0 0 920 304"
            role="img"
            aria-labelledby="architecture-title architecture-desc"
            className="h-auto w-full min-w-[640px]"
          >
            <title id="architecture-title">Evidence AI architecture</title>
            <desc id="architecture-desc">
              The browser talks to the Next.js web app, which proxies to the NestJS API. The API
              uses Postgres with pgvector, Redis, object storage and the AI providers, and queues
              jobs for the BullMQ worker, which indexes documents and runs evals.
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
            {arrows.map(([x1, y1, x2, y2]) => (
              <line
                key={`${x1}-${y1}-${x2}-${y2}`}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                className="stroke-muted-foreground"
                strokeWidth={1.5}
                markerEnd="url(#architecture-arrow)"
              />
            ))}
            {boxes.map((box) => (
              <g key={box.title}>
                <rect
                  x={box.x}
                  y={box.y}
                  width={box.w}
                  height={H}
                  rx={10}
                  className={box.app ? 'fill-secondary stroke-primary' : 'fill-card stroke-border'}
                  strokeWidth={1.5}
                />
                <text
                  x={box.x + box.w / 2}
                  y={box.y + 30}
                  textAnchor="middle"
                  className="fill-foreground text-[15px] font-semibold"
                >
                  {box.title}
                </text>
                {box.lines.map((line, index) => (
                  <text
                    key={line}
                    x={box.x + box.w / 2}
                    y={box.y + 52 + index * 18}
                    textAnchor="middle"
                    className="fill-muted-foreground text-[13px]"
                  >
                    {line}
                  </text>
                ))}
              </g>
            ))}
          </svg>
        </div>
      </div>
    </section>
  );
}
