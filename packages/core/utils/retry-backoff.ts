import { type BackoffRetryConfig, RetryStrategy } from '../types';

/**
 * Calculate delay for retry attempt using exponential backoff with optional jitter
 */
export class RetryBackoff {
  /**
   * Calculate delay based on retry strategy
   * @param attempt Current attempt number (0-indexed)
   * @param config Retry configuration
   * @returns Delay in milliseconds
   */
  static calculateDelay(attempt: number, config: BackoffRetryConfig): number {
    const {
      strategy = RetryStrategy.EXPONENTIAL_JITTER,
      initialDelay = 1000,
      backoffMultiplier = 2,
      maxDelay = 60000,
      jitter = true,
    } = config;

    if (strategy === RetryStrategy.FIXED) return initialDelay;

    // delay = min(initialDelay * backoffMultiplier ^ attempt, maxDelay)
    const baseDelay = Math.min(initialDelay * backoffMultiplier ** attempt, maxDelay);
    if (strategy === RetryStrategy.EXPONENTIAL) return baseDelay;

    // true: full jitter, random(0, baseDelay). number: baseDelay ± (jitter fraction).
    if (jitter === true) return Math.random() * baseDelay;
    if (typeof jitter === 'number') {
      const jitterAmount = baseDelay * jitter;
      return baseDelay - jitterAmount + Math.random() * jitterAmount * 2;
    }
    return baseDelay;
  }
}
