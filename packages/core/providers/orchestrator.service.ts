import { EntityBusyException } from '@/exception/entity-busy.exception';
import { EntityNotFoundException } from '@/exception/entity-not-found.exception';
import { HandlerTimeoutException } from '@/exception/handler-timeout.exception';
import { LeaseRenewalUnsupportedException } from '@/exception/lease-renewal-unsupported.exception';
import { StaleTimeoutException } from '@/exception/stale-timeout.exception';
import { NoMatchingTransitionException } from '@/exception/no-matching-transition.exception';
import { RetryExhaustedException } from '@/exception/retry-exhausted.exception';
import { UnretriableException } from '@/exception/unretriable.exception';
import { UnknownWorkflowEventException } from '@/exception/unknown-workflow-event.exception';
import { WorkflowCancelledException } from '@/exception/workflow-cancelled.exception';
import { BadRequestException, Inject, Injectable, Logger, Optional, type OnModuleInit } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import { createHash } from 'node:crypto';
import { defer, firstValueFrom, type Observable } from 'rxjs';
import {
  WORKFLOW_HISTORY,
  WORKFLOW_PAYLOAD_CODEC,
  WORKFLOW_TELEMETRY,
  type Duration,
  type PayloadCodec,
  type RetryRequest,
  type TransitionClaim,
  type TransitionCompletion,
  type TransitionFact,
  type TransitionReceipt,
  type TransitionTelemetryContext,
  type TransitionTrace,
  type TransitResult,
  type WorkflowEvent,
  type WorkflowExecution,
  type WorkflowHistory,
  type WorkflowHistoryEntry,
  type WorkflowTelemetry,
} from '../types';
import { durationToMs, RetryBackoff } from '../utils';
import { RouterFactory } from './router.factory';
import { WorkflowRegistry, type RegisteredWorkflow, type WorkflowRoute } from './workflow-registry';

/** A claim this orchestrator holds and must either commit or release. */
type AcquiredClaim = Extract<TransitionClaim<unknown, string | number>, { kind: 'acquired' }>;

type IdleResult = Extract<TransitResult, { status: 'idle' }>;

/** How a handler attempt ended. `applied` and `failed` are committed; `retry` and `idle` release the claim. */
type AttemptOutcome =
  | { kind: 'applied'; from: string | number; to: string | number; output: unknown }
  | {
      kind: 'failed';
      from: string | number;
      to: string | number;
      completion: 'unretriable' | 'exhausted';
      cause: unknown;
    }
  | { kind: 'retry'; result: RetryRequest; cause: unknown }
  | { kind: 'idle'; result: IdleResult };

/**
 * Central orchestration engine that routes incoming {@link WorkflowEvent}s to the
 * handlers its {@link WorkflowRegistry} discovers at startup.
 *
 * Registered automatically by {@link WorkflowModule.register}. Adapters
 * (and application code) call {@link transit} to trigger state transitions
 * and receive a {@link TransitResult} describing the outcome.
 */
@Injectable()
export class OrchestratorService implements OnModuleInit {
  private registry?: WorkflowRegistry;
  private readonly logger = new Logger(OrchestratorService.name);

  constructor(
    private readonly discoveryService: DiscoveryService,
    private readonly routerFactory: RouterFactory,
    @Optional() @Inject(WORKFLOW_TELEMETRY) private readonly telemetry?: WorkflowTelemetry,
    @Optional() @Inject(WORKFLOW_HISTORY) private readonly history?: WorkflowHistory,
    @Optional() @Inject(WORKFLOW_PAYLOAD_CODEC) private readonly codec?: PayloadCodec,
  ) {}

  onModuleInit() {
    this.registry = new WorkflowRegistry(this.discoveryService.getProviders(), (host) => {
      const owner = host?.getProviderByKey<OrchestratorService | undefined>(OrchestratorService)?.instance ?? this;
      return { owner, routerFactory: owner.routerFactory };
    });
    const events = this.registry.eventNames;
    this.logger.log(`Workflow routes initialized with ${events.length} routes: `, events);
  }

  private workflowsFor({ event, workflow }: Pick<WorkflowEvent, 'event' | 'workflow'>): RegisteredWorkflow[] {
    return this.registry?.workflowsFor(event, workflow) ?? [];
  }

