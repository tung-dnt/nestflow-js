/** The handler ran past its `@OnEvent(event, { timeout })`; the attempt counts as a handler failure. */
export class HandlerTimeoutException extends Error {
  constructor(event: string, timeoutMs: number) {
    super(`Workflow handler for event ${event} exceeded its ${timeoutMs} ms timeout`);
    this.name = 'HandlerTimeoutException';
  }
}
