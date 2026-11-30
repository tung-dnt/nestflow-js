'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useInView, useReducedMotion } from './hooks';
import { cx, Section, SectionHeading } from './shared';

type LineKind = 'plain' | 'import' | 'adapter';

interface Runtime {
  id: string;
  label: string;
  /** The export from `nestflow-js/adapter` that runs the workflow here. */
  adapter: string;
  file: string;
  source: string;
  store: string;
  drives: string;
  survives: string;
  pickWhen: string;
  code: [kind: LineKind, text: string][];
}

/* Snippets are trimmed from the adapter pages under docs/content/docs/plugins. */
const RUNTIMES: Runtime[] = [
  {
    id: 'node',
    label: 'Node process',
    adapter: 'runInProcess',
    file: 'submit-order.ts',
    source: 'A call inside your service',
    store: 'InMemoryWorkflowEntity',
    drives: 'The same process follows automatic transitions. The caller resumes a paused workflow.',
    survives: 'Nothing. The in-memory store is private to one process.',
    pickWhen: 'A local tool, a test service, or work you can afford to lose.',
    code: [
      ['import', "import { runInProcess } from 'nestflow-js/adapter';"],
      ['plain', ''],
      ['plain', 'const result = await firstValueFrom('],
      ['adapter', '  runInProcess(orchestrator, {'],
      ['plain', "    event: 'order.created',"],
      ['plain', '    urn: order.id,'],
      ['plain', "    eventId: 'submit-command-456',"],
      ['plain', '    attempt: 0,'],
      ['adapter', '  }),'],
      ['plain', ');'],
    ],
  },
  {
    id: 'rabbitmq',
    label: 'RabbitMQ',
    adapter: 'createRabbitMQAdapter',
    file: 'worker.ts',
    source: 'A RabbitMQ queue',
    store: 'A shared database',
    drives: 'A worker consumes one event and publishes the next one.',
    survives: 'Entity state and receipts in the database. Unacknowledged messages are redelivered.',
    pickWhen: 'Several replicas share the work, or a new worker must finish what a stopped one left.',
    code: [
      ['import', 'import { createRabbitMQAdapter, processWorkflowMessage }'],
      ['import', "  from 'nestflow-js/adapter';"],
      ['plain', ''],
      ['adapter', 'const { publish, consumeOne } = createRabbitMQAdapter({'],
      ['plain', '  channel,'],
      ['plain', '  queue,'],
      ['plain', '  consume: (raw) =>'],
      ['plain', '    firstValueFrom(processWorkflowMessage(orchestrator, raw)),'],
      ['plain', '  publishDelayed,'],
      ['adapter', '});'],
    ],
  },
  {
    id: 'lambda',
    label: 'AWS Durable Lambda',
    adapter: 'createDurableLambdaHandler',
    file: 'handler.ts',
    source: 'A Lambda invocation, then callbacks',
    store: 'Your entity service',
    drives: 'AWS checkpoints each attempt and waits for callbacks.',
    survives: 'Execution history, owned by AWS. Your entity service keeps claims and receipts.',
    pickWhen: 'You want managed checkpoints, durable retry delays and callback waits.',
    code: [
      ['import', "import { createDurableLambdaHandler } from 'nestflow-js/adapter';"],
      ['import', "import { withDurableExecution } from '@aws/durable-execution-sdk-js';"],
      ['plain', ''],
      ['plain', 'const app = await NestFactory.createApplicationContext(AppModule);'],
      ['plain', ''],
      ['adapter', 'export const handler ='],
      ['adapter', '  createDurableLambdaHandler(app, withDurableExecution);'],
    ],
  },
  {
    id: 'azure',
    label: 'Azure Service Bus',
    adapter: 'createAzureServiceBusAdapter',
    file: 'function.ts',
    source: 'A Service Bus queue trigger',
    store: 'A shared database',
    drives: 'A queue-triggered Function processes one event and publishes the next one.',
    survives: 'Database state. The adapter does not rely on Durable Functions history.',
    pickWhen: 'A Function should handle one queue message and exit.',
    code: [
      ['import', 'import { createAzureServiceBusAdapter, processWorkflowMessage }'],
      ['import', "  from 'nestflow-js/adapter';"],
      ['plain', ''],
      ['adapter', 'const { publish, trigger } = createAzureServiceBusAdapter({'],
      ['plain', '  sender,'],
      ['plain', "  connection: 'ServiceBusConnection',"],
      ['plain', "  queueName: 'workflow',"],
      ['plain', '  consume, publishDelayed, deadLetter,'],
      ['adapter', '});'],
      ['plain', ''],
      ['plain', "app.serviceBusQueue('consumeWorkflow', trigger);"],
    ],
  },
  {
    id: 'gcp',
    label: 'Google Cloud Pub/Sub',
    adapter: 'createGcpPubSubAdapter',
    file: 'server.ts',
    source: 'A Pub/Sub push subscription',
    store: 'Your database',
    drives: 'Pub/Sub pushes an event to a private Cloud Run service, which publishes the next one.',
    survives: 'Pub/Sub redelivers any non-success response. What redelivery cannot fix goes to your deadLetter hook.',
    pickWhen: 'You run on Cloud Run and want push delivery.',
    code: [
      ['import', 'import { createGcpPubSubAdapter, processWorkflowMessage }'],
      ['import', "  from 'nestflow-js/adapter';"],
      ['plain', ''],
      ['adapter', 'const { publish, consumePush } = createGcpPubSubAdapter({'],
      ['plain', '  topic,'],
      ['plain', "  subscription: 'projects/my-project/subscriptions/workflow-push',"],
      ['plain', '  consume, publishDelayed, deadLetter,'],
      ['adapter', '});'],
    ],
  },
  {
    id: 'custom',
    label: 'Your own adapter',
    adapter: 'BaseWorkflowAdapter',
    file: 'my.adapter.ts',
    source: 'Whatever delivers your events',
    store: 'Your store',
    drives: 'You do. Implement executeTransit and four result hooks. runWorkflowLoop drives the loop.',
    survives: 'Whatever your transport and your store keep.',
    pickWhen: 'Your infrastructure is not on this list.',
    code: [
      ['import', "import { BaseWorkflowAdapter } from 'nestflow-js/adapter';"],
      ['plain', ''],
      ['adapter', 'class MyAdapter extends BaseWorkflowAdapter<MyContext, MyResult> {'],
      ['plain', '  run(event, ctx) { return this.runWorkflowLoop(event, ctx); }'],
      ['plain', ''],
      ['plain', '  protected executeTransit(event) { … }'],
      ['plain', '  protected onContinued(result) { … }'],
      ['plain', '  protected onIdle(result) { … }'],
      ['plain', '  protected onFinal(result) { … }'],
      ['plain', '  protected onNoTransition(result) { … }'],
      ['adapter', '}'],
    ],
  },
];

