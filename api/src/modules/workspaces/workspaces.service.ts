import { Injectable, NotFoundException, ConflictException, ForbiddenException, BadRequestException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { randomBytes } from 'crypto';
import { Workspace, WorkspaceDocument, WorkspaceRole } from './schemas/workspace.schema';
import { WorkspaceInvite, WorkspaceInviteDocument } from './schemas/workspace-invite.schema';
import { CreateWorkspaceDto, UpdateWorkspaceDto, InviteMemberDto } from './dto';
import { User, UserDocument } from '../users/schemas/user.schema';
import { SocialAccount, SocialAccountDocument, SocialAccountStatus } from '../social-accounts/schemas/social-account.schema';
import { Post, PostDocument, PostStatus } from '../posts/schemas/post.schema';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import { MailService } from '../mail/mail.service';
import { EntitlementsService } from '../billing/entitlements.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { escapeHtml } from '../../common/utils/html.util';
import { assertWorkspaceCapability, getWorkspaceRole, WorkspaceCapability } from './utils/workspace-access.util';

const INVITE_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MEMBER_FIELDS = 'name email avatar';

@Injectable()
export class WorkspacesService {
  private readonly logger = new Logger(WorkspacesService.name);

  constructor(
    @InjectModel(Workspace.name) private readonly workspaceModel: Model<WorkspaceDocument>,
    @InjectModel(WorkspaceInvite.name) private readonly inviteModel: Model<WorkspaceInviteDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(SocialAccount.name) private readonly accountModel: Model<SocialAccountDocument>,
    @InjectModel(Post.name) private readonly postModel: Model<PostDocument>,
    private readonly limits: RateLimitService,
    private readonly mailService: MailService,
    private readonly auditLog: AuditLogService,
    private readonly config: ConfigService,
    private readonly entitlements: EntitlementsService,
  ) { }

  private generateSlug(name: string): string {
    const base = name.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'workspace';
    return `${base}-${randomBytes(4).toString('hex')}`;
  }

  /** Loads the workspace with unpopulated member ids, so roles are always compared as ids. */
  private async load(workspaceId: string, userId: string, capability: WorkspaceCapability = 'view'): Promise<WorkspaceDocument> {
    if (!Types.ObjectId.isValid(workspaceId)) throw new NotFoundException('Workspace not found or access denied');
    const user = new Types.ObjectId(userId);
    const workspace = await this.workspaceModel.findOne({
      _id: new Types.ObjectId(workspaceId),
      $or: [{ ownerId: user }, { 'members.userId': user }],
      isDeleted: false,
    });
    if (!workspace) throw new NotFoundException('Workspace not found or access denied');
    assertWorkspaceCapability(workspace, userId, capability);
    return workspace;
  }

  private withMembers(workspace: WorkspaceDocument) {
    return workspace.populate('members.userId', MEMBER_FIELDS) as Promise<WorkspaceDocument>;
  }

  async create(userId: string, dto: CreateWorkspaceDto): Promise<WorkspaceDocument> {
    await this.entitlements.assertCanCreateWorkspace(userId);
    const slug = dto.slug ? dto.slug.toLowerCase().trim() : this.generateSlug(dto.name);
    // Deleted workspaces keep their slug: the unique index covers them too.
    if (await this.workspaceModel.exists({ slug })) {
      throw new ConflictException(`Workspace slug '${slug}' already exists`);
    }
    const owner = new Types.ObjectId(userId);
    const saved = await this.workspaceModel.create({
      ...dto, slug, ownerId: owner,
      members: [{ userId: owner, role: WorkspaceRole.OWNER, joinedAt: new Date() }],
    });
    this.audit(userId, 'WORKSPACE_CREATED', saved);
    return saved;
  }

  async findAllForUser(userId: string): Promise<WorkspaceDocument[]> {
    const user = new Types.ObjectId(userId);
    const list = () => this.workspaceModel
      .find({ $or: [{ ownerId: user }, { 'members.userId': user }], isDeleted: false })
      .sort({ createdAt: -1 }).populate('members.userId', MEMBER_FIELDS).exec();

    const workspaces = await list();
    if (workspaces.length > 0) return workspaces;
    // Everyone needs somewhere to work, so the first visit creates a workspace.
    const profile = await this.userModel.findById(userId);
    await this.create(userId, { name: profile?.name ? `${profile.name}'s Workspace` : 'My Brand Workspace' });
    return list();
  }

  async findOne(workspaceId: string, userId: string): Promise<WorkspaceDocument> {
    return this.withMembers(await this.load(workspaceId, userId));
  }

  async update(workspaceId: string, userId: string, dto: UpdateWorkspaceDto): Promise<WorkspaceDocument> {
    const workspace = await this.load(workspaceId, userId, 'manage');
    if (dto.slug && dto.slug !== workspace.slug && await this.workspaceModel.exists({ slug: dto.slug, _id: { $ne: workspace._id } })) {
      throw new ConflictException(`Workspace slug '${dto.slug}' already exists`);
    }
    const { requireApproval, ...fields } = dto;
    Object.assign(workspace, fields);
    if (requireApproval !== undefined) workspace.settings = { ...workspace.settings, requireApproval };
    await workspace.save();
    this.audit(userId, 'WORKSPACE_UPDATED', workspace);
    return this.withMembers(workspace);
  }

  // ───────────────────────────── Invitations ─────────────────────────────

  async inviteMember(workspaceId: string, userId: string, dto: InviteMemberDto) {
    const workspace = await this.load(workspaceId, userId, 'manage');
    this.assertAssignable(workspace, userId, dto.role);

    const email = dto.email.toLowerCase().trim();
    const invitee = await this.userModel.findOne({ email, isDeleted: { $ne: true } });
    if (invitee && getWorkspaceRole(workspace, String(invitee._id))) {
      throw new ConflictException('User is already a member of this workspace');
    }

    const pending = await this.inviteModel.countDocuments({ workspaceId: workspace._id, email: { $ne: email }, expiresAt: { $gt: new Date() } });
    await this.entitlements.assertCanAddMember(workspaceId, workspace.members.length, pending);

    // Invitations are emails to strangers in our name, so they must not become a spam tool.
    await this.limits.assert('invites-sent', userId, 50, DAY_MS, 'You have sent many invitations today. Try again tomorrow.');
    await this.limits.assert('invites-received', email, 5, DAY_MS, 'This address has received several invitations today. Try again tomorrow.');

    // Inviting again renews the invitation and updates its role.
    const invite = await this.inviteModel.findOneAndUpdate(
      { workspaceId: workspace._id, email },
      { $set: { role: dto.role, invitedBy: new Types.ObjectId(userId), expiresAt: new Date(Date.now() + INVITE_TTL_MS) } },
      { upsert: true, returnDocument: 'after' },
    );
    this.audit(userId, 'MEMBER_INVITED', workspace, `${email} as ${dto.role}`);
    this.sendInviteEmail(email, workspace.name, dto.role, !!invitee);
    return { message: `Invitation sent to ${email}.`, data: invite };
  }

  async listInvites(workspaceId: string, userId: string) {
    const workspace = await this.load(workspaceId, userId, 'manage');
    return this.inviteModel.find({ workspaceId: workspace._id, expiresAt: { $gt: new Date() } })
      .sort({ createdAt: -1 }).populate('invitedBy', 'name email').exec();
  }

  async cancelInvite(workspaceId: string, userId: string, inviteId: string) {
    const workspace = await this.load(workspaceId, userId, 'manage');
    const removed = Types.ObjectId.isValid(inviteId)
      && await this.inviteModel.findOneAndDelete({ _id: inviteId, workspaceId: workspace._id });
    if (!removed) throw new NotFoundException('Invitation not found.');
    this.audit(userId, 'INVITE_CANCELLED', workspace, removed.email);
    return { message: 'Invitation cancelled.' };
  }

  /** Invitations addressed to the signed-in person. */
  async myInvites(userId: string) {
    const { email, emailUnverified } = await this.identityOf(userId);
    if (emailUnverified) return [];
    const invites = await this.inviteModel.find({ email, expiresAt: { $gt: new Date() } })
      .populate<{ workspaceId: WorkspaceDocument | null }>('workspaceId', 'name logo isDeleted')
      .populate<{ invitedBy: UserDocument | null }>('invitedBy', 'name').lean().exec();
    return invites.filter((i) => i.workspaceId && !i.workspaceId.isDeleted).map((i) => ({
      _id: i._id, role: i.role, workspaceName: i.workspaceId!.name, invitedByName: i.invitedBy?.name || null, expiresAt: i.expiresAt,
    }));
  }

  async acceptInvite(userId: string, inviteId: string) {
    await this.assertSeatFor(userId, inviteId);
    const invite = await this.takeInvite(userId, inviteId);
    const user = new Types.ObjectId(userId);
    const workspace = await this.workspaceModel.findOneAndUpdate(
      { _id: invite.workspaceId, isDeleted: false, ownerId: { $ne: user }, 'members.userId': { $ne: user } },
      { $push: { members: { userId: user, role: invite.role, joinedAt: new Date() } } },
      { returnDocument: 'after' },
    ) || await this.workspaceModel.findOne({ _id: invite.workspaceId, isDeleted: false });
    if (!workspace) throw new NotFoundException('This workspace no longer exists.');
    this.audit(userId, 'INVITE_ACCEPTED', workspace);
    return { message: `You joined ${workspace.name}.`, data: { workspaceId: String(workspace._id), name: workspace.name } };
  }

  async declineInvite(userId: string, inviteId: string) {
    await this.takeInvite(userId, inviteId);
    return { message: 'Invitation declined.' };
  }

  // ───────────────────────────── Members ─────────────────────────────

  async updateMemberRole(workspaceId: string, currentUserId: string, memberUserId: string, role: WorkspaceRole): Promise<WorkspaceDocument> {
    const workspace = await this.load(workspaceId, currentUserId);
    if (String(workspace.ownerId) !== currentUserId) throw new ForbiddenException('Only the workspace owner can change member roles');
    if (String(workspace.ownerId) === memberUserId) throw new ForbiddenException('Cannot modify the workspace owner role');
    this.assertAssignable(workspace, currentUserId, role);

    const member = workspace.members.find((m) => String(m.userId) === memberUserId);
    if (!member) throw new NotFoundException('Member not found in this workspace');
    const previous = member.role;
    member.role = role;
    await workspace.save();
    if (role !== WorkspaceRole.ADMIN) await this.handAccountsToOwner(workspace, memberUserId);
    this.audit(currentUserId, 'MEMBER_ROLE_CHANGED', workspace, `${memberUserId}: ${previous} to ${role}`);
    return this.withMembers(workspace);
  }

  /** Owners and admins can remove members; anyone can leave. */
  async removeMember(workspaceId: string, currentUserId: string, memberUserId: string): Promise<WorkspaceDocument> {
    const workspace = await this.load(workspaceId, currentUserId, currentUserId === memberUserId ? 'view' : 'manage');
    if (String(workspace.ownerId) === memberUserId) throw new ForbiddenException('Cannot remove the workspace owner');

    const target = workspace.members.find((m) => String(m.userId) === memberUserId);
    if (!target) throw new NotFoundException('Member not found in this workspace');
    if (target.role === WorkspaceRole.ADMIN && currentUserId !== memberUserId && String(workspace.ownerId) !== currentUserId) {
      throw new ForbiddenException('Only the workspace owner can remove an admin');
    }
    workspace.members = workspace.members.filter((m) => String(m.userId) !== memberUserId);
    await workspace.save();
    await this.handAccountsToOwner(workspace, memberUserId);
    this.audit(currentUserId, currentUserId === memberUserId ? 'MEMBER_LEFT' : 'MEMBER_REMOVED', workspace, memberUserId);
    return this.withMembers(workspace);
  }

  async remove(workspaceId: string, userId: string): Promise<{ message: string }> {
    const workspace = await this.load(workspaceId, userId);
    if (String(workspace.ownerId) !== userId) throw new ForbiddenException('Only the workspace owner can delete this workspace');
    workspace.isDeleted = true;
    workspace.deletedAt = new Date();
    await workspace.save();
    await this.inviteModel.deleteMany({ workspaceId: workspace._id });
    await this.switchOff([workspace._id as Types.ObjectId]);
    this.audit(userId, 'WORKSPACE_DELETED', workspace);
    return { message: 'Workspace deleted successfully' };
  }

  /** Nothing may be published from, or received for, a deleted workspace. Also run daily for ones deleted earlier. */
  async switchOffDeleted(): Promise<void> {
    await this.switchOff(await this.workspaceModel.find({ isDeleted: true }).distinct('_id'));
  }

  private async switchOff(workspaceIds: Types.ObjectId[]) {
    const workspaceId = { $in: workspaceIds };
    await this.postModel.updateMany({ workspaceId, status: { $in: [PostStatus.SCHEDULED, PostStatus.PENDING_APPROVAL] } }, { $set: { status: PostStatus.DRAFT, approval: null } });
    await this.accountModel.updateMany(
      { workspaceId, isDeleted: false },
      { $set: { isDeleted: true, deletedAt: new Date(), status: SocialAccountStatus.REVOKED, accessTokenEncrypted: '' }, $unset: { refreshTokenEncrypted: '' } },
    );
  }

  // ───────────────────────────── Helpers ─────────────────────────────

  private assertAssignable(workspace: WorkspaceDocument, userId: string, role: WorkspaceRole) {
    if (role === WorkspaceRole.OWNER) throw new BadRequestException('A workspace has one owner. Choose another role.');
    if (role === WorkspaceRole.ADMIN && String(workspace.ownerId) !== userId) {
      throw new ForbiddenException('Only the workspace owner can add admins');
    }
  }

  /** The plan may have changed since the invitation was sent. Checked before the invitation is used up. */
  private async assertSeatFor(userId: string, inviteId: string) {
    if (!Types.ObjectId.isValid(inviteId)) return;
    const invite = await this.inviteModel.findOne({ _id: inviteId, email: (await this.identityOf(userId)).email });
    const workspace = invite && await this.workspaceModel.findOne({ _id: invite.workspaceId, isDeleted: false });
    if (!workspace || getWorkspaceRole(workspace, userId)) return;
    await this.entitlements.assertCanAddMember(workspace._id, workspace.members.length);
  }

  private async identityOf(userId: string): Promise<UserDocument> {
    const user = await this.userModel.findById(userId).select('email emailUnverified');
    if (!user) throw new NotFoundException('User not found.');
    return user;
  }

  /** Someone who can no longer look after the workspace's accounts must not keep getting their alerts and messages. */
  private async handAccountsToOwner(workspace: WorkspaceDocument, memberUserId: string) {
    await this.accountModel.updateMany({ workspaceId: workspace._id, userId: new Types.ObjectId(memberUserId) }, { $set: { userId: workspace.ownerId } });
  }

  private async takeInvite(userId: string, inviteId: string): Promise<WorkspaceInviteDocument> {
    const { email, emailUnverified } = await this.identityOf(userId);
    if (emailUnverified) {
      throw new ForbiddenException('Confirm your email address first: sign out, choose "Forgot password" on the login page and set a password.');
    }
    const invite = Types.ObjectId.isValid(inviteId)
      ? await this.inviteModel.findOneAndDelete({ _id: inviteId, email, expiresAt: { $gt: new Date() } })
      : null;
    if (!invite) throw new NotFoundException('This invitation has expired or was cancelled.');
    return invite;
  }

  private sendInviteEmail(email: string, workspaceName: string, role: WorkspaceRole, registered: boolean) {
    const base = this.config.get<string>('app.frontendUrl');
    const link = `${base}${registered ? '/user/workspaces' : `/auth/register?email=${encodeURIComponent(email)}`}`;
    const action = registered ? 'Open invitation' : 'Create your account';
    this.mailService.sendEmail({
      to: email,
      subject: `You've been invited to join "${workspaceName}" on CreatorStack`,
      text: `You have been invited to "${workspaceName}" as ${role}. ${action}: ${link}`,
      html: `
        <div style="font-family: Arial, sans-serif; padding: 24px; color: #1e293b; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px;">
          <h2 style="color: #7c3aed; margin-top: 0;">Workspace invitation</h2>
          <p>You have been invited to collaborate in <strong>${escapeHtml(workspaceName)}</strong> as <strong>${escapeHtml(role)}</strong>.</p>
          <p style="margin: 24px 0;"><a href="${escapeHtml(link)}" style="background-color: #7c3aed; color: #ffffff; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: bold; display: inline-block;">${action}</a></p>
          <p style="color: #64748b; font-size: 13px;">Use this email address (${escapeHtml(email)}) to accept. The invitation expires in 14 days.</p>
        </div>`,
    }).catch((err) => this.logger.warn(`Failed to send workspace invitation: ${err.message}`));
  }

  private audit(userId: string, action: string, workspace: WorkspaceDocument, details?: string) {
    void this.auditLog.log({ userId, action, resource: `workspace:${workspace._id}`, details: details || workspace.name, ipAddress: 'unknown' });
  }

}
