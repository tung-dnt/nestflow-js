'use client';

import { useEffect, useReducer, useRef } from 'react';
import { useInView, useReducedMotion } from './hooks';
import { cx } from './shared';

/*
 * A running copy of the workflow from the human-in-the-loop recipe.
 * The reducer mirrors what `transit()` reports for each event, so the trace shows real result statuses.
 */

type StateId = 'pending_approval' | 'approved' | 'shipped' | 'rejected' | 'failed';
type EdgeId = 'approve' | 'ship' | 'reject' | 'fail';
type Decision = 'none' | 'approve' | 'reject';
type Tone = 'violet' | 'pink' | 'amber' | 'muted';

interface TraceRow {
  id: number;
  event: string;
  detail: string;
  status: 'continued' | 'final' | 'no_transition';
  tone: Tone;
}

interface Move {
  to: StateId;
  edge: EdgeId;
  row: Omit<TraceRow, 'id'>;
}

interface DemoState {
  current: StateId;
  visited: StateId[];
  traversed: EdgeId[];
  moving: Move | null;
  trace: TraceRow[];
  nextRowId: number;
  handlerThrows: boolean;
  playing: boolean;
  /** Autoplay step while the order waits: 0 submit, 1 wait, 2 decide. */
  phase: number;
  /** Ticks spent on a finished run before autoplay starts the next one. */
  hold: number;
  /** Even runs approve, odd runs reject. */
  cycle: number;
}

type Action =
  | { type: 'tick' }
  | { type: 'decide'; decision: Decision }
  | { type: 'arrive' }
  | { type: 'ship' }
  | { type: 'toggleThrows' }
  | { type: 'togglePlaying' }
  | { type: 'pause' }
  | { type: 'restart' };

const TICK_MS = 1700;
const MOVE_MS = 620;
const CONTINUE_MS = 850;
const MAX_ROWS = 4;

const INITIAL: DemoState = {
  current: 'pending_approval',
  visited: ['pending_approval'],
  traversed: [],
  moving: null,
  trace: [],
  nextRowId: 0,
  handlerThrows: false,
  playing: true,
  phase: 0,
  hold: 0,
  cycle: 0,
};

const EVENT_LABEL: Record<Decision, string> = {
  none: 'order.created',
  approve: 'order.created { approved: true }',
  reject: 'order.created { approved: false }',
};

function withRow(state: DemoState, row: Omit<TraceRow, 'id'>): DemoState {
  return {
    ...state,
    trace: [...state.trace, { ...row, id: state.nextRowId }].slice(-MAX_ROWS),
    nextRowId: state.nextRowId + 1,
  };
}

function startMove(state: DemoState, move: Move): DemoState {
  return { ...state, moving: move, traversed: [...state.traversed, move.edge] };
}

function decide(state: DemoState, decision: Decision): DemoState {
  if (state.moving) return state;
  const event = EVENT_LABEL[decision];

  if (state.current !== 'pending_approval') {
    return withRow(state, {
      event,
      detail: `${state.current} has no transition for it`,
      status: 'no_transition',
      tone: 'muted',
    });
  }
  if (decision === 'none') {
    return withRow(state, {
      event,
      detail: 'No decision yet, so no guard matched',
      status: 'no_transition',
      tone: 'muted',
    });
  }
  if (decision === 'approve') {
    return startMove(state, {
      to: 'approved',
      edge: 'approve',
      row: { event, detail: 'pending_approval → approved', status: 'continued', tone: 'violet' },
    });
  }
  return startMove(state, {
    to: 'rejected',
    edge: 'reject',
    row: { event, detail: 'pending_approval → rejected', status: 'final', tone: 'pink' },
  });
}

function freshRun(state: DemoState, cycle: number): DemoState {
  return { ...INITIAL, handlerThrows: state.handlerThrows, playing: state.playing, cycle };
}

