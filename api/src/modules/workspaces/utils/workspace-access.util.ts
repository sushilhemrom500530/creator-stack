import { ForbiddenException } from '@nestjs/common';
import { Workspace, WorkspaceRole } from '../schemas/workspace.schema';

/**
 * What a member may do inside a workspace:
 * - view:    read posts, calendar, media, inbox and reports
 * - content: create, edit, publish and reply
 * - approve: approve or reject posts waiting for review
 * - manage:  connect accounts, invite members and change workspace settings
 */
export type WorkspaceCapability = 'view' | 'content' | 'approve' | 'manage';

const CAPABILITIES: Record<WorkspaceRole, readonly WorkspaceCapability[]> = {
  [WorkspaceRole.OWNER]: ['view', 'content', 'approve', 'manage'],
  [WorkspaceRole.ADMIN]: ['view', 'content', 'approve', 'manage'],
  [WorkspaceRole.EDITOR]: ['view', 'content'],
  [WorkspaceRole.APPROVER]: ['view', 'approve'],
  [WorkspaceRole.VIEWER]: ['view'],
};

const DENIED: Record<WorkspaceCapability, string> = {
  view: 'Workspace access denied.',
  content: 'Your role in this workspace cannot create, edit or publish content.',
  approve: 'Your role in this workspace cannot approve posts.',
  manage: 'Only workspace owners and admins can do this.',
};

type WorkspaceAccess = Pick<Workspace, 'ownerId' | 'members'>;

const idOf = (value: unknown): string => String((value as { _id?: unknown } | null)?._id ?? value ?? '');

/** The owner recorded on the workspace always wins over whatever the member list says. */
export function getWorkspaceRole(workspace: WorkspaceAccess, userId: string): WorkspaceRole | null {
  if (idOf(workspace.ownerId) === userId) return WorkspaceRole.OWNER;
  return workspace.members?.find((member) => idOf(member.userId) === userId)?.role ?? null;
}

export function hasWorkspaceCapability(workspace: WorkspaceAccess, userId: string, capability: WorkspaceCapability): boolean {
  const role = getWorkspaceRole(workspace, userId);
  return !!role && (CAPABILITIES[role]?.includes(capability) ?? false);
}

export function assertWorkspaceCapability(workspace: WorkspaceAccess, userId: string, capability: WorkspaceCapability): void {
  if (!hasWorkspaceCapability(workspace, userId, capability)) throw new ForbiddenException(DENIED[capability]);
}
