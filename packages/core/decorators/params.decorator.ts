/** @internal Metadata key holding a handler's parameter decorators. */
export const WORKFLOW_PARAMS = 'workflow:params';

function paramDecorator(name: string, type: string, extra?: { dto?: unknown }): ParameterDecorator {
  return (target: object, propertyKey?: string | symbol, parameterIndex?: number) => {
    if (!propertyKey || parameterIndex === undefined)
      throw new Error(`${name} decorator can only be used on method parameters`);
    const existing: Array<{ index: number; type: string; dto?: unknown }> =
      Reflect.getOwnMetadata(WORKFLOW_PARAMS, target, propertyKey) || [];
    existing.push({ index: parameterIndex, type, ...extra });
    Reflect.defineMetadata(WORKFLOW_PARAMS, existing, target, propertyKey);
  };
}

/**
 * Parameter decorator that injects the current workflow entity into a handler method.
 *
 * The entity is loaded when the entity service claims the transition.
 *
 * @example
 * ```typescript
 * @OnEvent('order.submit')
 * async onSubmit(@Entity() order: Order) { ... }
 * ```
 */
export function Entity(): ParameterDecorator {
  return paramDecorator('Entity', 'entity');
}

/**
 * Parameter decorator that injects the event payload into a handler method.
 *
 * The payload comes from the `payload` field of the incoming
 * {@link WorkflowEvent}, or from the return value of the previous handler
 * when auto-transitioning (`continued` status).
 *
 * @param dto - Optional schema passed to the module's registered payload validator.
 *
 * @example
 * ```typescript
 * @OnEvent('order.submit')
 * async onSubmit(@Entity() order: Order, @Payload() data: SubmitDto) { ... }
 * ```
 */
export function Payload<P>(dto?: P): ParameterDecorator {
  return paramDecorator('Payload', 'payload', { dto });
}

/** Inject the stable delivery ID for downstream idempotency keys. */
export function EventId(): ParameterDecorator {
  return paramDecorator('EventId', 'eventId');
}

/**
 * Inject the attempt's {@link WorkflowExecution}: an `AbortSignal` that fires on timeout, lost lease or
 * cancellation, and `heartbeat()`, which renews the claim's lease and checks for cancellation.
 */
export function Execution(): ParameterDecorator {
  return paramDecorator('Execution', 'execution');
}
