import { createHash, timingSafeEqual } from 'crypto';
import { DailyAnalyticsService } from '../analytics/daily-analytics.service';
import { Public } from '../../common/decorators/public.decorator';
import {
  Headers,
  NotFoundException,
  Controller,
  Post,
  Get,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { SchedulerService } from './scheduler.service';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { JwtAuthGuard } from '../auth/guards';

@ApiTags('Scheduler & Workers')
@ApiBearerAuth()
/**
 * For hosts that stop the server between requests (Vercel and other serverless platforms), where the
 * built-in timers do not run. Call it every minute with `Authorization: Bearer <CRON_SECRET>`.
 */
@Controller('cron')
export class CronController {
  constructor(private readonly scheduler: SchedulerService, private readonly analytics: DailyAnalyticsService) {}

  private authorize(authorization = '') {
    const digest = (value: string) => createHash('sha256').update(value).digest();
    const secret = process.env.CRON_SECRET;
    if (!secret || !timingSafeEqual(digest(authorization), digest(`Bearer ${secret}`))) throw new NotFoundException();
  }

  @Public()
  @Get('publish')
  async publish(@Headers('authorization') authorization?: string) {
    this.authorize(authorization);
    return { processed: await this.scheduler.processDueScheduledPosts() };
  }

  /** Once or more a day. Work that is already done for the day is skipped. */
  @Public()
  @Get('daily')
  async daily(@Headers('authorization') authorization?: string) {
    this.authorize(authorization);
    await this.scheduler.processTokenRefresh();
    return this.analytics.collect();
  }
}

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
@Controller('scheduler')
export class SchedulerController {
  constructor(private readonly schedulerService: SchedulerService) {}

  /**
   * Manually trigger processing of due scheduled posts
   */
  @Post('trigger-due-posts')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Manually trigger processing of due scheduled posts' })
  @ApiResponse({ status: HttpStatus.OK, description: 'Scheduled posts processed' })
  async triggerDuePosts() {
    const processed = await this.schedulerService.processDueScheduledPosts();
    return {
      message: `Processed ${processed} scheduled posts.`,
      processedCount: processed,
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Get scheduler status
   */
  @Get('status')
  @ApiOperation({ summary: 'Get current status of background scheduling workers' })
  getStatus() {
    return {
      status: 'active',
      interval: '30s',
      tokenCheckInterval: '24h',
      timestamp: new Date().toISOString(),
    };
  }
}
