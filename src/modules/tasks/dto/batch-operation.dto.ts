import { IsArray, IsEnum, IsNotEmpty, IsString, ArrayMinSize, ArrayMaxSize, IsUUID } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';

export enum BatchAction {
  COMPLETE = 'complete',
  DELETE = 'delete',
}

export class BatchOperationDto {
  @ApiProperty({ 
    example: ['123e4567-e89b-12d3-a456-426614174000', '987fcdeb-51d2-43ba-9876-543210987654'],
    description: 'Array of task IDs to process'
  })
  @IsArray({ message: 'Tasks must be an array' })
  @ArrayMinSize(1, { message: 'At least one task ID is required' })
  @ArrayMaxSize(100, { message: 'Cannot process more than 100 tasks at once' })
  @IsUUID(4, { each: true, message: 'Each task ID must be a valid UUID v4' })
  @Transform(({ value }) => Array.isArray(value) ? [...new Set(value)] : value) // Remove duplicates
  tasks: string[];

  @ApiProperty({ 
    enum: BatchAction, 
    example: BatchAction.COMPLETE,
    description: 'Action to perform on the tasks'
  })
  @IsEnum(BatchAction, { message: 'Action must be either "complete" or "delete"' })
  @IsNotEmpty()
  action: BatchAction;
}