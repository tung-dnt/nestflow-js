/**
 * The handler's last attempt failed and the entity is committed to its failed state, so redelivery cannot change
 * the outcome. `cause` is the handler's error on the attempt that spent the budget; a redelivery has none.
 */
export class RetryExhaustedException extends Error {
  constructor(event: string, options?: ErrorOptions) {
    super(`Workflow handler retry budget exhausted for event: ${event}`, options);
    this.name = 'RetryExhaustedException';
  }
}
