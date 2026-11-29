import { InMemoryWorkflowEntity } from '@/adapter/in-memory-workflow-entity';
import { OnEvent, OrchestratorService, Workflow } from '@/core';
import { WorkflowModule } from '@/core/workflow.module';
import { Module } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { afterEach, beforeEach, describe, expect, test } from 'vite-plus/test';
import { createWorkflowEvent } from '../e2e/fixtures/test-helpers';
import { defer, firstValueFrom, of, type Observable } from 'rxjs';

type Entity = { id: string; state: 'pending' | 'done' | 'failed' };

class Store extends InMemoryWorkflowEntity<Entity, 'state'> {
  create(): Observable<Entity> {
    return defer(() => of(this.save({ id: 'entity-a', state: 'pending' })));
  }
}

/** A module that owns one registration: its own entity token, workflow and event. */
function createFeature(name: string) {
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
    async finish() {}
  }

  @Module({
    imports: [
      WorkflowModule.register({ entities: [{ provide: entityService, useValue: store }], workflows: [FinishWorkflow] }),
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
        const { id } = await firstValueFrom(store.create());
        const result = await firstValueFrom(orchestrator.transit(createWorkflowEvent(event, id)));
        expect(result).toEqual({ status: 'final', state: 'done' });
        expect((await firstValueFrom(store.load(id)))?.state).toBe('done');
      }
    } finally {
      await app.close();
    }
  });

  afterEach(async () => {
    await module.close();
  });
});
