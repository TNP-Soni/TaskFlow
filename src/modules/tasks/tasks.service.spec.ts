import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { getQueueToken } from '@nestjs/bullmq';
import { DataSource, Repository } from 'typeorm';
import { TasksService } from './tasks.service';
import { Task } from './entities/task.entity';
import { TaskStatus } from './enums/task-status.enum';
import { TaskPriority } from './enums/task-priority.enum';
import { CreateTaskDto } from './dto/create-task.dto';
import { UpdateTaskDto } from './dto/update-task.dto';
import { LoggerService } from '../../common/services/logger.service';
import { CircuitBreakerService } from '../../common/services/circuit-breaker.service';
import { NotFoundException } from '@nestjs/common';

describe('TasksService', () => {
  let service: TasksService;
  let repository: Repository<Task>;
  let queue: any;
  let dataSource: DataSource;
  let logger: LoggerService;
  let circuitBreaker: CircuitBreakerService;

  const mockTask = {
    id: '123e4567-e89b-12d3-a456-426614174000',
    title: 'Test Task',
    description: 'Test Description',
    status: TaskStatus.PENDING,
    priority: TaskPriority.MEDIUM,
    dueDate: new Date('2024-12-31'),
    userId: '987fcdeb-51d2-43ba-9876-543210987654',
    createdAt: new Date(),
    updatedAt: new Date(),
  } as Task;

  const mockRepository = {
    create: jest.fn(),
    save: jest.fn(),
    find: jest.fn(),
    findOne: jest.fn(),
    preload: jest.fn(),
    delete: jest.fn(),
    createQueryBuilder: jest.fn(),
    query: jest.fn(),
  };

  const mockQueue = {
    add: jest.fn(),
    addBulk: jest.fn(),
    client: {
      ping: jest.fn(),
    },
    getWaiting: jest.fn(),
    getActive: jest.fn(),
    getCompleted: jest.fn(),
    getFailed: jest.fn(),
  };

  const mockQueryRunner = {
    connect: jest.fn(),
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    rollbackTransaction: jest.fn(),
    release: jest.fn(),
    manager: {
      save: jest.fn(),
    },
  };

  const mockDataSource = {
    createQueryRunner: jest.fn().mockReturnValue(mockQueryRunner),
  };

  const mockLogger = {
    log: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
    logPerformance: jest.fn(),
  };

  const mockCircuitBreaker = {
    register: jest.fn(),
    execute: jest.fn(),
    getStats: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TasksService,
        {
          provide: getRepositoryToken(Task),
          useValue: mockRepository,
        },
        {
          provide: getQueueToken('task-processing'),
          useValue: mockQueue,
        },
        {
          provide: DataSource,
          useValue: mockDataSource,
        },
        {
          provide: LoggerService,
          useValue: mockLogger,
        },
        {
          provide: CircuitBreakerService,
          useValue: mockCircuitBreaker,
        },
      ],
    }).compile();

    service = module.get<TasksService>(TasksService);
    repository = module.get<Repository<Task>>(getRepositoryToken(Task));
    queue = module.get(getQueueToken('task-processing'));
    dataSource = module.get<DataSource>(DataSource);
    logger = module.get<LoggerService>(LoggerService);
    circuitBreaker = module.get<CircuitBreakerService>(CircuitBreakerService);

    // Reset all mocks before each test
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('create', () => {
    const createTaskDto: CreateTaskDto = {
      title: 'Test Task',
      description: 'Test Description',
      status: TaskStatus.PENDING,
      priority: TaskPriority.MEDIUM,
      userId: '987fcdeb-51d2-43ba-9876-543210987654',
    };

    it('should create a task successfully with transaction', async () => {
      mockRepository.create.mockReturnValue(mockTask);
      mockQueryRunner.manager.save.mockResolvedValue(mockTask);
      mockCircuitBreaker.execute.mockResolvedValue(undefined);

      const result = await service.create(createTaskDto);

      expect(mockDataSource.createQueryRunner).toHaveBeenCalled();
      expect(mockQueryRunner.connect).toHaveBeenCalled();
      expect(mockQueryRunner.startTransaction).toHaveBeenCalled();
      expect(mockRepository.create).toHaveBeenCalledWith(createTaskDto);
      expect(mockQueryRunner.manager.save).toHaveBeenCalledWith(mockTask);
      expect(mockCircuitBreaker.execute).toHaveBeenCalled();
      expect(mockQueryRunner.commitTransaction).toHaveBeenCalled();
      expect(mockQueryRunner.release).toHaveBeenCalled();
      expect(mockLogger.log).toHaveBeenCalledWith(
        'Creating new task with transaction',
        expect.any(Object)
      );
      expect(result).toEqual(mockTask);
    });

    it('should rollback transaction on database error', async () => {
      const error = new Error('Database error');
      mockRepository.create.mockReturnValue(mockTask);
      mockQueryRunner.manager.save.mockRejectedValue(error);

      await expect(service.create(createTaskDto)).rejects.toThrow(error);

      expect(mockQueryRunner.rollbackTransaction).toHaveBeenCalled();
      expect(mockQueryRunner.release).toHaveBeenCalled();
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Failed to create task - transaction rolled back',
        error,
        expect.any(Object)
      );
    });

    it('should handle queue failure gracefully', async () => {
      const queueError = new Error('Queue error');
      mockRepository.create.mockReturnValue(mockTask);
      mockQueryRunner.manager.save.mockResolvedValue(mockTask);
      mockCircuitBreaker.execute.mockRejectedValue(queueError);

      const result = await service.create(createTaskDto);

      expect(mockQueryRunner.commitTransaction).toHaveBeenCalled();
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Failed to add task to queue (circuit breaker)',
        queueError,
        expect.any(Object)
      );
      expect(result).toEqual(mockTask);
    });
  });

  describe('findAll', () => {
    it('should find all tasks with pagination', async () => {
      const tasks = [mockTask];
      mockRepository.find.mockResolvedValue(tasks);

      const result = await service.findAll(1, 10);

      expect(mockRepository.find).toHaveBeenCalledWith({
        relations: ['user'],
        skip: 0,
        take: 10,
        order: { createdAt: 'DESC' },
      });
      expect(mockLogger.log).toHaveBeenCalledWith(
        'Fetching tasks with pagination',
        expect.any(Object)
      );
      expect(result).toEqual(tasks);
    });

    it('should handle database errors', async () => {
      const error = new Error('Database error');
      mockRepository.find.mockRejectedValue(error);

      await expect(service.findAll()).rejects.toThrow(error);

      expect(mockLogger.error).toHaveBeenCalledWith(
        'Failed to fetch tasks',
        error,
        expect.any(Object)
      );
    });
  });

  describe('findOne', () => {
    it('should find a task by id', async () => {
      mockRepository.findOne.mockResolvedValue(mockTask);

      const result = await service.findOne(mockTask.id);

      expect(mockRepository.findOne).toHaveBeenCalledWith({
        where: { id: mockTask.id },
        relations: ['user'],
      });
      expect(result).toEqual(mockTask);
    });

    it('should throw NotFoundException when task not found', async () => {
      mockRepository.findOne.mockResolvedValue(null);

      await expect(service.findOne('non-existent-id')).rejects.toThrow(
        NotFoundException
      );
    });
  });

  describe('update', () => {
    const updateTaskDto: UpdateTaskDto = {
      title: 'Updated Task',
      status: TaskStatus.COMPLETED,
    };

    it('should update a task successfully', async () => {
      const updatedTask = { ...mockTask, ...updateTaskDto };
      mockRepository.findOne.mockResolvedValue(mockTask);
      mockRepository.preload.mockResolvedValue(updatedTask);
      mockRepository.save.mockResolvedValue(updatedTask);

      // Mock findOne for the final return
      mockRepository.findOne.mockResolvedValueOnce(mockTask); // First call in update
      mockRepository.findOne.mockResolvedValueOnce(updatedTask); // Second call in findOne

      const result = await service.update(mockTask.id, updateTaskDto);

      expect(mockRepository.findOne).toHaveBeenCalledWith({
        where: { id: mockTask.id },
      });
      expect(mockRepository.preload).toHaveBeenCalledWith({
        id: mockTask.id,
        ...updateTaskDto,
      });
      expect(result).toEqual(updatedTask);
    });

    it('should throw NotFoundException when task not found', async () => {
      mockRepository.findOne.mockResolvedValue(null);

      await expect(
        service.update('non-existent-id', updateTaskDto)
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('getTaskStatistics', () => {
    it('should return task statistics using SQL aggregation', async () => {
      const mockStats = {
        total: '10',
        completed: '3',
        inprogress: '2',
        pending: '5',
        highpriority: '1',
      };

      const mockQueryBuilder = {
        select: jest.fn().mockReturnThis(),
        getRawOne: jest.fn().mockResolvedValue(mockStats),
      };

      mockRepository.createQueryBuilder.mockReturnValue(mockQueryBuilder);

      const result = await service.getTaskStatistics();

      expect(mockRepository.createQueryBuilder).toHaveBeenCalledWith('task');
      expect(mockQueryBuilder.select).toHaveBeenCalled();
      expect(result).toEqual({
        total: 10,
        completed: 3,
        inProgress: 2,
        pending: 5,
        highPriority: 1,
      });
    });
  });

  describe('batchUpdateStatus', () => {
    const taskIds = ['id1', 'id2', 'id3'];
    const status = TaskStatus.COMPLETED;

    it('should perform batch update successfully', async () => {
      const mockQueryBuilder = {
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        whereInIds: jest.fn().mockReturnThis(),
        execute: jest.fn().mockResolvedValue({ affected: 3 }),
      };

      mockRepository.createQueryBuilder.mockReturnValue(mockQueryBuilder);
      mockQueue.addBulk.mockResolvedValue(undefined);

      const result = await service.batchUpdateStatus(taskIds, status);

      expect(mockRepository.createQueryBuilder).toHaveBeenCalled();
      expect(mockQueryBuilder.update).toHaveBeenCalledWith(Task);
      expect(mockQueryBuilder.set).toHaveBeenCalledWith({ status });
      expect(mockQueryBuilder.whereInIds).toHaveBeenCalledWith(taskIds);
      expect(mockQueue.addBulk).toHaveBeenCalled();
      expect(result).toEqual({ updated: 3 });
    });

    it('should handle queue errors gracefully', async () => {
      const mockQueryBuilder = {
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        whereInIds: jest.fn().mockReturnThis(),
        execute: jest.fn().mockResolvedValue({ affected: 3 }),
      };

      mockRepository.createQueryBuilder.mockReturnValue(mockQueryBuilder);
      mockQueue.addBulk.mockRejectedValue(new Error('Queue error'));

      const result = await service.batchUpdateStatus(taskIds, status);

      expect(result).toEqual({ updated: 3 });
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Failed to add batch jobs to queue',
        expect.any(Error),
        expect.any(Object)
      );
    });
  });

  describe('remove', () => {
    it('should delete a task successfully', async () => {
      mockRepository.delete.mockResolvedValue({ affected: 1 });

      await service.remove(mockTask.id);

      expect(mockRepository.delete).toHaveBeenCalledWith(mockTask.id);
    });

    it('should throw NotFoundException when task not found', async () => {
      mockRepository.delete.mockResolvedValue({ affected: 0 });

      await expect(service.remove('non-existent-id')).rejects.toThrow(
        NotFoundException
      );
    });
  });
});