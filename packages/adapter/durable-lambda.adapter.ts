import { firstValueFrom } from 'rxjs';
import { BadRequestException, type INestApplicationContext } from '@nestjs/common';
import {
  durationToMs,
  OrchestratorService,
  type Duration,
  type WorkflowEvent,
  type RetryRequest,
  type TransitResult,
} from '@/core';
import { EntityBusyException } from '@/exception/entity-busy.exception';
import { randomUUID } from 'node:crypto';
import { BaseWorkflowAdapter } from './base-workflow.adapter';

export interface DurableWorkflowEvent {
  urn: string | number;
  eventId: string;
  initialEvent: string;
  /** Workflow name; required only when several workflows handle `initialEvent`. */
  workflow?: string;
  payload?: unknown;
}

export interface DurableWorkflowResult {
  urn: string | number;
  status: string;
  state: string | number;
}

/**
 * Minimal interface for the AWS Durable Execution SDK's DurableContext.
 * The adapter never imports `@aws/durable-execution-sdk-js`; the app passes the SDK's `withDurableExecution`.
 */
export interface DurableContextLike {
  step<T>(
    name: string,
    fn: () => Promise<T>,
    options?: {
      retryStrategy?: (error: Error, attemptCount: number) => { shouldRetry: boolean; delay?: { seconds: number } };
    },
  ): Promise<T>;
  waitForCallback<T>(
    name: string,
    onRegister: (callbackId: string) => Promise<void>,
    options?: { timeout?: { hours?: number; minutes?: number; seconds?: number } },
  ): Promise<T>;
  wait(duration: { seconds?: number; minutes?: number; hours?: number }): Promise<void>;
  logger: { info(msg: string, data?: any): void };
}

type DurableWorkflowHandler = (event: DurableWorkflowEvent, ctx: DurableContextLike) => Promise<DurableWorkflowResult>;

export type WithDurableExecution<WrappedHandler = DurableWorkflowHandler> = (
  handler: DurableWorkflowHandler,
) => WrappedHandler;

/** A durable wait the app must be able to resume: send the next event to `callbackId`. */
export interface DurableCallbackRegistration {
  urn: string | number;
  state: string | number;
  callbackId: string;
  kind: 'idle' | 'no_transition';
}

export interface DurableLambdaHandlerOptions {
  /** Persist or publish each callback ID so the app can resume the entity. Runs at least once per wait. */
  onCallback?: (registration: DurableCallbackRegistration) => Promise<void>;
  /**
   * Bound one execution's history: after `maxIterations` loop iterations, at the next external event, call
   * `start(next)` and end this execution with status `rolled_over`. `start` invokes the function again; give
   * the execution a name derived from `next.urn` and `next.eventId` so a repeated start is deduplicated.
   */
  rollover?: { maxIterations: number; start: (next: DurableWorkflowEvent) => Promise<void> };
}

const DEFAULT_CALLBACK_TIMEOUT = { hours: 24 };
const NO_STEP_RETRY = { retryStrategy: () => ({ shouldRetry: false }) };

// shortcut: 7 attempts over 63 s (1, 2, 4 … 32 s apart) outlast a 60 s claim lease; make it an option for a longer one.
const TRANSIT_ATTEMPTS = 7;
// shortcut: storage errors are not step-retried. A handler's last failure, which the orchestrator throws on purpose,
// looks the same, so the entity service's client must retry its own transient errors.
const TRANSIT_STEP_RETRY = {
  retryStrategy: (error: Error, attempt: number) =>
    error instanceof EntityBusyException && attempt < TRANSIT_ATTEMPTS
      ? { shouldRetry: true, delay: { seconds: 2 ** (attempt - 1) } }
      : { shouldRetry: false },
};

/** An idle result as the transit step checkpoints it: `idleAtMs` is the clock reading its wait's deadline counts from. */
type CheckpointedIdle = Extract<TransitResult, { status: 'idle' }> & { idleAtMs?: number };

/**
 * Parse a callback result from the SDK.
 * The real SDK delivers callback results as JSON strings via SendDurableExecutionCallbackSuccess.
 */
function parseCallbackResult(raw: unknown): { event: string; payload?: unknown } {
  let value = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      throw new BadRequestException('Invalid workflow callback JSON');
    }
  }
  if (
    typeof value !== 'object' ||
    value === null ||
    !('event' in value) ||
    typeof value.event !== 'string' ||
    !value.event.trim()
  ) {
    throw new BadRequestException('Workflow callback event is required');
  }
  return { event: value.event, payload: 'payload' in value ? value.payload : undefined };
}

