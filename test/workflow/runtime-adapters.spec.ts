import { type Observable, defer, of, firstValueFrom } from 'rxjs';
import { InMemoryWorkflowEntity, InvalidWorkflowMessageError, processWorkflowMessage, runInProcess } from '@/adapter';
import {
  Entity,
  EventId,
  OnEvent,
  OrchestratorService,
  Payload,
  RetryStrategy,
  WithRetry,
  Workflow,
  WorkflowModule,
  WORKFLOW_TELEMETRY,
  type IWorkflowEvent,
  type TransitionTrace,
  type WorkflowTelemetry,
} from '@/core';
import { UnretriableException } from '@/exception';
import { BadRequestException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterEach, describe, expect, test } from 'vite-plus/test';

type State = 'pending' | 'review' | 'done' | 'failed';
type Order = { id: string | number; state: State; notes: string[] };

const orders = 'test.runtime.orders';
const finishEvent = 'order.finish';
const submit = { urn: 0, event: 'order.submit', eventId: 'submit-1', payload: { item: 'book' }, attempt: 0 };
const waitTimeout = { minutes: 1 };

class OrderStore extends InMemoryWorkflowEntity<Order, 'state'> {
  constructor() {
    super('state');
  }

  create(id: Order['id'] = submit.urn): Observable<Order> {
    return defer(() => of(this.save({ id, state: 'pending', notes: [] })));
  }
}

