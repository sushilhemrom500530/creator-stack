import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsMongoId, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AnalyticsService } from './analytics.service';
import { ReportingQueryDto } from './reporting-query.dto';
import { WorkspaceReportingService } from './workspace-reporting.service';

class BestTimesQueryDto extends ReportingQueryDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  timezone: string;
}

class WorkspaceDto {
  @IsMongoId()
  workspaceId: string;
}

@ApiTags('Analytics')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService, private readonly reporting: WorkspaceReportingService) {}

  @Get('workspace-report')
  report(@Query() query: ReportingQueryDto, @CurrentUser('userId') userId: string) {
    return this.reporting.report(query, userId);
  }

  @Get('account-metrics')
  accountMetrics(@Query() query: ReportingQueryDto, @CurrentUser('userId') userId: string) {
    return this.reporting.accountMetrics(query, userId);
  }

  @Get('history')
  @ApiOperation({ summary: 'Followers, views and engagements per day' })
  history(@Query() query: ReportingQueryDto, @CurrentUser('userId') userId: string) {
    return this.analytics.history(query, userId);
  }

  @Get('best-times')
  @ApiOperation({ summary: 'When earlier posts did better than usual' })
  bestTimes(@Query() query: BestTimesQueryDto, @CurrentUser('userId') userId: string) {
    return this.analytics.bestTimes(query, query.timezone, userId);
  }

  @Get('audience')
  @ApiOperation({ summary: 'Followers by country' })
  audience(@Query() query: ReportingQueryDto, @CurrentUser('userId') userId: string) {
    return this.analytics.audience(query, userId);
  }

  @Get('sentiment')
  @ApiOperation({ summary: 'Latest sentiment analysis of received messages' })
  sentiment(@Query() query: WorkspaceDto, @CurrentUser('userId') userId: string) {
    return this.analytics.getSentiment(query.workspaceId, userId);
  }

  @Post('sentiment')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Analyse the last 30 days of received messages with AI' })
  analyseSentiment(@Body() dto: WorkspaceDto, @CurrentUser('userId') userId: string) {
    return this.analytics.analyseSentiment(dto.workspaceId, userId);
  }
}
