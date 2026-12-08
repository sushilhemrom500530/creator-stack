export interface ReportingAccount {
    id: string; platform: string; name: string; username?: string; avatar?: string;
    status: string; lastSyncedAt?: string; personal: boolean; followers: number | null;
    published: number; scheduled: number; drafts: number; failed: number;
    unreadMessages: number; conversations: number;
}
export interface ReportingPost {
    _id: string; baseContent: string; status: string; scheduledAt?: string; publishedAt?: string; createdAt?: string;
    targets: { platform: string }[];
}
export interface WorkspaceReport {
    timeframe: string; start: string; end: string; generatedAt: string;
    accounts: ReportingAccount[];
    timeline: { date: string; published: number }[];
    recent: ReportingPost[]; upcoming: ReportingPost[];
    activity: { _id: string; title: string; message: string; type: string; read: boolean; createdAt: string; link?: string }[];
    unreadNotifications: number;
}
export interface AccountMetrics {
    supportedMetrics?: string[];
    availability?: 'available' | 'partial' | 'unavailable' | 'unsupported' | 'reconnect';
    followers: number | null; pageLikes: number | null; views: number | null;
    reach: number | null; likes: number | null; comments: number | null; shares: number | null;
    clicks: number | null; engagements: number | null; note: string; fetchedAt: string | null;
}
