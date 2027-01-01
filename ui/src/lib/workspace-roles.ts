import type { Workspace, WorkspaceRole } from "./api";

export const roleInfo: Record<WorkspaceRole, { label: string; description: string }> = {
    owner: { label: "Owner", description: "Full control, including billing and deleting the workspace" },
    admin: { label: "Admin", description: "Connects accounts, invites people and approves posts" },
    editor: { label: "Editor", description: "Creates, edits and publishes posts" },
    approver: { label: "Approver", description: "Reviews posts, but does not write them" },
    viewer: { label: "Viewer", description: "Sees the calendar, posts and analytics" },
};

/** The current person's role, or null when they are not a member. */
export function roleIn(workspace: Workspace | undefined, userId: string): WorkspaceRole | null {
    if (!workspace) return null;
    if (workspace.ownerId === userId) return "owner";
    return workspace.members.find((m) => (typeof m.userId === "string" ? m.userId : m.userId?._id) === userId)?.role ?? null;
}

export const canManage = (role: WorkspaceRole | null) => role === "owner" || role === "admin";
export const canEdit = (role: WorkspaceRole | null) => canManage(role) || role === "editor";
export const canApprove = (role: WorkspaceRole | null) => canManage(role) || role === "approver";
