import { Module } from '@nestjs/common';
import { EvalsController } from './evals.controller.js';
import { EvalRunsService } from './eval-runs.service.js';
import { EvalsService } from './evals.service.js';

@Module({ controllers: [EvalsController], providers: [EvalsService, EvalRunsService] })
export class EvalsModule {}
