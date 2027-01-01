import { Module } from '@nestjs/common';
import { InboxModule } from '../inbox/inbox.module';
import { SocialAccountsModule } from '../social-accounts/social-accounts.module';
import { WhatsAppController } from './whatsapp.controller';
import { WhatsAppService } from './whatsapp.service';

@Module({
  imports: [InboxModule, SocialAccountsModule],
  controllers: [WhatsAppController],
  providers: [WhatsAppService],
})
export class WhatsAppModule {}
