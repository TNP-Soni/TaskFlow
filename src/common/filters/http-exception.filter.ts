import { ExceptionFilter, Catch, ArgumentsHost, HttpException, HttpStatus } from '@nestjs/common';
import { Request, Response } from 'express';
import { LoggerService } from '../services/logger.service';

interface ErrorResponse {
  success: false;
  error: {
    code: string;
    message: string;
    details?: any;
  };
  request: {
    method: string;
    path: string;
    timestamp: string;
    requestId?: string;
  };
  statusCode: number;
}

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  constructor(private logger: LoggerService) {}

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();
    
    const { status, errorCode, message, details } = this.extractErrorInfo(exception);
    const requestId = this.generateRequestId();

    const errorResponse: ErrorResponse = {
      success: false,
      error: {
        code: errorCode,
        message: this.sanitizeErrorMessage(message, status),
        ...(details && { details }),
      },
      request: {
        method: request.method,
        path: request.url,
        timestamp: new Date().toISOString(),
        requestId,
      },
      statusCode: status,
    };

    this.logError(exception, request, status, requestId);
    response.status(status).json(errorResponse);
  }

  private extractErrorInfo(exception: unknown): {
    status: number;
    errorCode: string;
    message: string;
    details?: any;
  } {
    if (exception instanceof HttpException) {
      const response = exception.getResponse();
      const status = exception.getStatus();
      
      if (typeof response === 'object' && response !== null) {
        return {
          status,
          errorCode: (response as any).error || this.getErrorCodeFromStatus(status),
          message: (response as any).message || exception.message,
          details: (response as any).details,
        };
      }
      
      return {
        status,
        errorCode: this.getErrorCodeFromStatus(status),
        message: exception.message,
      };
    }

    if (exception instanceof Error) {
      return {
        status: HttpStatus.INTERNAL_SERVER_ERROR,
        errorCode: 'INTERNAL_SERVER_ERROR',
        message: 'An unexpected error occurred',
      };
    }

    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      errorCode: 'UNKNOWN_ERROR',
      message: 'An unknown error occurred',
    };
  }

  private getErrorCodeFromStatus(status: number): string {
    const statusCodes: Record<number, string> = {
      400: 'BAD_REQUEST',
      401: 'UNAUTHORIZED',
      403: 'FORBIDDEN',
      404: 'NOT_FOUND',
      409: 'CONFLICT',
      422: 'UNPROCESSABLE_ENTITY',
      429: 'TOO_MANY_REQUESTS',
      500: 'INTERNAL_SERVER_ERROR',
      502: 'BAD_GATEWAY',
      503: 'SERVICE_UNAVAILABLE',
    };

    return statusCodes[status] || 'HTTP_ERROR';
  }

  private sanitizeErrorMessage(message: string, status: number): string {
    if (status >= 500 && process.env.NODE_ENV === 'production') {
      return 'An internal error occurred. Please contact support if the problem persists.';
    }

    return message
      .replace(/password/gi, '[REDACTED]')
      .replace(/token/gi, '[REDACTED]');
  }

  private logError(exception: unknown, request: Request, status: number, requestId: string): void {
    const userId = (request as any).user?.id || 'Anonymous';
    const ip = request.ip || request.connection.remoteAddress;
    
    const logContext = {
      operation: 'http_exception',
      metadata: {
        requestId,
        method: request.method,
        path: request.url,
        statusCode: status,
        userId,
        ip,
        userAgent: request.get('User-Agent'),
      }
    };

    if (status >= 500) {
      this.logger.error('Server error occurred', exception as Error, logContext);
    } else if (status >= 400) {
      this.logger.warn('Client error occurred', {
        ...logContext,
        metadata: {
          ...logContext.metadata,
          errorMessage: exception instanceof Error ? exception.message : 'Unknown error',
        }
      });
    } else {
      this.logger.log('HTTP exception occurred', logContext);
    }
  }

  private generateRequestId(): string {
    return `req_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }
} 