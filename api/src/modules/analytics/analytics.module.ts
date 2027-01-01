import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsService } from './analytics.service';
import { WorkspaceReportingService } from './workspace-reporting.service';
import { DailyAnalyticsService } from './daily-analytics.service';
import { SentimentReport, SentimentReportSchema } from './schemas/sentiment-report.schema';
import { AiModule } from '../ai/ai.module';
import { Message, MessageSchema } from '../inbox/schemas/message.schema';
import { Conversation, ConversationSchema } from '../inbox/schemas/conversation.schema';
import { Notification, NotificationSchema } from '../notifications/schemas/notification.schema';
import { SocialProvidersModule } from '../../providers/social/social-providers.module';
import { AnalyticsSnapshot, AnalyticsSnapshotSchema } from './schemas/analytics-snapshot.schema';
import { Workspace, WorkspaceSchema } from '../workspaces/schemas/workspace.schema';
import { Post, PostSchema } from '../posts/schemas/post.schema';
import { SocialAccount, SocialAccountSchema } from '../social-accounts/schemas/social-account.schema';

@Module({
  imports: [
    SocialProvidersModule,
    AiModule,
    MongooseModule.forFeature([
      { name: AnalyticsSnapshot.name, schema: AnalyticsSnapshotSchema },
      { name: Workspace.name, schema: WorkspaceSchema },
      { name: Post.name, schema: PostSchema },
      { name: SocialAccount.name, schema: SocialAccountSchema },
      { name: SentimentReport.name, schema: SentimentReportSchema },
      { name: Message.name, schema: MessageSchema },
      { name: Conversation.name, schema: ConversationSchema },
      { name: Notification.name, schema: NotificationSchema },
    ]),
  ],
  controllers: [AnalyticsController],
  providers: [AnalyticsService, WorkspaceReportingService, DailyAnalyticsService],
  exports: [DailyAnalyticsService],
})
export class AnalyticsModule {}
