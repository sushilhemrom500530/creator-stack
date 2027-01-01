import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { SupportService } from './support.service';
import { CreateTicketDto, ListTicketsDto, ReplyTicketDto, StaffReplyDto, UpdateTicketDto } from './dto';
import { CurrentUser, Roles } from '../../common/decorators';
import { Role } from '../../common/enums/role.enum';
import { RolesGuard } from '../../common/guards/roles.guard';
import { JwtAuthGuard } from '../auth/guards';

@UseGuards(JwtAuthGuard)
@Controller('support/tickets')
export class SupportController {
  constructor(private readonly support: SupportService) {}

  @Get()
  list(@CurrentUser('sub') userId: string) {
    return this.support.listMine(userId);
  }

  @Post()
  create(@CurrentUser('sub') userId: string, @Body() dto: CreateTicketDto) {
    return this.support.create(userId, dto);
  }

  @Get(':id')
  get(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.support.mine(userId, id);
  }

  @Post(':id/replies')
  reply(@CurrentUser('sub') userId: string, @Param('id') id: string, @Body() dto: ReplyTicketDto) {
    return this.support.reply(userId, id, dto.message);
  }
}

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
@Controller('admin/tickets')
export class AdminSupportController {
  constructor(private readonly support: SupportService) {}

  @Get()
  list(@Query() query: ListTicketsDto) {
    return this.support.list(query);
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.support.get(id);
  }

  @Post(':id/replies')
  reply(@CurrentUser('sub') staffId: string, @Param('id') id: string, @Body() dto: StaffReplyDto) {
    return this.support.staffReply(staffId, id, dto);
  }

  @Patch(':id')
  update(@CurrentUser('sub') staffId: string, @Param('id') id: string, @Body() dto: UpdateTicketDto) {
    return this.support.update(staffId, id, dto);
  }
}
