import { api, type PageMeta } from "./api";

export interface Person { _id: string; name: string; email: string; avatar?: string }
export interface PlanLimits { workspaces: number | null; socialAccounts: number | null; membersPerWorkspace: number | null; aiTokensPerMonth: number | null }
export interface Plan {
    _id: string; name: string; description: string; monthlyPrice: number; yearlyPrice: number; currency: string; trialDays: number;
    features: string[]; limits: PlanLimits; isDefault: boolean; isPopular: boolean; isActive?: boolean; sortOrder: number;
}
export type BillingInterval = "month" | "year";
export interface Subscription {
    _id: string; planId: string | null; source: "stripe" | "manual"; status: string; interval: BillingInterval;
    currentPeriodEnd?: string | null; cancelAtPeriodEnd: boolean; trialUsed: boolean;
}
export interface Invoice { _id: string; number?: string; description?: string; amount: number; currency: string; status: "paid" | "failed"; invoiceUrl?: string; issuedAt: string }
export interface BillingOverview {
    subscription: Subscription | null; planName: string; limits: PlanLimits; invoices: Invoice[]; paymentsEnabled: boolean;
    usage: { workspaces: number; socialAccounts: number; aiTokensPerMonth: number };
}

export const billingApi = {
    plans: () => api.get<Plan[]>("/billing/plans"),
    overview: () => api.get<BillingOverview>("/billing"),
    checkout: (planId: string, interval: BillingInterval) => api.post<{ changed: boolean; url?: string; message?: string }>("/billing/checkout", { planId, interval }),
    portal: () => api.post<{ url: string }>("/billing/portal"),
};

export type TicketCategory = "question" | "bug" | "billing" | "abuse";
export type TicketStatus = "open" | "pending" | "closed";
export type TicketPriority = "low" | "normal" | "high" | "urgent";
export interface TicketMessage { _id: string; body: string; fromStaff: boolean; internal?: boolean; authorId?: Person | null; createdAt: string }
export interface Ticket<User = string> {
    _id: string; number: string; userId: User; category: TicketCategory; subject: string; reportedSubject?: string; status: TicketStatus;
    priority: TicketPriority; assignedTo?: { _id: string; name: string } | null; messages?: TicketMessage[]; lastMessageAt: string; createdAt: string;
}

export const supportApi = {
    list: () => api.get<Ticket[]>("/support/tickets"),
    get: (id: string) => api.get<Ticket>(`/support/tickets/${id}`),
    create: (dto: { category: TicketCategory; subject: string; message: string; reportedSubject?: string }) => api.post<Ticket>("/support/tickets", dto),
    reply: (id: string, message: string) => api.post<Ticket>(`/support/tickets/${id}/replies`, { message }),
};

export interface PlatformSettings { siteName: string; supportEmail: string; announcement: string; registrationsEnabled: boolean; aiEnabled: boolean; maintenanceMode: boolean }
export const settingsApi = {
    get: () => api.get<PlatformSettings>("/settings"),
    update: (dto: Partial<PlatformSettings>) => api.patch<PlatformSettings>("/settings", dto),
};

// ───────────────────────────── Administration ─────────────────────────────

