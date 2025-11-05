import { Injectable } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { TasksService } from '../../modules/tasks/tasks.service';
import { LoggerService } from '../../common/services/logger.service';
import { TaskStatus } from '../../modules/tasks/enums/task-status.enum';

@Injectable()
@Processor('task-processing')
export class TaskProcessorService extends WorkerHost {
  constructor(
    private readonly tasksService: TasksService,
    private readonly logger: LoggerService,
  ) {
    super();
  }

  // Optimized implementation with proper error handling and validation
  async process(job: Job): Promise<any> {
    const startTime = Date.now();
    
    try {
      this.logger.log(`Processing job ${job.id} of type ${job.name}`, {
        operation: 'job_processing',
        metadata: { jobId: job.id, jobType: job.name }
      });
      
      let result;
      
      switch (job.name) {
        case 'task-status-update':
          result = await this.handleStatusUpdate(job);
          break;
        case 'overdue-task-notification':
          result = await this.handleOverdueTaskNotification(job);
          break;
        default:
          throw new Error(`Unknown job type: ${job.name}`);
      }

      this.logger.logPerformance('job_processing', startTime, {
        metadata: { jobId: job.id, jobType: job.name }
      });

      return result;
      
    } catch (error) {
      this.logger.error(`Error processing job ${job.id}`, error as Error, {
        operation: 'job_processing_error',
        metadata: { 
          jobId: job.id, 
          jobType: job.name,
          attempt: job.attemptsMade,
          maxAttempts: job.opts.attempts 
        }
      });
      
      // Let BullMQ handle retries based on job configuration
      throw error;
    }
  }

  private async handleStatusUpdate(job: Job) {
    const { taskId, status } = job.data;
    
    // Comprehensive validation
    if (!taskId || typeof taskId !== 'string') {
      throw new Error('Invalid or missing taskId');
    }
    
    if (!status || !Object.values(TaskStatus).includes(status)) {
      throw new Error(`Invalid status value: ${status}`);
    }
    
    try {
      const task = await this.tasksService.updateStatus(taskId, status);
      
      this.logger.log('Task status updated successfully', {
        operation: 'task_status_update',
        metadata: { taskId, newStatus: status }
      });
      
      return { 
        success: true,
        taskId: task.id,
        previousStatus: job.data.previousStatus,
        newStatus: task.status,
        updatedAt: new Date().toISOString()
      };
      
    } catch (error) {
      this.logger.error('Failed to update task status', error as Error, {
        operation: 'task_status_update_error',
        metadata: { taskId, status }
      });
      throw error;
    }
  }

  private async handleOverdueTaskNotification(job: Job) {
    const { taskId, taskTitle, userId, userEmail, dueDate, overdueDays } = job.data;
    
    // Validate required data
    if (!taskId || !userId) {
      throw new Error('Missing required task or user information');
    }
    
    try {
      this.logger.log('Processing overdue task notification', {
        operation: 'overdue_task_notification',
        metadata: { 
          taskId, 
          userId, 
          overdueDays,
          hasEmail: !!userEmail 
        }
      });

      // In a real implementation, this would:
      // 1. Send email notification to user
      // 2. Create in-app notification
      // 3. Update task with overdue flag
      // 4. Possibly escalate to manager if severely overdue
      
      // For now, we'll just log the notification
      const notificationMessage = `Task "${taskTitle}" is ${overdueDays} day(s) overdue (due: ${dueDate})`;
      
      // Simulate notification processing
      await this.simulateNotificationProcessing(taskId, userId, notificationMessage);
      
      return { 
        success: true,
        taskId,
        userId,
        notificationType: 'overdue_task',
        overdueDays,
        processed: true,
        processedAt: new Date().toISOString()
      };
      
    } catch (error) {
      this.logger.error('Failed to process overdue task notification', error as Error, {
        operation: 'overdue_notification_error',
        metadata: { taskId, userId }
      });
      throw error;
    }
  }

  private async simulateNotificationProcessing(taskId: string, userId: string, message: string): Promise<void> {
    // Simulate async notification processing (email, push notification, etc.)
    await new Promise(resolve => setTimeout(resolve, 100));
    
    this.logger.log('Overdue task notification sent', {
      operation: 'notification_sent',
      metadata: { taskId, userId, message }
    });
  }
} 