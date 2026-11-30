import { Logger } from '@nestjs/common';
import { ModuleRef, type DiscoveryService } from '@nestjs/core';
import { getRetryKey, WORKFLOW_DEFAULT_EVENT, WORKFLOW_DEFINITION_KEY, WORKFLOW_HANDLER_KEY } from '../decorators';
import type {
  BackoffRetryConfig,
  DefaultHandler,
  Duration,
  WorkflowDefinition,
  WorkflowEntity,
  WorkflowHandler,
} from '../types';
import type { OrchestratorService } from './orchestrator.service';
import type { RouterFactory } from './router.factory';
import { RouterService } from './router.service';

type Definition = WorkflowDefinition<unknown, string, string | number>;
type DiscoveredProvider = ReturnType<DiscoveryService['getProviders']>[number];

/** Everything needed to run one event's handler on one definition version of a workflow. */
export interface WorkflowRoute {
  instance: object;
  definition: Definition;
  version: number;
  handlerName: string;
  handler: (...payload: unknown[]) => Promise<unknown>;
  defaultHandler?: DefaultHandler<unknown>;
  entityService: WorkflowEntity;
  retryConfig?: BackoffRetryConfig;
  timeout?: Duration;
  logger: Logger;
  /** Built by the registration that provides the workflow, so it validates with that registration's payload validator. */
  router: RouterService<unknown, string, string | number>;
}

/** One workflow's handlers of one event, by definition version. */
export interface RegisteredWorkflow {
  name: string;
  entityService: WorkflowEntity;
  /** The orchestrator of the registration that provides the workflow; it holds that registration's telemetry, history and codec. */
  owner: OrchestratorService;
  versions: Map<number, WorkflowRoute>;
}

/** The workflows discovered at startup: event name → workflow name → handler per definition version. */
export class WorkflowRegistry {
  private readonly events = new Map<string, Map<string, RegisteredWorkflow>>();

  constructor(
    providers: DiscoveredProvider[],
    registrationOf: (host: DiscoveredProvider['host']) => { owner: OrchestratorService; routerFactory: RouterFactory },
  ) {
    for (const provider of providers) {
      const { instance } = provider;
      if (!instance?.constructor) continue;
      const definition = Reflect.getMetadata(WORKFLOW_DEFINITION_KEY, instance.constructor) as Definition | undefined;
      if (!definition) continue;
      // A request- or transient-scoped workflow is only a prototype to discovery; its handlers would run on nothing.
      if (!provider.isDependencyTreeStatic() || provider.isTransient) {
        throw new Error(
          `Workflow ${definition.name} must be a singleton: it cannot be request- or transient-scoped, or inject a request-scoped provider`,
        );
      }
      const handlers = Reflect.getMetadata(WORKFLOW_HANDLER_KEY, instance.constructor) as WorkflowHandler[] | undefined;
      this.validateDefinition(definition, handlers);
      if (!handlers?.length) continue;

      this.register(
        instance,
        definition,
        handlers,
        this.entityServiceOf(provider, definition),
        registrationOf(provider.host),
      );
    }
  }

  /** Reject a definition with a transition event no handler serves, or an idle timeout no transition accepts. */
  private validateDefinition(definition: Definition, handlers: WorkflowHandler[] = []): void {
    const handled = new Set(handlers.map((handler) => handler.event));
    for (const transition of definition.transitions) {
      const events = RouterService.asArray(transition.event);
      if (events.length === 0) throw new Error(`Empty transition event list in workflow: ${definition.name}`);
      for (const event of events) {
        if (!handled.has(event)) {
          throw new Error(`No handler registered for event: ${event} in workflow: ${definition.name}`);
        }
      }
    }
    for (const [state, { timeout, onTimeout }] of RouterService.idleStates(definition)) {
      if (onTimeout === undefined) continue;
      const accepted = definition.transitions.some(
        (transition) =>
          RouterService.asArray(transition.from).includes(state) &&
          RouterService.asArray(transition.event).includes(onTimeout),
      );
      if (!accepted) {
        throw new Error(
          `No transition accepts timeout event ${onTimeout} from idle state ${state} in workflow: ${definition.name}`,
        );
      }
      if (!(timeout ?? definition.defaultCallbackTimeout)) {
        throw new Error(
          `Idle state ${state} sets onTimeout without a timeout or defaultCallbackTimeout in workflow: ${definition.name}`,
        );
      }
    }
  }

  private entityServiceOf(provider: DiscoveredProvider, definition: Definition): WorkflowEntity {
    // ModuleRef.get throws Nest's own error for a token the workflow's module does not provide, or a scoped one.
    const entityService = provider.host
      ?.getProviderByKey<ModuleRef>(ModuleRef)
      ?.instance.get<WorkflowEntity>(definition.entityService, { strict: true });
    if (typeof entityService?.claimTransition !== 'function') {
      throw new Error(`Entity service for workflow ${definition.name} must implement claimTransition`);
    }
    return entityService;
  }

  private register(
    instance: object,
    definition: Definition,
    handlers: WorkflowHandler[],
    entityService: WorkflowEntity,
    { owner, routerFactory }: { owner: OrchestratorService; routerFactory: RouterFactory },
  ): void {
    const { name } = definition;
    const version = definition.version ?? 1;
    const defaultHandler = Reflect.getMetadata(WORKFLOW_DEFAULT_EVENT, instance.constructor) as
      | DefaultHandler<unknown>
      | undefined;
    const logger = new Logger(`Router::${name}`);

    for (const handler of handlers) {
      const workflows = this.events.get(handler.event) ?? new Map<string, RegisteredWorkflow>();
      const workflow = workflows.get(name) ?? {
        name,
        entityService,
        owner,
        versions: new Map<number, WorkflowRoute>(),
      };
      if (workflow.versions.has(version)) {
        throw new Error(
          `Duplicate workflow event handler detected for event: ${handler.event} in workflow: ${name} version ${version}`,
        );
      }
      if (workflow.entityService !== entityService) {
        throw new Error(`Every version of workflow ${name} must use the same entity service`);
      }
      // The retry config is metadata on the handler function, not a provider.
      const retryConfig = Reflect.getMetadata(getRetryKey(handler.name), handler.handler) as
        | BackoffRetryConfig
        | undefined;
      if (retryConfig && (!Number.isSafeInteger(retryConfig.maxAttempts) || retryConfig.maxAttempts < 1)) {
        throw new Error(`Invalid maxAttempts for event: ${handler.event} in workflow: ${name}`);
      }

      workflow.versions.set(version, {
        handler: handler.handler,
        definition,
        version,
        instance,
        handlerName: handler.name,
        retryConfig,
        timeout: handler.timeout,
        defaultHandler,
        entityService,
        logger,
        router: routerFactory.create(handler.event, entityService, definition),
      });
      workflows.set(name, workflow);
      this.events.set(handler.event, workflows);
    }
  }

  get eventNames(): string[] {
    return [...this.events.keys()];
  }

  /** The workflows handling `event`, narrowed to `workflow` when the event names it. */
  workflowsFor(event: string, workflow?: string): RegisteredWorkflow[] {
    const workflows = this.events.get(event);
    if (!workflows) return [];
    if (workflow === undefined) return [...workflows.values()];
    const named = workflows.get(workflow);
    return named ? [named] : [];
  }
}
