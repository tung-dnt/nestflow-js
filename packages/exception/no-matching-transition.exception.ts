import { BadRequestException } from '@nestjs/common';

/** No transition accepts the event in the entity's current state; an out-of-order event can match later. */
export class NoMatchingTransitionException extends BadRequestException {
  constructor(event: string, state: string | number) {
    super(`No matched transition for event: ${event}, status: ${state}`);
  }
}
