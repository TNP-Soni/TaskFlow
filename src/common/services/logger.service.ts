import { Injectable, LoggerService as NestLoggerService } from '@nestjs/common';

export interface LogContext {
  userId?: string;
  taskId?: string;
  operation?: string;
  duration?: number;
  error?: Error;
  metadata?: Record<string, any>;
}

@Injectable()
export class LoggerService implements NestLoggerService {
  log(message: string, context?: LogContext) {
    this.writeLog('LOG', message, context);
  }

  error(message: string, error?: Error, context?: LogContext) {
    this.writeLog('ERROR', message, { ...context, error });
  }

  warn(message: string, context?: LogContext) {
    this.writeLog('WARN', message, context);
  }

  debug(message: string, context?: LogContext) {
    this.writeLog('DEBUG', message, context);
  }

  verbose(message: string, context?: LogContext) {
    this.writeLog('VERBOSE', message, context);
  }

  private writeLog(level: string, message: string, context?: LogContext) {
    const timestamp = new Date().toISOString();
    const logEntry = {
      timestamp,
      level,
      message,
      ...context,
      ...(context?.error && {
        error: {
          name: context.error.name,
          message: context.error.message,
          stack: context.error.stack,
        },
      }),
    };

    console.log(JSON.stringify(logEntry, null, 2));
  }

  logPerformance(operation: string, startTime: number, context?: LogContext) {
    const duration = Date.now() - startTime;
    this.log(`Performance: ${operation} completed`, {
      ...context,
      operation,
      duration,
    });

    if (duration > 1000) {
      this.warn(`Slow operation detected: ${operation}`, {
        ...context,
        operation,
        duration,
      });
    }
  }
}