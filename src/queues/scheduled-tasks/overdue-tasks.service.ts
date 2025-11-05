import { Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Repository, Not } from 'typeorm';
import { Task } from '../../modules/tasks/entities/task.entity';
import { TaskStatus } from '../../modules/tasks/enums/task-status.enum';
import { LoggerService } from '../../common/services/logger.service';
import { CircuitBreakerService } from '../../common/services/circuit-breaker.service';

@Injectable()
export class OverdueTasksService {
  constructor(
    @InjectQueue('task-processing')
    private taskQueue: Queue,
    @InjectRepository(Task)
    private tasksRepository: Repository<Task>,
    private logger: LoggerService,
    private circuitBreaker: CircuitBreakerService,
  ) {
    // Register circuit breaker for overdue task processing
    this.circuitBreaker.register('overdue-tasks-queue', {
      failureThreshold: 3,
      recoveryTimeout: 120000, // 2 minutes
      monitoringPeriod: 600000, // 10 minutes
      successThreshold: 2,
    });
  }

  // Check for overdue tasks every hour
  @Cron(CronExpression.EVERY_HOUR)
  async checkOverdueTasks() {
    const startTime = Date.now();
    
    try {
      this.logger.log('Starting overdue tasks check', {
        operation: 'overdue_tasks_check'
      });

      const now = new Date();
      
      // Find overdue tasks that are not yet completed
      const overdueTasks = await this.tasksRepository.find({
        where: {
          dueDate: LessThan(now),
          status: Not(TaskStatus.COMPLETED),
        },
        relations: ['user'],
        order: { dueDate: 'ASC' },
      });

      this.logger.log(`Found ${overdueTasks.length} overdue tasks`, {
        operation: 'overdue_tasks_found',
        metadata: { count: overdueTasks.length }
      });

      if (overdueTasks.length === 0) {
        this.logger.logPerformance('overdue_tasks_check', startTime);
        return;
      }

      // Process overdue tasks in batches
      const batchSize = 50;
      let processedCount = 0;
      let failedCount = 0;

      for (let i = 0; i < overdueTasks.length; i += batchSize) {
        const batch = overdueTasks.slice(i, i + batchSize);
        
        try {
          await this.processOverdueTasksBatch(batch);
          processedCount += batch.length;
        } catch (error) {
          failedCount += batch.length;
          this.logger.error('Failed to process overdue tasks batch', error as Error, {
            operation: 'overdue_tasks_batch_error',
            metadata: { batchSize: batch.length, batchStart: i }
          });
        }
      }

      this.logger.log('Overdue tasks processing completed', {
        operation: 'overdue_tasks_completed',
        metadata: {
          totalFound: overdueTasks.length,
          processed: processedCount,
          failed: failedCount
        }
      });

      this.logger.logPerformance('overdue_tasks_check', startTime, {
        metadata: { totalTasks: overdueTasks.length }
      });

    } catch (error) {
      this.logger.error('Overdue tasks check failed', error as Error, {
        operation: 'overdue_tasks_check_error'
      });
    }
  }

  private async processOverdueTasksBatch(tasks: Task[]): Promise<void> {
    try {
      // Use circuit breaker for queue operations
      await this.circuitBreaker.execute('overdue-tasks-queue', async () => {
        const jobs = tasks.map(task => ({
          name: 'overdue-task-notification',
          data: {
            taskId: task.id,
            taskTitle: task.title,
            userId: task.userId,
            userEmail: task.user?.email,
            dueDate: task.dueDate,
            overdueDays: this.calculateOverdueDays(task.dueDate),
          },
          opts: {
            attempts: 3,
            backoff: { type: 'exponential', delay: 5000 },
            removeOnComplete: 100, // Keep last 100 successful jobs
            removeOnFail: 50, // Keep last 50 failed jobs
          },
        }));

        await this.taskQueue.addBulk(jobs);
        
        this.logger.log('Overdue tasks batch added to queue', {
          operation: 'overdue_tasks_batch_queued',
          metadata: { batchSize: tasks.length }
        });
      });

    } catch (error) {
      this.logger.error('Failed to queue overdue tasks batch', error as Error, {
        operation: 'overdue_tasks_queue_error',
        metadata: { batchSize: tasks.length }
      });
      throw error;
    }
  }

  private calculateOverdueDays(dueDate: Date): number {
    const now = new Date();
    const diffTime = now.getTime() - dueDate.getTime();
    return Math.ceil(diffTime / (1000 * 60 * 60 * 24));
  }

  // Manual trigger for testing or immediate processing
  async triggerOverdueCheck(): Promise<{ processed: number; failed: number }> {
    this.logger.log('Manual overdue tasks check triggered', {
      operation: 'manual_overdue_check'
    });

    await this.checkOverdueTasks();
    
    // Return circuit breaker stats for monitoring
    const stats = this.circuitBreaker.getStats('overdue-tasks-queue');
    return {
      processed: stats?.successCount || 0,
      failed: stats?.failureCount || 0,
    };
  }
} 