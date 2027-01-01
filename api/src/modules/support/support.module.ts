import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { Ticket, TicketSchema } from './schemas/ticket.schema';
import { AdminSupportController, SupportController } from './support.controller';
import { SupportService } from './support.service';

@Module({
  imports: [AuditLogModule, NotificationsModule, MongooseModule.forFeature([{ name: Ticket.name, schema: TicketSchema }])],
  controllers: [SupportController, AdminSupportController],
  providers: [SupportService],
  exports: [MongooseModule],
})
export class SupportModule {}
