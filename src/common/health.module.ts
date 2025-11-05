import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BullModule } from '@nestjs/bullmq';
import { HealthController } from '../common/controllers/health.controller';
import { HealthCheckService } from '../common/services/health-check.service';
import { LoggerService } from '../common/services/logger.service';
import { Task } from '../modules/tasks/entities/task.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([Task]),
    BullModule.registerQueue({
      name: 'task-processing',
    }),
  ],
  controllers: [HealthController],
  providers: [HealthCheckService, LoggerService],
  exports: [HealthCheckService],
})
export class HealthModule {}