describe('Workflow runtime adapters', () => {
  const modules: TestingModule[] = [];

  afterEach(async () => {
    await Promise.all(modules.splice(0).map((app) => app.close()));
  });

  async function createWorkflow({
    idle = false,
    canFinish = () => true,
    handleSubmit = (payload) => payload,
  }: {
    idle?: boolean;
    canFinish?: (payload: unknown) => boolean;
    handleSubmit?: (payload: unknown) => unknown;
  } = {}) {
    const store = new OrderStore();
    await firstValueFrom(store.create());
    const submitted: string[] = [];
    const finished: { eventId: string; payload: unknown }[] = [];
    const traces: TransitionTrace[] = [];

    @Workflow<Order, string, State>({
      name: 'OrderWorkflow',
      entityService: orders,
      states: { finals: ['done', 'failed'], idles: idle ? ['review'] : [], failed: 'failed' },
      defaultCallbackTimeout: waitTimeout,
      transitions: [
        { from: ['pending'], to: 'review', event: submit.event },
        { from: ['review'], to: 'done', event: finishEvent, conditions: [(_order, payload) => canFinish(payload)] },
      ],
    })
    class OrderWorkflow {
      @OnEvent(submit.event)
      @WithRetry({ handler: 'submit', maxAttempts: 3, strategy: RetryStrategy.FIXED, initialDelay: 1 })
      async submit(
        @Entity() order: Order,
        @EventId() eventId: string,
        @Payload({}) payload: unknown,
      ): Promise<unknown> {
        submitted.push(eventId);
        order.notes.push('submitted');
        return handleSubmit(payload);
      }

      @OnEvent(finishEvent)
      async finish(@Entity() order: Order, @EventId() eventId: string, @Payload({}) payload: unknown): Promise<void> {
        finished.push({ eventId, payload });
        order.notes.push('finished');
      }
    }

    const telemetry: WorkflowTelemetry = {
      log() {},
      trace(entry) {
        traces.push(entry);
      },
    };
    const app = await Test.createTestingModule({
      imports: [
        WorkflowModule.register({
          entities: [{ provide: orders, useValue: store }],
          workflows: [OrderWorkflow],
          providers: [{ provide: WORKFLOW_TELEMETRY, useValue: telemetry }],
        }),
      ],
    }).compile();
    modules.push(app);
    await app.init();
    return { orchestrator: app.get(OrchestratorService), store, submitted, finished, traces };
  }

  test('processes one broker transition and replays the same continuation without repeating effects', async () => {
    const { orchestrator, store, submitted, finished } = await createWorkflow();
    const message = { urn: submit.urn, event: submit.event, eventId: submit.eventId, payload: submit.payload };
    const result = await firstValueFrom(processWorkflowMessage(orchestrator, message));
    if (result.status !== 'continued') throw new Error(`Expected a continuation, got ${result.status}`);
    expect(result.nextEvent).toMatchObject({
      urn: submit.urn,
      event: finishEvent,
      payload: { item: 'book' },
      attempt: 0,
    });
    expect(result.nextEvent.eventId).not.toBe(submit.eventId);
    expect((await firstValueFrom(store.load(submit.urn)))?.state).toBe('review');
    expect(finished).toEqual([]);

    const final = { status: 'final', state: 'done' };
    await expect(firstValueFrom(processWorkflowMessage(orchestrator, result.nextEvent))).resolves.toEqual(final);
    await expect(firstValueFrom(processWorkflowMessage(orchestrator, { ...message }))).resolves.toEqual(result);
    await expect(firstValueFrom(processWorkflowMessage(orchestrator, { ...result.nextEvent }))).resolves.toEqual(final);
    expect(submitted).toEqual([submit.eventId]);
    expect(finished).toEqual([{ eventId: result.nextEvent.eventId, payload: { item: 'book' } }]);
  });

  test('recovers the original continuation on redelivery after routing throws after commit', async () => {
    const routingError = new Error('Review rules unavailable');
    let unavailable = true;
    const { orchestrator, store, submitted, finished } = await createWorkflow({
      canFinish: () => {
        if (unavailable) throw routingError;
        return true;
      },
    });

    await expect(firstValueFrom(processWorkflowMessage(orchestrator, submit))).rejects.toBe(routingError);
    expect((await firstValueFrom(store.load(submit.urn)))?.state).toBe('review');
    unavailable = false;
    const result = await firstValueFrom(processWorkflowMessage(orchestrator, submit));
    expect(result).toMatchObject({ status: 'continued', nextEvent: { event: finishEvent, payload: { item: 'book' } } });
    expect(submitted).toEqual([submit.eventId]);
    expect(finished).toEqual([]);
  });

  test('rejects malformed envelopes without misclassifying workflow errors', async () => {
    const { orchestrator, submitted, traces } = await createWorkflow();
    for (const raw of [
      null,
      JSON.stringify(submit),
      [submit],
      {},
      Object.setPrototypeOf({}, submit),
      { ...submit, eventId: '  ' },
      { ...submit, eventId: 42 },
      { ...submit, event: '' },
      { ...submit, event: {} },
      { ...submit, urn: '  ' },
      { ...submit, urn: false },
      { ...submit, urn: Number.POSITIVE_INFINITY },
    ]) {
      await expect(firstValueFrom(processWorkflowMessage(orchestrator, raw))).rejects.toBeInstanceOf(
        InvalidWorkflowMessageError,
      );
    }
    expect(traces).toEqual([]);

    const unknownEvent = firstValueFrom(processWorkflowMessage(orchestrator, { ...submit, event: 'order.unknown' }));
    await expect(unknownEvent).rejects.toBeInstanceOf(BadRequestException);
    await expect(unknownEvent).rejects.not.toBeInstanceOf(InvalidWorkflowMessageError);
    expect(submitted).toEqual([]);
  });

  test('defers a busy claim as a redelivery without applying handler retries', async () => {
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const { orchestrator, submitted, traces } = await createWorkflow({
      handleSubmit: async () => {
        started.resolve();
        await release.promise;
      },
    });
    const running = firstValueFrom(processWorkflowMessage(orchestrator, submit));
    try {
      await Promise.race([started.promise, running]);
      const competing = { ...submit, eventId: 'submit-competing' };
      await expect(firstValueFrom(processWorkflowMessage(orchestrator, competing))).resolves.toEqual({
        status: 'retry',
        nextEvent: { ...competing, redelivery: 1 },
        delayMs: 1000,
      });
      expect(traces.map(({ attempt, outcome }) => ({ attempt, outcome }))).toEqual([{ attempt: 0, outcome: 'error' }]);
    } finally {
      release.resolve();
      await running;
    }
    expect(submitted).toEqual([submit.eventId]);
  });

  test('propagates a commit error, keeps state unchanged, and releases the claim for redelivery', async () => {
    let uncloneableOutput = true;
    const { orchestrator, store, submitted } = await createWorkflow({
      handleSubmit: (payload) => (uncloneableOutput ? () => {} : payload),
    });

    await expect(firstValueFrom(processWorkflowMessage(orchestrator, submit))).rejects.toMatchObject({
      name: 'DataCloneError',
    });
    expect(await firstValueFrom(store.load(submit.urn))).toEqual({ id: 0, state: 'pending', notes: [] });
    expect(submitted).toEqual([submit.eventId]);

    uncloneableOutput = false;
    await expect(firstValueFrom(processWorkflowMessage(orchestrator, submit))).resolves.toMatchObject({
      status: 'continued',
    });
    expect(await firstValueFrom(store.load(submit.urn))).toEqual({ id: 0, state: 'review', notes: ['submitted'] });
    expect(submitted).toEqual([submit.eventId, submit.eventId]);
  });

  test('carries the retry budget across deliveries with the same eventId and fresh entity state', async () => {
    const finalFailure = new Error('Gateway still unavailable');
    let attempts = 0;
    const { orchestrator, store, submitted, traces } = await createWorkflow({
      handleSubmit: () => {
        if (++attempts < 3) throw new Error('Temporary gateway failure');
        throw finalFailure;
      },
    });

    const first = await firstValueFrom(processWorkflowMessage(orchestrator, submit));
    expect(first).toEqual({ status: 'retry', nextEvent: { ...submit, attempt: 1 }, delayMs: 1 });
    if (first.status !== 'retry') throw new Error('Expected a retry');
    const second = await firstValueFrom(processWorkflowMessage(orchestrator, first.nextEvent));
    expect(second).toEqual({ status: 'retry', nextEvent: { ...submit, attempt: 2 }, delayMs: 1 });
    if (second.status !== 'retry') throw new Error('Expected a retry');
    await expect(firstValueFrom(processWorkflowMessage(orchestrator, second.nextEvent))).rejects.toBe(finalFailure);
    expect(traces.map(({ attempt, outcome }) => ({ attempt, outcome }))).toEqual([
      { attempt: 0, outcome: 'retry' },
      { attempt: 1, outcome: 'retry' },
      { attempt: 2, outcome: 'error' },
    ]);
    expect(await firstValueFrom(store.load(submit.urn))).toEqual({ id: 0, state: 'failed', notes: ['submitted'] });
    await expect(firstValueFrom(processWorkflowMessage(orchestrator, submit))).rejects.toThrow();
    expect(submitted).toEqual([submit.eventId, submit.eventId, submit.eventId]);
  });

  test('does not retry an unretriable handler failure', async () => {
    const { orchestrator, submitted } = await createWorkflow({
      handleSubmit: () => {
        throw new UnretriableException('Order declined');
      },
    });
    await expect(firstValueFrom(processWorkflowMessage(orchestrator, submit))).resolves.toEqual({
      status: 'final',
      state: 'failed',
    });
    expect(submitted).toEqual([submit.eventId]);
  });

  test('runs automatic continuations in process and recovers when a handler attempt fails', async () => {
    let unavailable = true;
    const { orchestrator, submitted, finished } = await createWorkflow({
      handleSubmit: (payload) => {
        if (unavailable) {
          unavailable = false;
          throw new Error('Temporary gateway failure');
        }
        return payload;
      },
    });
    await expect(firstValueFrom(runInProcess(orchestrator, submit))).resolves.toEqual({
      status: 'final',
      state: 'done',
    });
    expect(submitted).toEqual([submit.eventId, submit.eventId]);
    expect(finished).toEqual([{ eventId: expect.any(String), payload: { item: 'book' } }]);
  });

  test.each(['idle', 'no_transition'])('returns at %s and resumes only from a new external event', async (status) => {
    const { orchestrator, store, finished } = await createWorkflow({
      idle: status === 'idle',
      canFinish: (payload) => payload === 'approved',
    });
    await expect(firstValueFrom(runInProcess(orchestrator, submit))).resolves.toEqual({
      status,
      state: 'review',
      timeout: waitTimeout,
      output: submit.payload,
    });
    expect((await firstValueFrom(store.load(submit.urn)))?.state).toBe('review');
    expect(finished).toEqual([]);

    const resume: IWorkflowEvent<unknown> = {
      urn: submit.urn,
      event: finishEvent,
      eventId: 'review-1',
      payload: 'approved',
      attempt: 0,
    };
    await expect(firstValueFrom(runInProcess(orchestrator, resume))).resolves.toEqual({
      status: 'final',
      state: 'done',
    });
    expect(finished).toEqual([{ eventId: 'review-1', payload: 'approved' }]);
  });
});

