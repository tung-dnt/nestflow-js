import { app } from '@azure/functions';
import { ServiceBusClient } from '@azure/service-bus';
import { createAzureServiceBusAdapter } from 'nestflow-js/adapter';
import { closeApp, consume } from './app.js';

const connection = 'ServiceBusConnection';
const connectionString = process.env[connection];
const queueName = process.env.SERVICE_BUS_QUEUE;
const deadLetterQueue = process.env.SERVICE_BUS_DEAD_LETTER_QUEUE;
if (!connectionString || !queueName || !deadLetterQueue) {
  throw new Error('Set ServiceBusConnection, SERVICE_BUS_QUEUE and SERVICE_BUS_DEAD_LETTER_QUEUE');
}

const client = new ServiceBusClient(connectionString, { retryOptions: { timeoutInMs: 5_000, maxRetries: 0 } });
const sender = client.createSender(queueName);
const deadLetterSender = client.createSender(deadLetterQueue);
const { trigger } = createAzureServiceBusAdapter({
  sender,
  connection,
  queueName,
  consume,
  publishDelayed: async (event, delayMs) => {
    const body = Buffer.from(JSON.stringify(event));
    await sender.scheduleMessages({ body, contentType: 'application/json' }, new Date(Date.now() + delayMs));
  },
  deadLetter: async (message, error) => {
    const reason = error instanceof Error ? error.message : String(error);
    await deadLetterSender.sendMessages({ body: message, applicationProperties: { reason } });
  },
});

app.serviceBusQueue('consumeWorkflow', trigger);
app.hook.appTerminate(async () => {
  await Promise.all([closeApp(), client.close()]);
});
