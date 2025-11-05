import { Injectable, CanActivate, ExecutionContext, HttpException, HttpStatus } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable } from 'rxjs';

// Basic in-memory rate limiting. For production, use @nestjs/throttler with Redis.
const requestRecords: Record<string, { count: number, timestamp: number }[]> = {};

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(
    context: ExecutionContext,
  ): boolean | Promise<boolean> | Observable<boolean> {
    const request = context.switchToHttp().getRequest();
    const ip = request.ip;
    
    return this.handleRateLimit(ip);
  }

  private handleRateLimit(ip: string): boolean {
    const now = Date.now();
    const windowMs = 60 * 1000;
    const maxRequests = 100;

    if (!requestRecords[ip]) {
      requestRecords[ip] = [];
    }

    const windowStart = now - windowMs;
    requestRecords[ip] = requestRecords[ip].filter(record => record.timestamp > windowStart);

    if (requestRecords[ip].length >= maxRequests) {
      throw new HttpException({
        status: HttpStatus.TOO_MANY_REQUESTS,
        error: 'Rate limit exceeded',
        message: `Too many requests. Please try again later.`,
        retryAfter: Math.ceil((requestRecords[ip][0].timestamp + windowMs - now) / 1000),
      }, HttpStatus.TOO_MANY_REQUESTS);
    }
    
    requestRecords[ip].push({ count: 1, timestamp: now });

    if (Object.keys(requestRecords).length > 10000) {
      this.cleanupOldRecords();
    }
    
    return true;
  }

  private cleanupOldRecords(): void {
    const now = Date.now();
    const maxAge = 5 * 60 * 1000;
    
    for (const ip in requestRecords) {
      if (requestRecords[ip].length === 0 || 
          requestRecords[ip][requestRecords[ip].length - 1].timestamp < now - maxAge) {
        delete requestRecords[ip];
      }
    }
  }
}

export const RateLimit = (options: { limit: number, windowMs: number }) => {
  return (target: any, key?: string, descriptor?: any) => {
    if (key) {
      Reflect.defineMetadata('rateLimit', options, target, key);
    } else {
      Reflect.defineMetadata('rateLimit', options, target);
    }
    return descriptor;
  };
}; 