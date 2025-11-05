import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BullModule } from '@nestjs/bullmq';
import { TasksService } from './tasks.service';
import { TasksController } from './tasks.controller';
import { Task } from './entities/task.entity';
import { LoggerService } from '../../common/services/logger.service';
import { CircuitBreakerService } from '../../common/services/circuit-breaker.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Task]),
    BullModule.registerQueue({
      name: 'task-processing',
    }),
  ],
  controllers: [TasksController],
  providers: [TasksService, LoggerService, CircuitBreakerService],
  exports: [TasksService, TypeOrmModule],
})
export class TasksModule {} 