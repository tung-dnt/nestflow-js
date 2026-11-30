import { BadRequestException } from '@nestjs/common';
import { type } from 'arktype';
import Joi from 'joi';
import * as v from 'valibot';
import { z } from 'zod';
import { Entity, Payload, standardSchemaPayloadValidator } from '@/core';
import { RouterService } from '@/core/providers/router.service';
import type { WorkflowDefinition, PayloadValidator, WorkflowExecution } from '@/core/types';
import { joiPayloadValidator } from '@/validator/joi/index';
import { describe, expect, test } from 'vite-plus/test';

const mockEntityService = { status: (entity: { status: string }) => entity.status };
const execution: WorkflowExecution = { signal: new AbortController().signal, heartbeat: async () => {} };

/** Validate the payload, then build the handler arguments from it, as the orchestrator does. */
async function validatedArgs(
  router: RouterService<any, string, string>,
  entity: unknown,
  payload: unknown,
  target: object,
  propertyKey: string,
  eventId: string,
  handlerExecution: WorkflowExecution,
) {
  const validated = await router.validatePayload(payload, target, propertyKey);
  return router.handlerArgs(entity, validated, target, propertyKey, eventId, handlerExecution);
}

const mockDefinition: WorkflowDefinition<any, string, string> = {
  name: 'TestWorkflow',
  states: { finals: ['DONE'], idles: ['PENDING'], failed: 'FAILED' },
  transitions: [{ event: 'start', from: ['PENDING'], to: 'ACTIVE' }],
  entityService: 'entity.test',
};

// Helper: create a class with @Entity() + @Payload(dto?) metadata on a method
function createHandlerTarget(dto?: unknown) {
  class TestHandler {
    async handle(_entity: any, _payload: any) {
      return 'ok';
    }
  }
  // Simulate decorator metadata: @Entity() at index 0, @Payload(dto) at index 1
  Reflect.defineMetadata(
    'workflow:params',
    [
      { index: 0, type: 'entity' },
      { index: 1, type: 'payload', dto },
    ],
    TestHandler.prototype,
    'handle',
  );
  return new TestHandler();
}

