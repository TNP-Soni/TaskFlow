import { Test, TestingModule } from '@nestjs/testing';
import { CircuitBreakerService, CircuitState } from './circuit-breaker.service';
import { LoggerService } from './logger.service';

describe('CircuitBreakerService', () => {
  let service: CircuitBreakerService;
  let logger: LoggerService;

  const mockLogger = {
    log: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CircuitBreakerService,
        {
          provide: LoggerService,
          useValue: mockLogger,
        },
      ],
    }).compile();

    service = module.get<CircuitBreakerService>(CircuitBreakerService);
    logger = module.get<LoggerService>(LoggerService);

    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('register', () => {
    it('should register a circuit breaker with configuration', () => {
      const config = {
        failureThreshold: 5,
        recoveryTimeout: 60000,
        monitoringPeriod: 300000,
        successThreshold: 3,
      };

      service.register('test-circuit', config);

      const stats = service.getStats('test-circuit');
      expect(stats).toEqual({
        state: CircuitState.CLOSED,
        failureCount: 0,
        successCount: 0,
      });

      expect(mockLogger.log).toHaveBeenCalledWith(
        'Circuit breaker registered: test-circuit',
        expect.any(Object)
      );
    });
  });

  describe('execute', () => {
    beforeEach(() => {
      service.register('test-circuit', {
        failureThreshold: 2,
        recoveryTimeout: 1000,
        monitoringPeriod: 5000,
        successThreshold: 2,
      });
    });

    it('should execute function successfully when circuit is closed', async () => {
      const mockFn = jest.fn().mockResolvedValue('success');

      const result = await service.execute('test-circuit', mockFn);

      expect(result).toBe('success');
      expect(mockFn).toHaveBeenCalled();

      const stats = service.getStats('test-circuit');
      expect(stats?.state).toBe(CircuitState.CLOSED);
      expect(stats?.failureCount).toBe(0);
    });

    it('should open circuit after failure threshold is reached', async () => {
      const mockFn = jest.fn().mockRejectedValue(new Error('Test error'));

      // First failure
      await expect(service.execute('test-circuit', mockFn)).rejects.toThrow();
      let stats = service.getStats('test-circuit');
      expect(stats?.state).toBe(CircuitState.CLOSED);
      expect(stats?.failureCount).toBe(1);

      // Second failure - should open circuit
      await expect(service.execute('test-circuit', mockFn)).rejects.toThrow();
      stats = service.getStats('test-circuit');
      expect(stats?.state).toBe(CircuitState.OPEN);
      expect(stats?.failureCount).toBe(2);

      expect(mockLogger.warn).toHaveBeenCalledWith(
        'Circuit breaker OPENED due to failures: test-circuit',
        expect.any(Object)
      );
    });

    it('should reject calls when circuit is open', async () => {
      const mockFn = jest.fn().mockRejectedValue(new Error('Test error'));

      // Trigger failures to open circuit
      await expect(service.execute('test-circuit', mockFn)).rejects.toThrow();
      await expect(service.execute('test-circuit', mockFn)).rejects.toThrow();

      // Verify circuit is open
      const stats = service.getStats('test-circuit');
      expect(stats?.state).toBe(CircuitState.OPEN);

      // Next call should be rejected without executing function
      const successFn = jest.fn().mockResolvedValue('success');
      await expect(service.execute('test-circuit', successFn)).rejects.toThrow(
        'Circuit breaker is OPEN: test-circuit'
      );

      expect(successFn).not.toHaveBeenCalled();
      expect(mockLogger.warn).toHaveBeenCalledWith(
        'Circuit breaker rejecting call (OPEN): test-circuit',
        expect.any(Object)
      );
    });

    it('should transition to half-open after recovery timeout', async () => {
      const mockFn = jest.fn().mockRejectedValue(new Error('Test error'));

      // Open the circuit
      await expect(service.execute('test-circuit', mockFn)).rejects.toThrow();
      await expect(service.execute('test-circuit', mockFn)).rejects.toThrow();

      // Mock time passage
      const stats = service.getStats('test-circuit');
      if (stats) {
        stats.lastFailureTime = Date.now() - 2000; // 2 seconds ago
      }

      const successFn = jest.fn().mockResolvedValue('success');
      const result = await service.execute('test-circuit', successFn);

      expect(result).toBe('success');
      expect(successFn).toHaveBeenCalled();

      const updatedStats = service.getStats('test-circuit');
      expect(updatedStats?.state).toBe(CircuitState.HALF_OPEN);
    });

    it('should close circuit after successful calls in half-open state', async () => {
      const mockFn = jest.fn().mockRejectedValue(new Error('Test error'));

      // Open the circuit
      await expect(service.execute('test-circuit', mockFn)).rejects.toThrow();
      await expect(service.execute('test-circuit', mockFn)).rejects.toThrow();

      // Set up for half-open transition
      const stats = service.getStats('test-circuit');
      if (stats) {
        stats.lastFailureTime = Date.now() - 2000;
        stats.state = CircuitState.HALF_OPEN;
        stats.successCount = 0;
      }

      const successFn = jest.fn().mockResolvedValue('success');

      // First success in half-open
      await service.execute('test-circuit', successFn);
      let updatedStats = service.getStats('test-circuit');
      expect(updatedStats?.state).toBe(CircuitState.HALF_OPEN);
      expect(updatedStats?.successCount).toBe(1);

      // Second success should close the circuit
      await service.execute('test-circuit', successFn);
      updatedStats = service.getStats('test-circuit');
      expect(updatedStats?.state).toBe(CircuitState.CLOSED);
      expect(updatedStats?.successCount).toBe(0);
      expect(updatedStats?.failureCount).toBe(0);

      expect(mockLogger.log).toHaveBeenCalledWith(
        'Circuit breaker CLOSED after recovery: test-circuit',
        expect.any(Object)
      );
    });

    it('should throw error for unregistered circuit', async () => {
      const mockFn = jest.fn();

      await expect(
        service.execute('non-existent-circuit', mockFn)
      ).rejects.toThrow('Circuit breaker not registered: non-existent-circuit');

      expect(mockFn).not.toHaveBeenCalled();
    });
  });

  describe('getAllStats', () => {
    it('should return stats for all registered circuits', () => {
      service.register('circuit-1', {
        failureThreshold: 5,
        recoveryTimeout: 60000,
        monitoringPeriod: 300000,
        successThreshold: 3,
      });

      service.register('circuit-2', {
        failureThreshold: 3,
        recoveryTimeout: 30000,
        monitoringPeriod: 180000,
        successThreshold: 2,
      });

      const allStats = service.getAllStats();

      expect(Object.keys(allStats)).toEqual(['circuit-1', 'circuit-2']);
      expect(allStats['circuit-1'].state).toBe(CircuitState.CLOSED);
      expect(allStats['circuit-2'].state).toBe(CircuitState.CLOSED);
    });
  });
});