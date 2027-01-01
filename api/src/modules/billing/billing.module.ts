import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { Plan, PlanSchema } from './schemas/plan.schema';
import { Subscription, SubscriptionSchema } from './schemas/subscription.schema';
import { BillingEvent, BillingEventSchema, Transaction, TransactionSchema } from './schemas/transaction.schema';
import { User, UserSchema } from '../users/schemas/user.schema';
import { Workspace, WorkspaceSchema } from '../workspaces/schemas/workspace.schema';
import { SocialAccount, SocialAccountSchema } from '../social-accounts/schemas/social-account.schema';
import { AiUsage, AiUsageSchema } from '../ai/schemas/ai-usage.schema';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { EntitlementsService } from './entitlements.service';
import { stripeProvider } from './stripe.provider';

@Module({
  imports: [
    AuditLogModule,
    MongooseModule.forFeature([
      { name: Plan.name, schema: PlanSchema },
      { name: Subscription.name, schema: SubscriptionSchema },
      { name: Transaction.name, schema: TransactionSchema },
      { name: BillingEvent.name, schema: BillingEventSchema },
      { name: User.name, schema: UserSchema },
      { name: Workspace.name, schema: WorkspaceSchema },
      { name: SocialAccount.name, schema: SocialAccountSchema },
      { name: AiUsage.name, schema: AiUsageSchema },
    ]),
  ],
  controllers: [BillingController],
  providers: [stripeProvider, BillingService, EntitlementsService],
  exports: [BillingService, EntitlementsService, MongooseModule],
})
export class BillingModule {}