describe('RouterService – payload validation', () => {
  const entity = { id: '1', status: 'PENDING' };
  const rawPayload = { amount: '42', name: 'test' };

  test('passes raw payload through when no dto is set', async () => {
    const router = new RouterService('start', mockEntityService, mockDefinition, null);
    const target = createHandlerTarget(/* no dto */);
    const args = await validatedArgs(router, entity, rawPayload, target, 'handle', 'event-1', execution);

    expect(args[0]).toBe(entity);
    expect(args[1]).toBe(rawPayload);
  });

  test('passes raw payload through when dto is set but no validator provided', async () => {
    const fakeSchema = { type: 'object' };
    const router = new RouterService('start', mockEntityService, mockDefinition, null);
    const target = createHandlerTarget(fakeSchema);
    const args = await validatedArgs(router, entity, rawPayload, target, 'handle', 'event-1', execution);

    expect(args[0]).toBe(entity);
    expect(args[1]).toBe(rawPayload);
  });

  test('calls validator and returns transformed payload when dto and validator are present', async () => {
    const fakeSchema = { coerce: true };
    const validator: PayloadValidator = (schema, payload) => {
      // Simulate a transform: coerce amount to number
      const p = payload as Record<string, unknown>;
      return { ...p, amount: Number(p.amount) };
    };

    const router = new RouterService('start', mockEntityService, mockDefinition, validator);
    const target = createHandlerTarget(fakeSchema);
    const args = await validatedArgs(router, entity, rawPayload, target, 'handle', 'event-1', execution);

    expect(args[0]).toBe(entity);
    expect(args[1]).toEqual({ amount: 42, name: 'test' });
  });

  test.each([
    {
      name: 'zod',
      validator: standardSchemaPayloadValidator,
      schema: z
        .string()
        .min(1)
        .transform(async (value) => value.length),
    },
    {
      name: 'valibot',
      validator: standardSchemaPayloadValidator,
      schema: v.pipe(
        v.string(),
        v.minLength(1),
        v.transform((s) => s.length),
      ),
    },
    {
      name: 'arktype',
      validator: standardSchemaPayloadValidator,
      schema: type('string > 0').pipe((value) => value.length),
    },
    { name: 'joi', validator: joiPayloadValidator, schema: Joi.string().external((value: string) => value.length) },
  ])('$name passes parsed output to the handler and rejects invalid payloads', async ({ validator, schema }) => {
    const router = new RouterService('start', mockEntityService, mockDefinition, validator);
    const target = createHandlerTarget(schema);
    await expect(validatedArgs(router, entity, 'abc', target, 'handle', 'event-1', execution)).resolves.toEqual([
      entity,
      3,
    ]);
    await expect(validatedArgs(router, entity, '', target, 'handle', 'event-1', execution)).rejects.toThrow(
      BadRequestException,
    );
    await expect(standardSchemaPayloadValidator(schema, 'abc')).resolves.toBe(3);
  });

  test('the Joi plugin rejects a schema from another library', async () => {
    const router = new RouterService('start', mockEntityService, mockDefinition, joiPayloadValidator);
    const target = createHandlerTarget(z.string());
    await expect(validatedArgs(router, entity, 'abc', target, 'handle', 'event-1', execution)).rejects.toThrow(
      BadRequestException,
    );
  });

  test('rejects unsupported schemas rather than passing the raw payload', async () => {
    const router = new RouterService('start', mockEntityService, mockDefinition, standardSchemaPayloadValidator);
    const target = createHandlerTarget({});
    await expect(validatedArgs(router, entity, rawPayload, target, 'handle', 'event-1', execution)).rejects.toThrow(
      BadRequestException,
    );
  });

  test('throws BadRequestException when validator throws', async () => {
    const fakeSchema = { strict: true };
    const validator: PayloadValidator = () => {
      throw new Error('Invalid field "foo"');
    };

    const router = new RouterService('start', mockEntityService, mockDefinition, validator);
    const target = createHandlerTarget(fakeSchema);

    await expect(validatedArgs(router, entity, rawPayload, target, 'handle', 'event-1', execution)).rejects.toThrow(
      BadRequestException,
    );
  });

  test('includes original error message in BadRequestException', async () => {
    const fakeSchema = {};
    const validator: PayloadValidator = () => {
      throw new Error('field "email" is required');
    };

    const router = new RouterService('start', mockEntityService, mockDefinition, validator);
    const target = createHandlerTarget(fakeSchema);
    await expect(validatedArgs(router, entity, rawPayload, target, 'handle', 'event-1', execution)).rejects.toThrow(
      'field "email" is required',
    );
  });

  test('legacy fallback (no decorator metadata) is unaffected by validator', async () => {
    const validator: PayloadValidator = () => {
      throw new Error('should not be called');
    };

    const router = new RouterService('start', mockEntityService, mockDefinition, validator);

    // Target with NO metadata — triggers legacy { entity, payload } shape
    class LegacyHandler {
      async handle(_data: any) {
        return 'ok';
      }
    }
    const target = new LegacyHandler();
    const args = await validatedArgs(router, entity, rawPayload, target, 'handle', 'event-1', execution);

    expect(args).toEqual([{ entity, payload: rawPayload }]);
  });
});

describe('RouterService – inherited handlers', () => {
  test('passes entity and payload as separate arguments when the handler is declared on a base class', async () => {
    class BaseHandler {
      async handle(@Entity() _entity: unknown, @Payload() _payload: unknown) {
        return 'ok';
      }
    }
    class SubHandler extends BaseHandler {}

    const entity = { id: '1', status: 'PENDING' };
    const payload = { amount: 42 };
    const router = new RouterService('start', mockEntityService, mockDefinition, null);
    const args = await validatedArgs(router, entity, payload, new SubHandler(), 'handle', 'event-1', execution);

    expect(args).toEqual([entity, payload]);
  });
});
