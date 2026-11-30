import { Inject, Injectable } from '@nestjs/common';
import type { WorkflowDefinition, WorkflowEntity } from '../types';
import { type PayloadValidator, WORKFLOW_PAYLOAD_VALIDATOR } from '../types';
import { RouterService } from './router.service';

/**
 * Factory that creates {@link RouterService} instances with the correct
 * generic parameters for a given workflow event.
 *
 * Registered as a singleton via {@link WorkflowModule} and injected into
 * {@link OrchestratorService}.
 */
@Injectable()
export class RouterFactory {
  constructor(@Inject(WORKFLOW_PAYLOAD_VALIDATOR) private readonly payloadValidator: PayloadValidator | null) {}

  /** Create a new {@link RouterService} scoped to a single event dispatch. */
  create<T, Event, State>(
    event: Event,
    entityService: WorkflowEntity,
    workflowDefinition: WorkflowDefinition<T, Event, State>,
  ): RouterService<T, Event, State> {
    return new RouterService(event, entityService, workflowDefinition, this.payloadValidator);
  }
}
