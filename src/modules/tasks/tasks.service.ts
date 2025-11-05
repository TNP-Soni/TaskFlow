import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { Task } from './entities/task.entity';
import { CreateTaskDto } from './dto/create-task.dto';
import { UpdateTaskDto } from './dto/update-task.dto';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { TaskStatus } from './enums/task-status.enum';
import { TaskPriority } from './enums/task-priority.enum';
import { LoggerService } from '../../common/services/logger.service';
import { CircuitBreakerService } from '../../common/services/circuit-breaker.service';

@Injectable()
export class TasksService {
  constructor(
    @InjectRepository(Task)
    private tasksRepository: Repository<Task>,
    @InjectQueue('task-processing')
    private taskQueue: Queue,
    private logger: LoggerService,
    private dataSource: DataSource,
    private circuitBreaker: CircuitBreakerService,
  ) {
    this.circuitBreaker.register('queue-operations', {
      failureThreshold: 5,
      recoveryTimeout: 60000,
      monitoringPeriod: 300000,
      successThreshold: 3,
    });
  }

  async create(createTaskDto: CreateTaskDto): Promise<Task> {
    const startTime = Date.now();

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    
    try {
      this.logger.log('Creating new task with transaction', { 
        operation: 'create_task',
        metadata: { title: createTaskDto.title, status: createTaskDto.status }
      });

      const task = this.tasksRepository.create(createTaskDto);
      const savedTask = await queryRunner.manager.save(task);

      try {
        await this.circuitBreaker.execute('queue-operations', async () => {
          return this.taskQueue.add('task-status-update', {
            taskId: savedTask.id,
            status: savedTask.status,
          }, {
            attempts: 3,
            backoff: { type: 'exponential', delay: 2000 },
          });
        });

        this.logger.log('Task added to queue successfully', {
          taskId: savedTask.id,
          operation: 'queue_task'
        });
      } catch (queueError) {
        this.logger.error('Failed to add task to queue (circuit breaker)', queueError as Error, {
          taskId: savedTask.id,
          operation: 'queue_task'
        });
      }

      await queryRunner.commitTransaction();
      
      this.logger.logPerformance('create_task', startTime, { taskId: savedTask.id });
      return savedTask;

    } catch (error) {
      await queryRunner.rollbackTransaction();
      
      this.logger.error('Failed to create task - transaction rolled back', error as Error, {
        operation: 'create_task',
        metadata: createTaskDto
      });
      throw error;

    } finally {
      await queryRunner.release();
    }
  }

  async findAll(page = 1, limit = 10): Promise<Task[]> {
    const startTime = Date.now();
    
    try {
      this.logger.log('Fetching tasks with pagination', {
        operation: 'find_all_tasks',
        metadata: { page, limit }
      });

      const tasks = await this.tasksRepository.find({
        relations: ['user'],
        skip: (page - 1) * limit,
        take: limit,
        order: { createdAt: 'DESC' },
      });

      this.logger.logPerformance('find_all_tasks', startTime, {
        metadata: { page, limit, resultCount: tasks.length }
      });

      return tasks;
    } catch (error) {
      this.logger.error('Failed to fetch tasks', error as Error, {
        operation: 'find_all_tasks',
        metadata: { page, limit }
      });
      throw error;
    }
  }

  async findOne(id: string): Promise<Task> {
    const task = await this.tasksRepository.findOne({
      where: { id },
      relations: ['user'],
    });

    if (!task) {
      throw new NotFoundException(`Task with ID ${id} not found`);
    }

    return task;
  }

  async update(id: string, updateTaskDto: UpdateTaskDto): Promise<Task> {
    const currentTask = await this.tasksRepository.findOne({ where: { id } });
    
    if (!currentTask) {
      throw new NotFoundException(`Task with ID ${id} not found`);
    }

    const originalStatus = currentTask.status;

    const task = await this.tasksRepository.preload({
      id,
      ...updateTaskDto,
    });

    const updatedTask = await this.tasksRepository.save(task!);

    if (originalStatus !== updatedTask.status) {
      this.taskQueue.add('task-status-update', {
        taskId: updatedTask.id,
        status: updatedTask.status,
      });
    }

    return this.findOne(id);
  }

  async remove(id: string): Promise<void> {
    const result = await this.tasksRepository.delete(id);
    
    if (result.affected === 0) {
      throw new NotFoundException(`Task with ID ${id} not found`);
    }
  }

  async findByStatus(status: TaskStatus): Promise<Task[]> {
    return this.tasksRepository.find({
      where: { status },
      relations: ['user'],
      order: { createdAt: 'DESC' },
    });
  }

  async updateStatus(id: string, status: string): Promise<Task> {
    const task = await this.findOne(id);
    task.status = status as any;
    return this.tasksRepository.save(task);
  }

  async getTaskStatistics() {
    const stats = await this.tasksRepository
      .createQueryBuilder('task')
      .select([
        'COUNT(*) as total',
        `COUNT(CASE WHEN task.status = '${TaskStatus.COMPLETED}' THEN 1 END) as completed`,
        `COUNT(CASE WHEN task.status = '${TaskStatus.IN_PROGRESS}' THEN 1 END) as inProgress`,
        `COUNT(CASE WHEN task.status = '${TaskStatus.PENDING}' THEN 1 END) as pending`,
        `COUNT(CASE WHEN task.priority = 'HIGH' THEN 1 END) as highPriority`,
      ])
      .getRawOne();

    return {
      total: parseInt(stats.total),
      completed: parseInt(stats.completed),
      inProgress: parseInt(stats.inprogress),
      pending: parseInt(stats.pending),
      highPriority: parseInt(stats.highpriority),
    };
  }

  async batchUpdateStatus(taskIds: string[], status: TaskStatus): Promise<{ updated: number }> {
    const startTime = Date.now();
    
    try {
      this.logger.log('Starting batch status update', {
        operation: 'batch_update_status',
        metadata: { taskCount: taskIds.length, status }
      });

      const result = await this.tasksRepository
        .createQueryBuilder()
        .update(Task)
        .set({ status })
        .whereInIds(taskIds)
        .execute();

      if (result.affected && result.affected > 0) {
        try {
          const jobs = taskIds.map(taskId => ({
            name: 'task-status-update',
            data: { taskId, status },
            opts: {
              attempts: 3,
              backoff: { type: 'exponential', delay: 2000 },
            },
          }));
          
          await this.taskQueue.addBulk(jobs);
          
          this.logger.log('Batch jobs added to queue successfully', {
            operation: 'batch_queue_tasks',
            metadata: { jobCount: jobs.length }
          });
        } catch (queueError) {
          this.logger.error('Failed to add batch jobs to queue', queueError as Error, {
            operation: 'batch_queue_tasks',
            metadata: { taskCount: taskIds.length }
          });
        }
      }

      this.logger.logPerformance('batch_update_status', startTime, {
        metadata: { taskCount: taskIds.length, updated: result.affected }
      });

      return { updated: result.affected || 0 };
    } catch (error) {
      this.logger.error('Batch status update failed', error as Error, {
        operation: 'batch_update_status',
        metadata: { taskCount: taskIds.length, status }
      });
      throw error;
    }
  }

  async batchRemove(taskIds: string[]): Promise<{ deleted: number }> {
    const result = await this.tasksRepository
      .createQueryBuilder()
      .delete()
      .from(Task)
      .whereInIds(taskIds)
      .execute();

    return { deleted: result.affected || 0 };
  }
}