class DurableLambdaWorkflowAdapter extends BaseWorkflowAdapter<DurableContextLike, DurableWorkflowResult> {
  /**
   * The idle wait each callback event came out of. A callback a guard rejects leaves the entity in the same state, so
   * its next wait runs out the same deadline instead of restarting the clock.
   * shortcut: a result cannot tell a rejected event from a commit back into the same state, so both keep the deadline.
   * shortcut: a rollover successor starts a fresh deadline.
   */
  private readonly idleVisits = new WeakMap<WorkflowEvent, { state: string | number; deadlineMs: number }>();

  constructor(
    orchestrator: OrchestratorService,
    private readonly options: DurableLambdaHandlerOptions,
  ) {
    super(orchestrator);
  }

  async run(event: DurableWorkflowEvent, ctx: DurableContextLike): Promise<DurableWorkflowResult> {
    if (typeof event.eventId !== 'string' || !event.eventId.trim()) {
      throw new BadRequestException('A stable workflow eventId is required');
    }

    const initialEvent: WorkflowEvent = {
      event: event.initialEvent,
      urn: event.urn,
      eventId: event.eventId,
      payload: event.payload,
      attempt: 0,
      ...(event.workflow !== undefined && { workflow: event.workflow }),
    };
    return this.runWorkflowLoop(initialEvent, ctx);
  }

  protected async executeTransit(
    currentEvent: WorkflowEvent,
    iteration: number,
    ctx: DurableContextLike,
  ): Promise<TransitResult> {
    // The orchestrator ends the loop: its last budgeted attempt commits the failed state instead of a retry.
    for (let attempt = 0; ; attempt++) {
      const checkpoint = await ctx.step<TransitResult | RetryRequest>(
        `transit:${currentEvent.event}:${iteration}:${attempt}`,
        async () => {
          const result = await firstValueFrom(this.orchestrator.transitAttempt({ ...currentEvent, attempt }));
          // The reading rides in the checkpoint, so every replay counts down the same deadline.
          return result.status === 'idle' ? { ...result, idleAtMs: Date.now() } : result;
        },
        TRANSIT_STEP_RETRY,
      );

      if (checkpoint.status !== 'retry') return checkpoint;
      const { delayMs } = checkpoint;
      ctx.logger.info(`Handler ${currentEvent.event} failed (attempt ${attempt + 1}), retrying in ${delayMs}ms`);
      if (delayMs !== 0) await ctx.wait({ seconds: Math.ceil(delayMs / 1000) });
    }
  }

  protected onFinal(
    result: Extract<TransitResult, { status: 'final' }>,
    event: WorkflowEvent,
    _ctx: DurableContextLike,
  ): DurableWorkflowResult {
    return { urn: event.urn, status: 'completed', state: result.state };
  }

  protected async onIdle(
    result: CheckpointedIdle,
    event: WorkflowEvent,
    iteration: number,
    ctx: DurableContextLike,
  ): Promise<WorkflowEvent> {
    const { state, timeoutEvent } = result;
    const timeout = result.timeout ?? DEFAULT_CALLBACK_TIMEOUT;
    // A checkpoint written before deadlines were tracked has no reading; its clock restarts, as it always did.
    const idleAtMs = result.idleAtMs ?? Date.now();
    const earlier = this.idleVisits.get(event);
    const sameVisit = earlier?.state === state ? earlier : undefined;
    const deadlineMs = sameVisit?.deadlineMs ?? idleAtMs + durationToMs(timeout);
    const leftMs = deadlineMs - idleAtMs;
    if (sameVisit && leftMs <= 0 && timeoutEvent) return timeoutEvent;
    // The SDK reads a zero timeout as none, so a spent deadline with no timeout event still waits one second.
    const wait = sameVisit ? { seconds: Math.max(1, Math.ceil(leftMs / 1000)) } : timeout;
    const next = await this.waitForEvent(`idle:${state}:${iteration}`, 'idle', result, wait, event, iteration, ctx);
    // A delivered timeout event ends the visit, so one its guard rejects starts a new deadline instead of firing again.
    if (next !== timeoutEvent) this.idleVisits.set(next, { state, deadlineMs });
    return next;
  }

  protected async onContinued(
    result: Extract<TransitResult, { status: 'continued' }>,
    iteration: number,
    ctx: DurableContextLike,
  ): Promise<WorkflowEvent> {
    return ctx.step(`${result.nextEvent.event}:${iteration}`, async () => result.nextEvent);
  }

