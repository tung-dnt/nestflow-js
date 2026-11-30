/** A busy, missing or out-of-order event was deferred too many times; send it to the dead-letter target. */
export class RedeliveryExhaustedException extends Error {
  constructor(event: string, cause: unknown) {
    super(`Workflow event ${event} could not be delivered after repeated deferral`, { cause });
    this.name = 'RedeliveryExhaustedException';
  }
}
