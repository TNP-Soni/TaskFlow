import { Injectable, NestInterceptor, ExecutionContext, CallHandler } from '@nestjs/common';
import { Observable } from 'rxjs';
import { tap, catchError } from 'rxjs/operators';
import { LoggerService } from '../services/logger.service';

@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  constructor(private logger: LoggerService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const startTime = Date.now();
    const req = context.switchToHttp().getRequest();
    const res = context.switchToHttp().getResponse();
    
    const method = req.method;
    const url = req.url;
    const userAgent = req.get('User-Agent') || 'Unknown';
    const ip = req.ip || req.connection.remoteAddress || 'Unknown';
    const userId = req.user?.id || 'Anonymous';

    const requestData = {
      method,
      url,
      userAgent,
      ip,
      userId,
      contentLength: req.get('Content-Length'),
      queryParams: Object.keys(req.query || {}).length > 0 ? req.query : undefined,
    };

    this.logger.log('Incoming request', {
      operation: 'http_request',
      metadata: requestData
    });

    return next.handle().pipe(
      tap({
        next: (responseBody) => {
          const duration = Date.now() - startTime;
          const statusCode = res.statusCode;

          this.logger.log('Request completed successfully', {
            operation: 'http_response',
            metadata: {
              ...requestData,
              statusCode,
              duration,
              responseSize: JSON.stringify(responseBody || {}).length,
            }
          });

          if (duration > 1000) {
            this.logger.warn('Slow request detected', {
              operation: 'slow_request',
              metadata: {
                ...requestData,
                duration,
                statusCode
              }
            });
          }
        },
        error: (error) => {
          const duration = Date.now() - startTime;
          const statusCode = res.statusCode || 500;

          this.logger.error('Request failed', error, {
            operation: 'http_error',
            metadata: {
              ...requestData,
              statusCode,
              duration,
              errorMessage: error.message,
              errorStack: error.stack?.split('\n').slice(0, 3).join('\n'),
            }
          });
        },
      }),
      catchError((error) => {
        throw error;
      })
    );
  }
} 