import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { BillingModule } from '../billing/billing.module';
import { SupportModule } from '../support/support.module';
import { Post, PostSchema } from '../posts/schemas/post.schema';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';

@Module({
  imports: [AuditLogModule, BillingModule, SupportModule, MongooseModule.forFeature([{ name: Post.name, schema: PostSchema }])],
  controllers: [AdminController],
  providers: [AdminService],
})
export class AdminModule {}
