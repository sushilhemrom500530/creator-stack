import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { AdminService } from './admin.service';
import { ListAccountsDto, ListPostsDto, ListSubscribersDto, ListTransactionsDto, ListWorkspacesDto, PeriodDto, UpdateWorkspaceStatusDto } from './admin.dto';
import { BillingService } from '../billing/billing.service';
import { CreatePlanDto, GrantPlanDto, UpdatePlanDto } from '../billing/dto';
import { CurrentUser, Roles } from '../../common/decorators';
import { Role } from '../../common/enums/role.enum';
import { RolesGuard } from '../../common/guards/roles.guard';
import { JwtAuthGuard } from '../auth/guards';

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
@Controller('admin')
export class AdminController {
  constructor(private readonly admin: AdminService, private readonly billing: BillingService) {}

  @Get('overview') overview() { return this.admin.overview(); }
  @Get('analytics') analytics(@Query() { days }: PeriodDto) { return this.admin.analytics(days); }
  @Get('ai') ai(@Query() { days }: PeriodDto) { return this.admin.ai(days); }
  @Get('platforms') platforms() { return this.admin.platforms(); }

  @Get('users/counts') userCounts() { return this.admin.userCounts(); }
  @Get('users/:id/details') userDetails(@Param('id') id: string) { return this.admin.userDetails(id); }
  @Put('users/:id/plan')
  grantPlan(@CurrentUser('sub') adminId: string, @Param('id') id: string, @Body() dto: GrantPlanDto) {
    return this.billing.grantPlan(adminId, id, dto.planId);
  }

  @Get('workspaces') workspaces(@Query() query: ListWorkspacesDto) { return this.admin.listWorkspaces(query); }
  @Get('workspaces/:id') workspace(@Param('id') id: string) { return this.admin.workspace(id); }
  @Patch('workspaces/:id')
  setWorkspaceDeleted(@CurrentUser('sub') adminId: string, @Param('id') id: string, @Body() dto: UpdateWorkspaceStatusDto) {
    return this.admin.setWorkspaceDeleted(adminId, id, dto.isDeleted);
  }

  @Get('accounts') accounts(@Query() query: ListAccountsDto) { return this.admin.listAccounts(query); }

  @Get('posts') posts(@Query() query: ListPostsDto) { return this.admin.listPosts(query); }
  @Get('posts/:id') post(@Param('id') id: string) { return this.admin.post(id); }
  @Delete('posts/:id') removePost(@CurrentUser('sub') adminId: string, @Param('id') id: string) { return this.admin.removePost(adminId, id); }

  @Get('plans') plans() { return this.billing.listPlans(); }
  @Post('plans') createPlan(@CurrentUser('sub') adminId: string, @Body() dto: CreatePlanDto) { return this.billing.createPlan(adminId, dto); }
  @Patch('plans/:id') updatePlan(@CurrentUser('sub') adminId: string, @Param('id') id: string, @Body() dto: UpdatePlanDto) { return this.billing.updatePlan(adminId, id, dto); }
  @Delete('plans/:id') deletePlan(@CurrentUser('sub') adminId: string, @Param('id') id: string) { return this.billing.deletePlan(adminId, id); }

  @Get('subscribers') subscribers(@Query() query: ListSubscribersDto) { return this.admin.listSubscribers(query); }
  @Get('transactions') transactions(@Query() query: ListTransactionsDto) { return this.admin.listTransactions(query); }
}
