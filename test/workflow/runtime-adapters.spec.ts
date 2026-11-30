import { type Observable, defer, of, firstValueFrom, throwError } from 'rxjs';
import {
  BaseWorkflowAdapter,
  createDurableLambdaHandler,
  InMemoryWorkflowEntity,
  InvalidWorkflowMessageError,
  processWorkflowMessage,
  runInProcess,
} from '@/adapter';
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
  type WorkflowEvent,
  type TransitionTrace,
  type TransitResult,
  type WorkflowTelemetry,
} from '@/core';
import { EntityBusyException, UnretriableException } from '@/exception';
import { BadRequestException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vite-plus/test';
import { MockDurableContext, mockWithDurableExecution } from '../e2e/fixtures/mock-durable-context';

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
    onTimeout,
    canFinish = () => true,
    handleSubmit = (payload) => payload,
  }: {
    idle?: boolean;
    onTimeout?: string;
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
      states: {
        finals: ['done', 'failed'],
        idles: idle ? [onTimeout ? { state: 'review', onTimeout } : 'review'] : [],
        failed: 'failed',
      },
      defaultCallbackTimeout: waitTimeout,
      transitions: [
        { from: ['pending'], to: 'review', event: submit.event },
        { from: ['review'], to: 'done', event: finishEvent, conditions: [(_order, payload) => canFinish(payload)] },
      ],
    })
    class OrderWorkflow {
      @OnEvent(submit.event)
      @WithRetry({ maxAttempts: 3, strategy: RetryStrategy.FIXED, initialDelay: 1 })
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
    return { app, orchestrator: app.get(OrchestratorService), store, submitted, finished, traces };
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
    await expect(firstValueFrom(processWorkflowMessage(orchestrator, second.nextEvent))).rejects.toMatchObject({
      name: 'RetryExhaustedException',
      cause: finalFailure,
    });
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

    const resume: WorkflowEvent<unknown> = {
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

  describe('BaseWorkflowAdapter loop', () => {
    class ScriptedAdapter extends BaseWorkflowAdapter<void, string> {
      constructor(
        orchestrator: OrchestratorService,
        private readonly script: (iteration: number) => TransitResult,
      ) {
        super(orchestrator);
      }

      run(event: WorkflowEvent): Promise<string> {
        return this.runWorkflowLoop(event, undefined);
      }

      protected async executeTransit(_event: WorkflowEvent, iteration: number): Promise<TransitResult> {
        return this.script(iteration);
      }

      protected onFinal(result: Extract<TransitResult, { status: 'final' }>): string {
        return String(result.state);
      }

      protected async onIdle(_result: Extract<TransitResult, { status: 'idle' }>, event: WorkflowEvent) {
        return event;
      }

      protected async onContinued(result: Extract<TransitResult, { status: 'continued' }>) {
        return result.nextEvent;
      }

      protected async onNoTransition(
        _result: Extract<TransitResult, { status: 'no_transition' }>,
        event: WorkflowEvent,
      ) {
        return event;
      }
    }

    test('stops a cycle of automatic continuations and names the last event', async () => {
      const { orchestrator } = await createWorkflow();
      const adapter = new ScriptedAdapter(orchestrator, (iteration) => {
        // Without the limit this loop never yields to the event loop, so stop it here instead of hanging.
        if (iteration > 5000) throw new Error('The loop did not stop');
        return { status: 'continued', nextEvent: { ...submit, event: `cycle.${iteration}` } };
      });
      await expect(adapter.run(submit)).rejects.toThrow(
        'Stopped after 1000 automatic continuations; last event: cycle.1000',
      );
    });

    test('restarts the count at an idle or no_transition result', async () => {
      const { orchestrator } = await createWorkflow();
      const adapter = new ScriptedAdapter(orchestrator, (iteration): TransitResult => {
        if (iteration === 4000) return { status: 'final', state: 'done' };
        if (iteration % 1000 === 999) {
          return { status: iteration % 2000 === 999 ? 'idle' : 'no_transition', state: 'review' };
        }
        return { status: 'continued', nextEvent: { ...submit, event: `cycle.${iteration}` } };
      });
      await expect(adapter.run(submit)).resolves.toBe('done');
    });
  });

  describe('Durable adapter', () => {
    const start = { urn: submit.urn, eventId: submit.eventId, initialEvent: submit.event, payload: submit.payload };
    const completed = { urn: submit.urn, status: 'completed', state: 'done' };
    const durable = (app: TestingModule) => createDurableLambdaHandler(app, mockWithDurableExecution);

    test('retries a busy claim after a delay and completes the workflow', async () => {
      const { app, store } = await createWorkflow();
      vi.spyOn(store, 'claimTransition').mockReturnValueOnce(of({ kind: 'busy' as const }));
      const ctx = new MockDurableContext();
      await expect(durable(app)(start, ctx)).resolves.toEqual(completed);
      expect(ctx.stepRetries).toEqual([{ step: 'transit:order.submit:0:0', delay: { seconds: 1 } }]);
    });

    test('does not retry a verdict of the engine', async () => {
      const { app, orchestrator } = await createWorkflow();
      const transit = vi.spyOn(orchestrator, 'transitAttempt');
      const ctx = new MockDurableContext();
      await expect(durable(app)({ ...start, initialEvent: 'order.unknown' }, ctx)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(transit).toHaveBeenCalledOnce();
      expect(ctx.stepRetries).toEqual([]);
    });

    test('does not retry an error other than a busy claim', async () => {
      const { app, store } = await createWorkflow();
      const storageError = new Error('Storage unavailable');
      vi.spyOn(store, 'claimTransition').mockReturnValueOnce(throwError(() => storageError));
      const ctx = new MockDurableContext();
      await expect(durable(app)(start, ctx)).rejects.toBe(storageError);
      expect(ctx.stepRetries).toEqual([]);
    });

    test('gives up on a claim that stays busy once the retry bound passes', async () => {
      const { app, store } = await createWorkflow();
      const claim = vi.spyOn(store, 'claimTransition').mockReturnValue(of({ kind: 'busy' as const }));
      const ctx = new MockDurableContext();
      await expect(durable(app)(start, ctx)).rejects.toBeInstanceOf(EntityBusyException);
      expect(claim).toHaveBeenCalledTimes(ctx.stepRetries.length + 1);
      expect(ctx.stepRetries.every(({ delay }) => delay !== undefined && delay.seconds > 0)).toBe(true);
    });

    describe('idle deadline', () => {
      const t0 = Date.UTC(2026, 0, 1);
      const approved = JSON.stringify({ event: finishEvent, payload: 'approved' });
      const rejected = JSON.stringify({ event: finishEvent, payload: 'not yet' });

      beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(t0);
      });

      afterEach(() => {
        vi.useRealTimers();
      });

      test('waits only for the time left after a guard rejects a callback', async () => {
        const { app } = await createWorkflow({ idle: true, canFinish: (payload) => payload === 'approved' });
        const ctx = new MockDurableContext();
        const running = durable(app)(start, ctx);

        await ctx.waitUntilCallbackRegistered('idle:review:0');
        expect(ctx.getCallbackTimeout('idle:review:0')).toEqual(waitTimeout);
        vi.setSystemTime(t0 + 40_000);
        ctx.submitCallback('idle:review:0', rejected);

        await ctx.waitUntilCallbackRegistered('idle:review:1');
        expect(ctx.getCallbackTimeout('idle:review:1')).toEqual({ seconds: 20 });
        ctx.submitCallback('idle:review:1', approved);
        await expect(running).resolves.toEqual(completed);
      });

      test('delivers the timeout event at once when a rejected callback arrives past the deadline', async () => {
        const { app } = await createWorkflow({
          idle: true,
          onTimeout: finishEvent,
          canFinish: (payload) => payload === 'approved' || payload === undefined,
        });
        const ctx = new MockDurableContext();
        const running = durable(app)(start, ctx);

        await ctx.waitUntilCallbackRegistered('idle:review:0');
        vi.setSystemTime(t0 + 90_000);
        ctx.submitCallback('idle:review:0', rejected);

        await Promise.race([running, ctx.waitUntilCallbackRegistered('idle:review:1')]);
        expect(ctx.getCallbackTimeout('idle:review:1')).toBeUndefined();
        await expect(running).resolves.toEqual(completed);
      });

      test('gives a timeout event that its guard rejects a full new deadline', async () => {
        let timeoutEvents = 0;
        const { app } = await createWorkflow({
          idle: true,
          onTimeout: finishEvent,
          canFinish: (payload) => {
            // A timeout event has no payload. A second one would mean the deadline was not renewed, so fail, not loop.
            if (payload === undefined && ++timeoutEvents > 1) throw new Error('The timeout event fired again at once');
            return payload === 'approved';
          },
        });
        const ctx = new MockDurableContext();
        const running = durable(app)(start, ctx);

        await ctx.waitUntilCallbackRegistered('idle:review:0');
        vi.setSystemTime(t0 + 61_000);
        ctx.timeoutCallback('idle:review:0');

        await Promise.race([ctx.waitUntilCallbackRegistered('idle:review:1'), running]);
        expect(ctx.getCallbackTimeout('idle:review:1')).toEqual(waitTimeout);
        ctx.submitCallback('idle:review:1', approved);
        await expect(running).resolves.toEqual(completed);
      });

      test('restarts the deadline for an idle checkpoint written before readings were recorded', async () => {
        class OlderContext extends MockDurableContext {
          override async step<T>(
            name: string,
            fn: () => Promise<T>,
            options?: Parameters<MockDurableContext['step']>[2],
          ) {
            const result = await super.step(name, fn, options);
            return result && typeof result === 'object' && 'idleAtMs' in result
              ? { ...result, idleAtMs: undefined }
              : result;
          }
        }
        const { app } = await createWorkflow({ idle: true, canFinish: (payload) => payload === 'approved' });
        const ctx = new OlderContext();
        const running = durable(app)(start, ctx);

        await ctx.waitUntilCallbackRegistered('idle:review:0');
        ctx.submitCallback('idle:review:0', rejected);

        await ctx.waitUntilCallbackRegistered('idle:review:1');
        expect(ctx.getCallbackTimeout('idle:review:1')).toEqual({ seconds: 60 });
        ctx.submitCallback('idle:review:1', approved);
        await expect(running).resolves.toEqual(completed);
      });
    });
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
