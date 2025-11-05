import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Task } from '../../modules/tasks/entities/task.entity';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { LoggerService } from '../services/logger.service';

export interface HealthStatus {
  status: 'healthy' | 'degraded' | 'unhealthy';
  timestamp: string;
  uptime: number;
  checks: {
    database: {
      status: 'healthy' | 'unhealthy';
      responseTime?: number;
      error?: string;
    };
    redis: {
      status: 'healthy' | 'unhealthy';
      responseTime?: number;
      error?: string;
    };
    queue: {
      status: 'healthy' | 'unhealthy';
      jobCounts?: {
        waiting: number;
        active: number;
        completed: number;
        failed: number;
      };
      error?: string;
    };
  };
}

@Injectable()
export class HealthCheckService {
  constructor(
    @InjectRepository(Task)
    private tasksRepository: Repository<Task>,
    @InjectQueue('task-processing')
    private taskQueue: Queue,
    private logger: LoggerService,
  ) {}

  async checkHealth(): Promise<HealthStatus> {
    const startTime = Date.now();
    
    try {
      const [dbCheck, redisCheck, queueCheck] = await Promise.allSettled([
        this.checkDatabase(),
        this.checkRedis(),
        this.checkQueue(),
      ]);

      const status = this.determineOverallStatus([dbCheck, redisCheck, queueCheck]);

      const healthStatus: HealthStatus = {
        status,
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
        checks: {
          database: dbCheck.status === 'fulfilled' ? dbCheck.value : { status: 'unhealthy', error: 'Database check failed' },
          redis: redisCheck.status === 'fulfilled' ? redisCheck.value : { status: 'unhealthy', error: 'Redis check failed' },
          queue: queueCheck.status === 'fulfilled' ? queueCheck.value : { status: 'unhealthy', error: 'Queue check failed' },
        },
      };

      this.logger.log('Health check completed', {
        operation: 'health_check',
        metadata: { status, duration: Date.now() - startTime }
      });

      return healthStatus;
    } catch (error) {
      this.logger.error('Health check failed', error as Error, {
        operation: 'health_check'
      });
      
      return {
        status: 'unhealthy',
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
        checks: {
          database: { status: 'unhealthy', error: 'Health check failed' },
          redis: { status: 'unhealthy', error: 'Health check failed' },
          queue: { status: 'unhealthy', error: 'Health check failed' },
        },
      };
    }
  }

  async detailedHealthCheck() {
    const basicHealth = await this.checkHealth();
    
    // Add more detailed metrics
    const memoryUsage = process.memoryUsage();
    const cpuUsage = process.cpuUsage();
    
    return {
      ...basicHealth,
      metrics: {
        memory: {
          rss: Math.round(memoryUsage.rss / 1024 / 1024), // MB
          heapUsed: Math.round(memoryUsage.heapUsed / 1024 / 1024), // MB
          heapTotal: Math.round(memoryUsage.heapTotal / 1024 / 1024), // MB
        },
        cpu: {
          user: cpuUsage.user,
          system: cpuUsage.system,
        },
      },
    };
  }

  private async checkDatabase() {
    const startTime = Date.now();
    
    try {
      // Simple query to test database connectivity
      await this.tasksRepository.query('SELECT 1');
      
      return {
        status: 'healthy' as const,
        responseTime: Date.now() - startTime,
      };
    } catch (error) {
      return {
        status: 'unhealthy' as const,
        error: error instanceof Error ? error.message : 'Database connection failed',
        responseTime: Date.now() - startTime,
      };
    }
  }

  private async checkRedis() {
    const startTime = Date.now();
    
    try {
      // Test Redis connection through the queue
      const client = await this.taskQueue.client;
      await client.ping();
      
      return {
        status: 'healthy' as const,
        responseTime: Date.now() - startTime,
      };
    } catch (error) {
      return {
        status: 'unhealthy' as const,
        error: error instanceof Error ? error.message : 'Redis connection failed',
        responseTime: Date.now() - startTime,
      };
    }
  }

  private async checkQueue() {
    try {
      const [waiting, active, completed, failed] = await Promise.all([
        this.taskQueue.getWaiting(),
        this.taskQueue.getActive(),
        this.taskQueue.getCompleted(),
        this.taskQueue.getFailed(),
      ]);

      return {
        status: 'healthy' as const,
        jobCounts: {
          waiting: waiting.length,
          active: active.length,
          completed: completed.length,
          failed: failed.length,
        },
      };
    } catch (error) {
      return {
        status: 'unhealthy' as const,
        error: error instanceof Error ? error.message : 'Queue check failed',
      };
    }
  }

  private determineOverallStatus(checks: PromiseSettledResult<any>[]): 'healthy' | 'degraded' | 'unhealthy' {
    const failed = checks.filter(check => 
      check.status === 'rejected' || 
      (check.status === 'fulfilled' && check.value.status === 'unhealthy')
    ).length;

    if (failed === 0) return 'healthy';
    if (failed === checks.length) return 'unhealthy';
    return 'degraded';
  }
}