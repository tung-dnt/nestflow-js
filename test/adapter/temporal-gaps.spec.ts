/**
 * Coverage for the confirmed gaps in the nestflow-js vs Temporal gap analysis.
 * Tests with bodies assert shipped behaviour.
 * `test.todo` marks gaps with no API yet; write the body alongside the feature.
 */
import { withDurableExecution } from '@aws/durable-execution-sdk-js';
import { LocalDurableTestRunner, WaitingOperationStatus } from '@aws/durable-execution-sdk-js-testing';
import {
  createAzureServiceBusAdapter,
  createGcpPubSubAdapter,
  createRabbitMQAdapter,
  createDurableLambdaHandler,
  InMemoryWorkflowEntity,
  processWorkflowMessage,
  runInProcess,
  type DurableWorkflowEvent,
  type DurableWorkflowResult,
  type RabbitMQChannel,
  type WorkflowConsumer,
} from '@/adapter';
import {
  Entity,
  Execution,
  OnEvent,
  OrchestratorService,
  RetryStrategy,
  WithRetry,
  Workflow,
  WorkflowModule,
  WORKFLOW_HISTORY,
  WORKFLOW_PAYLOAD_CODEC,
  type WorkflowEvent,
  type PayloadCodec,
  type TransitionClaim,
  type TransitionReceipt,
  type TransitResult,
  type WorkflowExecution,
  type WorkflowHistory,
} from '@/core';
import {
  HandlerTimeoutException,
  RedeliveryExhaustedException,
  RetryExhaustedException,
  UnknownWorkflowEventException,
  WorkflowCancelledException,
} from '@/exception';
import type { Provider } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { EventEmitter } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { defer, firstValueFrom, map, of, throwError, type Observable } from 'rxjs';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vite-plus/test';
import { MockDurableContext, mockWithDurableExecution } from '../e2e/fixtures/mock-durable-context';

const subscription = 'projects/test/subscriptions/docs';

type Doc = { id: string | number; state: string; version?: number };
const docs = 'test.gaps.docs';

class DocStore extends InMemoryWorkflowEntity<Doc, 'state'> {
  constructor() {
    super('state');
  }

  create(): Observable<Doc> {
    return of(this.seed({ id: 'doc-1', state: 'draft' }));
  }

  seed(doc: Doc): Doc {
    return this.save(doc);
  }
}