  /** Reject an event no workflow handles, or one several workflows handle without naming one. */
  private oneWorkflow(event: string, workflows: RegisteredWorkflow[]): RegisteredWorkflow {
    const [workflow, ...others] = workflows;
    if (!workflow) throw new UnknownWorkflowEventException(event);
    if (others.length > 0) {
      throw new UnknownWorkflowEventException(
        event,
        `Event ${event} is handled by workflows ${workflows.map(({ name }) => name).join(', ')}; set workflow on the event`,
      );
    }
    return workflow;
  }

  /** Request persisted cancellation on subscription. Name `workflow` when several workflows handle `event`. */
  requestCancellation(event: string, urn: string | number, workflow?: string): Observable<boolean> {
    return defer(() => {
      const { cancellation } = this.oneWorkflow(event, this.workflowsFor({ event, workflow })).entityService;
      if (!cancellation) throw new BadRequestException('Workflow cancellation is not configured');
      return cancellation.request(urn);
    });
  }

  /** Execute one attempt per subscription. Direct callers do not schedule handler retries. */
  transit(params: WorkflowEvent): Observable<TransitResult> {
    return defer(() => this.runOnOwner(params, false));
  }

  /**
   * Execute one attempt per subscription. When the handler's `@WithRetry` budget has another attempt
   * after `params.attempt`, a handler error emits a {@link RetryRequest}; the caller delivers the same
   * `eventId` with `attempt + 1` after `delayMs`. The last attempt commits the failed state.
   */
  transitAttempt(params: WorkflowEvent): Observable<TransitResult | RetryRequest> {
    return defer(() => this.runOnOwner(params, true));
  }

  /** Run the attempt on the orchestrator of the registration that provides the workflow. */
  private runOnOwner(params: WorkflowEvent, retries: false): Promise<TransitResult>;
  private runOnOwner(params: WorkflowEvent, retries: boolean): Promise<TransitResult | RetryRequest>;
  private runOnOwner(params: WorkflowEvent, retries: boolean): Promise<TransitResult | RetryRequest> {
    const workflows = this.workflowsFor(params);
    return (workflows[0]?.owner ?? this).traceAttempt(params, workflows, retries);
  }

  private async traceAttempt(
    params: WorkflowEvent,
    workflows: RegisteredWorkflow[],
    retries: boolean,
  ): Promise<TransitResult | RetryRequest> {
    const telemetry = this.telemetry;
    if (!telemetry) return this.executeAttempt(params, workflows, retries);

    const context = workflows[0] && this.telemetryContext(workflows[0].name, params);
    const startedAtMs = Date.now();
    const start = performance.now();
    let outcome: TransitionTrace['outcome'] = 'error';
    try {
      const result = await this.executeAttempt(params, workflows, retries);
      outcome = result.status;
      if (context && outcome === 'retry') {
        this.sendTelemetry(() => telemetry.log({ ...context, kind: 'retry_requested' }));
      }
      return result;
    } finally {
      const durationMs = performance.now() - start;
      this.sendTelemetry(() => telemetry.trace({ ...context, startedAtMs, durationMs, outcome }));
    }
  }

  private sendTelemetry(send: () => void | Promise<void>): void {
    try {
      const pending = send();
      if (pending) void pending.catch(() => {});
    } catch {
      // Telemetry cannot change a workflow outcome.
    }
  }

  private log(params: WorkflowEvent, workflow: string, fact: TransitionFact): void {
    const { telemetry } = this;
    if (telemetry) this.sendTelemetry(() => telemetry.log({ ...this.telemetryContext(workflow, params), ...fact }));
  }

  private telemetryContext(
    workflow: string,
    { event, attempt, urn, eventId }: WorkflowEvent,
  ): TransitionTelemetryContext {
    return { workflow, event, attempt, urn, eventId };
  }

  /** Settle with the handler, or with the abort reason once its timeout, lease loss or cancellation fires. */
  private async runUntilAborted(
    run: () => Promise<unknown>,
    controller: AbortController,
    timeout: Duration | undefined,
    event: string,
  ): Promise<unknown> {
    const timeoutMs = timeout && durationToMs(timeout);
    const timer =
      timeoutMs === undefined
        ? undefined
        : setTimeout(() => controller.abort(new HandlerTimeoutException(event, timeoutMs)), timeoutMs);
    const { promise: aborted, reject } = Promise.withResolvers<never>();
    const onAbort = () => reject(controller.signal.reason);
    controller.signal.addEventListener('abort', onAbort, { once: true });
    try {
      return await Promise.race([run(), aborted]);
    } finally {
      clearTimeout(timer);
      controller.signal.removeEventListener('abort', onAbort);
    }
  }

