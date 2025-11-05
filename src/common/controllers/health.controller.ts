import { Controller, Get } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { HealthCheckService } from '../services/health-check.service';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly healthCheckService: HealthCheckService) {}

  @Get()
  @ApiOperation({ summary: 'Get application health status' })
  async check() {
    return this.healthCheckService.checkHealth();
  }

  @Get('detailed')
  @ApiOperation({ summary: 'Get detailed health status with metrics' })
  async detailedCheck() {
    return this.healthCheckService.detailedHealthCheck();
  }
}