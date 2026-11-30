import { BadRequestException } from '@nestjs/common';

/** No registered workflow (or no single one) handles this event, so redelivery to the same deployment cannot succeed. */
export class UnknownWorkflowEventException extends BadRequestException {
  constructor(event: string, message = `No workflow found for event: ${event}`) {
    super(message);
  }
}