export interface Money { currency: string; amount: number }
export interface Revenue { monthlyRecurring: Money[]; paidLast30Days: Money[]; subscribers: number }
export interface AdminUser extends Person { roles: string[]; status: string; createdAt: string; lastLoginAt?: string | null }
export interface AdminUserDetails {
    workspaces: Array<{ _id: string; name: string; isOwner: boolean }>; posts: number; openTickets: number;
    subscription: (Omit<Subscription, "planId"> & { planId: { _id: string; name: string } | null }) | null;
}
export interface AdminWorkspace { _id: string; name: string; slug: string; ownerId: Person | null; memberCount: number; accountCount: number; postCount: number; isDeleted: boolean; createdAt: string }
export interface AdminAccount {
    _id: string; platform: string; accountName: string; username?: string; profilePictureUrl?: string; status: string; followersCount?: number;
    lastSyncedAt?: string | null; lastError?: string | null; createdAt: string; userId: Person | null; workspaceId: { _id: string; name: string } | null;
}
export interface AdminWorkspaceDetails extends Omit<AdminWorkspace, "memberCount" | "accountCount" | "postCount"> {
    members: Array<{ userId: Person | null; role: string; joinedAt: string }>; accounts: AdminAccount[]; posts: Record<string, number>;
}
export interface AdminPost {
    _id: string; baseContent: string; mediaUrls: string[]; status: string; scheduledAt?: string | null; publishedAt?: string | null; createdAt: string;
    userId: Person | null; workspaceId: { _id: string; name: string } | null; targets: Array<{ platform: string; status: string }>;
}
export interface AdminPostDetails extends Omit<AdminPost, "targets"> {
    targets: Array<{ platform: string; status: string; platformContent?: string; externalPostUrl?: string; errorMessage?: string; publishedAt?: string | null; retryCount: number; accountId: { accountName: string; username?: string } | null }>;
}
export interface AdminSubscriber extends Omit<Subscription, "planId"> { userId: Person | null; planId: Pick<Plan, "_id" | "name" | "monthlyPrice" | "yearlyPrice" | "currency"> | null; stripeCustomerId?: string; createdAt: string }
export interface AdminTransaction extends Invoice { userId: Person | null }
export interface AdminOverview {
    users: { total: number; active: number; new: number }; workspaces: number; accounts: { total: number; needAttention: number };
    posts: { published: number; failed: number; scheduled: number }; openTickets: number; aiTokensThisMonth: number; revenue: Revenue;
    recentUsers: AdminUser[]; integrations: Array<{ name: string; configured: boolean }>;
    recentFailures: Array<{ _id: string; baseContent: string; status: string; updatedAt: string; workspaceId: { name: string } | null; targets: Array<{ platform: string; status: string; errorMessage?: string }> }>;
}
export interface Ranked { _id: string; name: string; value: number }
export interface AdminAnalytics {
    days: number; dates: string[]; series: { signups: number[]; published: number[]; failed: number[] };
    platforms: Array<{ platform: string; published: number; failed: number }>; statuses: Record<string, number>; topWorkspaces: Ranked[];
}
export interface AdminAi {
    days: number; dates: string[]; series: number[]; totals: { tokens: number; requests: number }; tokensThisMonth: number;
    features: Array<{ name: string; tokens: number; requests: number }>; models: Array<{ name: string; tokens: number; requests: number }>; topWorkspaces: Ranked[];
    recent: Array<{ _id: string; feature: string; aiModel: string; totalTokens: number; createdAt: string; userId: { name: string; email: string } | null; workspaceId: { name: string } | null }>;
}
export type PlanInput = Omit<Plan, "_id" | "isDefault" | "sortOrder"> & { sortOrder?: number };
export type ListMeta = PageMeta & { counts?: Record<string, number>; failed?: number; revenue?: Revenue };

export const adminApi = {
    overview: () => api.get<AdminOverview>("/admin/overview"),
    analytics: (days: number) => api.get<AdminAnalytics>("/admin/analytics", { days }),
    ai: (days: number) => api.get<AdminAi>("/admin/ai", { days }),
    platforms: () => api.get<Array<{ platform: string; accounts: number; healthy: number; published: number; failed: number }>>("/admin/platforms"),

    userCounts: () => api.get<{ total: number; active: number; suspended: number; inactive: number }>("/admin/users/counts"),
    userDetails: (id: string) => api.get<AdminUserDetails>(`/admin/users/${id}/details`),
    createUser: (dto: { name: string; email: string; password: string; roles: string[] }) => api.post<AdminUser>("/users", dto),
    updateUser: (id: string, dto: { name?: string; email?: string; roles?: string[]; status?: string }) => api.patch<AdminUser>(`/users/${id}`, dto),
    deleteUser: (id: string) => api.delete(`/users/${id}`),
    endSessions: (id: string) => api.delete(`/users/${id}/sessions`),
    grantPlan: (id: string, planId: string | null) => api.put<{ message?: string }>(`/admin/users/${id}/plan`, { planId }),

    workspace: (id: string) => api.get<AdminWorkspaceDetails>(`/admin/workspaces/${id}`),
    setWorkspaceDeleted: (id: string, isDeleted: boolean) => api.patch(`/admin/workspaces/${id}`, { isDeleted }),
    post: (id: string) => api.get<AdminPostDetails>(`/admin/posts/${id}`),
    deletePost: (id: string) => api.delete(`/admin/posts/${id}`),

    plans: () => api.get<Plan[]>("/admin/plans"),
    createPlan: (dto: PlanInput) => api.post<Plan>("/admin/plans", dto),
    updatePlan: (id: string, dto: Partial<PlanInput>) => api.patch<Plan>(`/admin/plans/${id}`, dto),
    deletePlan: (id: string) => api.delete(`/admin/plans/${id}`),

    ticket: (id: string) => api.get<Ticket<Person | null>>(`/admin/tickets/${id}`),
    replyToTicket: (id: string, message: string, internal: boolean) => api.post<Ticket<Person | null>>(`/admin/tickets/${id}/replies`, { message, internal }),
    updateTicket: (id: string, dto: { status?: TicketStatus; priority?: TicketPriority; assignToMe?: boolean }) => api.patch<Ticket<Person | null>>(`/admin/tickets/${id}`, dto),
};