test('keeps numeric and string entity URNs distinct, including cancellation', async () => {
  const store = new OrderStore();
  await firstValueFrom(store.create());
  const other = await firstValueFrom(store.create('0'));
  await firstValueFrom(store.update(other, 'done'));
  await expect(firstValueFrom(store.cancellation.request('0'))).resolves.toBe(true);
  await expect(firstValueFrom(store.claimTransition('0', submit.eventId))).resolves.toEqual({ kind: 'cancelled' });
  await expect(firstValueFrom(store.cancellation.isRequested(0))).resolves.toBe(false);
  await expect(firstValueFrom(store.load(0))).resolves.toMatchObject({ id: 0, state: 'pending' });
  await expect(firstValueFrom(store.load('0'))).resolves.toMatchObject({ id: '0', state: 'done' });
});

test('in-memory claims isolate snapshots and reject a stale owner after reacquisition', async () => {
  const store = new OrderStore();
  const create = store.create();
  expect(await firstValueFrom(store.load(submit.urn))).toBeNull();
  const order = await firstValueFrom(create);
  order.notes.push('outside storage');
  const first = await firstValueFrom(store.claimTransition(submit.urn, submit.eventId));
  if (first.kind !== 'acquired') throw new Error(`Expected an acquired claim, got ${first.kind}`);
  expect(first.entity.notes).toEqual([]);
  first.entity.notes.push('abandoned');
  await expect(firstValueFrom(store.update(order, 'done'))).rejects.toThrow();
  await firstValueFrom(first.release());

  const second = await firstValueFrom(store.claimTransition(submit.urn, submit.eventId));
  if (second.kind !== 'acquired') throw new Error(`Expected an acquired claim, got ${second.kind}`);
  expect(second.entity.notes).toEqual([]);
  await expect(firstValueFrom(first.commit('done', { kind: 'applied', output: null }))).rejects.toThrow();
  await firstValueFrom(first.release());
  await expect(firstValueFrom(store.claimTransition(submit.urn, 'another-event'))).resolves.toEqual({ kind: 'busy' });

  second.entity.notes.push('committed');
  const output = { approved: true };
  const committed = await firstValueFrom(second.commit('review', { kind: 'applied', output }));
  committed.entity.notes.push('outside receipt');
  output.approved = false;
  const stored = await firstValueFrom(store.load(submit.urn));
  expect(stored).toEqual({ id: 0, state: 'review', notes: ['committed'] });
  stored?.notes.push('outside load');
  const replay = await firstValueFrom(store.claimTransition(submit.urn, submit.eventId));
  if (replay.kind !== 'completed') throw new Error(`Expected a completed claim, got ${replay.kind}`);
  const expected = {
    entity: { id: 0, state: 'review', notes: ['committed'] },
    completion: { kind: 'applied', output: { approved: true } },
  };
  expect(replay.receipt).toEqual(expected);
  replay.receipt.entity.notes.push('outside replay');
  await expect(firstValueFrom(store.claimTransition(submit.urn, submit.eventId))).resolves.toEqual({
    kind: 'completed',
    receipt: expected,
  });
});