function reducer(state: DemoState, action: Action): DemoState {
  switch (action.type) {
    case 'tick': {
      if (!state.playing || state.moving) return state;
      if (state.current === 'pending_approval') {
        if (state.phase === 0) return decide({ ...state, phase: 1 }, 'none');
        if (state.phase === 1) return { ...state, phase: 2 };
        return decide(state, state.cycle % 2 === 0 ? 'approve' : 'reject');
      }
      // `approved` continues on its own, see the 'ship' action.
      if (state.current === 'approved') return state;
      if (state.hold < 2) return { ...state, hold: state.hold + 1 };
      return freshRun(state, state.cycle + 1);
    }
    case 'decide':
      return decide({ ...state, playing: false }, action.decision);
    case 'arrive': {
      if (!state.moving) return state;
      const { to, row } = state.moving;
      return withRow({ ...state, current: to, visited: [...state.visited, to], moving: null, hold: 0 }, row);
    }
    case 'ship': {
      if (state.current !== 'approved' || state.moving) return state;
      if (state.handlerThrows) {
        return startMove(state, {
          to: 'failed',
          edge: 'fail',
          row: {
            event: 'order.ship',
            detail: 'UnretriableException, failed state committed',
            status: 'final',
            tone: 'amber',
          },
        });
      }
      return startMove(state, {
        to: 'shipped',
        edge: 'ship',
        row: { event: 'order.ship', detail: 'approved → shipped', status: 'final', tone: 'pink' },
      });
    }
    case 'toggleThrows':
      return { ...state, handlerThrows: !state.handlerThrows };
    case 'togglePlaying':
      return { ...state, playing: !state.playing };
    case 'pause':
      return state.playing ? { ...state, playing: false } : state;
    case 'restart':
      return { ...freshRun(state, state.cycle), playing: false };
  }
}

/* ---------- State graph ---------- */

type Point = [number, number];
type Anchor = 'start' | 'middle' | 'end';

interface NodeGeometry {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Baseline centre of the state name. */
  name: Point;
  caption: { text: string; at: Point; anchor: Anchor };
}

interface EdgeGeometry {
  from: Point;
  to: Point;
  dashed?: boolean;
  labels: { text: string; at: Point; anchor: Anchor }[];
}

interface Layout {
  id: string;
  width: number;
  height: number;
  nodes: Record<StateId, NodeGeometry>;
  edges: Record<EdgeId, EdgeGeometry>;
}

/** Left to right, used from the `md` breakpoint up. */
const WIDE: Layout = {
  id: 'wide',
  width: 700,
  height: 224,
  nodes: {
    pending_approval: {
      x: 16,
      y: 40,
      w: 148,
      h: 44,
      name: [90, 62],
      caption: { text: 'idle, waits for a person', at: [90, 26], anchor: 'middle' },
    },
    approved: {
      x: 276,
      y: 40,
      w: 148,
      h: 44,
      name: [350, 62],
      caption: { text: 'automatic', at: [350, 26], anchor: 'middle' },
    },
    shipped: {
      x: 536,
      y: 40,
      w: 148,
      h: 44,
      name: [610, 62],
      caption: { text: 'final', at: [610, 26], anchor: 'middle' },
    },
    rejected: {
      x: 16,
      y: 150,
      w: 148,
      h: 44,
      name: [90, 172],
      caption: { text: 'final', at: [90, 214], anchor: 'middle' },
    },
    failed: {
      x: 276,
      y: 150,
      w: 148,
      h: 44,
      name: [350, 172],
      caption: { text: 'failed state', at: [350, 214], anchor: 'middle' },
    },
  },
  edges: {
    approve: {
      from: [164, 62],
      to: [276, 62],
      labels: [
        { text: 'order.created', at: [220, 46], anchor: 'middle' },
        { text: 'approved: true', at: [220, 86], anchor: 'middle' },
      ],
    },
    ship: {
      from: [424, 62],
      to: [536, 62],
      labels: [
        { text: 'order.ship', at: [480, 46], anchor: 'middle' },
        { text: 'runs on its own', at: [480, 86], anchor: 'middle' },
      ],
    },
    reject: {
      from: [90, 84],
      to: [90, 150],
      labels: [{ text: 'approved: false', at: [102, 121], anchor: 'start' }],
    },
    fail: {
      from: [350, 84],
      to: [350, 150],
      dashed: true,
      labels: [{ text: 'UnretriableException', at: [362, 121], anchor: 'start' }],
    },
  },
};

