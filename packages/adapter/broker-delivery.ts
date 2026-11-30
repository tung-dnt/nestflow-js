import { durationToMs, type WorkflowEvent } from '@/core';
import { InvalidPayloadException } from '@/exception/invalid-payload.exception';
import { StaleTimeoutException } from '@/exception/stale-timeout.exception';
import { RedeliveryExhaustedException } from '@/exception/redelivery-exhausted.exception';
import { RetryExhaustedException } from '@/exception/retry-exhausted.exception';
import { UnknownWorkflowEventException } from '@/exception/unknown-workflow-event.exception';
import { WorkflowCancelledException } from '@/exception/workflow-cancelled.exception';
import { InvalidWorkflowMessageError, type WorkflowMessageResult } from './message-workflow.adapter';

export type WorkflowConsumer = (raw: unknown) => Promise<WorkflowMessageResult>;

/** App-owned delayed delivery (a delay queue, scheduled enqueue, Cloud Tasks, EventBridge Scheduler). */
export type PublishDelayed = (event: WorkflowEvent<unknown>, delayMs: number) => Promise<void>;

/** Redelivering these to the same deployment cannot change the outcome, so they go to the dead-letter target. */
export function isPermanentDeliveryError(error: unknown): boolean {
  return (
    error instanceof SyntaxError ||
    error instanceof InvalidWorkflowMessageError ||
    error instanceof InvalidPayloadException ||
    error instanceof UnknownWorkflowEventException ||
    error instanceof RetryExhaustedException ||
    error instanceof RedeliveryExhaustedException
  );
}

/**
 * Run the consumer, then hand off its next message, so the broker acknowledges only after
 * the handoff. A crash in between redelivers the message, which replays the receipt and
 * publishes the same continuation event ID again, or repeats at most one retry attempt.
 * An idle result with a timeout event schedules it after the idle timeout; a duplicate replays its receipt.
 */
export async function deliverWorkflowMessage(
  consume: WorkflowConsumer,
  publish: (event: WorkflowEvent<unknown>) => Promise<void>,
  publishDelayed: PublishDelayed,
  raw: unknown,
): Promise<void> {
  let result: WorkflowMessageResult;
  try {
    result = await consume(raw);
  } catch (error) {
    // A cancelled entity, or one that left the state a timeout expires, accepts no such work, so redelivery cannot help.
    if (error instanceof WorkflowCancelledException || error instanceof StaleTimeoutException) return;
    throw error;
  }
  if (result.status === 'continued') await publish(result.nextEvent);
  if (result.status === 'retry') await publishDelayed(result.nextEvent, result.delayMs);
  if (result.status === 'idle' && result.timeoutEvent && result.timeout) {
    await publishDelayed(result.timeoutEvent, durationToMs(result.timeout));
  }
}
