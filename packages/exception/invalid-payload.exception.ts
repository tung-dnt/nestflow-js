import { BadRequestException } from '@nestjs/common';

/** The payload failed the handler's `@Payload(schema)`, so redelivering the same message cannot succeed. */
export class InvalidPayloadException extends BadRequestException {}
