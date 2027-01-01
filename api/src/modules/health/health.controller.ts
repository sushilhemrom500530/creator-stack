import { Controller, Get, VERSION_NEUTRAL } from '@nestjs/common';
import {
  HealthCheckService,
  MongooseHealthIndicator,
  HealthCheck,
} from '@nestjs/terminus';
import { Public } from '../../common/decorators/public.decorator';

@Controller({ path: 'health', version: VERSION_NEUTRAL })
export class HealthController {
  constructor(
    private health: HealthCheckService,
    private mongoose: MongooseHealthIndicator,
  ) { }

  @Public()
  @Get()
  @HealthCheck()
  check() {
    // Memory is left out on purpose: a busy but working server must not be reported as down and restarted.
    return this.health.check([() => this.mongoose.pingCheck('mongodb')]);
  }
}
