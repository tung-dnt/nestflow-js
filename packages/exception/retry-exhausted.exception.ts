/** The handler's last attempt failed and the entity is committed to its failed state, so redelivery cannot change the outcome. */
export class RetryExhaustedException extends Error {
  constructor(event: string) {
    super(`Workflow handler retry budget exhausted for event: ${event}`);
    this.name = 'RetryExhaustedException';
  }
}
