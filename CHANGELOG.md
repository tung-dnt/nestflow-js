## v0.2.0

[compare changes](https://github.com/tung-dnt/nestflow-js/compare/v0.1.15...v0.2.0)

### 🚀 Enhancements

- **core:** ⚠️  Upgrade to NestJS 12 ([fce2ac9](https://github.com/tung-dnt/nestflow-js/commit/fce2ac9))
- **workflow:** Add telemetry and outbox recovery ([6661459](https://github.com/tung-dnt/nestflow-js/commit/6661459))
- **workflow:** Support cancellation and transition history ([293701d](https://github.com/tung-dnt/nestflow-js/commit/293701d))
- **adapter:** Add broker transports and a PostgreSQL recovery example ([f93dea0](https://github.com/tung-dnt/nestflow-js/commit/f93dea0))
- **validation:** Publish schema validators and await parsed payloads ([15aa1d9](https://github.com/tung-dnt/nestflow-js/commit/15aa1d9))
- **workflow:** ⚠️  Make execution and persistence Observable-first ([80b742f](https://github.com/tung-dnt/nestflow-js/commit/80b742f))
- **exception:** Add RetryExhaustedException ([4500fe8](https://github.com/tung-dnt/nestflow-js/commit/4500fe8))
- **core:** Return handler output in transit results ([3ab8ecb](https://github.com/tung-dnt/nestflow-js/commit/3ab8ecb))
- **adapter:** Hand durable callback IDs to an onCallback hook ([4a6398a](https://github.com/tung-dnt/nestflow-js/commit/4a6398a))
- **adapter:** ⚠️  Carry retries and deferrals across broker deliveries ([f60b787](https://github.com/tung-dnt/nestflow-js/commit/f60b787))
- **core:** Renew leases, time out handlers and deliver cancellation ([cb22308](https://github.com/tung-dnt/nestflow-js/commit/cb22308))
- **core:** Turn idle timeouts into workflow transitions ([05da302](https://github.com/tung-dnt/nestflow-js/commit/05da302))
- **core:** Scope handlers per workflow and route entities by definition version ([8b3464e](https://github.com/tung-dnt/nestflow-js/commit/8b3464e))
- **adapter:** Roll long-lived durable entities over to a new execution ([4a87912](https://github.com/tung-dnt/nestflow-js/commit/4a87912))
- **core:** Encode receipts at rest and bound receipt retention ([6cd0cf5](https://github.com/tung-dnt/nestflow-js/commit/6cd0cf5))

### 🩹 Fixes

- **core:** ⚠️  Make workflow transitions safe to retry ([ad0d48d](https://github.com/tung-dnt/nestflow-js/commit/ad0d48d))
- **ci:** Match validator regression to recovery branch ([5512aec](https://github.com/tung-dnt/nestflow-js/commit/5512aec))
- **ci:** Isolate broker test database without a static password ([f72964a](https://github.com/tung-dnt/nestflow-js/commit/f72964a))
- **workflow:** Harden transition outcomes in OrchestratorService ([4b8b423](https://github.com/tung-dnt/nestflow-js/commit/4b8b423))
- **adapter:** Dead-letter a spent retry budget on RabbitMQ ([26bf92b](https://github.com/tung-dnt/nestflow-js/commit/26bf92b))
- **workflow:** Run each workflow under its own registration ([9baf83f](https://github.com/tung-dnt/nestflow-js/commit/9baf83f))
- **adapter:** Dead-letter events no workflow handles ([cf93fa1](https://github.com/tung-dnt/nestflow-js/commit/cf93fa1))

### 💅 Refactors

- **workflow:** ⚠️  Replace outbox recovery with a history port ([935c20a](https://github.com/tung-dnt/nestflow-js/commit/935c20a))
- **adapter:** Drop comments that restate the code [skip-mem] ([03eea7b](https://github.com/tung-dnt/nestflow-js/commit/03eea7b))

### 📖 Documentation

- Document the 0.2.0 delivery, timeout, lease and versioning features ([2089e3a](https://github.com/tung-dnt/nestflow-js/commit/2089e3a))

### 📦 Build

- Migrate library and Lambda builds to Vite+ ([6e013cc](https://github.com/tung-dnt/nestflow-js/commit/6e013cc))

### 🏡 Chore

- **tooling:** Adopt Node 26 and Vite+ ([1b15406](https://github.com/tung-dnt/nestflow-js/commit/1b15406))
- Bump version to v0.1.16 ([3a46715](https://github.com/tung-dnt/nestflow-js/commit/3a46715))
- Bump version to v0.2.0 ([d271e00](https://github.com/tung-dnt/nestflow-js/commit/d271e00))
- Bump version to v0.2.0" ([9e5c75e](https://github.com/tung-dnt/nestflow-js/commit/9e5c75e))
- Bump version to v0.2.0 ([1adfd85](https://github.com/tung-dnt/nestflow-js/commit/1adfd85))
- Bump version to v0.2.0" ([c9bb442](https://github.com/tung-dnt/nestflow-js/commit/c9bb442))

### ✅ Tests

- **workflow:** Reproduce the orchestrator audit findings ([599a18b](https://github.com/tung-dnt/nestflow-js/commit/599a18b))
- **adapter:** Reproduce the spent-budget requeue and the empty release ([0536957](https://github.com/tung-dnt/nestflow-js/commit/0536957))
- **workflow:** Reproduce settings leaking between registrations ([a913b1c](https://github.com/tung-dnt/nestflow-js/commit/a913b1c))

### 🤖 CI

- Read the broker test database password from a repository secret [skip-mem] ([36dade7](https://github.com/tung-dnt/nestflow-js/commit/36dade7))

#### ⚠️ Breaking Changes

- **core:** ⚠️  Upgrade to NestJS 12 ([fce2ac9](https://github.com/tung-dnt/nestflow-js/commit/fce2ac9))
- **workflow:** ⚠️  Make execution and persistence Observable-first ([80b742f](https://github.com/tung-dnt/nestflow-js/commit/80b742f))
- **adapter:** ⚠️  Carry retries and deferrals across broker deliveries ([f60b787](https://github.com/tung-dnt/nestflow-js/commit/f60b787))
- **core:** ⚠️  Make workflow transitions safe to retry ([ad0d48d](https://github.com/tung-dnt/nestflow-js/commit/ad0d48d))
- **workflow:** ⚠️  Replace outbox recovery with a history port ([935c20a](https://github.com/tung-dnt/nestflow-js/commit/935c20a))

### ❤️ Contributors

- Tung-dnt <tungdnt779901@gmail.com>

## 0.2.0 (unreleased)

- Require a stable `eventId` and a storage-backed `claimTransition` implementation.
- Retry only transient handler errors and persist terminal failure only after the last attempt.
- Keep execution identity local to each run. Enforce global guards, support numeric state `0`, validate handlers at startup, and omit raw payloads from transition logs.
- Require NestJS 12 and Node.js 22.12 or later.
- Use Node.js 26 and pnpm for development and CI. Vite+ builds, checks, and tests the workspace packages and builds both runtime examples. Run the Lambda example on Node.js 26.
- Remove the stale `nestflow-js/event-bus` export and verify package imports from the packed archive.
- Add opt-in `@Payload(schema)` validation for Standard Schema v1, including Zod, Valibot, ArkType, and Joi 18. Handlers receive the parsed output of synchronous and asynchronous schemas.
- Ship separate `@nestflow-js/validator-zod`, `@nestflow-js/validator-valibot`, `@nestflow-js/validator-arktype`, and `@nestflow-js/validator-joi` npm packages.
- Add in-process and broker workflow adapters under `nestflow-js/adapter`, with RabbitMQ, Azure Service Bus, and Google Cloud Pub/Sub integrations. The deployment guide compares their recovery guarantees with Durable Lambda.
- Breaking: `transit()` and `transitAttempt()` return cold RxJS Observables. Promise-based callers should use `firstValueFrom()`. Unsubscribing does not cancel persisted work.
- Breaking: entity, claim, cancellation, and history ports now use cold, single-result Observables, as do Node workflow runners. Wrap Promise-based driver operations with `defer()`.
- Breaking: remove `WorkflowRecoveryStore`, `recoverNextTransition()`, and `resumeCommitted()`. Broker adapters publish a continuation before acknowledging the inbound message, so redelivery replays the receipt instead of an outbox dispatcher.
- Add the `WORKFLOW_HISTORY` port. The orchestrator builds each history entry, the entity service stores it in the receipt, and results carry it for durable checkpoints. Payloads are recorded only with `history: { payload: true }`.
- Throw `RetryExhaustedException` when an event whose retry budget is spent is redelivered. Log each handler failure, and log an error when an entity service drops the history entry at commit.
- Return the final state when cancellation is requested while the last handler runs. With a history provider, reject an `eventId` already used for a different event on the same entity.
- Support several `WorkflowModule.register()` calls in one application by resolving each entity service in its workflow's own module. Each workflow runs with its own registration's payload validator, telemetry and history.
- Return the committed handler's value as `output` on `final`, `idle`, and `no_transition` results. A receipt replay returns the same value.
- Carry handler retries and deferrals across broker deliveries. `processWorkflowMessage` honours the message `attempt` and returns `{ status: 'retry', nextEvent, delayMs }` for a handler retry and for a busy entity, a missing entity, or an unmatched transition. Deferrals use a `redelivery` counter, double from 1 second to 60 seconds, and stop after 8 with `RedeliveryExhaustedException`. Direct `transit()` calls never retry.
- Add `EntityBusyException` (409), `EntityNotFoundException`, `NoMatchingTransitionException`, `RedeliveryExhaustedException`, `UnknownWorkflowEventException`, `StaleTimeoutException`, `HandlerTimeoutException`, and `LeaseRenewalUnsupportedException`. Dead-letter malformed messages, `UnknownWorkflowEventException`, `RetryExhaustedException`, and `RedeliveryExhaustedException` instead of redelivering them.
- Add lease renewal. A claim can implement `renew()`. `@Execution()` gives a handler `{ signal, heartbeat() }`, `@OnEvent(event, { timeout })` aborts the signal and fails the attempt with `HandlerTimeoutException`, and `heartbeat()` observes cancellation. JavaScript cannot preempt a handler, so a handler must watch `signal`.
- Turn idle timeouts into transitions with `idles: [{ state, timeout, onTimeout }]`. An idle result carries `timeoutEvent` with a derived `eventId` and `timeoutOf`. Durable Lambda delivers it when the callback times out. Broker adapters schedule it through `publishDelayed` and drop it once the entity has left the state. Re-entering the same idle state before an old deadline can expire the new visit.
- Add `onCallback` and `rollover: { maxIterations, start }` options to `DurableLambdaEventHandler`. A rolled-over execution returns status `rolled_over`. The adapter detects SDK 1.x callback timeouts by the message `Callback timed out`.
- Route events by `workflow`. Several workflows can handle one event name. `IWorkflowEvent.workflow` and `DurableWorkflowEvent.workflow` pick one, and an event that several workflows handle without it fails with `UnknownWorkflowEventException`. `@Workflow({ version })` and `IWorkflowEntity.version(entity)` keep in-flight entities on the definition version they started with. `requestCancellation(event, urn, workflow?)` takes the workflow name.
- Add the `WORKFLOW_PAYLOAD_CODEC` provider (`PayloadCodec { encode, decode }`) to encode handler outputs and history payloads at rest. Add `InMemoryWorkflowEntity.pruneReceipts(committedBeforeMs)`. The DynamoDB example expires receipts after 30 days with a TTL attribute.
- Breaking: `OrchestratorService.transitAttempt(event)` no longer takes `canRetry`. It emits `{ status: 'retry', delayMs }` while the `@WithRetry` budget has another attempt. `getRetryConfig()` is removed.
- Breaking: `createRabbitMQAdapter`, `createAzureServiceBusAdapter`, and `createGcpPubSubAdapter` require `publishDelayed(event, delayMs)`. `createAzureServiceBusAdapter` also requires `deadLetter(message, error)`. `deliverWorkflowMessage` takes `publishDelayed` as its third argument.
- Breaking: a busy claim raises `EntityBusyException`, a missing entity `EntityNotFoundException`, and an unmatched transition `NoMatchingTransitionException`. Each extends the class it replaced, so HTTP statuses do not change. A broker adapter defers these events instead of requeueing them through the broker.

## v0.1.15

[compare changes](https://github.com/tung-dnt/nestflow-js/compare/v0.1.14...v0.1.15)

### 🚀 Enhancements

- Doc search ([ca30a37](https://github.com/tung-dnt/nestflow-js/commit/ca30a37))

### ❤️ Contributors

- Tung-dnt <tungdnt779901@gmail.com>

## v0.1.14

[compare changes](https://github.com/tung-dnt/nestflow-js/compare/v0.1.13...v0.1.14)

### 🏡 Chore

- Package.json clean up ([21234d4](https://github.com/tung-dnt/nestflow-js/commit/21234d4))

### ❤️ Contributors

- Tung-dnt <tungdnt779901@gmail.com>

## v0.1.13

[compare changes](https://github.com/tung-dnt/nestflow-js/compare/v0.1.12...v0.1.13)

### 💅 Refactors

- Doc header ([09cf3d0](https://github.com/tung-dnt/nestflow-js/commit/09cf3d0))

### ❤️ Contributors

- Tung-dnt <tungdnt779901@gmail.com>

## v0.1.12

[compare changes](https://github.com/tung-dnt/nestflow-js/compare/v0.1.11...v0.1.12)

### 🏡 Chore

- Update github action config ([3fc7909](https://github.com/tung-dnt/nestflow-js/commit/3fc7909))

### ❤️ Contributors

- Tung-dnt <tungdnt779901@gmail.com>

## v0.1.11

[compare changes](https://github.com/tung-dnt/nestflow-js/compare/v0.1.10...v0.1.11)

### 🚀 Enhancements

- Init fuma doc ([525b34f](https://github.com/tung-dnt/nestflow-js/commit/525b34f))
- Fuma doc plugin setup ([39efcdf](https://github.com/tung-dnt/nestflow-js/commit/39efcdf))

### 💅 Refactors

- Doc pages title ([2f35f6f](https://github.com/tung-dnt/nestflow-js/commit/2f35f6f))
- Remove docusaurus ([6aa13cf](https://github.com/tung-dnt/nestflow-js/commit/6aa13cf))

### ❤️ Contributors

- Tung-dnt <tungdnt779901@gmail.com>

## v0.1.10

[compare changes](https://github.com/tung-dnt/nestflow-js/compare/v0.1.9...v0.1.10)

### 💅 Refactors

- Documentation structure ([cd19192](https://github.com/tung-dnt/nestflow-js/commit/cd19192))

### ❤️ Contributors

- Tung-dnt <tungdnt779901@gmail.com>

## v0.1.9

[compare changes](https://github.com/tung-dnt/nestflow-js/compare/v0.1.8...v0.1.9)

### 🚀 Enhancements

- Documentation update ([28856f4](https://github.com/tung-dnt/nestflow-js/commit/28856f4))

### 🏡 Chore

- Deployment pipeline ([007b576](https://github.com/tung-dnt/nestflow-js/commit/007b576))

### ❤️ Contributors

- Tung-dnt <tungdnt779901@gmail.com>

## [0.1.8] - 2026-03-29

### Changed
- Version bump to 0.1.8

## [0.1.7] - 2026-03-29

### Changed
- Version bump to 0.1.7

## [0.1.6] - 2026-03-29

### Changed
- Version bump to 0.1.6

## [0.1.5] - 2026-03-29

### Changed
- Version bump to 0.1.5

## [0.1.4] - 2026-03-29

### Changed
- Version bump to 0.1.4

## [0.1.3] - 2026-03-27

### Changed
- Version bump to 0.1.3

## [0.1.2] - 2026-03-27

### Changed
- Version bump to 0.1.2

## [0.1.1] - 2026-03-23

### Changed
- Version bump to 0.1.1

## [0.1.0] - 2026-03-22

### Changed
- Version bump to 0.1.0

## [0.0.8] - 2026-03-22

### Added
- **Durable Lambda Adapter** — `DurableLambdaEventHandler` for AWS Lambda Durable Functions (checkpoint/replay execution model)
  - `IDurableContext` interface abstracting the AWS SDK (no compile-time dependency)
  - `WithDurableExecution` type for injecting the SDK wrapper
  - Idle states pause via `ctx.waitForCallback()`, final states end execution
  - Ambiguous auto-transitions handled via `ctx.waitForCallback()` for explicit event resolution
- **`TransitResult` return type** from `OrchestratorService.transit()` — `final`, `idle`, `continued` (with `nextEvent`), `no_transition`
- `IWorkflowEvent` interface moved to `@/core` (previously in `@/event-bus`)
- Comprehensive E2E tests at Lambda handler level using `MockDurableContext`
- `MockDurableContext` test fixture with `waitUntilCallbackRegistered()` for reliable async coordination
- ESLint configuration (migrated from TSLint)

### Changed
- **Orchestrator is now adapter-agnostic** — `transit()` returns data, adapters decide how to handle progression (publish to SQS, Kafka, checkpoint, etc.)
- `brokerPublisher` removed from `OrchestratorService` — no longer resolves or calls broker internally
- `brokerPublisher` field removed from `IWorkflowDefinition` and `IWorkflowDefaultRoute`
- `WorkflowModule.register()` no longer accepts `brokers` parameter
- `findValidTransition()` refactored — single-pass loop with `matchesState()`/`matchesEvent()` helpers, returns `{ transition, hasEventStateMatch }` (eliminates duplicate event+state scan)
- `IWorkflowEvent.topic` field renamed to `IWorkflowEvent.event`
- Formatting migrated from Prettier/TSLint to Biome

### Removed
- **`packages/event-bus/`** — entire package removed (`IBrokerPublisher`, `SqsEmitter`, `IWorkflowEvent`)
- **`packages/adapter/lambda.adapter.ts`** — SQS-based Lambda adapter (replaced by durable adapter)
- Saga service (`packages/core/providers/saga.service.ts` and `packages/core/types/saga.interface.ts`)
- `brokers` provider registration from `WorkflowModule`
- Broker-related test fixtures (`MockBrokerService`) and assertions (`assertBrokerEvent`)
- GitHub publish workflow

## [0.0.7] - 2025-12-26

### Changed
- Version bump to 0.0.7

## [0.0.6] - 2025-12-26

### Changed
- Version bump to 0.0.6

## [0.0.5] - 2025-12-26

### Changed
- Version bump to 0.0.5

## [0.0.4] - 2025-12-26

### Changed
- Version bump to 0.0.4

## [0.0.3] - 2025-12-26

### Changed
- Version bump to 0.0.3

# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.0.2] - 2025-12-26

### Added
- Docusaurus documentation site with GitHub Pages deployment
  - Complete API reference documentation
  - Interactive documentation with search functionality
  - Examples and guides restructured for better navigation
  - GitHub Pages deployment workflow
- Build and test scripts
  - `test:all` script for running all tests across the project
  - `typecheck:all` script for type checking all TypeScript files
- Project logo and branding assets
- Enhanced CI/CD pipeline workflows
  - Updated workflows to use centralized test and typecheck scripts
  - Improved GitHub Actions configuration

### Changed
- Restructured documentation from markdown files to Docusaurus site
- Updated CI/CD pipelines to use `bun test:all` and `bun typecheck:all` commands
- Improved TypeScript configuration for better module resolution
- Enhanced project structure and organization

### Removed
- Removed `QUICK_START.md` (content migrated to documentation site)
- Removed redundant test README

## [0.0.1] - 2024-12-25

### Added
- Initial release of serverless-workflow package
- Tree-shakable subpath exports for workflow, event-bus, adapter, and exception modules
- Workflow module with state machine capabilities
  - `@Workflow` decorator for defining workflow definitions
  - `@OnEvent` decorator for event handlers
  - `@WithRetry` decorator for retry logic
  - `OrchestratorService` for workflow execution
- Event bus module with broker integration
  - `IBrokerPublisher` interface
  - `SqsEmitter` for AWS SQS integration
- Lambda adapter for AWS Lambda runtime
  - Automatic timeout handling
  - Batch item failure support
  - Graceful shutdown
- Exception handling with `UnretriableException`
- Comprehensive documentation
  - Getting started guide
  - Module-specific documentation
  - Examples for order processing and DynamoDB integration
- Complete test structure with unit and integration test examples
- TypeScript declarations with full type safety

### Changed
- Restructured project as publishable npm package
- Moved application entry points (lambda.ts, main.ts) to examples
- Separated tests into dedicated tests/ folder

### Package Structure
```
nestflow-js/
├── workflow        - Core workflow engine
├── event-bus       - Event publishing and broker integration
├── adapter         - Runtime adapters (Lambda, HTTP)
└── exception       - Custom exception types
```

[0.0.2]: https://github.com/tung-dnt/nestflow-js/releases/tag/v0.0.2
[0.0.1]: https://github.com/@nestflow-js/releases/tag/v0.0.1
