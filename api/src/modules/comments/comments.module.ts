import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Post, PostSchema } from '../posts/schemas/post.schema';
import { SocialAccountsModule } from '../social-accounts/social-accounts.module';

import { CommentPlatforms } from './comment-platforms';
import { CommentsController } from './comments.controller';
import { CommentsService } from './comments.service';

@Module({
  imports: [MongooseModule.forFeature([{ name: Post.name, schema: PostSchema }]), SocialAccountsModule],
  controllers: [CommentsController],
  providers: [CommentsService, CommentPlatforms],
})
export class CommentsModule {}
