import { Controller, Get, Post, Body, Patch, Param, Delete, Query, UseGuards } from '@nestjs/common';
import { UsersService } from './users.service';
import type { Actor } from './users.service';
import { CreateUserDto, ListUsersDto, UpdateProfileDto, UpdateUserDto } from './dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Role } from '../../common/enums/role.enum';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';

@Controller('users')
@UseGuards(JwtAuthGuard, RolesGuard)
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('me')
  me(@CurrentUser('sub') userId: string) {
    return this.usersService.findOne(userId);
  }

  @Patch('me')
  updateMe(@CurrentUser('sub') userId: string, @Body() dto: UpdateProfileDto) {
    return this.usersService.updateProfile(userId, dto);
  }

  @Post()
  @Roles(Role.ADMIN)
  create(@CurrentUser() actor: Actor, @Body() dto: CreateUserDto) {
    return this.usersService.create(actor, dto);
  }

  @Get('get-all')
  @Roles(Role.ADMIN)
  findAll(@Query() query: ListUsersDto) {
    return this.usersService.findAll(query);
  }

  @Get(':id')
  @Roles(Role.ADMIN)
  findOne(@Param('id') id: string) {
    return this.usersService.findOne(id);
  }

  @Patch(':id')
  @Roles(Role.ADMIN)
  update(@CurrentUser() actor: Actor, @Param('id') id: string, @Body() dto: UpdateUserDto) {
    return this.usersService.update(actor, id, dto);
  }

  /** Logs the user out everywhere. */
  @Delete(':id/sessions')
  @Roles(Role.ADMIN)
  revokeSessions(@CurrentUser() actor: Actor, @Param('id') id: string) {
    return this.usersService.revokeSessions(actor, id);
  }

  @Delete(':id')
  @Roles(Role.ADMIN)
  remove(@CurrentUser() actor: Actor, @Param('id') id: string) {
    return this.usersService.remove(actor, id);
  }
}
