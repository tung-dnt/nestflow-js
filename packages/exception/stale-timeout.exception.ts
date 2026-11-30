/** A timeout event arrived after the entity left the idle state it expires; acknowledge and drop it. */
export class StaleTimeoutException extends Error {
  constructor(event: string, state: string | number) {
    super(`Timeout event ${event} for state ${state} arrived after the entity left that state`);
    this.name = 'StaleTimeoutException';
  }
}
