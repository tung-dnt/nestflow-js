# One workflow, three message transports

The [deployment guide](../../docs/content/docs/deployment-architecture.mdx) compares this example with in-process execution and AWS Durable Lambda. The host files import the runtime adapters from `nestflow-js/adapter`. The example owns the order workflow, its PostgreSQL store, and the broker clients.

## Prepare the application

Run these commands from the repository root. Build the workspace library first so Vite Plus can type-check the example and write its entry points to `dist/`.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm --filter broker-workflow build
```

Set `DATABASE_URL` to an application database. Apply the schema once before starting any worker:

```sh
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f examples/broker-workflow/schema.sql
```

Each host uses the same initial message. From `examples/broker-workflow`, create an order and print a message to publish. Save and reuse that **same** message if initial delivery fails.

```sh
node --input-type=module -e '
import { randomUUID } from "node:crypto";
import { createOrder, closeApp } from "./dist/app.js";
try {
  const urn = await createOrder();
  console.log(JSON.stringify({event: "order.submit", urn, eventId: randomUUID(), attempt: 0}));
} finally { await closeApp(); }'
```

The worker handles `order.submit`, publishes the committed `order.finish` continuation, and only then acknowledges the message. If the worker dies between commit and acknowledgement, the broker redelivers the message. The redelivery replays the stored receipt without running the handler again and republishes the continuation with the same event ID. There is no outbox or dispatcher to run.

A handler retry, a busy order, a missing order, and an out-of-order event do not fail the delivery. The host publishes a delayed copy through its `publishDelayed` function and then acknowledges the original, so backoff never holds a message lock. A deferred event is retried up to 8 times, from 1 second doubling to 60 seconds. A malformed message, an unknown event, and an exhausted retry budget go to the dead-letter target at once. Each host below wires its own delay and dead-letter mechanism.

## RabbitMQ in a container

To run without installing PostgreSQL or RabbitMQ locally, use Compose from the repository root:

```sh
docker compose -f examples/broker-workflow/compose.yaml up --build -d
docker compose -f examples/broker-workflow/compose.yaml run --rm worker node dist/container.js seed
```

Compose supplies `AMQP_URL` and `DATABASE_URL`. The worker consumes `RABBITMQ_QUEUE` (default `nestflow-workflow`) and publishes each continuation before it acknowledges the message. It declares a `.dead-letter` queue, a quorum work queue with a delivery limit of 8, and a `.delay` wait queue whose expired messages dead-letter back to the work queue. A per-message TTL expires only at the head of the wait queue, so a long delay holds back shorter ones. Use the delayed-message plugin or one wait queue per delay when that matters. Use `docker compose -f examples/broker-workflow/compose.yaml down` to stop this stack.

## Azure Functions and Service Bus

Create a Service Bus queue and a second queue for dead letters. Set `SERVICE_BUS_QUEUE` and `SERVICE_BUS_DEAD_LETTER_QUEUE` to their names. Set `ServiceBusConnection` to a connection string scoped to send and listen on the first queue and send to the second. Set `DATABASE_URL`, `AzureWebJobsStorage`, and `FUNCTIONS_WORKER_RUNTIME=node` in the function app settings. Use the platform's secret store. Do not commit connection strings.

For local development, run `func start` from `examples/broker-workflow` after compiling. The v4 Node worker loads `dist/azure.js` through the package `main`. Send the initial event as a JSON message body. The Service Bus trigger handles the message and sends its continuation before the host completes it. Delayed retries use `scheduleMessages`. A message that redelivery cannot fix goes to the dead-letter queue you named, with the error as a `reason` property. Set a maximum delivery count and monitor the queue's own dead-letter subqueue for messages that keep failing. For deployment, stage the compiled app, `host.json`, and production dependencies together rather than copying a workspace symlink.

## Cloud Run and Pub/Sub

Run the example image with `node dist/gcp.js` on a Cloud Run service that requires authentication. Configure `DATABASE_URL`, `PUBSUB_TOPIC`, `PUBSUB_SUBSCRIPTION` (the full `projects/PROJECT/subscriptions/SUBSCRIPTION` name), and `PUBSUB_DEAD_LETTER_TOPIC`. Supply Google credentials through the service identity. Cloud Run supplies `PORT`.

- Configure a wrapped Pub/Sub push subscription to `POST /pubsub`. Set the OIDC audience to the service URL. Grant its push identity `roles/run.invoker` on the service.
- Grant the service identity permission to publish to the continuation topic and to the dead-letter topic. The service publishes a push that redelivery cannot fix (undecodable data, an unknown event, an exhausted retry budget) there with a `reason` attribute and then acknowledges it. Attach a dead-letter policy to the subscription and grant the Pub/Sub service agent the [required permissions](https://cloud.google.com/pubsub/docs/dead-letter-topics).
- Publish the initial event's JSON as the message data. Pub/Sub supplies the base64 push envelope. Do not wrap or encode the event a second time.

Pub/Sub has no per-message delay, so the example holds the push request open until a retry or deferral delay passes and then publishes the delayed copy. A crash during the wait redelivers the original. Set the subscription's acknowledgement deadline above the longest delay, or use Cloud Tasks for longer ones.

The PostgreSQL example holds a row lock and a database connection while a handler runs. The lock never expires, so the claim's `renew()` only checks that the claim is still open. Use short handlers and bound worker concurrency to the connection budget across replicas.

## Verify recovery

Use a **test** PostgreSQL database. The verifier creates its own schema. It needs schema creation privileges but does not need a cloud account.

```sh
TEST_DATABASE_URL="$TEST_DATABASE_URL" pnpm --filter broker-workflow verify:recovery
```
