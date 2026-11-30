import { ConflictException } from '@nestjs/common';

/** Another worker holds the entity's transition claim; the same event can succeed once it commits. */
export class EntityBusyException extends ConflictException {
  constructor(urn: string | number) {
    super(`Entity ${urn} already has a transition in progress`);
  }
}
