import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { setTimeout } from 'node:timers/promises';
import { PubSub } from '@google-cloud/pubsub';
import { createGcpPubSubAdapter } from 'nestflow-js/adapter';
import { closeApp, consume } from './app.js';

const topicName = process.env.PUBSUB_TOPIC;
const subscription = process.env.PUBSUB_SUBSCRIPTION;
const deadLetterTopicName = process.env.PUBSUB_DEAD_LETTER_TOPIC;
if (!topicName || !subscription || !deadLetterTopicName) {
  throw new Error('Set PUBSUB_TOPIC, the full PUBSUB_SUBSCRIPTION name and PUBSUB_DEAD_LETTER_TOPIC');
}

const pubsub = new PubSub();
const topic = pubsub.topic(topicName, { gaxOpts: { timeout: 5_000, retry: null } });
const deadLetterTopic = pubsub.topic(deadLetterTopicName, { gaxOpts: { timeout: 5_000, retry: null } });
const { consumePush } = createGcpPubSubAdapter({
  topic,
  subscription,
  consume,
  // shortcut: Pub/Sub has no per-message delay, so this holds the push open until the delay passes; a crash redelivers the original. Set the ack deadline above the longest delay, or use Cloud Tasks for longer ones.
  publishDelayed: async (event, delayMs) => {
    await setTimeout(delayMs);
    await topic.publishMessage({ data: Buffer.from(JSON.stringify(event)) });
  },
  deadLetter: async (envelope, error) => {
    const reason = error instanceof Error ? error.message : String(error);
    await deadLetterTopic.publishMessage({ data: Buffer.from(JSON.stringify(envelope)), attributes: { reason } });
  },
});
const decoder = new TextDecoder('utf-8', { fatal: true });

async function respond(request: IncomingMessage, response: ServerResponse): Promise<void> {
  if (request.method !== 'POST') {
    response.writeHead(405, { Allow: 'POST' }).end();
    return;
  }
  // Require Cloud Run IAM authentication; never deploy this service with public access.
  if (request.url !== '/pubsub') {
    response.writeHead(404).end();
    return;
  }

  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    if (!Buffer.isBuffer(chunk)) throw new Error('Expected an HTTP request byte stream');
    bytes += chunk.length;
    if (bytes > 16 * 1024 * 1024) {
      response.writeHead(413, { Connection: 'close' }).end();
      return;
    }
    chunks.push(chunk);
  }
  let envelope: unknown;
  try {
    envelope = JSON.parse(decoder.decode(Buffer.concat(chunks, bytes)));
  } catch {
    response.writeHead(400).end();
    return;
  }
  response.writeHead(await consumePush(envelope)).end();
}

const server = createServer((request, response) => {
  void respond(request, response).catch((error: unknown) => {
    console.error('Workflow HTTP request failed', error);
    response.writeHead(503).end();
  });
});
server.listen(Number(process.env.PORT ?? 8080), process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1');

function stop(): void {
  process.off('SIGINT', stop);
  process.off('SIGTERM', stop);
  server.close(() => {
    void Promise.all([pubsub.close(), closeApp()]).catch((error: unknown) => {
      console.error('Workflow host shutdown failed', error);
      process.exitCode = 1;
    });
  });
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
