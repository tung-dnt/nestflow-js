import type { IWorkflowEvent } from '@/core';
import {
  deliverWorkflowMessage,
  isPermanentDeliveryError,
  type PublishDelayed,
  type WorkflowConsumer,
} from './broker-delivery';

export interface AzureServiceBusAdapterOptions {
  /** An app-owned ServiceBusSender for workflow messages. */
  sender: { sendMessages(message: { body: Buffer; contentType: string }): Promise<void> };
  /** The name of the Functions app setting, not its secret value. */
  connection: string;
  queueName: string;
  /** Resolves the transition result; the adapter publishes a continuation before the host completes the message. */
  consume: WorkflowConsumer;
  /** Deliver a retry or deferred event after a delay, e.g. `sender.scheduleMessages(message, enqueueTime)`. */
  publishDelayed: PublishDelayed;
  /** Store a message that redelivery cannot fix, e.g. send it to an app-owned dead-letter queue. The host then completes it. */
  deadLetter: (message: unknown, error: unknown) => Promise<void>;
}

export interface AzureServiceBusAdapter {
  publish: (event: IWorkflowEvent<unknown>) => Promise<void>;
  trigger: {
    connection: string;
    queueName: string;
    cardinality: 'one';
    autoCompleteMessages: true;
    handler(message: unknown): Promise<void>;
  };
}

/** Build an Azure Functions v4 queue trigger and an awaited Service Bus publisher. */
export function createAzureServiceBusAdapter({
  sender,
  connection,
  queueName,
  consume,
  publishDelayed,
  deadLetter,
}: AzureServiceBusAdapterOptions): AzureServiceBusAdapter {
  const decoder = new TextDecoder('utf-8', { fatal: true });

  async function publish(event: IWorkflowEvent<unknown>): Promise<void> {
    await sender.sendMessages({ body: Buffer.from(JSON.stringify(event)), contentType: 'application/json' });
  }

  async function handler(message: unknown): Promise<void> {
    try {
      const body = Buffer.isBuffer(message) ? decoder.decode(message) : message;
      const raw: unknown = typeof body === 'string' ? JSON.parse(body) : body;
      await deliverWorkflowMessage(consume, publish, publishDelayed, raw);
    } catch (error) {
      // The host completes on success and redelivers failures up to the queue's MaxDeliveryCount.
      if (!isPermanentDeliveryError(error)) throw error;
      await deadLetter(message, error);
    }
  }

  return { publish, trigger: { connection, queueName, cardinality: 'one', autoCompleteMessages: true, handler } };
}
