'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useInView, useReducedMotion } from './hooks';
import { cx, Section } from './shared';

/* The five steps of the sequence diagram in docs/content/docs/introduction.mdx. */
const STEPS = [
  {
    name: 'Claim',
    code: 'claimTransition(urn, eventId)',
    text: 'The entity service hands out one claim. A second worker gets EntityBusyException.',
  },
  {
    name: 'Validate',
    code: '@Payload(schema)',
    text: 'The payload is checked against your schema before any handler runs.',
  },
  {
    name: 'Match',
    code: 'event + from + conditions',
    text: 'The router picks the transition whose event, source state and guards all fit.',
  },
  {
    name: 'Handle',
    code: "@OnEvent('order.ship')",
    text: 'Your handler runs once and returns its output.',
  },
  {
    name: 'Commit',
    code: 'claim.commit(state, completion, history)',
    text: 'The new state and the event receipt are written atomically.',
  },
];

const RESULTS = [
  {
    status: 'continued',
    hook: 'onContinued',
    text: 'One automatic transition follows. You get the next event back.',
  },
  {
    status: 'idle',
    hook: 'onIdle',
    text: 'The entity waits for an outside event, such as a payment or an approval.',
  },
  {
    status: 'final',
    hook: 'onFinal',
    text: 'The workflow reached a final state. Nothing follows.',
  },
  {
    status: 'no_transition',
    hook: 'onNoTransition',
    text: 'No transition fits the event in this state. The entity stays put.',
  },
];

const STEP_MS = 1700;

export function TransitionSteps() {
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLOListElement>(null);
  const inView = useInView(ref);
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    if (!inView || reducedMotion) return;
    const timer = setInterval(() => setActive((index) => (index + 1) % STEPS.length), STEP_MS);
    return () => clearInterval(timer);
  }, [inView, reducedMotion]);

  return (
    <Section>
      <div className="flex flex-col gap-x-[72px] gap-y-10 lg:flex-row lg:items-start">
        <div className="lg:w-[420px] lg:shrink-0">
          <h2 className="text-balance text-3xl font-semibold leading-[1.1] tracking-[-0.03em] md:text-[44px]">
            Inside one transition.
          </h2>
          <p className="mt-5 text-pretty text-lg leading-relaxed text-nf-muted">
            Every event goes through the same five steps. The claim keeps two workers off one entity, and the commit
            writes the new state and the receipt together.
          </p>
          <p className="mt-4 text-pretty text-lg leading-relaxed text-nf-muted">
            If the same event arrives again, the stored receipt answers and the handler stays untouched.
          </p>
          <Link
            href="/docs/concepts/entity-service"
            className="mt-3 inline-block py-3 text-[15px] text-nf-pink-soft underline underline-offset-4 hover:text-nf-text"
          >
            How claims and receipts work
          </Link>
        </div>

        <ol ref={ref} className="min-w-0 flex-1 overflow-hidden rounded-[14px] border border-nf-border bg-nf-surface">
          {STEPS.map((step, index) => (
            <li
              key={step.name}
              className={cx(
                'flex items-start gap-4 px-5 py-[18px] transition-colors duration-300 sm:px-[22px]',
                index > 0 && 'border-t border-nf-border',
                index === active && 'bg-nf-pink/8',
              )}
            >
              <span
                aria-hidden="true"
                className={cx(
                  'flex size-7 shrink-0 items-center justify-center rounded-full border-[1.5px] font-mono text-xs transition-colors duration-300',
                  index === active ? 'border-nf-pink text-nf-pink' : 'border-nf-line text-nf-line',
                )}
              >
                {index + 1}
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                  <span className="font-semibold">{step.name}</span>
                  <code className="font-mono text-[12.5px] text-nf-muted [overflow-wrap:anywhere]">{step.code}</code>
                </div>
                <p className="mt-0.5 text-[15px] text-nf-muted">{step.text}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>

      <p className="mt-14 text-nf-muted">It ends with one of four results. Each one maps to a single adapter hook.</p>
      <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {RESULTS.map((result) => (
          <li key={result.status} className="flex flex-col rounded-xl border border-nf-border bg-nf-surface p-[22px]">
            <code className="font-mono text-[15px] font-medium text-nf-violet-soft">{result.status}</code>
            <p className="mt-2 flex-1 text-[15px] text-[#c9c6dd]">{result.text}</p>
            <code className="mt-3 font-mono text-[12.5px] text-nf-dim">{result.hook}</code>
          </li>
        ))}
      </ul>
    </Section>
  );
}
