import type { Duration } from './shared.type';
import type { IWorkflowEvent } from './workflow-event.interface';
import type { WorkflowHistoryEntry } from './workflow-history.interface';

/**
 * Discriminated union returned by {@link OrchestratorService.transit}.
 *
 * Each variant tells the caller what happened and what to do next:
 *
 * | Status          | Meaning                                            |
 * |-----------------|----------------------------------------------------|
 * | `final`         | Entity reached a terminal state — workflow done.   |
 * | `idle`          | Entity is idle, waiting for an external callback.  |
 * | `continued`     | Auto-transition found — feed `nextEvent` back in.  |
 * | `no_transition` | No unambiguous next step — wait for explicit event.|
 *
 * Adapters consume this via `BaseWorkflowAdapter` handler methods or a
 * manual `switch` on `result.status`. `history` is the committed entry when a
 * `WORKFLOW_HISTORY` provider is registered, so checkpointing adapters store it.
 * `output` is the committed handler's return value; a receipt replay returns the same value.
 */
export type TransitResult = (
  | { status: 'final'; state: string | number; output?: unknown }
  | {
      status: 'idle';
      state: string | number;
      timeout?: Duration;
      output?: unknown;
      /** Deliver this when `timeout` passes without another event; set when the idle state declares `onTimeout`. */
      timeoutEvent?: IWorkflowEvent;
    }
  | { status: 'continued'; nextEvent: IWorkflowEvent }
  | { status: 'no_transition'; state: string | number; timeout?: Duration; output?: unknown }
) & { history?: WorkflowHistoryEntry };

/** A handler attempt failed with budget left: deliver the same `eventId` with `attempt + 1` after `delayMs`. */
export type RetryRequest = { status: 'retry'; delayMs: number };