/** Top to bottom, used on phones so nothing scrolls sideways. */
const TALL: Layout = {
  id: 'tall',
  width: 340,
  height: 348,
  nodes: {
    pending_approval: {
      x: 12,
      y: 12,
      w: 148,
      h: 48,
      name: [86, 31],
      caption: { text: 'idle, waits for a person', at: [86, 47], anchor: 'middle' },
    },
    approved: {
      x: 12,
      y: 150,
      w: 148,
      h: 48,
      name: [86, 169],
      caption: { text: 'automatic', at: [86, 185], anchor: 'middle' },
    },
    shipped: {
      x: 12,
      y: 288,
      w: 148,
      h: 48,
      name: [86, 307],
      caption: { text: 'final', at: [86, 323], anchor: 'middle' },
    },
    rejected: {
      x: 236,
      y: 12,
      w: 92,
      h: 48,
      name: [282, 31],
      caption: { text: 'final', at: [282, 47], anchor: 'middle' },
    },
    failed: {
      x: 236,
      y: 150,
      w: 92,
      h: 48,
      name: [282, 169],
      caption: { text: 'failed state', at: [282, 185], anchor: 'middle' },
    },
  },
  edges: {
    approve: {
      from: [86, 60],
      to: [86, 150],
      labels: [
        { text: 'order.created', at: [98, 101], anchor: 'start' },
        { text: 'approved: true', at: [98, 117], anchor: 'start' },
      ],
    },
    ship: {
      from: [86, 198],
      to: [86, 288],
      labels: [
        { text: 'order.ship', at: [98, 239], anchor: 'start' },
        { text: 'runs on its own', at: [98, 255], anchor: 'start' },
      ],
    },
    reject: {
      from: [160, 36],
      to: [236, 36],
      labels: [
        { text: 'approved:', at: [198, 26], anchor: 'middle' },
        { text: 'false', at: [198, 54], anchor: 'middle' },
      ],
    },
    fail: {
      from: [160, 174],
      to: [236, 174],
      dashed: true,
      labels: [
        { text: 'handler', at: [198, 164], anchor: 'middle' },
        { text: 'throws', at: [198, 192], anchor: 'middle' },
      ],
    },
  },
};

const STATE_IDS: StateId[] = ['pending_approval', 'approved', 'shipped', 'rejected', 'failed'];
const EDGE_IDS: EdgeId[] = ['approve', 'ship', 'reject', 'fail'];
const FINAL_STATES: StateId[] = ['shipped', 'rejected'];

const COLOR = {
  line: '#6a6694',
  raised: '#191829',
  text: '#f3f2f8',
  soft: '#c9c6dd',
  muted: '#a9a6c0',
  pink: '#ff6b8a',
  violet: '#a78bfa',
  amber: '#f2b84b',
};

/** Splits an edge into the visible line, which stops short of the target, and its arrowhead. */
function edgeShape({ from, to }: EdgeGeometry) {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const ux = (to[0] - from[0]) / length;
  const uy = (to[1] - from[1]) / length;
  const tip: Point = [to[0] - ux, to[1] - uy];
  const base: Point = [tip[0] - ux * 7, tip[1] - uy * 7];
  const head = [tip, [base[0] - uy * 4, base[1] + ux * 4], [base[0] + uy * 4, base[1] - ux * 4]]
    .map(([x, y]) => `${x},${y}`)
    .join(' ');
  return { line: `M ${from[0]} ${from[1]} L ${base[0]} ${base[1]}`, head };
}