const LINE_CLASS: Record<LineKind, string> = {
  plain: 'text-nf-soft',
  import: 'text-nf-comment',
  adapter: 'text-nf-pink-soft',
};

const ROTATE_MS = 5000;

function Connector() {
  return <div aria-hidden="true" className="nf-flow mx-auto h-7 w-0.5" />;
}

export function Adapters() {
  const [active, setActive] = useState(0);
  const [rotating, setRotating] = useState(true);
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref);
  const reducedMotion = useReducedMotion();
  const runtime = RUNTIMES[active];

  // Cycle through the runtimes until the visitor picks one.
  useEffect(() => {
    if (!rotating || !inView || reducedMotion) return;
    const timer = setInterval(() => setActive((index) => (index + 1) % RUNTIMES.length), ROTATE_MS);
    return () => clearInterval(timer);
  }, [rotating, inView, reducedMotion]);

  return (
    <Section>
      <SectionHeading title="One workflow class. Five places to run it.">
        The engine returns a result and stops there. An adapter decides what that result means on your
        infrastructure, so the workflow never learns where it lives.
      </SectionHeading>

      <div role="tablist" aria-label="Runtime" className="mt-10 flex flex-wrap justify-center gap-2">
        {RUNTIMES.map((item, index) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`runtime-tab-${item.id}`}
            aria-selected={index === active}
            aria-controls="runtime-panel"
            onClick={() => {
              setActive(index);
              setRotating(false);
            }}
            className={cx(
              'min-h-11 cursor-pointer rounded-full border px-[18px] text-sm font-medium transition-colors',
              index === active
                ? 'border-nf-text bg-nf-text text-nf-bg'
                : 'border-nf-border-strong text-nf-muted hover:border-nf-line hover:text-nf-text',
            )}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div
        ref={ref}
        role="tabpanel"
        id="runtime-panel"
        aria-labelledby={`runtime-tab-${runtime.id}`}
        className="mt-6 overflow-hidden rounded-[14px] border border-nf-border bg-nf-surface"
      >
        <div className="flex flex-col lg:flex-row">
          <div className="min-w-0 px-5 py-8 sm:px-8 sm:py-9 lg:flex-1">
            <div className="mx-auto flex max-w-[500px] flex-col">
              <div className="flex min-h-[76px] items-center justify-between gap-4 rounded-[10px] border border-dashed border-nf-line px-[18px] py-3">
                <div>
                  <div className="text-[12.5px] text-nf-muted">Events arrive from</div>
                  <div className="font-medium">{runtime.source}</div>
                </div>
                <span className="shrink-0 text-xs text-nf-dim">changes</span>
              </div>
              <Connector />
              <div
                key={runtime.id}
                className="nf-swap flex min-h-[84px] items-center justify-between gap-4 rounded-t-[10px] border border-nf-pink/60 bg-nf-pink/10 px-[18px] py-3.5"
              >
                <div className="min-w-0">
                  <div className="text-[12.5px] text-nf-pink-soft">Adapter</div>
                  <div className="break-all font-mono text-sm font-medium sm:text-[15px]">{runtime.adapter}</div>
                </div>
                <span className="shrink-0 text-xs text-nf-pink-soft">you swap this</span>
              </div>
              <div className="flex min-h-[84px] items-center justify-between gap-4 rounded-b-[10px] border border-t-0 border-nf-violet/55 bg-nf-violet/10 px-[18px] py-3.5">
                <div className="min-w-0">
                  <div className="text-[12.5px] text-nf-violet-soft">Engine</div>
                  <div className="font-mono text-sm font-medium sm:text-[15px]">
                    <span className="whitespace-nowrap">OrchestratorService</span> +{' '}
                    <span className="whitespace-nowrap">OrderWorkflow</span>
                  </div>
                </div>
                <span className="shrink-0 text-xs text-nf-violet-soft">never changes</span>
              </div>
              <Connector />
              <div className="flex min-h-[76px] items-center justify-between gap-4 rounded-[10px] border border-dashed border-nf-line px-[18px] py-3">
                <div>
                  <div className="text-[12.5px] text-nf-muted">State lives in</div>
                  <div className="font-medium">{runtime.store}</div>
                </div>
                <span className="shrink-0 text-xs text-nf-dim">yours</span>
              </div>
            </div>
          </div>

          <div className="min-w-0 border-nf-border bg-nf-sunken max-lg:border-t lg:flex-1 lg:border-l">
            <div className="flex min-h-11 flex-wrap items-center gap-x-5 gap-y-1 border-b border-nf-border px-5 py-2 font-mono text-[12.5px]">
              <span className="inline-flex items-center gap-2 text-nf-text">
                <span aria-hidden="true" className="size-2 rounded-full bg-nf-pink" />
                {runtime.file}
              </span>
              <span className="inline-flex items-center gap-2 text-nf-dim">
                <span aria-hidden="true" className="size-2 rounded-full bg-nf-violet" />
                order.workflow.ts, unchanged
              </span>
            </div>
            <div className="min-h-[271px] overflow-x-auto p-5 font-mono text-[12.5px] leading-[21px]">
              <div className="w-max min-w-full">
                {runtime.code.map(([kind, text], index) => (
                  <div key={index} className={cx('min-h-[21px] whitespace-pre', LINE_CLASS[kind])}>
                    {text}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        <dl className="grid border-t border-nf-border sm:grid-cols-3">
          {[
            ['Who drives the next transition', runtime.drives],
            ['What survives a restart', runtime.survives],
            ['Pick it when', runtime.pickWhen],
          ].map(([term, description]) => (
            <div key={term} className="px-5 py-6 sm:min-h-[148px] sm:px-7">
              <dt className="mb-1.5 text-[13px] text-nf-muted">{term}</dt>
              <dd className="text-[15px] leading-normal">{description}</dd>
            </div>
          ))}
        </dl>
      </div>

      <p className="mt-5 text-center text-[15px]">
        <Link
          href="/docs/deployment-architecture"
          className="inline-block py-3 text-nf-pink-soft underline underline-offset-4 hover:text-nf-text"
        >
          Choose a deployment architecture
        </Link>
      </p>
    </Section>
  );
}