  protected override async handOff(
    previous: TransitResult,
    next: WorkflowEvent,
    iteration: number,
    ctx: DurableContextLike,
  ): Promise<DurableWorkflowResult | undefined> {
    const { rollover } = this.options;
    // Hand off only at an external event, where the state is known and no auto-transition chain is cut.
    if (
      !rollover ||
      iteration < rollover.maxIterations ||
      previous.status === 'final' ||
      previous.status === 'continued'
    ) {
      return undefined;
    }
    const successor: DurableWorkflowEvent = {
      urn: next.urn,
      eventId: next.eventId,
      initialEvent: next.event,
      payload: next.payload,
      ...(next.workflow !== undefined && { workflow: next.workflow }),
    };
    await ctx.step(`rollover:${iteration}`, async () => {
      await rollover.start(successor);
      return successor;
    });
    return { urn: next.urn, status: 'rolled_over', state: previous.state };
  }

  protected onNoTransition(
    result: Extract<TransitResult, { status: 'no_transition' }>,
    event: WorkflowEvent,
    iteration: number,
    ctx: DurableContextLike,
  ): Promise<WorkflowEvent> {
    return this.waitForEvent(
      `awaiting:${result.state}:${iteration}`,
      'no_transition',
      result,
      result.timeout ?? DEFAULT_CALLBACK_TIMEOUT,
      event,
      iteration,
      ctx,
    );
  }

  private async waitForEvent(
    name: string,
    kind: DurableCallbackRegistration['kind'],
    result: Extract<TransitResult, { status: 'idle' | 'no_transition' }>,
    timeout: Duration,
    event: WorkflowEvent,
    iteration: number,
    ctx: DurableContextLike,
  ): Promise<WorkflowEvent> {
    const { state } = result;
    let raw: string;
    try {
      raw = await ctx.waitForCallback<string>(
        name,
        async (callbackId: string) => {
          ctx.logger.info(`Waiting for an external event at ${kind} state ${state}`, { callbackId });
          await this.options.onCallback?.({ urn: event.urn, state, callbackId, kind });
        },
        { timeout },
      );
    } catch (error) {
      const timeoutEvent = result.status === 'idle' ? result.timeoutEvent : undefined;
      if (timeoutEvent && isCallbackTimeout(error)) return timeoutEvent;
      throw error;
    }
    return {
      ...parseCallbackResult(raw),
      urn: event.urn,
      eventId: await ctx.step(`callback-event-id:${iteration}`, async () => randomUUID(), NO_STEP_RETRY),
      attempt: 0,
      ...(event.workflow !== undefined && { workflow: event.workflow }),
    };
  }
}

/**
 * SDK 3.x raises `CallbackTimeoutError`; SDK 1.x raises a plain `CallbackError` whose message says it timed out.
 * Either may arrive wrapped by the SDK's child-context error.
 */
function isCallbackTimeout(error: unknown): boolean {
  for (let node = error, depth = 0; node instanceof Error && depth < 5; node = node.cause, depth++) {
    const errorType = 'errorType' in node ? node.errorType : undefined;
    if (node.name === 'CallbackTimeoutError' || errorType === 'CallbackTimeoutError') return true;
    // shortcut: SDK 1.x has no timeout error class, so match its message; drop this once 3.x is the floor.
    if (errorType === 'CallbackError' && node.message === 'Callback timed out') return true;
  }
  return false;
}

/**
 * Wrap an invocation in AWS Durable Execution. Each checkpointed attempt
 * replays its stored result. An attempt interrupted before checkpointing can run again.
 *
 * @param app - NestJS application context
 * @param withDurableExecution - The `withDurableExecution` function from `@aws/durable-execution-sdk-js`
 * @param options - Hooks such as `onCallback`, which receives each wait's callback ID
 */
export const createDurableLambdaHandler = <WrappedHandler>(
  app: INestApplicationContext,
  withDurableExecution: WithDurableExecution<WrappedHandler>,
  options: DurableLambdaHandlerOptions = {},
): WrappedHandler => {
  const orchestrator = app.get(OrchestratorService);
  const adapter = new DurableLambdaWorkflowAdapter(orchestrator, options);

  return withDurableExecution(async (event: DurableWorkflowEvent, ctx: DurableContextLike) => {
    return adapter.run(event, ctx);
  });
};
