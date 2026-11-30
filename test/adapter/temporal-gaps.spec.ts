/**
 * Coverage for the confirmed gaps in the nestflow-js vs Temporal gap analysis.
 * Tests with bodies assert shipped behaviour.
 * `test.todo` marks gaps with no API yet; write the body alongside the feature.
 */
import {
  createGcpPubSubAdapter,
  createRabbitMQAdapter,
  DurableLambdaEventHandler,
  InMemoryWorkflowEntity,
  type RabbitMQChannel,
} from '@/adapter';
import { MockDurableContext, mockWithDurableExecution } from '../e2e/fixtures/mock-durable-context';
import {
  Entity,
  OnEvent,
  OrchestratorService,
  Workflow,
  WorkflowModule,
  type IWorkflowEvent,
  type TransitResult,
} from '@/core';
import { UnknownWorkflowEventException } from '@/exception';
import { BadRequestException, ConflictException, type Provider } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { EventEmitter } from 'node:events';
import { firstValueFrom, of, type Observable } from 'rxjs';
import { afterEach, describe, expect, test, vi } from 'vite-plus/test';

const event = {
  event: 'order.approve',
  urn: 'order-123',
  eventId: 'producer-event-123',
  attempt: 0,
  payload: {},
} satisfies IWorkflowEvent<unknown>;
const content = Buffer.from(JSON.stringify(event));
const subscription = 'projects/test/subscriptions/orders';
const unmatched = new BadRequestException('No matched transition for event: order.approve, status: pending');
const missing = new BadRequestException('Entity not found', 'order-123');
const busy = new ConflictException('Entity order-123 already has a transition in progress');
const unknown = new UnknownWorkflowEventException('order.approve');

type Delivery = { content: Buffer };
type Channel = RabbitMQChannel<Delivery>;

function rabbitConsumer(error: Error) {
  const returned = new EventEmitter();
  const channel = {
    get: vi.fn<Channel['get']>().mockResolvedValue({ content }),
    ack: vi.fn<Channel['ack']>(),
    reject: vi.fn<Channel['reject']>(),
    on: returned.on.bind(returned),
    sendToQueue: vi.fn<Channel['sendToQueue']>().mockReturnValue(true),
  } satisfies Channel;
  const consume = vi.fn<(raw: unknown) => Promise<TransitResult>>().mockRejectedValue(error);
  return { channel, consumeOne: createRabbitMQAdapter({ channel, queue: 'orders', consume }).consumeOne };
}

function gcpPush(error: Error) {
  const consume = vi.fn<(raw: unknown) => Promise<TransitResult>>().mockRejectedValue(error);
  const { consumePush } = createGcpPubSubAdapter({ topic: { publishMessage: vi.fn() }, subscription, consume });
  return consumePush({ subscription, message: { data: content.toString('base64') } });
}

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

function docEvent(event: string, eventId = `${event}-1`, extra: Partial<IWorkflowEvent> = {}): IWorkflowEvent {
  return { event, urn: 'doc-1', eventId, attempt: 0, payload: {}, ...extra };
}

@Workflow<Doc, string, string>({
  name: 'ReviewWorkflow',
  entityService: docs,
  states: { finals: ['published'], idles: ['review'], failed: 'failed' },
  transitions: [
    { from: ['draft'], to: 'review', event: 'doc.submit' },
    { from: ['draft'], to: 'checked', event: 'doc.check' },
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
}

describe('(e) only permanent rejections skip redelivery', () => {
  test('RabbitMQ dead-letters an event no workflow handles', async () => {
    const { channel, consumeOne } = rabbitConsumer(unknown);
    await expect(consumeOne()).resolves.toBe(true);
    expect(channel.reject).toHaveBeenCalledExactlyOnceWith({ content }, false);
  });

  test.each([
    ['an unmatched transition', unmatched],
    ['a missing entity', missing],
    ['a busy entity', busy],
  ])('RabbitMQ requeues %s because an out-of-order event can succeed later', async (_, error) => {
    const { channel, consumeOne } = rabbitConsumer(error);
    await expect(consumeOne()).rejects.toBe(error);
    expect(channel.reject).toHaveBeenCalledExactlyOnceWith({ content }, true);
  });

  test('GCP Pub/Sub answers an event no workflow handles with 400', async () => {
    await expect(gcpPush(unknown)).resolves.toBe(400);
  });

  test.each([
    ['an unmatched transition', unmatched],
    ['a busy entity', busy],
  ])('GCP Pub/Sub fails %s so Pub/Sub redelivers it', async (_, error) => {
    await expect(gcpPush(error)).rejects.toBe(error);
  });

  test.todo('Azure Service Bus dead-letters an unknown event instead of burning MaxDeliveryCount');
  test.todo('busy (409) and out-of-order redelivery is delayed, not immediate, so it cannot hot-loop');
});

describe('(a) broker retry state survives redelivery', () => {
  test.todo('a redelivered event resumes at its persisted attempt instead of attempt 0');
  test.todo('a crash during backoff does not grant a fresh retry budget on redelivery');
  test.todo('backoff is a delayed republish, not a timer held inside the broker lock');
  test.todo('the last allowed attempt across deliveries commits the failed state and throws RetryExhaustedException');
});

describe('(b) lease renewal and handler timeout', () => {
  test.todo('a handler that heartbeats keeps its lease past the base TTL');
  test.todo('a handler that outlives its lease without heartbeat cannot commit (fencing token rejected)');
  test.todo('@OnEvent({ timeout }) aborts the handler AbortSignal and releases the lease');
  test.todo('cancellation reaches a running handler through its AbortSignal');
});

describe('(c) idle timeouts drive transitions', () => {
  test.todo('Durable: waitForCallback timeout becomes a synthesized timeout event, not an SDK error');
  test.todo('Durable: the synthesized timeout eventId is deterministic across replays');
  test.todo('broker: committing an idle state persists deadlineAt from the idle timeout');
  test.todo('broker: a due deadline delivers exactly one timeout event even if the scheduler fires twice');
  test.todo('a real event that arrives before the deadline wins and the late timeout is a no-op');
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
    const handler = DurableLambdaEventHandler(app, mockWithDurableExecution, { onCallback });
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
  test.todo('two workflows may declare the same event name without colliding');
});

describe('(g) definition versioning', () => {
  test.todo('an entity created on v1 keeps routing through v1 after v2 registers');
  test.todo('Durable: changing a step name for an in-flight execution is caught by a golden-history test');
});

describe('(h) long-lived Durable entities', () => {
  test.todo('the Durable loop rolls over to a new execution after the configured iteration or age limit');
});

describe('(i)/(j) receipts at rest', () => {
  test.todo('receipts and history payloads pass through a configured PayloadCodec');
  test.todo('receipts older than the retention window are removable without breaking dedup inside it');
});
