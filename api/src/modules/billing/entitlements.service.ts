import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Plan, PlanDocument, PlanLimits } from './schemas/plan.schema';
import { ENTITLED_STATUSES, Subscription, SubscriptionDocument } from './schemas/subscription.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import { Workspace, WorkspaceDocument } from '../workspaces/schemas/workspace.schema';
import { SocialAccount, SocialAccountDocument } from '../social-accounts/schemas/social-account.schema';
import { AiUsage, AiUsageDocument } from '../ai/schemas/ai-usage.schema';
import { Role } from '../../common/enums/role.enum';

export type LimitName = keyof PlanLimits;
export interface Entitlement { planName: string; limits: PlanLimits }

const UNLIMITED: PlanLimits = { workspaces: null, socialAccounts: null, membersPerWorkspace: null, aiTokensPerMonth: null };
const LIMIT_TEXT: Record<LimitName, string> = {
  workspaces: 'workspaces', socialAccounts: 'connected accounts', membersPerWorkspace: 'members in this workspace', aiTokensPerMonth: 'AI tokens this month',
};

export const startOfMonth = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

/** Answers "what does this customer's plan allow, and how much is used?". Plans never remove existing data; they only stop additions. */
@Injectable()
export class EntitlementsService {
  constructor(
    @InjectModel(Plan.name) private readonly plans: Model<PlanDocument>,
    @InjectModel(Subscription.name) private readonly subscriptions: Model<SubscriptionDocument>,
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    @InjectModel(Workspace.name) private readonly workspaces: Model<WorkspaceDocument>,
    @InjectModel(SocialAccount.name) private readonly accounts: Model<SocialAccountDocument>,
    @InjectModel(AiUsage.name) private readonly aiUsage: Model<AiUsageDocument>,
  ) {}

  async forUser(userId: string | Types.ObjectId): Promise<Entitlement> {
    const id = new Types.ObjectId(String(userId));
    const [user, subscription] = await Promise.all([
      this.users.findById(id).select('roles').lean(),
      this.subscriptions.findOne({ userId: id, status: { $in: ENTITLED_STATUSES }, planId: { $ne: null } }).lean(),
    ]);
    if (user?.roles?.some((role) => role === Role.ADMIN || role === Role.SUPER_ADMIN)) return { planName: 'Staff', limits: UNLIMITED };
    const plan = (subscription && await this.plans.findById(subscription.planId).lean()) || await this.plans.findOne({ isDefault: true }).lean();
    // Without any plan configured there is nothing to enforce.
    return plan ? { planName: plan.name, limits: plan.limits } : { planName: 'Free', limits: UNLIMITED };
  }

  /** The workspace owner's plan applies, whoever is using the workspace. */
  async forWorkspace(workspaceId: string | Types.ObjectId): Promise<Entitlement & { ownerId: Types.ObjectId }> {
    const workspace = await this.workspaces.findById(workspaceId).select('ownerId').lean();
    if (!workspace) throw new ForbiddenException('Workspace access denied.');
    return { ...await this.forUser(workspace.ownerId), ownerId: workspace.ownerId };
  }

  private ownedWorkspaceIds(ownerId: Types.ObjectId) {
    return this.workspaces.find({ ownerId, isDeleted: false }).distinct('_id');
  }

  async usage(userId: string | Types.ObjectId) {
    const ownerId = new Types.ObjectId(String(userId));
    const ids = await this.ownedWorkspaceIds(ownerId);
    const [socialAccounts, tokens] = await Promise.all([
      this.accounts.countDocuments({ workspaceId: { $in: ids }, isDeleted: false }),
      this.aiTokensUsed(ownerId),
    ]);
    return { workspaces: ids.length, socialAccounts, aiTokensPerMonth: tokens };
  }

  /** Counts usage in deleted workspaces too, so deleting one does not reset the month. */
  async aiTokensUsed(ownerId: Types.ObjectId): Promise<number> {
    const ids = await this.workspaces.find({ ownerId }).distinct('_id');
    const [row] = await this.aiUsage.aggregate([
      { $match: { workspaceId: { $in: ids }, createdAt: { $gte: startOfMonth() } } },
      { $group: { _id: null, total: { $sum: '$totalTokens' } } },
    ]);
    return row?.total || 0;
  }

  private assertBelow(name: LimitName, { planName, limits }: Entitlement, used: number) {
    const limit = limits[name];
    if (limit !== null && limit !== undefined && used >= limit) {
      throw new ForbiddenException(`The ${planName} plan includes ${limit.toLocaleString('en-US')} ${LIMIT_TEXT[name]}. Upgrade the plan to continue.`);
    }
  }

  async assertCanCreateWorkspace(userId: string) {
    const used = await this.workspaces.countDocuments({ ownerId: new Types.ObjectId(userId), isDeleted: false });
    this.assertBelow('workspaces', await this.forUser(userId), used);
  }

  async assertCanAddAccount(workspaceId: string | Types.ObjectId) {
    const entitlement = await this.forWorkspace(workspaceId);
    const ids = await this.ownedWorkspaceIds(entitlement.ownerId);
    this.assertBelow('socialAccounts', entitlement, await this.accounts.countDocuments({ workspaceId: { $in: ids }, isDeleted: false }));
  }

  /** `pending` counts invitations that already hold a seat. */
  async assertCanAddMember(workspaceId: string | Types.ObjectId, members: number, pending = 0) {
    this.assertBelow('membersPerWorkspace', await this.forWorkspace(workspaceId), members + pending);
  }

  async assertCanUseAi(workspaceId: string) {
    const entitlement = await this.forWorkspace(workspaceId);
    this.assertBelow('aiTokensPerMonth', entitlement, await this.aiTokensUsed(entitlement.ownerId));
  }
}
