import {
  durationToMs,
  getRetryKey,
  WORKFLOW_DEFAULT_EVENT,
  WORKFLOW_DEFINITION_KEY,
  WORKFLOW_HANDLER_KEY,
  type Duration,
  type IBackoffRetryConfig,
  type IWorkflowDefaultRoute,
  type IWorkflowDefinition,
  type IWorkflowEntity,
  type IWorkflowHandler,
  type TDefaultHandler,
  RetryBackoff,
  type PayloadCodec,
  type RetryRequest,
  type TransitResult,
  type TransitionCompletion,
  type TransitionReceipt,
  type WorkflowExecution,
} from '@/core';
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
import { DiscoveryService, ModuleRef } from '@nestjs/core';
import { createHash } from 'node:crypto';
import { defer, firstValueFrom, type Observable } from 'rxjs';
import type { IWorkflowEvent } from '../types/workflow-event.interface';
import {
  WORKFLOW_TELEMETRY,
  type TransitionTelemetryContext,
  type TransitionTrace,
  type WorkflowTelemetry,
} from '../types/workflow-telemetry.interface';
import { WORKFLOW_HISTORY, type WorkflowHistory, type WorkflowHistoryEntry } from '../types/workflow-history.interface';
// Imported from its module, not the barrel: decorator metadata reads the token while the barrel is still loading.
import { WORKFLOW_PAYLOAD_CODEC } from '../types/shared.type';
import { StateRouterHelperFactory } from './router.factory';
import type { RouterService } from './router.service';

function transitionFailure(message: string, cause: unknown, storageError: unknown): AggregateError {
  const diagnostic = cause instanceof Error ? `${message}: ${cause.message}` : message;
  return new AggregateError([cause, storageError], diagnostic, { cause });
}

function errorSummary(cause: unknown): NonNullable<WorkflowHistoryEntry['error']> {
  if (cause instanceof Error) return { name: cause.name, message: cause.message };
  try {
    return { name: 'Error', message: String(cause) };
  } catch {
    return { name: 'Error', message: 'Unprintable thrown value' };
  }
}

/**
 * Central orchestration engine that discovers workflow definitions at startup
 * and routes incoming {@link IWorkflowEvent}s to the correct handler.
 *
 * Registered automatically by {@link WorkflowModule.register}. Adapters
 * (and application code) call {@link transit} to trigger state transitions
 * and receive a {@link TransitResult} describing the outcome.
 */
@Injectable()
export class OrchestratorService implements OnModuleInit {
  /** Event name → handlers, one per workflow name and definition version, built once during `onModuleInit`. */
  private routes = new Map<string, IWorkflowDefaultRoute[]>();
  private readonly logger = new Logger(OrchestratorService.name);

  constructor(
    private readonly discoveryService: DiscoveryService,
    private readonly routerHelperFactory: StateRouterHelperFactory,
    @Optional() @Inject(WORKFLOW_TELEMETRY) private readonly telemetry?: WorkflowTelemetry,
    @Optional() @Inject(WORKFLOW_HISTORY) private readonly history?: WorkflowHistory,
    @Optional() @Inject(WORKFLOW_PAYLOAD_CODEC) private readonly codec?: PayloadCodec,
  ) {}

