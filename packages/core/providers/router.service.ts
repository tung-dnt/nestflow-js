import { BadRequestException } from '@nestjs/common';
import { InvalidPayloadException } from '@/exception/invalid-payload.exception';
import { WORKFLOW_PARAMS } from '../decorators/params.decorator';
import type {
  Duration,
  WorkflowTransition,
  WorkflowDefinition,
  WorkflowEntity,
  PayloadValidator,
  WorkflowExecution,
} from '../types';

/**
 * Transition-matching and entity-validation logic for one event of one workflow definition.
 *
 * Created by {@link RouterFactory}; holds no per-request state. Encapsulates the
 * rules for finding a valid transition, checking conditions, resolving idle
 * states, and building handler arguments from parameter decorators.
 *
 * @typeParam T     - Entity type
 * @typeParam Event - Event name type
 * @typeParam State - State value type
 * @internal
 */
export class RouterService<T, Event, State> {
  private readonly idles: Map<State, { timeout?: Duration; onTimeout?: Event }>;

  constructor(
    private readonly event: Event,
    private readonly entityService: Pick<WorkflowEntity, 'status'>,
    private readonly workflowDefinition: WorkflowDefinition<T, Event, State>,
    private readonly payloadValidator: PayloadValidator | null,
  ) {
    this.idles = RouterService.idleStates(workflowDefinition);
  }

  static asArray<V>(value: V | V[]): V[] {
    return Array.isArray(value) ? value : [value];
  }

  /** Idle states by state value. A bare state has no timeout or timeout event; the first entry for a state wins. */
  static idleStates<Event, State>(
    definition: Pick<WorkflowDefinition<any, Event, State>, 'states'>,
  ): Map<State, { timeout?: Duration; onTimeout?: Event }> {
    const idles = new Map<State, { timeout?: Duration; onTimeout?: Event }>();
    for (const entry of definition.states.idles) {
      const [state, idle]: [State, { timeout?: Duration; onTimeout?: Event }] =
        typeof entry === 'object' && entry !== null && 'state' in entry
          ? [entry.state as State, entry as { timeout?: Duration; onTimeout?: Event }]
          : [entry as State, {}];
      if (!idles.has(state)) idles.set(state, idle);
    }
    return idles;
  }

  /**
   * Search the workflow's transitions for a valid match given the entity's
   * current state, the incoming event, and any guard conditions.
   *
   * @param options.skipEventCheck - When `true`, matches transitions by state
   *   only (used for auto-transition after a handler completes).
   * @returns The first matching transition and whether any event+state pair matched.
   */
  findValidTransition<P>(
    entity: T,
    payload: P,
    options?: { skipEventCheck?: boolean },
  ): { transition: WorkflowTransition<T, Event, State, P> | null; hasEventStateMatch: boolean } {
    const currentStatus = this.entityService.status(entity);
    const skipEventCheck = options?.skipEventCheck === true;

    let firstMatch: WorkflowTransition<T, Event, State, P> | null = null;
    let hasEventStateMatch = false;
    let globalConditionsMet: boolean | undefined;

    for (const t of this.workflowDefinition.transitions) {
      if (!this.matchesState(t.from, currentStatus)) continue;
      if (!skipEventCheck && !this.matchesEvent(t.event)) continue;

      hasEventStateMatch = true;
      globalConditionsMet ??= !this.workflowDefinition.conditions?.some((condition) => !condition(entity, payload));
      if (!globalConditionsMet) return { transition: null, hasEventStateMatch };

      if (t.conditions?.some((c) => !c(entity, payload))) continue;

      if (!firstMatch) {
        firstMatch = t;
      } else if (t.to !== firstMatch.to) {
        if (skipEventCheck) return { transition: null, hasEventStateMatch };
        throw new BadRequestException(
          `Multiple "to" transition states is not allowed, please verify Workflow Definition at @Workflow decorator: [${firstMatch.to}, ${t.to}]`,
        );
      }
    }

    return { transition: firstMatch, hasEventStateMatch };
  }

  private matchesState(from: State | State[], currentStatus: string | number): boolean {
    return (RouterService.asArray(from) as Array<string | number>).includes(currentStatus);
  }

  private matchesEvent(event: Event | Event[]): boolean {
    return RouterService.asArray(event).includes(this.event);
  }

  /** Check whether the entity's current state is listed as an idle state. */
  isInIdleStatus(entity: T): boolean {
    const status = this.entityService.status(entity);
    if (status === undefined || status === null) {
      throw new Error('Entity status is not defined. Unable to determine if the entity is idle or not.');
    }
    return this.idles.has(status as State);
  }

  /** Return the per-state timeout for an idle state, or `undefined` if none configured. */
  getIdleTimeout(state: string | number): Duration | undefined {
    return this.idles.get(state as State)?.timeout;
  }

  /** Return the event an idle state delivers when its wait times out, or `undefined` if none configured. */
  getIdleTimeoutEvent(state: string | number): Event | undefined {
    return this.idles.get(state as State)?.onTimeout;
  }

  private paramsMeta(
    target: object,
    propertyKey: string | symbol,
  ): Array<{ index: number; type: string; dto?: unknown }> {
    // Metadata is stored on the prototype when decorators are applied
    const prototype = target.constructor?.prototype || target;
    return Reflect.getMetadata(WORKFLOW_PARAMS, prototype, propertyKey) || [];
  }

  /**
   * Validate and optionally transform the payload with the schema of the handler's `@Payload(schema)`.
   * Guards, the default handler and the handler all receive the result.
   */
  async validatePayload(payload: unknown, target: object, propertyKey: string | symbol): Promise<unknown> {
    // shortcut: one schema per handler; give `@Payload` parameters with different schemas their own validation when a handler needs two.
    const dto = this.paramsMeta(target, propertyKey).find(
      (meta) => meta.type === 'payload' && meta.dto !== undefined,
    )?.dto;
    if (dto === undefined || !this.payloadValidator) return payload;
    try {
      return await this.payloadValidator(dto, payload);
    } catch (error) {
      throw new InvalidPayloadException(
        `Payload validation failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * Resolve `@Entity()`, `@Payload()`, `@EventId()` and `@Execution()` parameter decorators into an ordered
   * argument array for the handler method. Falls back to the legacy
   * `{ entity, payload }` shape when no decorator metadata is present.
   */
  handlerArgs(
    entity: T,
    payload: unknown,
    target: object,
    propertyKey: string | symbol,
    eventId: string,
    execution: WorkflowExecution,
  ): unknown[] {
    const paramsMeta = this.paramsMeta(target, propertyKey);
    if (paramsMeta.length === 0) return [{ entity, payload }];

    const args: unknown[] = [];
    for (const meta of paramsMeta) {
      if (meta.type === 'entity') args[meta.index] = entity;
      else if (meta.type === 'payload') args[meta.index] = payload;
      else if (meta.type === 'eventId') args[meta.index] = eventId;
      else if (meta.type === 'execution') args[meta.index] = execution;
      else args[meta.index] = undefined;
    }
    return args;
  }
}
