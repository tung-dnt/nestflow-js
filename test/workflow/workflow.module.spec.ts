import { InMemoryWorkflowEntity } from '@/adapter/in-memory-workflow-entity';
import { OnEvent, OrchestratorService, Payload, Workflow, type PayloadValidator } from '@/core';
import { WorkflowModule } from '@/core/workflow.module';
import { BadRequestException, Injectable, Module, Scope } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { afterEach, beforeEach, describe, expect, test } from 'vite-plus/test';
import { createWorkflowEvent } from '../e2e/fixtures/test-helpers';

type Entity = { id: string; state: 'pending' | 'done' | 'failed' };

class Store extends InMemoryWorkflowEntity<Entity, 'state'> {
  async create(): Promise<Entity> {
    return this.save({ id: 'entity-a', state: 'pending' });
  }
}

function createFeature(name: string, payloadValidator?: PayloadValidator) {
  const event = `${name}.finish`;
  const entityService = `entity.${name}`;
  const store = new Store('state');

  @Workflow<Entity, string, Entity['state']>({
    name,
    entityService,
    states: { finals: ['done', 'failed'], idles: [], failed: 'failed' },
    transitions: [{ from: ['pending'], to: 'done', event }],
  })
  class FinishWorkflow {
    @OnEvent(event)
    async finish(@Payload({}) _payload: unknown) {}
  }

  @Module({
    imports: [
      WorkflowModule.register({
        entities: [{ provide: entityService, useValue: store }],
        workflows: [FinishWorkflow],
        payloadValidator,
      }),
    ],
  })
  class FeatureModule {}

  return { FeatureModule, event, store };
}

describe('WorkflowModule', () => {
  let module: TestingModule;

  beforeEach(async () => {
    module = await Test.createTestingModule({
      imports: [
        WorkflowModule.register({
          entities: [],
          workflows: [],
        }),
      ],
    }).compile();
  });

  test('should be defined', () => {
    expect(module).toBeDefined();
  });

  test('routes events for workflows registered by separate modules', async () => {
    const features = [createFeature('orders'), createFeature('invoices')];
    const app = await Test.createTestingModule({ imports: features.map((feature) => feature.FeatureModule) }).compile();

    try {
      await app.init();
      const orchestrator = app.get(OrchestratorService);
      for (const { event, store } of features) {
        const { id } = await store.create();
        expect(await orchestrator.transit(createWorkflowEvent(event, id))).toEqual({ status: 'final', state: 'done' });
        expect((await store.load(id))?.state).toBe('done');
      }
    } finally {
      await app.close();
    }
  });

  test.each([false, true])(
    'validates a payload with its own registration, validator registered last: %s',
    async (last) => {
      const validated = createFeature('orders', () => {
        throw new Error('Missing approval');
      });
      const plain = createFeature('invoices');
      const features = last ? [plain, validated] : [validated, plain];
      const app = await Test.createTestingModule({
        imports: features.map((feature) => feature.FeatureModule),
      }).compile();

      try {
        await app.init();
        const orchestrator = app.get(OrchestratorService);
        const order = await validated.store.create();
        const invoice = await plain.store.create();

        await expect(orchestrator.transit(createWorkflowEvent(validated.event, order.id, {}))).rejects.toBeInstanceOf(
          BadRequestException,
        );
        expect((await validated.store.load(order.id))?.state).toBe('pending');
        expect(await orchestrator.transit(createWorkflowEvent(plain.event, invoice.id, {}))).toEqual({
          status: 'final',
          state: 'done',
        });
      } finally {
        await app.close();
      }
    },
  );

  test('rejects a request-scoped entity service at startup', async () => {
    @Injectable({ scope: Scope.REQUEST })
    class RequestStore extends Store {
      constructor() {
        super('state');
      }
    }

    @Workflow<Entity, string, Entity['state']>({
      name: 'scoped',
      entityService: 'entity.scoped',
      states: { finals: ['done', 'failed'], idles: [], failed: 'failed' },
      transitions: [{ from: ['pending'], to: 'done', event: 'scoped.finish' }],
    })
    class ScopedWorkflow {
      @OnEvent('scoped.finish')
      async finish() {}
    }

    const app = await Test.createTestingModule({
      imports: [
        WorkflowModule.register({
          entities: [{ provide: 'entity.scoped', useClass: RequestStore }],
          workflows: [ScopedWorkflow],
        }),
      ],
    }).compile();

    try {
      await expect(app.init()).rejects.toThrow('scoped provider');
    } finally {
      await app.close();
    }
  });

  afterEach(async () => {
    await module.close();
  });
});
