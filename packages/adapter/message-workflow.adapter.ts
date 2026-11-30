import {
  catchError,
  concatMap,
  defer,
  EMPTY,
  expand,
  filter,
  map,
  of,
  take,
  throwError,
  timer,
  type Observable,
} from 'rxjs';
import type { WorkflowEvent, OrchestratorService, TransitResult } from '@/core';
import { EntityBusyException } from '@/exception/entity-busy.exception';
import { EntityNotFoundException } from '@/exception/entity-not-found.exception';
import { NoMatchingTransitionException } from '@/exception/no-matching-transition.exception';
import { RedeliveryExhaustedException } from '@/exception/redelivery-exhausted.exception';
import { BadRequestException } from '@nestjs/common';

/** The broker message is malformed, rather than rejected by the workflow engine. */
export class InvalidWorkflowMessageError extends BadRequestException {}

/** `retry`: publish `nextEvent` after `delayMs`, then acknowledge the original. */
export type WorkflowMessageResult = TransitResult | { status: 'retry'; nextEvent: WorkflowEvent; delayMs: number };

// shortcut: fixed deferral policy (1 s doubling to 60 s, 8 deferrals ≈ 3 min), make it an option when a host needs longer.
const MAX_REDELIVERIES = 8;

// Two non-idle states that point at each other would otherwise loop forever.
const MAX_CONTINUATIONS = 1000;

/**
 * Process one attempt from a decoded broker message. The producer must supply its stable eventId.
 * A handler retry returns the same eventId with the next `attempt`, so backoff never holds the broker lock.
 * A busy entity, a missing entity or an unmatched transition returns a deferred copy with the next `redelivery`;
 * after {@link MAX_REDELIVERIES} the message fails with {@link RedeliveryExhaustedException}.
 */
export function processWorkflowMessage(
  orchestrator: OrchestratorService,
  raw: unknown,
): Observable<WorkflowMessageResult> {
  return defer(() => {
    const event = parseMessage(raw);
    return orchestrator.transitAttempt(event).pipe(
      map((result): WorkflowMessageResult =>
        result.status === 'retry'
          ? { status: 'retry', nextEvent: { ...event, attempt: event.attempt + 1 }, delayMs: result.delayMs }
          : result,
      ),
      catchError((error: unknown) => {
        const transient =
          error instanceof EntityBusyException ||
          error instanceof EntityNotFoundException ||
          error instanceof NoMatchingTransitionException;
        if (!transient) return throwError(() => error);
        const redelivery = event.redelivery ?? 0;
        if (redelivery >= MAX_REDELIVERIES)
          return throwError(() => new RedeliveryExhaustedException(event.event, error));
        return of<WorkflowMessageResult>({
          status: 'retry',
          nextEvent: { ...event, redelivery: redelivery + 1 },
          delayMs: Math.min(1000 * 2 ** redelivery, 60_000),
        });
      }),
    );
  });
}

function parseMessage(raw: unknown): WorkflowEvent<unknown> {
  if (!isMessageObject(raw)) throw new InvalidWorkflowMessageError('Expected a workflow event object');

  const eventId = Object.hasOwn(raw, 'eventId') ? raw.eventId : undefined;
  if (typeof eventId !== 'string' || !eventId.trim()) {
    throw new InvalidWorkflowMessageError('A stable workflow eventId is required');
  }
  const event = Object.hasOwn(raw, 'event') ? raw.event : undefined;
  if (typeof event !== 'string' || !event.trim()) {
    throw new InvalidWorkflowMessageError('A workflow event name is required');
  }
  const urn = Object.hasOwn(raw, 'urn') ? raw.urn : undefined;
  if ((typeof urn !== 'string' || !urn.trim()) && (typeof urn !== 'number' || !Number.isFinite(urn))) {
    throw new InvalidWorkflowMessageError('A workflow entity urn is required');
  }
  const attempt = Object.hasOwn(raw, 'attempt') ? raw.attempt : 0;
  if (typeof attempt !== 'number' || !Number.isSafeInteger(attempt) || attempt < 0) {
    throw new InvalidWorkflowMessageError('A workflow attempt must be a non-negative integer');
  }
  const redelivery = Object.hasOwn(raw, 'redelivery') ? raw.redelivery : 0;
  if (typeof redelivery !== 'number' || !Number.isSafeInteger(redelivery) || redelivery < 0) {
    throw new InvalidWorkflowMessageError('A workflow redelivery count must be a non-negative integer');
  }
  const timeoutOf = Object.hasOwn(raw, 'timeoutOf') ? raw.timeoutOf : undefined;
  if (timeoutOf !== undefined && typeof timeoutOf !== 'string' && typeof timeoutOf !== 'number') {
    throw new InvalidWorkflowMessageError('A workflow timeoutOf state must be a string or number');
  }
  const workflow = Object.hasOwn(raw, 'workflow') ? raw.workflow : undefined;
  if (workflow !== undefined && (typeof workflow !== 'string' || !workflow.trim())) {
    throw new InvalidWorkflowMessageError('A workflow name must be a non-empty string');
  }
  return {
    event,
    eventId,
    urn,
    payload: Object.hasOwn(raw, 'payload') ? raw.payload : undefined,
    attempt,
    ...(workflow !== undefined && { workflow }),
    ...(redelivery > 0 && { redelivery }),
    ...(timeoutOf !== undefined && { timeoutOf }),
  };
}

function isMessageObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Follow automatic continuations (at most 1000 per call) and return at the first terminal state or external-input wait. */
export function runInProcess(
  orchestrator: OrchestratorService,
  event: WorkflowEvent<unknown>,
): Observable<Exclude<TransitResult, { status: 'continued' }>> {
  return defer(() => attemptInProcess(orchestrator, event)).pipe(
    // expand's index counts the results so far, which is the continuations already followed.
    expand((result, followed) => {
      if (result.status !== 'continued') return EMPTY;
      if (followed >= MAX_CONTINUATIONS) {
        return throwError(
          () =>
            new Error(
              `Stopped after ${MAX_CONTINUATIONS} automatic continuations; last event: ${result.nextEvent.event}`,
            ),
        );
      }
      return attemptInProcess(orchestrator, result.nextEvent);
    }),
    filter((result) => result.status !== 'continued'),
    take(1),
  );
}

/** In-process retries wait in memory: there is no broker to hand the next attempt to. */
function attemptInProcess(orchestrator: OrchestratorService, event: WorkflowEvent<unknown>): Observable<TransitResult> {
  return orchestrator
    .transitAttempt(event)
    .pipe(
      concatMap((result) =>
        result.status === 'retry'
          ? timer(result.delayMs).pipe(
              concatMap(() => attemptInProcess(orchestrator, { ...event, attempt: event.attempt + 1 })),
            )
          : of(result),
      ),
    );
}
