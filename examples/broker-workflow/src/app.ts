import 'reflect-metadata';
import { Module, type INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { processWorkflowMessage, type WorkflowMessageResult } from 'nestflow-js/adapter';
import { OrchestratorService, WorkflowModule } from 'nestflow-js/core';
import { firstValueFrom } from 'rxjs';

import { ORDER_ENTITY, OrderWorkflow } from './order.workflow.js';
import { PostgresOrderStore } from './store.js';

@Module({
  imports: [
    WorkflowModule.register({
      entities: [{ provide: ORDER_ENTITY, useClass: PostgresOrderStore }],
      workflows: [OrderWorkflow],
    }),
  ],
})
class OrderModule {}

type OrderApp = {
  context: INestApplicationContext;
  orchestrator: OrchestratorService;
  store: PostgresOrderStore;
};

async function startApp(): Promise<OrderApp> {
  const context = await NestFactory.createApplicationContext(OrderModule, { abortOnError: false });
  return {
    context,
    orchestrator: context.get(OrchestratorService),
    store: context.get<PostgresOrderStore>(ORDER_ENTITY),
  };
}

let app: Promise<OrderApp> | undefined;
let closing: Promise<void> | undefined;

function getApp() {
  if (closing) throw new Error('The broker workflow application is closed');
  return (app ??= startApp());
}

/** Run one attempt. The transport adapter publishes its continuation or delayed retry before it acknowledges. */
export async function consume(raw: unknown): Promise<WorkflowMessageResult> {
  const { orchestrator } = await getApp();
  return firstValueFrom(processWorkflowMessage(orchestrator, raw));
}

export async function createOrder(): Promise<string> {
  const { store } = await getApp();
  return (await firstValueFrom(store.create())).id;
}

export async function closeApp(): Promise<void> {
  if (app) await (closing ??= app.then(({ context }) => context.close()));
}
