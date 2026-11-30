'use client';

import Link from 'next/link';
import { useCallback, useState } from 'react';
import { ArrowRightIcon, CheckIcon, CopyIcon } from './shared';
import { WorkflowDemo } from './workflow-demo';

const INSTALL_COMMAND = 'pnpm add nestflow-js';

const RUNTIMES = [
  'Node.js process',
  'RabbitMQ',
  'AWS Durable Lambda',
  'Azure Service Bus',
  'Google Cloud Pub/Sub',
  'Your own adapter',
];

export function Hero() {
  const [copied, setCopied] = useState(false);

  const handleCopy = useCallback(() => {
    navigator.clipboard?.writeText(INSTALL_COMMAND).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, []);

  return (
    <div className="bg-[radial-gradient(60%_520px_at_50%_0%,rgba(139,92,246,0.22),rgba(224,35,78,0.08)_55%,transparent)]">
      <div className="mx-auto w-full max-w-[1344px] px-5 sm:px-8 lg:px-12">
        <div className="mx-auto max-w-[880px] pt-16 text-center md:pt-[88px]">
          <Link
            href="/docs/deployment-architecture"
            className="inline-flex min-h-9 items-center gap-2.5 rounded-full border border-nf-border bg-nf-surface px-3.5 text-[13px] text-nf-muted no-underline transition-colors hover:border-nf-line hover:text-nf-text"
          >
            <span aria-hidden="true" className="size-2 rounded-full bg-nf-pink" />
            Five runtime adapters
            <ArrowRightIcon className="size-3.5" />
          </Link>

          <h1 className="mt-6 text-balance text-[40px] font-semibold leading-[1.04] tracking-[-0.035em] sm:text-6xl lg:text-7xl">
            Write the workflow once. <br className="max-sm:hidden" />
            Swap the runtime.
          </h1>

          <p className="mx-auto mt-6 max-w-[640px] text-pretty text-lg leading-relaxed text-nf-muted md:text-[19px]">
            NestflowJS is a state machine library for NestJS. Declare states and transitions in one class, then run it
            in a Node process, behind a message broker or on a durable Lambda. Only the adapter changes.
          </p>

          <div className="mt-9 flex flex-wrap justify-center gap-3">
            <Link
              href="/docs/quick-start"
              className="inline-flex h-12 items-center gap-2 rounded-[10px] bg-nf-rose px-[22px] text-[15px] font-semibold text-white no-underline transition-colors hover:bg-nf-rose-hover"
            >
              Get started
              <ArrowRightIcon className="size-4" />
            </Link>
            <button
              type="button"
              onClick={handleCopy}
              aria-label="Copy the install command"
              className="inline-flex h-12 cursor-pointer items-center gap-3 rounded-[10px] border border-nf-border bg-nf-surface pl-[18px] pr-4 font-mono text-sm text-nf-text transition-colors hover:border-nf-line"
            >
              <span className="select-none text-nf-dim">$</span>
              {INSTALL_COMMAND}
              {copied ? (
                <CheckIcon className="size-4 text-nf-pink" />
              ) : (
                <CopyIcon className="size-4 text-nf-muted" />
              )}
            </button>
          </div>
        </div>

        <WorkflowDemo />

        <div className="pt-14 text-center">
          <p className="text-[13px] text-nf-dim">The same class runs in</p>
          <ul className="mt-4 flex flex-wrap justify-center gap-x-11 gap-y-2.5 font-medium text-[#c9c6dd]">
            {RUNTIMES.map((runtime) => (
              <li key={runtime}>{runtime}</li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
