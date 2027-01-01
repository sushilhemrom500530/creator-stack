import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { User, UserDocument } from './schemas/user.schema';
import { CreateUserDto, ListUsersDto, UpdateProfileDto, UpdateUserDto } from './dto';
import { HashUtil } from '../../common/utils/hash.util';
import { containsText } from '../../common/utils/regex.util';
import { Role } from '../../common/enums/role.enum';
import { Status } from '../../common/enums/status.enum';
import { AuditLogService } from '../audit-log/audit-log.service';

/** The signed-in person performing an admin action. */
export interface Actor { sub: string; roles?: Role[] }

@Injectable()
export class UsersService {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    private readonly auditLog: AuditLogService,
  ) { }

  async create(actor: Actor, dto: CreateUserDto) {
    this.assertMayAssign(actor, dto.roles);
    const email = dto.email.toLowerCase().trim();
    if (await this.userModel.exists({ email })) throw new ConflictException('User with this email already exists');
    const user = await this.userModel.create({ ...dto, email, password: await HashUtil.hash(dto.password, 12) });
    this.audit(actor, 'USER_CREATED', String(user._id), email);
    return this.findOne(String(user._id));
  }

  async findAll(query: ListUsersDto) {
    const page = query.page || 1;
    const limit = query.limit || 10;
    const filter: Record<string, any> = { isDeleted: { $ne: true } };
    if (query.role) filter.roles = query.role;
    if (query.status) filter.status = query.status;
    if (query.search?.trim()) filter.$or = [{ name: containsText(query.search) }, { email: containsText(query.search) }];

    const [data, total] = await Promise.all([
      this.userModel.find(filter).select('-sessions -__v').sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean().exec(),
      this.userModel.countDocuments(filter),
    ]);
    return { message: 'Users retrieved successfully.', data, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } };
  }

  async findOne(id: string) {
    const user = await this.userModel.findOne({ _id: this.toId(id), isDeleted: { $ne: true } }).select('-__v').lean().exec();
    if (!user) throw new NotFoundException('User not found.');
    const { sessions, ...profile } = user;
    return { ...profile, activeSessions: sessions?.length || 0 };
  }

  async updateProfile(id: string, dto: UpdateProfileDto) {
    await this.userModel.updateOne({ _id: this.toId(id), isDeleted: { $ne: true } }, { $set: dto });
    return this.findOne(id);
  }

  async update(actor: Actor, id: string, dto: UpdateUserDto) {
    const target = await this.loadTarget(actor, id);
    if (dto.roles) {
      if (String(target._id) === actor.sub) throw new BadRequestException('You cannot change your own role.');
      this.assertMayAssign(actor, dto.roles);
    }
    if (dto.status && dto.status !== Status.ACTIVE && String(target._id) === actor.sub) {
      throw new BadRequestException('You cannot deactivate your own account.');
    }
    if (dto.email) {
      dto.email = dto.email.toLowerCase().trim();
      if (await this.userModel.exists({ email: dto.email, _id: { $ne: target._id } })) {
        throw new ConflictException('User with this email already exists');
      }
    }
    const signOut = !!dto.status && dto.status !== Status.ACTIVE;
    await this.userModel.updateOne({ _id: target._id }, { $set: { ...dto, ...(signOut ? { sessions: [] } : {}) } });
    this.audit(actor, 'USER_UPDATED', id, Object.entries(dto).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${v}`).join(', '));
    return this.findOne(id);
  }

  async revokeSessions(actor: Actor, id: string) {
    const target = await this.loadTarget(actor, id);
    await this.userModel.updateOne({ _id: target._id }, { $set: { sessions: [] } });
    this.audit(actor, 'USER_SESSIONS_REVOKED', id);
    return { message: 'User has been logged out of all devices.' };
  }

  async remove(actor: Actor, id: string) {
    const target = await this.loadTarget(actor, id);
    if (String(target._id) === actor.sub) throw new BadRequestException('You cannot delete your own account.');
    await this.userModel.updateOne({ _id: target._id }, { $set: { deletedAt: new Date(), isDeleted: true, sessions: [] } });
    this.audit(actor, 'USER_DELETED', id, target.email);
    return { message: 'User deleted successfully.' };
  }

  private toId(id: string) {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('User not found.');
    return new Types.ObjectId(id);
  }

  private async loadTarget(actor: Actor, id: string): Promise<UserDocument> {
    const target = await this.userModel.findOne({ _id: this.toId(id), isDeleted: { $ne: true } });
    if (!target) throw new NotFoundException('User not found.');
    if (target.roles.includes(Role.SUPER_ADMIN) && !actor.roles?.includes(Role.SUPER_ADMIN)) {
      throw new ForbiddenException('Only a super admin can manage this account.');
    }
    return target;
  }

  private assertMayAssign(actor: Actor, roles?: Role[]) {
    const elevated = roles?.some((role) => role === Role.ADMIN || role === Role.SUPER_ADMIN);
    if (elevated && !actor.roles?.includes(Role.SUPER_ADMIN)) {
      throw new ForbiddenException('Only a super admin can grant admin access.');
    }
  }

  private audit(actor: Actor, action: string, targetId: string, details?: string) {
    void this.auditLog.log({ userId: actor.sub, action, resource: `user:${targetId}`, details, ipAddress: 'unknown' });
  }
}
