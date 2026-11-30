import { CheckIcon, MinusIcon, Section } from './shared';

const GOOD_FIT = [
  'Entities with an explicit lifecycle of states',
  'Steps that wait on people or other systems',
  'Events that can arrive more than once',
  'A runtime you may need to change later',
];

const POOR_FIT = [
  'Plain CRUD with no state progression',
  'Parallel or nested states',
  "Projects that don't use NestJS",
  'Workflows that cross languages',
];

export function Fit() {
  return (
    <Section>
      <div className="flex flex-col gap-x-[72px] gap-y-10 lg:flex-row lg:items-start">
        <div className="lg:w-[420px] lg:shrink-0">
          <h2 className="text-balance text-3xl font-semibold leading-[1.1] tracking-[-0.03em] md:text-[44px]">
            Know when to skip it.
          </h2>
          <p className="mt-5 text-pretty text-lg leading-relaxed text-nf-muted">
            NestflowJS runs sequential state machines inside a NestJS app. If your problem has a different shape,
            another tool will serve you better.
          </p>
        </div>

        <div className="grid min-w-0 flex-1 gap-6 sm:grid-cols-2">
          <div className="rounded-[14px] border border-nf-border bg-nf-surface p-7">
            <h3 className="mb-4 font-semibold">A good fit</h3>
            <ul className="flex flex-col gap-3 text-[15px] text-nf-soft">
              {GOOD_FIT.map((item) => (
                <li key={item} className="flex items-start gap-3">
                  <CheckIcon className="mt-0.5 size-[18px] shrink-0 text-nf-violet" strokeWidth="2.2" />
                  {item}
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-[14px] border border-nf-border bg-nf-surface p-7">
            <h3 className="mb-4 font-semibold">Use something else for</h3>
            <ul className="flex flex-col gap-3 text-[15px] text-nf-muted">
              {POOR_FIT.map((item) => (
                <li key={item} className="flex items-start gap-3">
                  <MinusIcon className="mt-0.5 size-[18px] shrink-0 text-nf-dim" strokeWidth="2.2" />
                  {item}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </Section>
  );
}
