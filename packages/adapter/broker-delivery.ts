import type { IWorkflowEvent } from '@/core';
import { RedeliveryExhaustedException } from '@/exception/redelivery-exhausted.exception';
import { RetryExhaustedException } from '@/exception/retry-exhausted.exception';
import { UnknownWorkflowEventException } from '@/exception/unknown-workflow-event.exception';
import { WorkflowCancelledException } from '@/exception/workflow-cancelled.exception';
import { InvalidWorkflowMessageError, type WorkflowMessageResult } from './message-workflow.adapter';

export type WorkflowConsumer = (raw: unknown) => Promise<WorkflowMessageResult>;

/** App-owned delayed delivery (a delay queue, scheduled enqueue, Cloud Tasks, EventBridge Scheduler). */
export type PublishDelayed = (event: IWorkflowEvent<unknown>, delayMs: number) => Promise<void>;

/** Redelivering these to the same deployment cannot change the outcome, so they go to the dead-letter target. */
export function isPermanentDeliveryError(error: unknown): boolean {
  return (
    error instanceof SyntaxError ||
    error instanceof InvalidWorkflowMessageError ||
    error instanceof UnknownWorkflowEventException ||
    error instanceof RetryExhaustedException ||
    error instanceof RedeliveryExhaustedException
  );
}

/**
 * Run the consumer, then hand off its next message, so the broker acknowledges only after
 * the handoff. A crash in between redelivers the message, which replays the receipt and
 * publishes the same continuation event ID again, or repeats at most one retry attempt.
 */
export async function deliverWorkflowMessage(
  consume: WorkflowConsumer,
  publish: (event: IWorkflowEvent<unknown>) => Promise<void>,
  publishDelayed: PublishDelayed,
  raw: unknown,
): Promise<void> {
  let result: WorkflowMessageResult;
  try {
    result = await consume(raw);
  } catch (error) {
    // A cancelled entity accepts no further work, so redelivery cannot help.
    if (error instanceof WorkflowCancelledException) return;
    throw error;
  }
  if (result.status === 'continued') await publish(result.nextEvent);
  if (result.status === 'retry') await publishDelayed(result.nextEvent, result.delayMs);
}
