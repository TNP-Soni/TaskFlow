import { IsDateString, IsEnum, IsNotEmpty, IsOptional, IsString, IsUUID, Length, Matches } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { TaskStatus } from '../enums/task-status.enum';
import { TaskPriority } from '../enums/task-priority.enum';

export class CreateTaskDto {
  @ApiProperty({ example: 'Complete project documentation' })
  @IsString()
  @IsNotEmpty()
  @Length(1, 255, { message: 'Title must be between 1 and 255 characters' })
  @Transform(({ value }) => value?.trim())
  @Matches(/^[a-zA-Z0-9\s\-_.!?()]+$/, { 
    message: 'Title contains invalid characters. Only alphanumeric, spaces, and basic punctuation allowed' 
  })
  title: string;

  @ApiProperty({ example: 'Add details about API endpoints and data models', required: false })
  @IsString()
  @IsOptional()
  @Length(0, 1000, { message: 'Description must not exceed 1000 characters' })
  @Transform(({ value }) => value?.trim())
  description?: string;

  @ApiProperty({ enum: TaskStatus, example: TaskStatus.PENDING, required: false })
  @IsEnum(TaskStatus, { message: 'Status must be a valid task status' })
  @IsOptional()
  status?: TaskStatus;

  @ApiProperty({ enum: TaskPriority, example: TaskPriority.MEDIUM, required: false })
  @IsEnum(TaskPriority, { message: 'Priority must be a valid task priority' })
  @IsOptional()
  priority?: TaskPriority;

  @ApiProperty({ example: '2023-12-31T23:59:59Z', required: false })
  @IsDateString({}, { message: 'Due date must be a valid ISO 8601 date string' })
  @IsOptional()
  @Transform(({ value }) => {
    // Ensure future dates only for due dates
    if (value) {
      const date = new Date(value);
      const now = new Date();
      if (date < now) {
        throw new Error('Due date cannot be in the past');
      }
    }
    return value;
  })
  dueDate?: Date;

  @ApiProperty({ example: '123e4567-e89b-12d3-a456-426614174000' })
  @IsUUID(4, { message: 'User ID must be a valid UUID v4' })
  @IsNotEmpty()
  userId: string;
} 