  private async executeAttempt(
    params: WorkflowEvent,
    workflows: RegisteredWorkflow[],
    retries: boolean,
  ): Promise<TransitResult | RetryRequest> {
    const { claim, route } = await this.claimRoute(params, workflows);
    const { urn, event, eventId } = params;
    route.logger.log(`Handling workflow event ${event}`, {
      urn,
      eventId,
      handler: route.handlerName,
      version: route.version,
    });

    let receipt: TransitionReceipt<unknown>;
    if (claim.kind === 'completed') {
      const { completion } = claim.receipt;
      await this.recordHistory(claim.receipt);
      this.log(params, route.definition.name, { kind: 'receipt_replayed', outcome: completion.kind });
      receipt = { ...claim.receipt, completion: await this.coded(completion, 'decode') };
    } else {
      const outcome = await this.orRelease(claim, () => this.runTransition(claim, route, params, retries));
      if (outcome.kind === 'idle' || outcome.kind === 'retry') {
        await this.releaseClaim(claim, outcome.kind === 'retry' ? { cause: outcome.cause } : undefined);
        return outcome.result;
      }
      receipt = await this.commitTransition(claim, route, params, outcome);
    }

    const result = await this.resolveReceipt(params, route, receipt);
    return receipt.history ? { ...result, history: receipt.history } : result;
  }

  /** Validate the event ID, claim the entity for this event, and pick the route of the definition version it runs. */
  private async claimRoute(params: WorkflowEvent, workflows: RegisteredWorkflow[]) {
    const { urn, event, eventId } = params;
    if (typeof eventId !== 'string' || !eventId.trim()) {
      throw new BadRequestException('A stable workflow eventId is required');
    }

    const workflow = this.oneWorkflow(event, workflows);
    const { entityService } = workflow;
    // Keyed by event and ID: reusing an ID for another event on the entity cannot replay the first event's receipt.
    const claim = await firstValueFrom(entityService.claimTransition(urn, JSON.stringify([event, eventId])));
    if (claim.kind === 'missing') throw new EntityNotFoundException(urn);
    if (claim.kind === 'cancelled') throw new WorkflowCancelledException();
    if (claim.kind === 'busy') {
      this.log(params, workflow.name, { kind: 'claim_busy' });
      throw new EntityBusyException(urn);
    }

    // An entity stays on the definition version it was created with; the app stamps it at create().
    const version = entityService.version?.(claim.kind === 'completed' ? claim.receipt.entity : claim.entity) ?? 1;
    const route = workflow.versions.get(version);
    if (!route) {
      if (claim.kind === 'acquired') await this.releaseClaim(claim);
      throw new UnknownWorkflowEventException(
        event,
        `Workflow ${workflow.name} version ${version} does not handle event ${event}`,
      );
    }
    return { claim, route };
  }

