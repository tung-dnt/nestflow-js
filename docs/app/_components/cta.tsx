import Link from 'next/link';
import { ArrowRightIcon, GITHUB_URL, GitHubIcon } from './shared';

const FACTS = ['MIT', 'Node.js 26+', 'NestJS 12', '4 peer dependencies'];

export function Cta() {
  return (
    <section className="mt-24 border-t border-nf-hairline bg-[radial-gradient(50%_360px_at_50%_100%,rgba(224,35,78,0.14),rgba(139,92,246,0.1)_50%,transparent)] md:mt-32">
      <div className="mx-auto max-w-[760px] px-5 py-24 text-center sm:px-8 md:py-[120px]">
        <h2 className="text-balance text-[32px] font-semibold leading-[1.06] tracking-[-0.035em] md:text-[52px]">
          Run your first workflow in one process.
        </h2>
        <p className="mt-5 text-lg leading-relaxed text-nf-muted">
          The quick start needs no database and no cloud account.
        </p>
        <div className="mt-9 flex flex-wrap justify-center gap-3">
          <Link
            href="/docs/quick-start"
            className="inline-flex h-12 items-center gap-2 rounded-[10px] bg-nf-rose px-[22px] text-[15px] font-semibold text-white no-underline transition-colors hover:bg-nf-rose-hover"
          >
            Get started
            <ArrowRightIcon className="size-4" />
          </Link>
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-12 items-center gap-2.5 rounded-[10px] border border-nf-border-strong px-[22px] text-[15px] font-medium text-nf-text no-underline transition-colors hover:border-nf-line"
          >
            <GitHubIcon className="size-[18px]" />
            Star on GitHub
          </a>
        </div>
        <ul className="mt-7 flex flex-wrap justify-center gap-x-5 gap-y-1.5 font-mono text-[12.5px] text-nf-dim">
          {FACTS.map((fact) => (
            <li key={fact}>{fact}</li>
          ))}
        </ul>
      </div>
    </section>
  );
}
