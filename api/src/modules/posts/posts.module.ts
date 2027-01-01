import { Module, forwardRef } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { PostsController } from './posts.controller';
import { PostsService } from './posts.service';
import { FacebookPostInsightsService } from './facebook-post-insights.service';
import { Post, PostSchema } from './schemas/post.schema';
import { Workspace, WorkspaceSchema } from '../workspaces/schemas/workspace.schema';
import { SocialAccount, SocialAccountSchema } from '../social-accounts/schemas/social-account.schema';
import { PublishingModule } from '../publishing/publishing.module';

import { Media, MediaSchema } from '../uploads/schemas/media.schema';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [
    NotificationsModule,
    MongooseModule.forFeature([
      { name: Post.name, schema: PostSchema },
      { name: Media.name, schema: MediaSchema },
      { name: Workspace.name, schema: WorkspaceSchema },
      { name: SocialAccount.name, schema: SocialAccountSchema },
    ]),
    forwardRef(() => PublishingModule),
  ],
  controllers: [PostsController],
  providers: [PostsService, FacebookPostInsightsService],
  exports: [PostsService, MongooseModule],
})
export class PostsModule {}
