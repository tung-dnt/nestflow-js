import { BadRequestException } from '@nestjs/common';

/** The entity does not exist yet; an event that overtook its creation can succeed later. */
export class EntityNotFoundException extends BadRequestException {
  constructor(urn: string | number) {
    super('Entity not found', String(urn));
  }
}