  onModuleInit() {
    const providers = this.discoveryService.getProviders();
    for (const provider of providers) {
      const { instance } = provider;
      if (!instance?.constructor) continue;

      const [workflowDefinition, handlerStore, defaultHandler] = [
        Reflect.getMetadata(WORKFLOW_DEFINITION_KEY, instance.constructor) as
          | IWorkflowDefinition<unknown, string, string | number>
          | undefined,
        Reflect.getMetadata(WORKFLOW_HANDLER_KEY, instance.constructor) as IWorkflowHandler[] | undefined,
        Reflect.getMetadata(WORKFLOW_DEFAULT_EVENT, instance.constructor) as TDefaultHandler<unknown> | undefined,
      ];

      if (!workflowDefinition) continue;

      const events = new Set(handlerStore?.map((handler) => handler.event));
      for (const transition of workflowDefinition.transitions) {
        const transitionEvents = Array.isArray(transition.event) ? transition.event : [transition.event];
        if (transitionEvents.length === 0) {
          throw new Error(`Empty transition event list in workflow: ${workflowDefinition.name}`);
        }
        for (const event of transitionEvents) {
          if (!events.has(event)) {
            throw new Error(`No handler registered for event: ${event} in workflow: ${workflowDefinition.name}`);
          }
        }
      }
      for (const entry of workflowDefinition.states.idles) {
        if (typeof entry !== 'object' || entry === null || !('onTimeout' in entry) || entry.onTimeout === undefined) {
          continue;
        }
        const { state, onTimeout } = entry;
        const accepted = workflowDefinition.transitions.some(
          (transition) =>
            (Array.isArray(transition.from) ? transition.from : [transition.from]).includes(state) &&
            (Array.isArray(transition.event) ? transition.event : [transition.event]).includes(onTimeout),
        );
        if (!accepted) {
          throw new Error(
            `No transition accepts timeout event ${onTimeout} from idle state ${state} in workflow: ${workflowDefinition.name}`,
          );
        }
        if (!(entry.timeout ?? workflowDefinition.defaultCallbackTimeout)) {
          throw new Error(
            `Idle state ${state} sets onTimeout without a timeout or defaultCallbackTimeout in workflow: ${workflowDefinition.name}`,
          );
        }
      }
      if (!handlerStore?.length) continue;

      const workflowModule = provider.host;
      const entityToken = workflowDefinition.entityService;
      const entityService = workflowModule
        ?.getProviderByKey<ModuleRef>(ModuleRef)
        ?.instance.get<IWorkflowEntity>(entityToken, { strict: true });
      if (!entityService) {
        throw new Error(
          `Entity service ${entityToken} is not provided in the module of workflow: ${workflowDefinition.name}`,
        );
      }
      if (typeof entityService.claimTransition !== 'function') {
        throw new Error(`Entity service for workflow ${workflowDefinition.name} must implement claimTransition`);
      }
      const logger = new Logger(`Router::${workflowDefinition.name}`);
      const owner =
        workflowModule?.getProviderByKey<OrchestratorService | undefined>(OrchestratorService)?.instance ?? this;

      const version = workflowDefinition.version ?? 1;
      for (const handler of handlerStore) {
        const routes = this.routes.get(handler.event) ?? [];
        const sameWorkflow = routes.filter((route) => route.definition.name === workflowDefinition.name);
        if (sameWorkflow.some((route) => route.version === version)) {
          throw new Error(
            `Duplicate workflow event handler detected for event: ${handler.event} in workflow: ${workflowDefinition.name} version ${version}`,
          );
        }
        if (sameWorkflow.some((route) => route.entityService !== entityService)) {
          throw new Error(`Every version of workflow ${workflowDefinition.name} must use the same entity service`);
        }
        // Retrieve retry config from metadata on the handler function (not from DI container)
        const retryConfig = Reflect.getMetadata(getRetryKey(handler.name), handler.handler) as
          | IBackoffRetryConfig
          | undefined;
        if (retryConfig && (!Number.isSafeInteger(retryConfig.maxAttempts) || retryConfig.maxAttempts < 1)) {
          throw new Error(`Invalid maxAttempts for event: ${handler.event} in workflow: ${workflowDefinition.name}`);
        }

        routes.push({
          handler: handler.handler,
          definition: workflowDefinition,
          version,
          instance,
          handlerName: handler.name,
          retryConfig,
          timeout: handler.timeout,
          defaultHandler,
          entityService,
          logger,
          owner,
        });
        this.routes.set(handler.event, routes);
      }
    }
    this.logger.log(`StateRouter initialized with ${this.routes.size} routes: `, Array.from(this.routes.keys()));
  }

