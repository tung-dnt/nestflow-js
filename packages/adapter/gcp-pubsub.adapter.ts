import type { WorkflowEvent } from '@/core';
import {
  deliverWorkflowMessage,
  isPermanentDeliveryError,
  type PublishDelayed,
  type WorkflowConsumer,
} from './broker-delivery';
import { InvalidWorkflowMessageError } from './message-workflow.adapter';

export interface GcpPubSubAdapterOptions {
  /** An app-owned @google-cloud/pubsub Topic for workflow messages. */
  topic: { publishMessage(message: { data: Buffer }): Promise<string> };
  /** The full push subscription name, projects/PROJECT/subscriptions/SUBSCRIPTION. */
  subscription: string;
  /** Resolves the transition result; the adapter publishes a continuation before it acknowledges. */
  consume: WorkflowConsumer;
  /** Deliver a retry or deferred event after a delay; Pub/Sub has no per-message delay, so use Cloud Tasks or similar. */
  publishDelayed: PublishDelayed;
  /** Store a push that redelivery cannot fix, e.g. publish it to an app-owned dead-letter topic. The adapter then acknowledges it. */
  deadLetter: (envelope: unknown, error: unknown) => Promise<void>;
}

export interface GcpPubSubAdapter {
  publish: (event: WorkflowEvent<unknown>) => Promise<void>;
  /** Consume an authenticated, wrapped Pub/Sub push. 400 means the envelope is not a message of this subscription; any thrown error must receive a non-2xx response. */
  consumePush: (envelope: unknown) => Promise<204 | 400>;
}

const INVALID_BASE64 = /[^A-Za-z0-9+/=]|=[^=]|={3}/;

/** Decode wrapped Pub/Sub push deliveries and publish through an app-owned topic. */
export function createGcpPubSubAdapter({
  topic,
  subscription,
  consume,
  publishDelayed,
  deadLetter,
}: GcpPubSubAdapterOptions): GcpPubSubAdapter {
  const decoder = new TextDecoder('utf-8', { fatal: true });

  async function publish(event: WorkflowEvent<unknown>): Promise<void> {
    await topic.publishMessage({ data: Buffer.from(JSON.stringify(event)) });
  }

  function decode(message: object): unknown {
    const data = 'data' in message ? message.data : undefined;
    if (typeof data !== 'string' || !data || data.length % 4 !== 0 || INVALID_BASE64.test(data)) {
      throw new InvalidWorkflowMessageError('Pub/Sub message data is missing or not base64');
    }
    let text: string;
    try {
      text = decoder.decode(Buffer.from(data, 'base64'));
    } catch {
      throw new InvalidWorkflowMessageError('Pub/Sub message data is not UTF-8');
    }
    return JSON.parse(text);
  }

  async function consumePush(envelope: unknown): Promise<204 | 400> {
    if (
      typeof envelope !== 'object' ||
      !envelope ||
      !('subscription' in envelope) ||
      envelope.subscription !== subscription ||
      !('message' in envelope) ||
      typeof envelope.message !== 'object' ||
      !envelope.message
    ) {
      return 400;
    }
    try {
      await deliverWorkflowMessage(consume, publish, publishDelayed, decode(envelope.message));
    } catch (error) {
      // Pub/Sub redelivers any non-2xx answer, so a permanent failure is stored and acknowledged.
      if (!isPermanentDeliveryError(error)) throw error;
      await deadLetter(envelope, error);
    }
    return 204;
  }

  return { publish, consumePush };
}
