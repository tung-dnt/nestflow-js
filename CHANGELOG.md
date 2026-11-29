## Unreleased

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
- The RabbitMQ adapter rejects a delivery that raises `RetryExhaustedException` without requeue. Other workflow errors are still requeued.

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