const apps: TestingModule[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

async function boot(workflows: Provider[], store = new DocStore(), providers: Provider[] = []) {
  const app = await Test.createTestingModule({
    imports: [WorkflowModule.register({ entities: [{ provide: docs, useValue: store }], workflows, providers })],
  }).compile();
  apps.push(app);
  await app.init();
  return { app, orchestrator: app.get(OrchestratorService), store };
}

function docEvent(event: string, eventId = `${event}-1`, extra: Partial<WorkflowEvent> = {}): WorkflowEvent {
  return { event, urn: 'doc-1', eventId, attempt: 0, payload: {}, ...extra };
}

type Delivery = { content: Buffer };
type Channel = RabbitMQChannel<Delivery>;

/** A RabbitMQ adapter over one queued message, wired to the real orchestrator unless `consume` is given. */
function rabbit(message: unknown, consume: WorkflowConsumer) {
  const returned = new EventEmitter();
  const delivery = { content: Buffer.from(JSON.stringify(message)) };
  const channel = {
    get: vi.fn<Channel['get']>().mockResolvedValue(delivery),
    ack: vi.fn<Channel['ack']>(),
    reject: vi.fn<Channel['reject']>(),
    on: returned.on.bind(returned),
    sendToQueue: vi.fn<Channel['sendToQueue']>().mockReturnValue(true),
  } satisfies Channel;
  const publishDelayed = vi.fn(async () => {});
  const { consumeOne } = createRabbitMQAdapter({ channel, queue: 'docs', consume, publishDelayed });
  return { channel, delivery, consumeOne, publishDelayed };
}

const consumeWith = (orchestrator: OrchestratorService) => (raw: unknown) =>
  firstValueFrom(processWorkflowMessage(orchestrator, raw));

function push(message: unknown) {
  return { subscription, message: { data: Buffer.from(JSON.stringify(message)).toString('base64') } };
}

@Workflow<Doc, string, string>({
  name: 'ReviewWorkflow',
  entityService: docs,
  states: { finals: ['published', 'synced'], idles: ['review'], failed: 'failed' },
  transitions: [
    { from: ['draft'], to: 'review', event: 'doc.submit' },
    { from: ['draft'], to: 'checked', event: 'doc.check' },
    { from: ['draft'], to: 'synced', event: 'doc.sync' },
    { from: ['review'], to: 'published', event: 'doc.publish' },
    {
      from: ['checked'],
      to: 'published',
      event: 'doc.publish',
      conditions: [(_doc, payload) => (payload as { approved?: boolean } | undefined)?.approved === true],
    },
  ],
})
class ReviewWorkflow {
  calls = 0;
  syncs = 0;

  @OnEvent('doc.submit')
  async submit(@Entity() doc: Doc) {
    this.calls++;
    return { reviewer: 'ann', doc: doc.id, call: this.calls };
  }

  @OnEvent('doc.check')
  async check() {}

  @OnEvent('doc.publish')
  async publish() {
    return { url: '/docs/1' };
  }

  @OnEvent('doc.sync')
  @WithRetry({ maxAttempts: 3, strategy: RetryStrategy.FIXED, initialDelay: 60_000 })
  async sync() {
    this.syncs++;
    throw new Error('search index unavailable');
  }
}

describe('(e) only permanent rejections skip redelivery', () => {
  test('RabbitMQ dead-letters an event no workflow handles', async () => {
    const { orchestrator } = await boot([ReviewWorkflow]);
    const { channel, delivery, consumeOne } = rabbit(docEvent('doc.unknown'), consumeWith(orchestrator));
    await expect(consumeOne()).resolves.toBe(true);
    expect(channel.reject).toHaveBeenCalledExactlyOnceWith(delivery, false);
  });

  test.each([
    ['an unmatched transition', 'doc.publish', true],
    ['a missing entity', 'doc.submit', false],
  ])('RabbitMQ defers %s with backoff and acknowledges the original', async (_, name, created) => {
    const { orchestrator, store } = await boot([ReviewWorkflow]);
    if (created) await firstValueFrom(store.create());
    const message = docEvent(name, 'e-1', { redelivery: 2 });
    const { channel, delivery, consumeOne, publishDelayed } = rabbit(message, consumeWith(orchestrator));
    await expect(consumeOne()).resolves.toBe(true);
    expect(publishDelayed).toHaveBeenCalledExactlyOnceWith({ ...message, redelivery: 3 }, 4000);
    expect(channel.ack).toHaveBeenCalledExactlyOnceWith(delivery);
    expect(channel.reject).not.toHaveBeenCalled();
  });

  test('RabbitMQ dead-letters an event deferred past the redelivery limit', async () => {
    const { orchestrator, store } = await boot([ReviewWorkflow]);
    await firstValueFrom(store.create());
    const message = docEvent('doc.publish', 'e-1', { redelivery: 8 });
    await expect(consumeWith(orchestrator)(message)).rejects.toBeInstanceOf(RedeliveryExhaustedException);
    const { channel, delivery, consumeOne, publishDelayed } = rabbit(message, consumeWith(orchestrator));
    await expect(consumeOne()).resolves.toBe(true);
    expect(channel.reject).toHaveBeenCalledExactlyOnceWith(delivery, false);
    expect(publishDelayed).not.toHaveBeenCalled();
  });

  test('a deferred event succeeds once the entity reaches its state', async () => {
    const { orchestrator, store } = await boot([ReviewWorkflow]);
    await firstValueFrom(store.create());
    const early = await consumeWith(orchestrator)(docEvent('doc.publish'));
    expect(early).toMatchObject({ status: 'retry', nextEvent: { redelivery: 1 }, delayMs: 1000 });
    await firstValueFrom(orchestrator.transit(docEvent('doc.submit')));
    if (early.status !== 'retry') throw new Error('Expected a deferral');
    await expect(consumeWith(orchestrator)(early.nextEvent)).resolves.toMatchObject({ status: 'final' });
  });

  test('GCP Pub/Sub dead-letters an unknown event and answers 204 after deferring an early one', async () => {
    const { orchestrator, store } = await boot([ReviewWorkflow]);
    await firstValueFrom(store.create());
    const publishDelayed = vi.fn(async () => {});
    const deadLetter = vi.fn(async () => {});
    const { consumePush } = createGcpPubSubAdapter({
      topic: { publishMessage: vi.fn() },
      subscription,
      consume: consumeWith(orchestrator),
      publishDelayed,
      deadLetter,
    });
    const unknown = push(docEvent('doc.unknown'));
    await expect(consumePush(unknown)).resolves.toBe(204);
    expect(deadLetter).toHaveBeenCalledExactlyOnceWith(unknown, expect.any(UnknownWorkflowEventException));
    await expect(consumePush(push(docEvent('doc.publish')))).resolves.toBe(204);
    expect(publishDelayed).toHaveBeenCalledExactlyOnceWith({ ...docEvent('doc.publish'), redelivery: 1 }, 1000);
  });

  test('Azure Service Bus hands an unknown event to deadLetter and completes it', async () => {
    const { orchestrator } = await boot([ReviewWorkflow]);
    const deadLetter = vi.fn(async () => {});
    const { trigger } = createAzureServiceBusAdapter({
      sender: { sendMessages: vi.fn() },
      connection: 'ServiceBusConnection',
      queueName: 'docs',
      consume: consumeWith(orchestrator),
      publishDelayed: vi.fn(),
      deadLetter,
    });
    const message = docEvent('doc.unknown');
    await expect(trigger.handler(message)).resolves.toBeUndefined();
    expect(deadLetter).toHaveBeenCalledExactlyOnceWith(message, expect.any(UnknownWorkflowEventException));
  });
});

describe('runInProcess bounds automatic continuation', () => {
  test('stops with an error naming the last event when two states keep continuing', async () => {
    const next = docEvent('doc.loop');
    const transitAttempt = vi.fn(() => of<TransitResult>({ status: 'continued', nextEvent: next }));
    const orchestrator = { transitAttempt } as unknown as OrchestratorService;
    await expect(firstValueFrom(runInProcess(orchestrator, next))).rejects.toThrow(
      /1000 automatic continuations.*doc\.loop/,
    );
    expect(transitAttempt).toHaveBeenCalledTimes(1001);
  });
});

describe('(a) broker retry state survives redelivery', () => {
  test('a redelivered event resumes at its carried attempt instead of attempt 0', async () => {
    const { orchestrator, store } = await boot([ReviewWorkflow]);
    await firstValueFrom(store.create());
    await expect(consumeWith(orchestrator)(docEvent('doc.sync', 's-1', { attempt: 1 }))).resolves.toEqual({
      status: 'retry',
      nextEvent: docEvent('doc.sync', 's-1', { attempt: 2 }),
      delayMs: 60_000,
    });
  });

  test('a crash before the retry handoff repeats that one attempt, not the whole budget', async () => {
    const { app, orchestrator, store } = await boot([ReviewWorkflow]);
    await firstValueFrom(store.create());
    const redelivered = docEvent('doc.sync', 's-1', { attempt: 1 });
    const first = await consumeWith(orchestrator)(redelivered);
    const second = await consumeWith(orchestrator)(redelivered);
    expect(second).toEqual(first);
    expect(first).toMatchObject({ nextEvent: { attempt: 2 } });
    expect(app.get(ReviewWorkflow).syncs).toBe(2);
  });

  test('backoff is a delayed republish, so the broker lock is released at once', async () => {
    const { orchestrator, store } = await boot([ReviewWorkflow]);
    await firstValueFrom(store.create());
    const message = docEvent('doc.sync', 's-1');
    const { channel, delivery, consumeOne, publishDelayed } = rabbit(message, consumeWith(orchestrator));
    // A 60 s in-memory backoff would time this test out.
    await expect(consumeOne()).resolves.toBe(true);
    expect(publishDelayed).toHaveBeenCalledExactlyOnceWith({ ...message, attempt: 1 }, 60_000);
    expect(channel.ack).toHaveBeenCalledExactlyOnceWith(delivery);
  });

  test('the last attempt across deliveries commits the failed state and redelivery dead-letters it', async () => {
    const { orchestrator, store } = await boot([ReviewWorkflow]);
    await firstValueFrom(store.create());
    const last = docEvent('doc.sync', 's-1', { attempt: 2 });
    await expect(consumeWith(orchestrator)(last)).rejects.toMatchObject({
      name: 'RetryExhaustedException',
      cause: expect.objectContaining({ message: expect.stringContaining('search index unavailable') }),
    });
    expect((await firstValueFrom(store.load('doc-1')))?.state).toBe('failed');
    await expect(consumeWith(orchestrator)(last)).rejects.toBeInstanceOf(RetryExhaustedException);
    const { channel, delivery, consumeOne } = rabbit(last, consumeWith(orchestrator));
    await expect(consumeOne()).resolves.toBe(true);
    expect(channel.reject).toHaveBeenCalledExactlyOnceWith(delivery, false);
  });
});

describe('(b) lease renewal and handler timeout', () => {
  /** A store whose claims expire after `leaseMs` unless renewed; an expired claim cannot commit. */
  class LeasedDocStore extends DocStore {
    constructor(private readonly leaseMs: number) {
      super();
    }

    override claimTransition(urn: string | number, eventId: string): Observable<TransitionClaim<Doc, string>> {
      return super.claimTransition(urn, eventId).pipe(
        map((claim) => {
          if (claim.kind !== 'acquired') return claim;
          let expiresAt = Date.now() + this.leaseMs;
          return {
            ...claim,
            commit: (state, completion, history) =>
              defer(() => {
                if (Date.now() >= expiresAt) throw new Error('Lease expired before commit');
                return claim.commit(state, completion, history);
              }),
            renew: () =>
              defer(() => {
                expiresAt = Date.now() + this.leaseMs;
                return of(undefined);
              }),
          };
        }),
      );
    }
  }

  @Workflow<Doc, string, string>({
    name: 'IndexWorkflow',
    entityService: docs,
    states: { finals: ['indexed'], idles: [], failed: 'failed' },
    transitions: [
      { from: ['draft'], to: 'indexed', event: 'doc.index' },
      { from: ['draft'], to: 'indexed', event: 'doc.stall' },
    ],
  })
  class IndexWorkflow {
    heartbeats = true;
    sawAbort?: unknown;

    @OnEvent('doc.index')
    async index(@Execution() execution: WorkflowExecution) {
      for (let chunk = 0; chunk < 4; chunk++) {
        await sleep(20);
        if (this.heartbeats) await execution.heartbeat();
      }
    }

    @OnEvent('doc.stall', { timeout: { seconds: 0.05 } })
    @WithRetry({ maxAttempts: 2, strategy: RetryStrategy.FIXED, initialDelay: 1 })
    async stall(@Execution() { signal }: WorkflowExecution) {
      const { promise, resolve } = Promise.withResolvers<void>();
      signal.addEventListener('abort', () => resolve(), { once: true });
      await promise;
      this.sawAbort = signal.reason;
    }
  }

  test('a handler that heartbeats keeps its lease past the base TTL', async () => {
    const { orchestrator, store } = await boot([IndexWorkflow], new LeasedDocStore(50));
    await firstValueFrom(store.create());
    await expect(firstValueFrom(orchestrator.transit(docEvent('doc.index')))).resolves.toMatchObject({
      status: 'final',
      state: 'indexed',
    });
  });

  test('a handler that outlives its lease without heartbeat cannot commit', async () => {
    const { app, orchestrator, store } = await boot([IndexWorkflow], new LeasedDocStore(50));
    app.get(IndexWorkflow).heartbeats = false;
    await firstValueFrom(store.create());
    await expect(firstValueFrom(orchestrator.transit(docEvent('doc.index')))).rejects.toThrow('Lease expired');
    expect((await firstValueFrom(store.load('doc-1')))?.state).toBe('draft');
  });

  test('@OnEvent({ timeout }) aborts the handler signal, fails the attempt and releases the claim', async () => {
    const { app, orchestrator, store } = await boot([IndexWorkflow]);
    await firstValueFrom(store.create());
    await expect(firstValueFrom(orchestrator.transitAttempt(docEvent('doc.stall')))).resolves.toEqual({
      status: 'retry',
      delayMs: 1,
    });
    expect(app.get(IndexWorkflow).sawAbort).toBeInstanceOf(HandlerTimeoutException);
    await expect(firstValueFrom(store.claimTransition('doc-1', 'probe'))).resolves.toMatchObject({ kind: 'acquired' });
  });

  test('cancellation reaches a running handler through heartbeat and its signal', async () => {
    const { orchestrator, store } = await boot([IndexWorkflow]);
    await firstValueFrom(store.create());
    const running = firstValueFrom(orchestrator.transit(docEvent('doc.index')));
    await sleep(10);
    await firstValueFrom(orchestrator.requestCancellation('doc.index', 'doc-1'));
    await expect(running).rejects.toBeInstanceOf(WorkflowCancelledException);
    expect((await firstValueFrom(store.load('doc-1')))?.state).toBe('draft');
  });

  test('heartbeat without a renewable claim says so instead of silently skipping renewal', async () => {
    class FixedLeaseStore extends DocStore {
      override claimTransition(urn: string | number, eventId: string): Observable<TransitionClaim<Doc, string>> {
        return super
          .claimTransition(urn, eventId)
          .pipe(map((claim) => (claim.kind === 'acquired' ? { ...claim, renew: undefined } : claim)));
      }
    }
    const { orchestrator, store } = await boot([IndexWorkflow], new FixedLeaseStore());
    await firstValueFrom(store.create());
    await expect(firstValueFrom(orchestrator.transit(docEvent('doc.index')))).rejects.toMatchObject({
      cause: expect.objectContaining({ message: expect.stringContaining('renew()') }),
    });
  });

  test('a heartbeat the store cannot answer releases the claim without failing the entity', async () => {
    const unavailable = new Error('Lease store unavailable');
    class UnreachableLeaseStore extends DocStore {
      override claimTransition(urn: string | number, eventId: string): Observable<TransitionClaim<Doc, string>> {
        return super
          .claimTransition(urn, eventId)
          .pipe(
            map((claim) =>
              claim.kind === 'acquired' ? { ...claim, renew: () => throwError(() => unavailable) } : claim,
            ),
          );
      }
    }
    const { orchestrator, store } = await boot([IndexWorkflow], new UnreachableLeaseStore());
    await firstValueFrom(store.create());
    await expect(firstValueFrom(orchestrator.transit(docEvent('doc.index')))).rejects.toBe(unavailable);
    expect((await firstValueFrom(store.load('doc-1')))?.state).toBe('draft');
    await expect(firstValueFrom(store.claimTransition('doc-1', 'probe'))).resolves.toMatchObject({ kind: 'acquired' });
  });
});

describe('(c) idle timeouts drive transitions', () => {
  @Workflow<Doc, string, string>({
    name: 'ApprovalWorkflow',
    entityService: docs,
    states: {
      finals: ['approved', 'expired'],
      idles: [{ state: 'review', timeout: { hours: 48 }, onTimeout: 'doc.expire' }],
      failed: 'failed',
    },
    transitions: [
      { from: ['draft'], to: 'review', event: 'doc.request' },
      { from: ['review'], to: 'approved', event: 'doc.approve' },
      { from: ['review'], to: 'expired', event: 'doc.expire' },
    ],
  })
  class ApprovalWorkflow {
    expiries = 0;

    @OnEvent('doc.request')
    async request() {}

    @OnEvent('doc.approve')
    async approve() {}

    @OnEvent('doc.expire')
    async expire() {
      this.expiries++;
    }
  }

  const wait = 'idle:review:0';

  async function runDurable(onWait: (ctx: MockDurableContext) => void) {
    const { app, store } = await boot([ApprovalWorkflow]);
    await firstValueFrom(store.create());
    const ctx = new MockDurableContext();
    const running = createDurableLambdaHandler(app, mockWithDurableExecution)(
      { urn: 'doc-1', eventId: 'start-1', initialEvent: 'doc.request' },
      ctx,
    );
    await ctx.waitUntilCallbackRegistered(wait);
    onWait(ctx);
    return { result: await running, ctx, workflow: app.get(ApprovalWorkflow) };
  }

  test('Durable: a callback timeout delivers the onTimeout event instead of failing the execution', async () => {
    const { result, workflow } = await runDurable((ctx) => ctx.timeoutCallback(wait));
    expect(result).toEqual({ urn: 'doc-1', status: 'completed', state: 'expired' });
    expect(workflow.expiries).toBe(1);
  });

  test('Durable: the timeout eventId is checkpointed and identical across executions of the same event', async () => {
    const runs = await Promise.all([1, 2].map(() => runDurable((ctx) => ctx.timeoutCallback(wait))));
    const [first, second] = runs.map(({ ctx }) => ctx.getStepResult('transit:doc.request:0:0').timeoutEvent);
    expect(first).toEqual({
      event: 'doc.expire',
      workflow: 'ApprovalWorkflow',
      urn: 'doc-1',
      eventId: expect.any(String),
      attempt: 0,
      timeoutOf: 'review',
    });
    expect(second).toEqual(first);
  });

  test('a definition whose onTimeout event no transition accepts fails at startup', async () => {
    @Workflow<Doc, string, string>({
      name: 'BrokenApproval',
      entityService: docs,
      states: {
        finals: ['approved'],
        idles: [{ state: 'review', timeout: { hours: 1 }, onTimeout: 'doc.approve' }],
        failed: 'failed',
      },
      transitions: [{ from: ['draft'], to: 'review', event: 'doc.request' }],
    })
    class BrokenApproval {
      @OnEvent('doc.request')
      async request() {}
    }
    await expect(boot([BrokenApproval])).rejects.toThrow('No transition accepts timeout event doc.approve');
  });

  async function brokerAtReview() {
    const { app, orchestrator, store } = await boot([ApprovalWorkflow]);
    await firstValueFrom(store.create());
    const { consumeOne, publishDelayed, channel } = rabbit(docEvent('doc.request'), consumeWith(orchestrator));
    await consumeOne();
    expect(channel.ack).toHaveBeenCalledOnce();
    const [[timeoutEvent, delayMs]] = publishDelayed.mock.calls as unknown as [[WorkflowEvent, number]];
    return { orchestrator, store, timeoutEvent, delayMs, workflow: app.get(ApprovalWorkflow) };
  }

  test('broker: committing an idle state schedules the timeout event through publishDelayed', async () => {
    const { timeoutEvent, delayMs } = await brokerAtReview();
    expect(delayMs).toBe(48 * 3_600_000);
    expect(timeoutEvent).toMatchObject({ event: 'doc.expire', urn: 'doc-1', timeoutOf: 'review' });
  });

  test('broker: a timeout delivered twice expires the entity once', async () => {
    const { orchestrator, store, timeoutEvent, workflow } = await brokerAtReview();
    for (let delivery = 0; delivery < 2; delivery++) {
      const { channel, consumeOne } = rabbit(timeoutEvent, consumeWith(orchestrator));
      await consumeOne();
      expect(channel.ack).toHaveBeenCalledOnce();
    }
    expect(workflow.expiries).toBe(1);
    expect((await firstValueFrom(store.load('doc-1')))?.state).toBe('expired');
  });

  test('a real event before the deadline wins and the late timeout is acknowledged and dropped', async () => {
    const { orchestrator, store, timeoutEvent, workflow } = await brokerAtReview();
    await firstValueFrom(orchestrator.transit(docEvent('doc.approve')));
    const { channel, consumeOne, publishDelayed } = rabbit(timeoutEvent, consumeWith(orchestrator));
    await expect(consumeOne()).resolves.toBe(true);
    expect(channel.ack).toHaveBeenCalledOnce();
    expect(publishDelayed).not.toHaveBeenCalled();
    expect(workflow.expiries).toBe(0);
    expect((await firstValueFrom(store.load('doc-1')))?.state).toBe('approved');
  });
});

describe('(d) Durable callbackId is routable', () => {
  test.each([
    ['idle', 'doc.submit', 'idle:review:0', 'review'],
    ['no_transition', 'doc.check', 'awaiting:checked:0', 'checked'],
  ])('the %s wait hands its callbackId to onCallback and resumes from it', async (kind, initialEvent, wait, state) => {
    const { app, store } = await boot([ReviewWorkflow]);
    await firstValueFrom(store.create());
    const onCallback = vi.fn(async () => {});
    const ctx = new MockDurableContext();
    const handler = createDurableLambdaHandler(app, mockWithDurableExecution, { onCallback });
    const running = handler({ urn: 'doc-1', eventId: 'start-1', initialEvent }, ctx);

    await ctx.waitUntilCallbackRegistered(wait);
    await vi.waitFor(() => expect(onCallback).toHaveBeenCalled());
    expect(onCallback).toHaveBeenCalledExactlyOnceWith({ urn: 'doc-1', state, callbackId: `callback:${wait}`, kind });
    ctx.submitCallback(wait, JSON.stringify({ event: 'doc.publish', payload: { approved: true } }));
    await expect(running).resolves.toEqual({ urn: 'doc-1', status: 'completed', state: 'published' });
  });
});

describe('(k) handler output reaches the caller', () => {
  test('idle and final results carry the committed handler output', async () => {
    const { orchestrator, store } = await boot([ReviewWorkflow]);
    await firstValueFrom(store.create());
    await expect(firstValueFrom(orchestrator.transit(docEvent('doc.submit')))).resolves.toMatchObject({
      status: 'idle',
      state: 'review',
      output: { reviewer: 'ann', doc: 'doc-1', call: 1 },
    });
    await expect(firstValueFrom(orchestrator.transit(docEvent('doc.publish')))).resolves.toEqual({
      status: 'final',
      state: 'published',
      output: { url: '/docs/1' },
    });
  });

  test('replaying a receipt returns the stored output without rerunning the handler', async () => {
    const { orchestrator, store } = await boot([ReviewWorkflow]);
    await firstValueFrom(store.create());
    const first = await firstValueFrom(orchestrator.transit(docEvent('doc.submit')));
    const replay = await firstValueFrom(orchestrator.transit(docEvent('doc.submit')));
    expect(replay).toEqual(first);
    expect(replay).toMatchObject({ output: { call: 1 } });
  });
});

describe('(f) handler scoping', () => {
  const notes = 'test.gaps.notes';

  function archiveWorkflow(name: string, entityService: string) {
    @Workflow<Doc, string, string>({
      name,
      entityService,
      states: { finals: ['archived'], idles: [], failed: 'failed' },
      transitions: [
        { from: ['draft'], to: 'filed', event: 'archive' },
        { from: ['filed'], to: 'archived', event: 'seal' },
      ],
    })
    class ArchiveWorkflow {
      @OnEvent('archive')
      async archive() {
        return name;
      }

      @OnEvent('seal')
      async seal() {}
    }
    return ArchiveWorkflow;
  }

  async function bootTwo() {
    const noteStore = new DocStore();
    const booted = await boot([archiveWorkflow('DocArchive', docs), archiveWorkflow('NoteArchive', notes)], undefined, [
      { provide: notes, useValue: noteStore },
    ]);
    await firstValueFrom(booted.store.create());
    await firstValueFrom(noteStore.create());
    return { ...booted, noteStore };
  }

  test('two workflows declare the same event names, and the event picks one by workflow', async () => {
    const { orchestrator, store, noteStore } = await bootTwo();
    const result = await firstValueFrom(orchestrator.transit(docEvent('archive', 'a-1', { workflow: 'NoteArchive' })));
    expect(result).toMatchObject({ status: 'continued', nextEvent: { event: 'seal', workflow: 'NoteArchive' } });
    expect((await firstValueFrom(noteStore.load('doc-1')))?.state).toBe('filed');
    expect((await firstValueFrom(store.load('doc-1')))?.state).toBe('draft');
    if (result.status !== 'continued') throw new Error('Expected a continuation');
    await expect(firstValueFrom(orchestrator.transit(result.nextEvent))).resolves.toMatchObject({ status: 'final' });
    expect((await firstValueFrom(noteStore.load('doc-1')))?.state).toBe('archived');
  });

  test('an ambiguous event without a workflow is a permanent rejection naming the candidates', async () => {
    const { orchestrator } = await bootTwo();
    const ambiguous = firstValueFrom(orchestrator.transit(docEvent('archive')));
    await expect(ambiguous).rejects.toBeInstanceOf(UnknownWorkflowEventException);
    await expect(ambiguous).rejects.toThrow('DocArchive, NoteArchive');
  });
});

describe('(g) definition versioning', () => {
  class VersionedDocStore extends DocStore {
    version(doc: Doc): number {
      return doc.version ?? 1;
    }
  }

  function policy(version: number, submitTo: string) {
    @Workflow<Doc, string, string>({
      name: 'PolicyWorkflow',
      version,
      entityService: docs,
      states: { finals: ['review', 'approved'], idles: [], failed: 'failed' },
      transitions: [{ from: ['draft'], to: submitTo, event: 'policy.submit' }],
    })
    class Policy {
      @OnEvent('policy.submit')
      async submit() {
        return version;
      }
    }
    return Policy;
  }

  test('each entity keeps routing through the definition version it was created on', async () => {
    const store = new VersionedDocStore();
    const { orchestrator } = await boot([policy(1, 'review'), policy(2, 'approved')], store);
    store.seed({ id: 'old', state: 'draft', version: 1 });
    store.seed({ id: 'new', state: 'draft', version: 2 });
    const submit = (urn: string) => firstValueFrom(orchestrator.transit({ ...docEvent('policy.submit'), urn }));
    await expect(submit('old')).resolves.toEqual({ status: 'final', state: 'review', output: 1 });
    await expect(submit('new')).resolves.toEqual({ status: 'final', state: 'approved', output: 2 });
  });

  test('an entity on a version without a handler for the event is rejected permanently, and its claim released', async () => {
    const store = new VersionedDocStore();
    const { orchestrator } = await boot([policy(2, 'approved')], store);
    store.seed({ id: 'doc-1', state: 'draft', version: 1 });
    const rejected = firstValueFrom(orchestrator.transit(docEvent('policy.submit')));
    await expect(rejected).rejects.toBeInstanceOf(UnknownWorkflowEventException);
    await expect(rejected).rejects.toThrow('version 1');
    await expect(firstValueFrom(store.claimTransition('doc-1', 'probe'))).resolves.toMatchObject({ kind: 'acquired' });
  });

  test('versions of one workflow must share an entity service', async () => {
    @Workflow<Doc, string, string>({
      name: 'PolicyWorkflow',
      version: 3,
      entityService: 'test.gaps.other',
      states: { finals: ['approved'], idles: [], failed: 'failed' },
      transitions: [{ from: ['draft'], to: 'approved', event: 'policy.submit' }],
    })
    class PolicyOnOtherStore {
      @OnEvent('policy.submit')
      async submit() {}
    }
    await expect(
      boot([policy(1, 'review'), PolicyOnOtherStore], undefined, [
        { provide: 'test.gaps.other', useValue: new DocStore() },
      ]),
    ).rejects.toThrow('must use the same entity service');
  });
});

describe('Durable adapter on the AWS local runner', () => {
  beforeAll(() => LocalDurableTestRunner.setupTestEnvironment({ skipTime: true }));
  afterAll(() => LocalDurableTestRunner.teardownTestEnvironment());

  test('(c) a real SDK callback timeout delivers the onTimeout event', async () => {
    @Workflow<Doc, string, string>({
      name: 'ExpiringReview',
      entityService: docs,
      states: {
        finals: ['expired', 'published'],
        idles: [{ state: 'review', timeout: { seconds: 1 }, onTimeout: 'doc.expire' }],
        failed: 'failed',
      },
      transitions: [
        { from: ['draft'], to: 'review', event: 'doc.submit' },
        { from: ['review'], to: 'expired', event: 'doc.expire' },
        { from: ['review'], to: 'published', event: 'doc.publish' },
      ],
    })
    class ExpiringReview {
      @OnEvent('doc.submit')
      async submit() {}

      @OnEvent('doc.expire')
      async expire() {}

      @OnEvent('doc.publish')
      async publish() {}
    }
    const { app, store } = await boot([ExpiringReview]);
    await firstValueFrom(store.create());
    const runner = new LocalDurableTestRunner<DurableWorkflowResult>({
      handlerFunction: createDurableLambdaHandler(app, withDurableExecution),
    });
    const execution = await runner.run({ payload: { urn: 'doc-1', eventId: 'start-1', initialEvent: 'doc.submit' } });
    expect(execution.getResult()).toEqual({ urn: 'doc-1', status: 'completed', state: 'expired' });
  });

  test('(g) golden step names: renaming a durable step breaks in-flight replays, so pin them', async () => {
    const { app, store } = await boot([ReviewWorkflow]);
    await firstValueFrom(store.create());
    const runner = new LocalDurableTestRunner<DurableWorkflowResult>({
      handlerFunction: createDurableLambdaHandler(app, withDurableExecution),
    });
    const wait = runner.getOperation('idle:review:0');
    const running = runner.run({ payload: { urn: 'doc-1', eventId: 'start-1', initialEvent: 'doc.submit' } });
    await wait.waitForData(WaitingOperationStatus.SUBMITTED);
    await wait.sendCallbackSuccess(JSON.stringify({ event: 'doc.publish' }));
    const execution = await running;
    const steps = execution.getOperations().flatMap((operation) => operation.getName() ?? []);
    // In-flight executions replay by these names. Change one only behind a new deployment version.
    expect(steps).toEqual([
      'transit:doc.submit:0:0',
      'idle:review:0',
      'callback-event-id:0',
      'transit:doc.publish:1:0',
    ]);
  });
});

describe('(h) long-lived Durable entities', () => {
  @Workflow<Doc, string, string>({
    name: 'NotebookWorkflow',
    entityService: docs,
    states: { finals: ['closed'], idles: ['open'], failed: 'failed' },
    transitions: [
      { from: ['draft'], to: 'open', event: 'doc.open' },
      { from: ['open'], to: 'open', event: 'doc.note' },
      { from: ['open'], to: 'closed', event: 'doc.close' },
    ],
  })
  class NotebookWorkflow {
    notes = 0;

    @OnEvent('doc.open')
    async open() {}

    @OnEvent('doc.note')
    async note() {
      this.notes++;
    }

    @OnEvent('doc.close')
    async close() {}
  }

  test('the loop hands the next external event to a new execution after maxIterations', async () => {
    const { app, store } = await boot([NotebookWorkflow]);
    await firstValueFrom(store.create());
    const start = vi.fn(async () => {});
    const handler = createDurableLambdaHandler(app, mockWithDurableExecution, {
      rollover: { maxIterations: 2, start },
    });

    const first = new MockDurableContext();
    const running = handler({ urn: 'doc-1', eventId: 'open-1', initialEvent: 'doc.open' }, first);
    for (const wait of ['idle:open:0', 'idle:open:1']) {
      await first.waitUntilCallbackRegistered(wait);
      first.submitCallback(wait, JSON.stringify({ event: 'doc.note' }));
    }
    await expect(running).resolves.toEqual({ urn: 'doc-1', status: 'rolled_over', state: 'open' });
    expect(app.get(NotebookWorkflow).notes).toBe(1);
    expect(start).toHaveBeenCalledExactlyOnceWith({
      urn: 'doc-1',
      eventId: first.getStepResult('callback-event-id:1'),
      initialEvent: 'doc.note',
      payload: undefined,
    });

    const [[successor]] = start.mock.calls as unknown as [[DurableWorkflowEvent]];
    const second = new MockDurableContext();
    const resumed = handler(successor, second);
    await second.waitUntilCallbackRegistered('idle:open:0');
    second.submitCallback('idle:open:0', JSON.stringify({ event: 'doc.close' }));
    await expect(resumed).resolves.toEqual({ urn: 'doc-1', status: 'completed', state: 'closed' });
    expect(app.get(NotebookWorkflow).notes).toBe(2);
  });
});

describe('(i)/(j) receipts at rest', () => {
  @Workflow<Doc, string, string>({
    name: 'IntakeWorkflow',
    entityService: docs,
    states: { finals: ['triaged'], idles: [], failed: 'failed' },
    transitions: [{ from: ['draft'], to: 'triaged', event: 'doc.triage' }],
    history: { payload: true },
  })
  class IntakeWorkflow {
    triages = 0;

    @OnEvent('doc.triage')
    async triage() {
      this.triages++;
      return { nhsNumber: '943 476 5919' };
    }
  }

  const codec: PayloadCodec = {
    encode: async (value) => `enc:${Buffer.from(JSON.stringify(value)).toString('base64')}`,
    decode: async (stored) => JSON.parse(Buffer.from(String(stored).slice(4), 'base64').toString()),
  };
  const history: WorkflowHistory = { list: () => of({ entries: [] }) };

  class RecordingStore extends DocStore {
    readonly stored: TransitionReceipt<Doc>[] = [];

    override claimTransition(urn: string | number, eventId: string): Observable<TransitionClaim<Doc, string>> {
      return super.claimTransition(urn, eventId).pipe(
        map((claim) =>
          claim.kind !== 'acquired'
            ? claim
            : {
                ...claim,
                commit: (state, completion, entry) =>
                  claim.commit(state, completion, entry).pipe(map((receipt) => (this.stored.push(receipt), receipt))),
              },
        ),
      );
    }
  }

  test('the store receives only encoded outputs and history payloads, and callers get decoded values', async () => {
    const store = new RecordingStore();
    const { orchestrator } = await boot([IntakeWorkflow], store, [
      { provide: WORKFLOW_PAYLOAD_CODEC, useValue: codec },
      { provide: WORKFLOW_HISTORY, useValue: history },
    ]);
    await firstValueFrom(store.create());
    const triage = docEvent('doc.triage', 't-1', { payload: { note: 'chest pain' } });
    const result = await firstValueFrom(orchestrator.transit(triage));
    expect(result).toMatchObject({ status: 'final', output: { nhsNumber: '943 476 5919' } });
    const [receipt] = store.stored;
    expect(JSON.stringify(receipt)).not.toContain('943 476 5919');
    expect(JSON.stringify(receipt)).not.toContain('chest pain');
    expect(receipt?.completion).toEqual({ kind: 'applied', output: expect.stringMatching(/^enc:/) });
    expect(receipt?.history?.payload).toEqual(expect.stringMatching(/^enc:/));
    await expect(firstValueFrom(orchestrator.transit(triage))).resolves.toMatchObject({
      output: { nhsNumber: '943 476 5919' },
    });
  });

  test('pruning receipts past the retention window keeps dedup for the recent ones', async () => {
    const { app, orchestrator, store } = await boot([IntakeWorkflow]);
    store.seed({ id: 'old', state: 'draft' });
    await firstValueFrom(orchestrator.transit({ ...docEvent('doc.triage', 'old-1'), urn: 'old' }));
    const windowStart = Date.now() + 1;
    await sleep(2);
    store.seed({ id: 'recent', state: 'draft' });
    const recent = { ...docEvent('doc.triage', 'recent-1'), urn: 'recent' };
    const committed = await firstValueFrom(orchestrator.transit(recent));

    expect(store.pruneReceipts(windowStart)).toBe(1);
    await expect(firstValueFrom(orchestrator.transit(recent))).resolves.toEqual(committed);
    expect(app.get(IntakeWorkflow).triages).toBe(2);
    const prunedKey = JSON.stringify(['doc.triage', 'old-1']);
    await expect(firstValueFrom(store.claimTransition('old', prunedKey))).resolves.toMatchObject({ kind: 'acquired' });
  });
});
