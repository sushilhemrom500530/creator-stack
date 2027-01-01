import { Injectable, CanActivate, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { Role } from '../enums/role.enum';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private reflector: Reflector) { }

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!requiredRoles) {
      return true;
    }
    const { user } = context.switchToHttp().getRequest();
    // A super admin can do anything an admin can.
    const hasRole = user?.roles?.includes(Role.SUPER_ADMIN) || user && requiredRoles.some((role) => user.roles?.includes(role) || user.role === role);
    if (!hasRole) {
      throw new ForbiddenException('You do not have permission to access this resource.');
    }
    return true;
  }
}
