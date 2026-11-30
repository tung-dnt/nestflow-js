import type { DurableContextLike, WithDurableExecution } from '@/adapter';

/**
 * Mock DurableContext for testing.
 * Simulates checkpoint/replay by recording step results.
 */
export class MockDurableContext implements DurableContextLike {
  private steps = new Map<string, any>();
  private callbacks = new Map<
    string,
    { resolve: (value: any) => void; reject: (error: unknown) => void; promise: Promise<any> }
  >();
  private callbackWaiters = new Map<string, () => void>();
  private callbackTimeouts = new Map<string, { hours?: number; minutes?: number; seconds?: number } | undefined>();
  /** Each retry a step's strategy chose: the step's name and the delay it asked for. */
  readonly stepRetries: { step: string; delay?: { seconds: number } }[] = [];
  readonly logger = {
    info: (_msg: string, _data?: any) => {},
  };

  async step<T>(name: string, fn: () => Promise<T>, options?: Parameters<DurableContextLike['step']>[2]): Promise<T> {
    if (this.steps.has(name)) {
      return this.steps.get(name);
    }
    // Like the SDK, run the step again while its strategy allows. Without a strategy it fails at once.
    for (let attempt = 1; ; attempt++) {
      try {
        const result = await fn();
        this.steps.set(name, result);
        return result;
      } catch (error) {
        const decision = options?.retryStrategy?.(error as Error, attempt);
        if (!decision?.shouldRetry) throw error;
        this.stepRetries.push({ step: name, delay: decision.delay });
      }
    }
  }

  async waitForCallback<T>(
    name: string,
    onRegister: (callbackId: string) => Promise<void>,
    options?: { timeout?: { hours?: number; minutes?: number; seconds?: number } },
  ): Promise<T> {
    const callbackId = `callback:${name}`;
    this.callbackTimeouts.set(name, options?.timeout);
    const { promise, resolve, reject } = Promise.withResolvers<T>();
    this.callbacks.set(callbackId, { resolve, reject, promise });

    // Notify anyone waiting for this callback to be registered
    const waiter = this.callbackWaiters.get(name);
    if (waiter) waiter();

    await onRegister(callbackId);
    return promise;
  }

  async wait(_duration: { seconds?: number; minutes?: number; hours?: number }): Promise<void> {}

  /**
   * Wait until a specific callback is registered by the adapter.
   * Use this in tests instead of setTimeout for reliable coordination.
   */
  waitUntilCallbackRegistered(name: string): Promise<void> {
    const callbackId = `callback:${name}`;
    if (this.callbacks.has(callbackId)) return Promise.resolve();
    return new Promise<void>((resolve) => {
      this.callbackWaiters.set(name, resolve);
    });
  }

  /**
   * Submit a callback result — simulates external system calling
   * SendDurableExecutionCallbackSuccess
   */
  submitCallback(name: string, payload: any): void {
    const callbackId = `callback:${name}`;
    const entry = this.callbacks.get(callbackId);
    if (!entry) throw new Error(`No callback registered for: ${callbackId}`);
    entry.resolve(payload);
  }

  /** Time out a registered wait the way the SDK does, with a `CallbackTimeoutError`. */
  timeoutCallback(name: string): void {
    const entry = this.callbacks.get(`callback:${name}`);
    if (!entry) throw new Error(`No callback registered for: callback:${name}`);
    const error = Object.assign(new Error('Callback timed out'), {
      name: 'CallbackTimeoutError',
      errorType: 'CallbackTimeoutError',
    });
    entry.reject(error);
  }

  getCompletedSteps(): string[] {
    return Array.from(this.steps.keys());
  }

  /** The timeout a wait asked the SDK for; undefined when no wait of that name was registered. */
  getCallbackTimeout(name: string) {
    return this.callbackTimeouts.get(name);
  }

  getStepResult(name: string): any {
    return this.steps.get(name);
  }
}

/**
 * Mock withDurableExecution — returns the raw handler so tests can call it with a mock context.
 */
export const mockWithDurableExecution: WithDurableExecution = (handler) => handler;