  /** The handlers of `event`, narrowed to `workflow` when the event names it. */
  private routesFor({ event, workflow }: Pick<IWorkflowEvent, 'event' | 'workflow'>): IWorkflowDefaultRoute[] {
    const routes = this.routes.get(event) ?? [];
    return workflow === undefined ? routes : routes.filter((route) => route.definition.name === workflow);
  }

  /** Reject an event no workflow handles, or one several workflows handle without naming one. */
  private assertOneWorkflow(event: string, routes: IWorkflowDefaultRoute[]): void {
    if (routes.length === 0) throw new UnknownWorkflowEventException(event);
    const names = new Set(routes.map((route) => route.definition.name));
    if (names.size > 1) {
      throw new UnknownWorkflowEventException(
        event,
        `Event ${event} is handled by workflows ${[...names].join(', ')}; set workflow on the event`,
      );
    }
  }

  /** Request persisted cancellation on subscription. Name `workflow` when several workflows handle `event`. */
  requestCancellation(event: string, urn: string | number, workflow?: string): Observable<boolean> {
    return defer(() => {
      const routes = this.routesFor({ event, workflow });
      this.assertOneWorkflow(event, routes);
      const cancellation = routes[0]?.entityService.cancellation;
      if (!cancellation) throw new BadRequestException('Workflow cancellation is not configured');
      return cancellation.request(urn);
    });
  }

  /** Execute one attempt per subscription. Direct callers do not schedule handler retries. */
  transit(params: IWorkflowEvent): Observable<TransitResult> {
    return defer(() => {
      const routes = this.routesFor(params);
      return (routes[0]?.owner ?? this).traceAttempt(params, routes, false) as Promise<TransitResult>;
    });
  }

  /**
   * Execute one attempt per subscription. When the handler's `@WithRetry` budget has another attempt
   * after `params.attempt`, a handler error emits a {@link RetryRequest}; the caller delivers the same
   * `eventId` with `attempt + 1` after `delayMs`. The last attempt commits the failed state.
   */
  transitAttempt(params: IWorkflowEvent): Observable<TransitResult | RetryRequest> {
    return defer(() => {
      const routes = this.routesFor(params);
      return (routes[0]?.owner ?? this).traceAttempt(params, routes, true);
    });
  }

