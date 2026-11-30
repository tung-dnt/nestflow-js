import Link from 'next/link';
import type { ReactNode } from 'react';
import { Section, SectionHeading } from './shared';

function Card({
  visual,
  title,
  href,
  linkLabel,
  children,
}: {
  visual: ReactNode;
  title: string;
  href: string;
  linkLabel: string;
  children: ReactNode;
}) {
  return (
    <li className="flex flex-col overflow-hidden rounded-[14px] border border-nf-border bg-nf-surface">
      <div
        aria-hidden="true"
        className="flex h-[172px] items-center justify-center border-b border-nf-border bg-nf-sunken px-5 font-mono text-xs"
      >
        {visual}
      </div>
      <div className="flex flex-1 flex-col p-6">
        <h3 className="text-lg font-semibold">{title}</h3>
        <p className="mt-2 text-[15px] leading-relaxed text-nf-muted">{children}</p>
        <Link
          href={href}
          className="mt-auto inline-block self-start pt-3.5 text-[15px] text-nf-pink-soft underline underline-offset-4 hover:text-nf-text"
        >
          {linkLabel}
        </Link>
      </div>
    </li>
  );
}

function Code({ children }: { children: ReactNode }) {
  return <code className="font-mono text-[13.5px] text-nf-soft">{children}</code>;
}

function Attempt({ number, ok }: { number: number; ok?: boolean }) {
  return (
    <span
      className={
        ok
          ? 'flex size-9 shrink-0 items-center justify-center rounded-full border-[1.5px] border-nf-violet bg-nf-violet/15 text-nf-text'
          : 'flex size-9 shrink-0 items-center justify-center rounded-full border-[1.5px] border-nf-amber text-nf-amber'
      }
    >
      {number}
    </span>
  );
}

function Delay({ label, className }: { label: string; className: string }) {
  return (
    <span className={`flex flex-col items-center gap-1.5 ${className}`}>
      <span className="text-[11px] leading-[14px] text-nf-muted">{label}</span>
      <span className="h-0.5 w-full bg-nf-border-strong" />
      <span className="h-[14px]" />
    </span>
  );
}

const retries = (
  <div className="flex items-center">
    <Attempt number={1} />
    <Delay label="500 ms" className="w-14 sm:w-16" />
    <Attempt number={2} />
    <Delay label="1 s, with jitter" className="w-24 sm:w-28" />
    <Attempt number={3} ok />
  </div>
);

const waiting = (
  <div className="flex items-center gap-3">
    <span className="nf-pulse flex h-9 items-center rounded-full border-[1.5px] border-dashed border-nf-pink bg-nf-pink/12 px-3.5 text-white shadow-[0_0_0_4px_rgb(255_107_138/0.16)]">
      pending_approval
    </span>
    <span className="flex flex-col items-center gap-1">
      <span className="text-[11px] leading-[14px] text-nf-muted">onTimeout</span>
      <svg
        width="56"
        height="12"
        viewBox="0 0 56 12"
        fill="none"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="stroke-nf-line"
      >
        <path d="M1 6h50" strokeDasharray="4 4" />
        <path d="M47 2l5 4-5 4" />
      </svg>
      <span className="h-[14px]" />
    </span>
    <span className="flex h-9 items-center rounded-full border-[1.5px] border-nf-line px-3.5 text-nf-soft">expired</span>
  </div>
);

const receipts = (
  <div className="flex w-full max-w-[320px] flex-col gap-2.5">
    <div className="flex min-h-10 items-center justify-between gap-3 rounded-lg border border-nf-border-strong px-3.5">
      <span className="text-nf-soft">submit-456</span>
      <span className="text-nf-violet-soft">handler ran</span>
    </div>
    <div className="flex min-h-10 items-center justify-between gap-3 rounded-lg border border-dashed border-nf-border-strong px-3.5 text-nf-muted">
      <span>submit-456, again</span>
      <span>stored result</span>
    </div>
  </div>
);

export function Reliability() {
  return (
    <Section>
      <SectionHeading title="Built for the failures you already have.">
        Handlers throw, people take days to answer, and brokers deliver twice.
      </SectionHeading>

      <ul className="mt-12 grid gap-6 md:grid-cols-3">
        <Card
          visual={retries}
          title="Retries with backoff"
          href="/docs/recipes/retry-and-error-handling"
          linkLabel="Retry and error handling"
        >
          Set attempts and backoff per handler with <Code>@WithRetry</Code>. Throw <Code>UnretriableException</Code> to
          skip retries and commit the failed state.
        </Card>
        <Card visual={waiting} title="Human-in-the-loop" href="/docs/recipes/human-in-the-loop" linkLabel="Read the recipe">
          An idle state holds the entity until someone decides. Declare a timeout event so nothing waits forever.
        </Card>
        <Card
          visual={receipts}
          title="Redelivery is safe"
          href="/docs/concepts/events-and-handlers#event-ids"
          linkLabel="Event IDs"
        >
          Every <Code>eventId</Code> leaves a receipt. A redelivered event returns the stored result and never runs the
          handler twice.
        </Card>
      </ul>
    </Section>
  );
}
