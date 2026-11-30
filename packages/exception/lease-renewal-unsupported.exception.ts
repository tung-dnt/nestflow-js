/** `heartbeat()` needs the entity service's claim to implement `renew()`. */
export class LeaseRenewalUnsupportedException extends Error {
  constructor() {
    super('The entity service claim does not implement renew(), so the handler cannot heartbeat');
    this.name = 'LeaseRenewalUnsupportedException';
  }
}