  /** Pick the transition the entity's state allows and run its handler. The caller owns the claim. */
  private async runTransition(
    claim: AcquiredClaim,
    route: WorkflowRoute,
    params: WorkflowEvent,
    retries: boolean,
  ): Promise<AttemptOutcome> {
    const { entity } = claim;
    const { urn, event, eventId } = params;
    const { definition, instance, defaultHandler, entityService, handlerName, handler, logger, router } = route;
    // The retry budget, while this attempt is not its last.
    const retryConfig =
      retries && route.retryConfig && params.attempt + 1 < route.retryConfig.maxAttempts
        ? route.retryConfig
        : undefined;

    const state = entityService.status(entity);
    // shortcut: a timeout is stale only once the entity leaves its state; re-entering the same idle state before
    // an old deadline lets that deadline expire the new visit. Give each visit its own state when that matters.
    if (params.timeoutOf !== undefined && params.timeoutOf !== state) {
      throw new StaleTimeoutException(event, params.timeoutOf);
    }
    const payload = await router.validatePayload(params.payload, instance, handlerName);
    const { transition, hasEventStateMatch } = router.findValidTransition(entity, payload);
    if (!transition) {
      if (hasEventStateMatch && router.isInIdleStatus(entity)) {
        return { kind: 'idle', result: this.idleResult(route, urn, eventId, state) };
      }
      await defaultHandler?.call(instance, entity, event, payload);
      throw new NoMatchingTransitionException(event, state);
    }

    const controller = new AbortController();
    const execution: WorkflowExecution = {
      signal: controller.signal,
      heartbeat: async () => {
        controller.signal.throwIfAborted();
        if (!claim.renew) throw new LeaseRenewalUnsupportedException();
        try {
          await firstValueFrom(claim.renew(), { defaultValue: undefined });
          if (entityService.cancellation && (await firstValueFrom(entityService.cancellation.isRequested(urn)))) {
            throw new WorkflowCancelledException();
          }
        } catch (error) {
          controller.abort(error);
          throw error;
        }
      },
    };
    const args = router.handlerArgs(entity, payload, instance, handlerName, eventId, execution);
    try {
      const output = await this.runUntilAborted(() => handler.apply(instance, args), controller, route.timeout, event);
      return { kind: 'applied', from: state, to: transition.to, output };
    } catch (cause) {
      // Neither is the handler's failure: a cancelled entity takes no failure commit, and a heartbeat the store
      // could not answer says nothing about the handler. The claim is released; the delivery is dropped or retried.
      const heartbeatFailed = controller.signal.aborted && !(cause instanceof HandlerTimeoutException);
      if (cause instanceof WorkflowCancelledException || heartbeatFailed) throw cause;
      const warn = (outcome: string) =>
        logger.warn('Workflow handler failed', {
          urn,
          eventId,
          attempt: params.attempt,
          outcome,
          error: this.errorSummary(cause),
        });
      if (cause instanceof UnretriableException || !retryConfig) {
        const completion = cause instanceof UnretriableException ? 'unretriable' : 'exhausted';
        warn(completion);
        return { kind: 'failed', from: state, to: definition.states.failed, completion, cause };
      }
      warn('retry');
      const delayMs = RetryBackoff.calculateDelay(params.attempt, retryConfig);
      return { kind: 'retry', result: { status: 'retry', delayMs }, cause };
    }
  }

  /** Commit a finished handler attempt and record its history. A commit that cannot complete releases the claim. */
  private async commitTransition(
    claim: AcquiredClaim,
    route: WorkflowRoute,
    params: WorkflowEvent,
    outcome: Extract<AttemptOutcome, { kind: 'applied' | 'failed' }>,
  ): Promise<TransitionReceipt<unknown>> {
    const { urn, payload, event, eventId } = params;
    const { definition, logger } = route;
    const { from, to } = outcome;
    const completion: TransitionCompletion =
      outcome.kind === 'applied' ? { kind: 'applied', output: outcome.output } : { kind: outcome.completion };

    const committed = await this.orRelease(claim, async () => {
      const history: WorkflowHistoryEntry | undefined = this.history && {
        workflow: definition.name,
        event,
        eventId,
        urn,
        from,
        to,
        outcome: completion.kind,
        attempt: params.attempt,
        committedAtMs: Date.now(),
        ...(outcome.kind === 'failed' && { error: this.errorSummary(outcome.cause) }),
        ...(definition.history?.payload && { payload: this.codec ? await this.codec.encode(payload) : payload }),
      };
      const stored = await this.coded(completion, 'encode');
      try {
        return await firstValueFrom(claim.commit(to, stored, history));
      } catch (error) {
        this.log(params, definition.name, { kind: 'commit_unconfirmed' });
        if (outcome.kind === 'applied') throw error;
        throw this.transitionFailure('Could not record workflow handler failure', outcome.cause, error);
      }
    });

    if (this.history && !committed.history) {
      logger.error(
        'Entity service did not store the workflow history entry; commit() must accept it as its third argument',
        { urn, eventId },
      );
    }
    this.log(params, definition.name, { kind: 'transition_committed', from, to, outcome: completion.kind });
    logger.log('Workflow transition committed', { urn, eventId, outcome: completion.kind });
    await this.recordHistory(committed);
    if (outcome.kind === 'failed' && outcome.completion === 'exhausted') {
      throw new RetryExhaustedException(event, { cause: outcome.cause });
    }
    // The handler's own output, not the stored one: only a replay has to decode.
    return { ...committed, completion };
  }

  /** Receipts hold only encoded outputs; the store never sees plaintext. */
  private async coded(completion: TransitionCompletion, direction: 'encode' | 'decode'): Promise<TransitionCompletion> {
    if (!this.codec || completion.kind !== 'applied' || completion.output === undefined) return completion;
    return { kind: 'applied', output: await this.codec[direction](completion.output) };
  }

