import { Injectable } from '@nestjs/common';
import { LoggerService } from './logger.service';

export enum CircuitState {
  CLOSED = 'CLOSED',
  OPEN = 'OPEN',
  HALF_OPEN = 'HALF_OPEN'
}

export interface CircuitBreakerConfig {
  failureThreshold: number;
  recoveryTimeout: number;
  monitoringPeriod: number;
  successThreshold: number;
}

export interface CircuitBreakerStats {
  state: CircuitState;
  failureCount: number;
  successCount: number;
  lastFailureTime?: number;
  lastSuccessTime?: number;
}

@Injectable()
export class CircuitBreakerService {
  private circuits = new Map<string, CircuitBreakerStats>();
  private configs = new Map<string, CircuitBreakerConfig>();
  
  constructor(private logger: LoggerService) {}

  register(name: string, config: CircuitBreakerConfig): void {
    this.configs.set(name, config);
    this.circuits.set(name, {
      state: CircuitState.CLOSED,
      failureCount: 0,
      successCount: 0,
    });
    
    this.logger.log(`Circuit breaker registered: ${name}`, {
      operation: 'circuit_breaker_register',
      metadata: { name, config }
    });
  }

  async execute<T>(name: string, fn: () => Promise<T>): Promise<T> {
    const circuit = this.circuits.get(name);
    const config = this.configs.get(name);
    
    if (!circuit || !config) {
      throw new Error(`Circuit breaker not registered: ${name}`);
    }

    if (circuit.state === CircuitState.OPEN) {
      if (this.shouldAttemptReset(circuit, config)) {
        circuit.state = CircuitState.HALF_OPEN;
        circuit.successCount = 0;
        this.logger.log(`Circuit breaker transitioning to HALF_OPEN: ${name}`, {
          operation: 'circuit_breaker_half_open',
          metadata: { name }
        });
      } else {
        const error = new Error(`Circuit breaker is OPEN: ${name}`);
        this.logger.warn(`Circuit breaker rejecting call (OPEN): ${name}`, {
          operation: 'circuit_breaker_reject',
          metadata: { name, state: circuit.state }
        });
        throw error;
      }
    }

    try {
      const result = await fn();
      this.onSuccess(name, circuit, config);
      return result;
    } catch (error) {
      this.onFailure(name, circuit, config, error as Error);
      throw error;
    }
  }

  getStats(name: string): CircuitBreakerStats | undefined {
    return this.circuits.get(name);
  }

  getAllStats(): Record<string, CircuitBreakerStats> {
    const stats: Record<string, CircuitBreakerStats> = {};
    for (const [name, circuit] of this.circuits.entries()) {
      stats[name] = { ...circuit };
    }
    return stats;
  }

  private onSuccess(name: string, circuit: CircuitBreakerStats, config: CircuitBreakerConfig): void {
    circuit.lastSuccessTime = Date.now();
    
    if (circuit.state === CircuitState.HALF_OPEN) {
      circuit.successCount++;

      if (circuit.successCount >= config.successThreshold) {
        circuit.state = CircuitState.CLOSED;
        circuit.failureCount = 0;
        circuit.successCount = 0;

        this.logger.log(`Circuit breaker CLOSED after recovery: ${name}`, {
          operation: 'circuit_breaker_closed',
          metadata: { name }
        });
      }
    } else if (circuit.state === CircuitState.CLOSED) {
      if (this.shouldResetFailureCount(circuit, config)) {
        circuit.failureCount = 0;
      }
    }
  }

  private onFailure(name: string, circuit: CircuitBreakerStats, config: CircuitBreakerConfig, error: Error): void {
    circuit.failureCount++;
    circuit.lastFailureTime = Date.now();

    this.logger.error(`Circuit breaker failure: ${name}`, error, {
      operation: 'circuit_breaker_failure',
      metadata: { 
        name, 
        failureCount: circuit.failureCount,
        threshold: config.failureThreshold 
      }
    });

    if (circuit.state === CircuitState.HALF_OPEN) {
      circuit.state = CircuitState.OPEN;
      circuit.successCount = 0;

      this.logger.warn(`Circuit breaker OPENED from HALF_OPEN: ${name}`, {
        operation: 'circuit_breaker_opened',
        metadata: { name }
      });
    } else if (circuit.state === CircuitState.CLOSED && circuit.failureCount >= config.failureThreshold) {
      circuit.state = CircuitState.OPEN;

      this.logger.warn(`Circuit breaker OPENED due to failures: ${name}`, {
        operation: 'circuit_breaker_opened',
        metadata: { 
          name, 
          failureCount: circuit.failureCount,
          threshold: config.failureThreshold 
        }
      });
    }
  }

  private shouldAttemptReset(circuit: CircuitBreakerStats, config: CircuitBreakerConfig): boolean {
    if (!circuit.lastFailureTime) return false;

    const timeSinceLastFailure = Date.now() - circuit.lastFailureTime;
    return timeSinceLastFailure >= config.recoveryTimeout;
  }

  private shouldResetFailureCount(circuit: CircuitBreakerStats, config: CircuitBreakerConfig): boolean {
    if (!circuit.lastFailureTime) return true;

    const timeSinceLastFailure = Date.now() - circuit.lastFailureTime;
    return timeSinceLastFailure >= config.monitoringPeriod;
  }
}