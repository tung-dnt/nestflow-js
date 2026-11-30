import type { Observable } from 'rxjs';
import type { WorkflowHistoryEntry } from './workflow-history.interface';

/** Persistence methods return cold Observables that emit exactly once and complete on success. */
export interface WorkflowCancellationStore {
  /** Persist an idempotent stop request. Return false if the entity does not exist. */
  request(urn: string | number): Observable<boolean>;
  isRequested(urn: string | number): Observable<boolean>;
}

export type TransitionCompletion =
  | { kind: 'applied'; output: unknown }
  | { kind: 'unretriable' }
  | { kind: 'exhausted' };

export interface TransitionReceipt<T> {
  entity: T;
  completion: TransitionCompletion;
  /** Entry passed to `commit()`; later claims for the event return it unchanged. */
  history?: WorkflowHistoryEntry;
}

export type TransitionClaim<T, State> =
  | { kind: 'missing' }
  | { kind: 'busy' }
  | { kind: 'cancelled' }
  | { kind: 'completed'; receipt: TransitionReceipt<T> }
  | {
      kind: 'acquired';
      entity: T;
      commit(
        state: State,
        completion: TransitionCompletion,
        history?: WorkflowHistoryEntry,
      ): Observable<TransitionReceipt<T>>;
      release(): Observable<void>;
      /** Extend the claim's lease. Error if another worker took over; a renewed claim still commits under fencing. */
      renew?(): Observable<void>;
    };

/**
 * Persistence port for atomic claims and receipts; creating and loading entities is the app's own job.
 * Operations are cold and emit once, including `undefined` for void.
 */
export interface WorkflowEntity<T = any, State = string | number> {
  /** When configured, new claims must atomically reject cancelled entities. */
  cancellation?: WorkflowCancellationStore;

  /**
   * Atomically claim exclusive execution for an entity, or return the receipt
   * stored under `receiptKey`. The orchestrator derives the key from the event
   * name and event ID; treat it as an opaque string. Commit must verify
   * ownership, persist the state and receipt together, and release the claim.
   * Release may only clear its own claim. A prior owner cannot commit after
   * another worker acquires it.
   */
  claimTransition(urn: string | number, receiptKey: string): Observable<TransitionClaim<T, State>>;

  /**
   * Gets the current status of an entity
   * @param entity The entity
   * @returns The current status
   */
  status(entity: T): State;

  /** The definition version the entity was created on; defaults to `1`. Stamp it when the app creates the entity. */
  version?(entity: T): number;
}
