import { BadRequestException } from '@nestjs/common';

/** No registered workflow handles this event name, so redelivery to the same deployment cannot succeed. */
export class UnknownWorkflowEventException extends BadRequestException {
  constructor(event: string) {
    super(`No workflow found for event: ${event}`);
  }
}