function Graph({ layout, state, className }: { layout: Layout; state: DemoState; className?: string }) {
  const traceStroke: Record<EdgeId, string> = {
    approve: `url(#nf-${layout.id}-approve)`,
    ship: `url(#nf-${layout.id}-ship)`,
    reject: COLOR.pink,
    fail: COLOR.amber,
  };

  return (
    <svg
      role="img"
      aria-label={`State graph of OrderWorkflow. The order is ${state.current}.`}
      viewBox={`0 0 ${layout.width} ${layout.height}`}
      className={className}
      style={{ maxWidth: layout.width }}
    >
      <defs>
        {(['approve', 'ship'] as const).map((id) => {
          const { from, to } = layout.edges[id];
          return (
            <linearGradient
              key={id}
              id={`nf-${layout.id}-${id}`}
              gradientUnits="userSpaceOnUse"
              x1={from[0]}
              y1={from[1]}
              x2={to[0]}
              y2={to[1]}
            >
              <stop offset="0" stopColor={COLOR.violet} />
              <stop offset="1" stopColor={COLOR.pink} />
            </linearGradient>
          );
        })}
      </defs>

      {EDGE_IDS.map((id) => {
        const edge = layout.edges[id];
        const { line, head } = edgeShape(edge);
        const done = state.traversed.includes(id);
        return (
          <g key={id}>
            <path
              d={line}
              fill="none"
              stroke={COLOR.line}
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray={edge.dashed ? '5 5' : undefined}
            />
            <polygon points={head} fill={COLOR.line} />
            <path
              d={line}
              pathLength={1}
              fill="none"
              stroke={traceStroke[id]}
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeDasharray="1"
              strokeDashoffset={done ? 0 : 1}
              opacity={done ? 1 : 0}
              style={{ transition: `stroke-dashoffset ${MOVE_MS}ms ease-in-out, opacity 0.2s` }}
            />
            {edge.labels.map((label) => (
              <text
                key={label.text}
                x={label.at[0]}
                y={label.at[1]}
                textAnchor={label.anchor}
                fill={COLOR.muted}
                fontSize="11"
                className="font-mono"
              >
                {label.text}
              </text>
            ))}
          </g>
        );
      })}

      {STATE_IDS.map((id) => {
        const node = layout.nodes[id];
        const isCurrent = state.current === id;
        const isFailed = isCurrent && id === 'failed';
        const accent = isFailed ? COLOR.amber : COLOR.pink;
        const stroke = isCurrent ? accent : state.visited.includes(id) ? COLOR.violet : COLOR.line;
        const radius = node.h / 2;
        return (
          <g key={id}>
            {isCurrent && (
              <rect
                x={node.x - 4}
                y={node.y - 4}
                width={node.w + 8}
                height={node.h + 8}
                rx={radius + 4}
                fill={accent}
                fillOpacity="0.16"
                className={id === 'pending_approval' ? 'nf-halo' : undefined}
              />
            )}
            <rect
              x={node.x}
              y={node.y}
              width={node.w}
              height={node.h}
              rx={radius}
              fill={isCurrent ? accent : COLOR.raised}
              fillOpacity={isCurrent ? 0.14 : 1}
              stroke={stroke}
              strokeWidth="1.5"
              strokeDasharray={id === 'pending_approval' ? '5 4' : undefined}
              style={{ transition: 'fill 0.25s, stroke 0.25s' }}
            />
            {FINAL_STATES.includes(id) && (
              <rect
                x={node.x + 3.5}
                y={node.y + 3.5}
                width={node.w - 7}
                height={node.h - 7}
                rx={radius - 3.5}
                fill="none"
                stroke={stroke}
                strokeWidth="1.5"
                style={{ transition: 'stroke 0.25s' }}
              />
            )}
            <text
              x={node.name[0]}
              y={node.name[1]}
              textAnchor="middle"
              dominantBaseline="central"
              fill={isCurrent || state.visited.includes(id) ? COLOR.text : COLOR.soft}
              fontSize="12.5"
              className="font-mono"
            >
              {id}
            </text>
            <text
              x={node.caption.at[0]}
              y={node.caption.at[1]}
              textAnchor={node.caption.anchor}
              fill={COLOR.muted}
              fontSize={layout.id === 'wide' ? 12 : 10}
            >
              {node.caption.text}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/* ---------- Editor pane ---------- */

type Token = [text: string, kind?: 'string' | 'decorator' | 'comment'];

interface CodeLine {
  indent: number;
  tokens: Token[];
  /** Lit while one of these edges has been taken in the current run. */
  edges?: EdgeId[];
}

const CODE: CodeLine[] = [
  { indent: 0, tokens: [['@Workflow', 'decorator'], ['({']] },
  { indent: 2, tokens: [['name: '], ["'OrderWorkflow'", 'string'], [',']] },
  { indent: 2, tokens: [['states: {']] },
  { indent: 4, tokens: [['idles: ['], ["'pending_approval'", 'string'], ['],']] },
  { indent: 4, tokens: [['finals: ['], ["'shipped'", 'string'], [', '], ["'rejected'", 'string'], ['],']] },
  { indent: 4, tokens: [['failed: '], ["'failed'", 'string'], [',']] },
  { indent: 2, tokens: [['},']] },
  { indent: 2, tokens: [['transitions: [']] },
  {
    indent: 4,
    edges: ['approve'],
    tokens: [['{ event: '], ["'order.created'", 'string'], [', from: ['], ["'pending_approval'", 'string'], ['],']],
  },
  { indent: 6, edges: ['approve'], tokens: [['to: '], ["'approved'", 'string'], [', conditions: [approved] },']] },
  {
    indent: 4,
    edges: ['reject'],
    tokens: [['{ event: '], ["'order.created'", 'string'], [', from: ['], ["'pending_approval'", 'string'], ['],']],
  },
  { indent: 6, edges: ['reject'], tokens: [['to: '], ["'rejected'", 'string'], [', conditions: [rejected] },']] },
  {
    indent: 4,
    edges: ['ship', 'fail'],
    tokens: [
      ['{ event: '],
      ["'order.ship'", 'string'],
      [', from: ['],
      ["'approved'", 'string'],
      ['], to: '],
      ["'shipped'", 'string'],
      [' },'],
    ],
  },
  { indent: 2, tokens: [['],']] },
  { indent: 2, tokens: [['entityService: '], ["'entity.order'", 'string'], [',']] },
  { indent: 0, tokens: [['})']] },
  { indent: 0, tokens: [['export class OrderWorkflow {']] },
  { indent: 2, tokens: [['@OnEvent', 'decorator'], ['('], ["'order.created'", 'string'], [')']] },
  { indent: 2, tokens: [['async onCreated() { '], ['/* record the review */', 'comment'], [' }']] },
  { indent: 0, tokens: [] },
  { indent: 2, tokens: [['@OnEvent', 'decorator'], ['('], ["'order.ship'", 'string'], [')']] },
  { indent: 2, tokens: [['async onShip() { '], ['/* book the shipment */', 'comment'], [' }']] },
  { indent: 0, tokens: [['}']] },
];

const TOKEN_CLASS = {
  string: 'text-nf-pink-soft',
  decorator: 'text-nf-violet-soft',
  comment: 'text-nf-comment',
};

function Editor({ traversed }: { traversed: EdgeId[] }) {
  return (
    <div className="min-w-0 flex-1 overflow-x-auto border-nf-border py-5 font-mono text-xs leading-5 text-nf-soft max-lg:border-t lg:border-r">
      <div className="w-max min-w-full">
        {CODE.map((line, index) => {
          const lit = line.edges?.some((edge) => traversed.includes(edge)) ?? false;
          return (
            <div
              key={index}
              className={cx('min-h-5 whitespace-pre px-5 transition-colors duration-300', lit && 'bg-nf-pink/12')}
              style={{ paddingLeft: `calc(1.25rem + ${line.indent}ch)` }}
            >
              {line.tokens.map(([text, kind], tokenIndex) => (
                <span key={tokenIndex} className={kind && TOKEN_CLASS[kind]}>
                  {text}
                </span>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- Run trace ---------- */

const TONE_CLASS: Record<Tone, { dot: string; badge: string }> = {
  violet: { dot: 'bg-nf-violet-soft', badge: 'border-nf-violet-soft text-nf-violet-soft' },
  pink: { dot: 'bg-nf-pink', badge: 'border-nf-pink text-nf-pink' },
  amber: { dot: 'bg-nf-amber', badge: 'border-nf-amber text-nf-amber' },
  muted: { dot: 'bg-nf-muted', badge: 'border-nf-muted text-nf-muted' },
};

function Trace({ rows }: { rows: TraceRow[] }) {
  return (
    <div className="mt-4 overflow-hidden rounded-[10px] border border-nf-border bg-nf-sunken">
      <div className="flex items-center justify-between gap-3 px-4 py-2.5 text-[12.5px] text-nf-muted">
        <span>Run trace</span>
        <span className="font-mono">result.status</span>
      </div>
      <ol className="min-h-[156px] text-[12.5px]">
        {rows.length === 0 && (
          <li className="border-t border-nf-hairline px-4 py-2.5 text-[13px] text-nf-dim">Waiting for the first event.</li>
        )}
        {rows.map((row) => (
          <li
            key={row.id}
            className="flex min-h-[39px] flex-wrap items-center gap-x-3 gap-y-0.5 border-t border-nf-hairline px-4 py-1.5"
          >
            <span aria-hidden="true" className={cx('size-2 shrink-0 rounded-full', TONE_CLASS[row.tone].dot)} />
            <span className="font-mono text-nf-text">{row.event}</span>
            <span className="min-w-0 flex-1 basis-40 text-nf-muted">{row.detail}</span>
            <span
              className={cx(
                'shrink-0 rounded-full border px-2.5 py-0.5 font-mono text-[11.5px]',
                TONE_CLASS[row.tone].badge,
              )}
            >
              {row.status}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/* ---------- The window ---------- */

const GHOST_BUTTON =
  'min-h-11 rounded-lg border border-nf-border-strong px-3.5 text-[13px] text-nf-muted transition-colors hover:border-nf-line hover:text-nf-text';

export function WorkflowDemo() {
  const [state, dispatch] = useReducer(reducer, INITIAL);
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref);
  const reducedMotion = useReducedMotion();

  // Autoplay, only while the demo is on screen.
  useEffect(() => {
    if (!state.playing || !inView) return;
    const timer = setInterval(() => dispatch({ type: 'tick' }), TICK_MS);
    return () => clearInterval(timer);
  }, [state.playing, inView]);

  // The entity lands in its new state once the edge has finished drawing.
  useEffect(() => {
    if (!state.moving) return;
    const timer = setTimeout(() => dispatch({ type: 'arrive' }), MOVE_MS);
    return () => clearTimeout(timer);
  }, [state.moving]);

  // `approved` is neither idle nor final, so the engine fires `order.ship` itself.
  useEffect(() => {
    if (state.current !== 'approved' || state.moving) return;
    const timer = setTimeout(() => dispatch({ type: 'ship' }), CONTINUE_MS);
    return () => clearTimeout(timer);
  }, [state.current, state.moving]);

  useEffect(() => {
    if (reducedMotion) dispatch({ type: 'pause' });
  }, [reducedMotion]);

  return (
    <div
      ref={ref}
      className="mx-auto mt-16 max-w-[1240px] overflow-hidden rounded-[14px] border border-nf-border bg-nf-surface text-left shadow-[0_50px_120px_-50px_rgba(139,92,246,0.45)] md:mt-[72px]"
    >
      <div
        aria-hidden="true"
        className="h-0.5 bg-[linear-gradient(90deg,transparent,var(--color-nf-violet)_30%,var(--color-nf-pink)_70%,transparent)]"
      />
      <div className="flex min-h-[52px] flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-nf-border bg-nf-sunken py-1 pl-5 pr-3">
        <div className="flex items-center gap-2.5 font-mono text-[12.5px] text-nf-text">
          <span aria-hidden="true" className="size-2 rounded-full bg-nf-violet" />
          order.workflow.ts
        </div>
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
          <span className="font-mono text-[12.5px] text-nf-muted">
            order ord_1042 is <span className="text-nf-text">{state.current}</span>
          </span>
          <button
            type="button"
            aria-pressed={state.playing}
            onClick={() => dispatch({ type: 'togglePlaying' })}
            className={GHOST_BUTTON}
          >
            {state.playing ? 'Pause demo' : 'Play demo'}
          </button>
        </div>
      </div>

      {/* On small screens the live graph comes first and the code follows. */}
      <div className="flex flex-col-reverse lg:flex-row">
        <Editor traversed={state.traversed} />

        <div className="min-w-0 p-4 sm:p-6 lg:w-[748px] lg:shrink-0">
          <Graph layout={WIDE} state={state} className="mx-auto hidden w-full md:block" />
          <Graph layout={TALL} state={state} className="mx-auto w-full md:hidden" />

          <Trace rows={state.trace} />

          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            <span className="mr-1 text-[13px] text-nf-muted max-sm:w-full">Decide as the reviewer</span>
            <button
              type="button"
              onClick={() => dispatch({ type: 'decide', decision: 'approve' })}
              className="min-h-11 rounded-lg bg-nf-text px-[18px] text-sm font-semibold text-nf-bg transition-colors hover:bg-white"
            >
              Approve
            </button>
            <button
              type="button"
              onClick={() => dispatch({ type: 'decide', decision: 'reject' })}
              className="min-h-11 rounded-lg border border-nf-border-strong px-[18px] text-sm font-medium text-nf-text transition-colors hover:border-nf-line"
            >
              Reject
            </button>
            <span aria-hidden="true" className="flex-1 max-sm:hidden" />
            <button
              type="button"
              aria-pressed={state.handlerThrows}
              onClick={() => dispatch({ type: 'toggleThrows' })}
              className={cx(
                GHOST_BUTTON,
                state.handlerThrows && 'border-nf-amber bg-nf-amber text-nf-bg hover:border-nf-amber hover:text-nf-bg',
              )}
            >
              order.ship throws: {state.handlerThrows ? 'on' : 'off'}
            </button>
            <button type="button" onClick={() => dispatch({ type: 'restart' })} className={GHOST_BUTTON}>
              Restart
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
