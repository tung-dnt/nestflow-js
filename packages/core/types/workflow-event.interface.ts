/**
 * The event object passed into {@link OrchestratorService.transit} to trigger
 * a state transition.
 *
 * @typeParam T - Type of the optional payload data.
 *
 * @example
 * ```typescript
 * const event: IWorkflowEvent = {
 *   event: 'order.submit',
 *   urn: 'order-123',
 *   eventId: 'message-123',
 *   payload: { items: [{ sku: 'ABC', qty: 2 }] },
 *   attempt: 0,
 * };
 * ```
 */
export interface IWorkflowEvent<T = any> {
  /** Event name that matches a transition's `event` field. */
  event: string;
  /** Workflow name; required only when several workflows handle the same event name. */
  workflow?: string;
  /** Unique resource name identifying the entity instance. */
  urn: string | number;
  /** Stable delivery ID. Redeliveries of the same logical event must reuse it. */
  eventId: string;
  /** Optional data forwarded to the handler and transition conditions. */
  payload?: T | object | string;
  /** Zero-based retry attempt counter, managed by the adapter. */
  attempt: number;
  /** Times a broker adapter deferred this event because the entity was busy, missing or in another state. */
  redelivery?: number;
  /** Set on a synthesized timeout event: the idle state it expires. An entity that has left it ignores the event. */
  timeoutOf?: string | number;
}