  /** Run a step under the claim; a step that throws releases it. */
  private async orRelease<T>(claim: AcquiredClaim, step: () => Promise<T>): Promise<T> {
    try {
      return await step();
    } catch (cause) {
      await this.releaseClaim(claim, { cause });
      throw cause;
    }
  }

  /** Release a claim that will not commit. A failed release is joined with `failure`, the reason it was dropped. */
  private async releaseClaim(claim: AcquiredClaim, failure?: { cause: unknown }): Promise<void> {
    try {
      await firstValueFrom(claim.release(), { defaultValue: undefined });
    } catch (error) {
      if (!failure) throw error;
      throw this.transitionFailure('Could not release workflow transition claim', failure.cause, error);
    }
  }

  private transitionFailure(message: string, cause: unknown, storageError: unknown): AggregateError {
    const diagnostic = cause instanceof Error ? `${message}: ${cause.message}` : message;
    return new AggregateError([cause, storageError], diagnostic, { cause });
  }

  private errorSummary(cause: unknown): NonNullable<WorkflowHistoryEntry['error']> {
    if (cause instanceof Error) return { name: cause.name, message: cause.message };
    try {
      return { name: 'Error', message: String(cause) };
    } catch {
      return { name: 'Error', message: 'Unprintable thrown value' };
    }
  }

  /** The ID of an event the engine derives from another, so a replay derives the same one. */
  private derivedEventId(kind: 'continue' | 'timeout', eventId: string, discriminator: string | number): string {
    return createHash('sha256')
      .update(JSON.stringify([`nestflow:${kind}`, eventId, discriminator]))
      .digest('hex');
  }

  /** Hand the entry to the host before the adapter sees the result, so redelivery retries it. */
  private async recordHistory({ history }: TransitionReceipt<unknown>): Promise<void> {
    const record = history && this.history?.record?.(history);
    if (record) await firstValueFrom(record, { defaultValue: undefined });
  }

  private async resolveReceipt(
    { event, eventId, urn }: Pick<WorkflowEvent, 'event' | 'eventId' | 'urn'>,
    route: WorkflowRoute,
    receipt: TransitionReceipt<unknown>,
  ): Promise<TransitResult> {
    const { definition, entityService, router } = route;
    const { entity, completion } = receipt;
    const state = entityService.status(entity);
    if (completion.kind === 'exhausted') throw new RetryExhaustedException(event);
    const output =
      completion.kind === 'applied' && completion.output !== undefined ? { output: completion.output } : {};
    if (completion.kind === 'unretriable' || definition.states.finals.includes(state)) {
      return { status: 'final', state, ...output };
    }
    if (entityService.cancellation && (await firstValueFrom(entityService.cancellation.isRequested(urn)))) {
      throw new WorkflowCancelledException();
    }
    if (router.isInIdleStatus(entity)) return { ...this.idleResult(route, urn, eventId, state), ...output };

    const { transition: nextTransition } = router.findValidTransition(entity, completion.output, {
      skipEventCheck: true,
    });
    if (!nextTransition)
      return { status: 'no_transition', state, timeout: definition.defaultCallbackTimeout, ...output };

    const nextEvent = Array.isArray(nextTransition.event) ? nextTransition.event[0] : nextTransition.event;
    return {
      status: 'continued',
      nextEvent: {
        event: nextEvent,
        workflow: definition.name,
        urn,
        eventId: this.derivedEventId('continue', eventId, nextEvent),
        payload: completion.output,
        attempt: 0,
      },
    };
  }

  /** An idle result; a state with `onTimeout` also carries the timeout event. */
  private idleResult(
    { definition, router }: WorkflowRoute,
    urn: string | number,
    eventId: string,
    state: string | number,
  ): IdleResult {
    const timeout = router.getIdleTimeout(state) ?? definition.defaultCallbackTimeout;
    const onTimeout = router.getIdleTimeoutEvent(state);
    if (onTimeout === undefined) return { status: 'idle', state, timeout };
    return {
      status: 'idle',
      state,
      timeout,
      timeoutEvent: {
        event: onTimeout,
        workflow: definition.name,
        urn,
        eventId: this.derivedEventId('timeout', eventId, state),
        attempt: 0,
        timeoutOf: state,
      },
    };
  }
}
