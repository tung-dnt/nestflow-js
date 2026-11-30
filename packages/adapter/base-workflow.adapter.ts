import { OrchestratorService, type WorkflowEvent, type TransitResult } from '@/core';

// A cycle of automatic transitions would otherwise loop, and checkpoint, forever.
const MAX_CONTINUATIONS = 1000;

/**
 * Abstract base for workflow adapters.
 *
 * Owns the orchestration loop — call `transit()`, dispatch by status, repeat.
 * Concrete adapters override the handler methods to plug in infrastructure
 * (checkpointing, callbacks, queues, HTTP responses, etc.).
 *
 * @typeParam TContext  - Adapter-specific execution context (e.g. DurableContextLike)
 * @typeParam TResult   - The value returned when the workflow completes
 */
export abstract class BaseWorkflowAdapter<TContext, TResult> {
  constructor(protected readonly orchestrator: OrchestratorService) {}

  /**
   * Run the workflow loop until a final state is reached. More than 1000 `continued` results in a row throw:
   * an idle or `no_transition` result starts the count again, so a long-lived entity can keep taking external events.
   */
  protected async runWorkflowLoop(initialEvent: WorkflowEvent, ctx: TContext): Promise<TResult> {
    let currentEvent = initialEvent;
    let iteration = 0;
    let continuations = 0;

    while (true) {
      const result = await this.executeTransit(currentEvent, iteration, ctx);
      continuations = result.status === 'continued' ? continuations + 1 : 0;

      switch (result.status) {
        case 'final':
          return this.onFinal(result, currentEvent, ctx);

        case 'idle':
          currentEvent = await this.onIdle(result, currentEvent, iteration, ctx);
          break;

        case 'continued':
          if (continuations > MAX_CONTINUATIONS) {
            throw new Error(
              `Stopped after ${MAX_CONTINUATIONS} automatic continuations; last event: ${result.nextEvent.event}`,
            );
          }
          currentEvent = await this.onContinued(result, iteration, ctx);
          break;

        case 'no_transition':
          currentEvent = await this.onNoTransition(result, currentEvent, iteration, ctx);
          break;
      }

      iteration++;
      const handoff = await this.handOff(result, currentEvent, iteration, ctx);
      if (handoff !== undefined) return handoff;
    }
  }

  /**
   * Called with the next event before it runs. Return a result to end this run and leave `next` to another
   * execution, e.g. to bound a long-lived entity's history. The default keeps looping.
   */
  protected async handOff(
    _previous: TransitResult,
    _next: WorkflowEvent,
    _iteration: number,
    _ctx: TContext,
  ): Promise<TResult | undefined> {
    return undefined;
  }

  // ─── Abstract hooks ────────────────────────────────────────────────

  /** Execute a single transit step (may include retry, checkpointing, etc.) */
  protected abstract executeTransit(event: WorkflowEvent, iteration: number, ctx: TContext): Promise<TransitResult>;

  /** Workflow reached a terminal state — return the final result. */
  protected abstract onFinal(
    result: Extract<TransitResult, { status: 'final' }>,
    event: WorkflowEvent,
    ctx: TContext,
  ): TResult;

  /** Entity is idle — wait for an external callback and return the next event. */
  protected abstract onIdle(
    result: Extract<TransitResult, { status: 'idle' }>,
    event: WorkflowEvent,
    iteration: number,
    ctx: TContext,
  ): Promise<WorkflowEvent>;

  /** Auto-transition found — checkpoint if needed and return the next event. */
  protected abstract onContinued(
    result: Extract<TransitResult, { status: 'continued' }>,
    iteration: number,
    ctx: TContext,
  ): Promise<WorkflowEvent>;

  /** No unambiguous transition — wait for an explicit external event. */
  protected abstract onNoTransition(
    result: Extract<TransitResult, { status: 'no_transition' }>,
    event: WorkflowEvent,
    iteration: number,
    ctx: TContext,
  ): Promise<WorkflowEvent>;
}
