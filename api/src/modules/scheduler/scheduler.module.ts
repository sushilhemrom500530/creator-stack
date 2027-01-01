import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { MongooseModule } from '@nestjs/mongoose';
import { CronController, SchedulerController } from './scheduler.controller';
import { AnalyticsModule } from '../analytics/analytics.module';
import { SchedulerService } from './scheduler.service';
import { Post, PostSchema } from '../posts/schemas/post.schema';
import { SocialAccount, SocialAccountSchema } from '../social-accounts/schemas/social-account.schema';
import { PublishingModule } from '../publishing/publishing.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { SocialAccountsModule } from '../social-accounts/social-accounts.module';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    MongooseModule.forFeature([
      { name: Post.name, schema: PostSchema },
      { name: SocialAccount.name, schema: SocialAccountSchema },
    ]),
    PublishingModule,
    AnalyticsModule,
    SocialAccountsModule,
    WorkspacesModule,
  ],
  controllers: [SchedulerController, CronController],
  providers: [SchedulerService],
  exports: [SchedulerService],
})
export class SchedulerModule {}