  private async traceAttempt(
    params: IWorkflowEvent,
    routes: IWorkflowDefaultRoute[],
    retries: boolean,
  ): Promise<TransitResult | RetryRequest> {
    const route = routes[0];
    const telemetry = this.telemetry;
    if (!telemetry) return this.executeAttempt(params, retries, routes);

    const context = route && { workflow: route.definition.name, event: params.event, attempt: params.attempt };
    const startedAtMs = Date.now();
    const start = performance.now();
    let outcome: TransitionTrace['outcome'] = 'error';
    try {
      const result = await this.executeAttempt(params, retries, routes, context);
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
    params: IWorkflowEvent,
    retries: boolean,
    routes: IWorkflowDefaultRoute[],
    context?: TransitionTelemetryContext,
  ): Promise<TransitResult | RetryRequest> {
    const { urn, payload, event, eventId } = params;
    if (typeof eventId !== 'string' || !eventId.trim()) {
      throw new BadRequestException('A stable workflow eventId is required');
    }

    this.assertOneWorkflow(event, routes);
    const { entityService } = routes[0] as IWorkflowDefaultRoute;
    const claim = await firstValueFrom(entityService.claimTransition(urn, eventId));
    if (claim.kind === 'missing') throw new EntityNotFoundException(urn);
    if (claim.kind === 'cancelled') throw new WorkflowCancelledException();
    if (claim.kind === 'busy') {
      if (context) this.sendTelemetry(() => this.telemetry?.log({ ...context, kind: 'claim_busy' }));
      throw new EntityBusyException(urn);
    }

    // An entity stays on the definition version it was created with; the app stamps it at create().
    const version = entityService.version?.(claim.kind === 'completed' ? claim.receipt.entity : claim.entity) ?? 1;
    const route = routes.find((candidate) => candidate.version === version);
    if (!route) {
      if (claim.kind === 'acquired') await firstValueFrom(claim.release(), { defaultValue: undefined });
      const name = routes[0]?.definition.name;
      throw new UnknownWorkflowEventException(
        event,
        `Workflow ${name} version ${version} does not handle event ${event}`,
      );
    }
    const { definition, instance, defaultHandler, handlerName, handler, logger, retryConfig } = route;
    const canRetry = retries && retryConfig !== undefined && params.attempt + 1 < retryConfig.maxAttempts;
    const router = this.routerHelperFactory.create(event, entityService, definition);
    logger.log(`Handling workflow event ${event}`, { urn, eventId, handler: handlerName, version });

    let receipt: TransitionReceipt<unknown>;
    if (claim.kind === 'completed') {
      receipt = claim.receipt;
      if (receipt.history && receipt.history.event !== event) {
        throw new BadRequestException(
          `Event ID was already used for event: ${receipt.history.event} on this entity and cannot be reused for event: ${event}`,
        );
      }
      await this.recordHistory(receipt);
      if (context) {
        const outcome = receipt.completion.kind;
        this.sendTelemetry(() => this.telemetry?.log({ ...context, kind: 'receipt_replayed', outcome }));
      }
    } else {
      const { entity } = claim;
      let committed = false;
      let failure: { cause: unknown } | undefined;
      try {
        const state = entityService.status(entity);
        // shortcut: a timeout is stale only once the entity leaves its state; re-entering the same idle state before
        // an old deadline lets that deadline expire the new visit. Give each visit its own state when that matters.
        if (params.timeoutOf !== undefined && params.timeoutOf !== state) {
          throw new StaleTimeoutException(event, params.timeoutOf);
        }
        const { transition, hasEventStateMatch } = router.findValidTransition(entity, payload);
        if (!transition) {
          if (hasEventStateMatch && router.isInIdleStatus(entity)) {
            return this.idleResult(router, definition, urn, eventId, state);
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
        const args = await router.buildParamDecorators(entity, payload, instance, handlerName, eventId, execution);
        let completion: TransitionCompletion;
        let handlerFailure: { cause: unknown } | undefined;
        try {
          const output = await this.runUntilAborted(
            () => handler.apply(instance, args),
            controller,
            route.timeout,
            event,
          );
          completion = { kind: 'applied', output };
        } catch (cause) {
          // A cancelled entity takes no failure commit; the claim is released and the delivery dropped.
          if (cause instanceof WorkflowCancelledException) throw cause;
          const outcome = cause instanceof UnretriableException ? 'unretriable' : canRetry ? 'retry' : 'exhausted';
          logger.warn('Workflow handler failed', {
            urn,
            eventId,
            attempt: params.attempt,
            outcome,
            error: errorSummary(cause),
          });
          if (outcome === 'retry') {
            failure = { cause };
            return {
              status: 'retry',
              delayMs: retryConfig ? RetryBackoff.calculateDelay(params.attempt, retryConfig) : 0,
            };
          }
          completion = { kind: outcome };
          handlerFailure = { cause };
        }

        const targetState = completion.kind === 'applied' ? transition.to : definition.states.failed;
        const history: WorkflowHistoryEntry | undefined = this.history && {
          workflow: definition.name,
          event,
          eventId,
          urn,
          from: state,
          to: targetState,
          outcome: completion.kind,
          attempt: params.attempt,
          committedAtMs: Date.now(),
          ...(handlerFailure && { error: errorSummary(handlerFailure.cause) }),
          ...(definition.history?.payload && { payload: this.codec ? await this.codec.encode(payload) : payload }),
        };
        // Receipts and history hold only encoded payloads; the store never sees plaintext.
        const stored: TransitionCompletion =
          this.codec && completion.kind === 'applied' && completion.output !== undefined
            ? { kind: 'applied', output: await this.codec.encode(completion.output) }
            : completion;
        try {
          receipt = await firstValueFrom(claim.commit(targetState, stored, history));
          committed = true;
        } catch (error) {
          if (context) this.sendTelemetry(() => this.telemetry?.log({ ...context, kind: 'commit_unconfirmed' }));
          if (!handlerFailure) throw error;
          throw transitionFailure('Could not record workflow handler failure', handlerFailure.cause, error);
        }
        if (history && !receipt.history) {
          logger.error(
            'Entity service did not store the workflow history entry; commit() must accept it as its third argument',
            { urn, eventId },
          );
        }
        if (context) {
          this.sendTelemetry(() =>
            this.telemetry?.log({
              ...context,
              kind: 'transition_committed',
              from: state,
              to: targetState,
              outcome: completion.kind,
            }),
          );
        }
        logger.log('Workflow transition committed', { urn, eventId, outcome: completion.kind });
        await this.recordHistory(receipt);
        if (completion.kind === 'exhausted') throw handlerFailure?.cause;
      } catch (cause) {
        failure = { cause };
        throw cause;
      } finally {
        if (!committed) {
          try {
            await firstValueFrom(claim.release(), { defaultValue: undefined });
          } catch (error) {
            if (!failure) throw error;
            throw transitionFailure('Could not release workflow transition claim', failure.cause, error);
          }
        }
      }
    }

    const { completion } = receipt;
    if (this.codec && completion.kind === 'applied' && completion.output !== undefined) {
      receipt = { ...receipt, completion: { kind: 'applied', output: await this.codec.decode(completion.output) } };
    }
    const result = await this.resolveReceipt({ event, eventId, urn }, route, receipt, router);
    return receipt.history ? { ...result, history: receipt.history } : result;
  }

  /** Hand the entry to the host before the adapter sees the result, so redelivery retries it. */
  private async recordHistory({ history }: TransitionReceipt<unknown>): Promise<void> {
    const record = history && this.history?.record?.(history);
    if (record) await firstValueFrom(record, { defaultValue: undefined });
  }

  private async resolveReceipt(
    { event, eventId, urn }: Pick<IWorkflowEvent, 'event' | 'eventId' | 'urn'>,
    { definition, entityService }: IWorkflowDefaultRoute,
    receipt: TransitionReceipt<unknown>,
    router: RouterService<unknown, string, string | number>,
  ): Promise<TransitResult> {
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
    if (router.isInIdleStatus(entity))
      return { ...this.idleResult(router, definition, urn, eventId, state), ...output };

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
        eventId: createHash('sha256')
          .update(JSON.stringify(['nestflow:continue', eventId, nextEvent]))
          .digest('hex'),
        payload: completion.output,
        attempt: 0,
      },
    };
  }

  /** An idle result; a state with `onTimeout` also carries the timeout event, whose ID is derived and so replay-stable. */
  private idleResult(
    router: RouterService<unknown, string, string | number>,
    definition: IWorkflowDefaultRoute['definition'],
    urn: string | number,
    eventId: string,
    state: string | number,
  ): Extract<TransitResult, { status: 'idle' }> {
    const timeout = router.getIdleTimeout(state) ?? definition.defaultCallbackTimeout;
    const onTimeout = router.getIdleTimeoutEvent(state);
    if (onTimeout === undefined) return { status: 'idle', state, timeout };
    const timeoutEventId = createHash('sha256')
      .update(JSON.stringify(['nestflow:timeout', eventId, state]))
      .digest('hex');
    return {
      status: 'idle',
      state,
      timeout,
      timeoutEvent: {
        event: onTimeout,
        workflow: definition.name,
        urn,
        eventId: timeoutEventId,
        attempt: 0,
        timeoutOf: state,
      },
    };
  }
}
