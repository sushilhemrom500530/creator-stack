import type { AccountMetrics, WorkspaceReport } from '@/types/reporting';
import { getAuthToken, getFreshToken, redirectToLogin, refreshAccessToken, type SessionUser } from './session';

export const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL;

export { getAuthToken };

export function getActiveWorkspaceId(): string {
  if (typeof window === 'undefined') return '';
  const val = localStorage.getItem('active_workspace_id') || localStorage.getItem('activeWorkspaceId') || '';
  if (val === '[object Object]' || val === 'default-workspace' || val === 'undefined' || val === 'null') {
    return '';
  }
  return val;
}

/**
 * Human-readable message from an API error body. Validation failures carry the actual reasons in
 * `errors[]` ("Validation failed." alone tells the user nothing), so those are surfaced instead.
 */
export function extractErrorMessage(data: any, status: number): string {
  const details: string[] = Array.isArray(data?.errors)
    ? data.errors.map((e: any) => (typeof e === 'string' ? e : e?.message)).filter(Boolean)
    : [];
  if (details.length > 0) return Array.from(new Set(details)).join(' ');
  const msg = data?.message || data?.error;
  if (Array.isArray(msg)) return msg.join(', ');
  if (typeof msg === 'string' && msg.trim()) return msg;
  if (status === 413) return 'The file is too large.';
  if (status >= 500) return 'Something went wrong on our side. Please try again.';
  return `Request failed with status ${status}`;
}

/** Publishing waits for the platforms, and an import reads many conversations: both can take minutes. */
const SLOW_WRITES = /^\/(posts|publishing|scheduler|inbox\/accounts)(\/|$)/;

/** How long to wait for an answer. Without a limit, a stuck server leaves the page loading forever. */
function timeoutFor(endpoint: string, method: string): number {
  if (endpoint.startsWith('/auth/') || endpoint === '/users/me') return 20_000;
  if (method === 'GET') return 60_000;
  return SLOW_WRITES.test(endpoint) ? 600_000 : 120_000;
}

interface RequestOptions extends RequestInit {
  params?: Record<string, string | number | boolean | undefined>;
  includeEnvelope?: boolean;
}

async function request<T>(endpoint: string, options: RequestOptions = {}): Promise<T> {
  const { params, includeEnvelope, ...customConfig } = options;

  let url = `${API_BASE_URL}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;

  if (params) {
    const searchParams = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '' && value !== '[object Object]') {
        searchParams.append(key, String(value));
      }
    });
    const queryString = searchParams.toString();
    if (queryString) {
      url += (url.includes('?') ? '&' : '?') + queryString;
    }
  }

  const isAuthCall = endpoint.startsWith('/auth/');
  const method = customConfig.method || 'GET';
  const callerSignal = customConfig.signal;
  // Reading twice is harmless, so one dropped connection does not have to become an error on screen.
  const resilientFetch = (init: RequestInit) => fetch(url, init).catch((error) => {
    if ((init.method || 'GET') !== 'GET' || init.signal?.aborted) throw error;
    return new Promise((resolve) => setTimeout(resolve, 500)).then(() => fetch(url, init));
  });
  const send = async (token: string | null) => {
    const timeout = AbortSignal.timeout(timeoutFor(endpoint, method));
    const signal = callerSignal ? AbortSignal.any([callerSignal, timeout]) : timeout;
    try {
      const response = await resilientFetch({
        ...customConfig,
        signal,
        // The refresh cookie is only needed by, and only sent to, the auth endpoints.
        ...(isAuthCall ? { credentials: 'include' as const } : {}),
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...customConfig.headers,
        },
      });
      const data = await response.json().catch((error) => { if (signal.aborted) throw error; return {}; });
      return { response, data };
    } catch (error) {
      if (!timeout.aborted || callerSignal?.aborted) throw error;
      // A change may have been saved although its answer never came, so repeating it blindly could do it twice.
      throw new Error(method === 'GET' || isAuthCall
        ? 'The server is taking too long to answer. Please try again.'
        : 'The server is taking too long to answer. Check whether your change was saved before trying again.');
    }
  };

  const token = await getFreshToken();
  let { response, data } = await send(token);
  if (response.status === 401 && token) {
    // The token may have expired in flight: refresh once, then repeat the request.
    const renewed = await refreshAccessToken(token);
    if (renewed) ({ response, data } = await send(renewed));
  }

  if (!response.ok) {
    if (response.status === 401) redirectToLogin();
    throw new Error(extractErrorMessage(data, response.status));
  }

  return (!includeEnvelope && data?.data !== undefined ? data.data : data) as T;
}

export const api = {
  get: <T>(endpoint: string, params?: Record<string, any>) =>
    request<T>(endpoint, { method: 'GET', params }),

  post: <T>(endpoint: string, body?: any, params?: Record<string, any>) =>
    request<T>(endpoint, {
      method: 'POST',
      body: body ? JSON.stringify(body) : undefined,
      params,
    }),

  patch: <T>(endpoint: string, body?: any, params?: Record<string, any>) =>
    request<T>(endpoint, {
      method: 'PATCH',
      body: body ? JSON.stringify(body) : undefined,
      params,
    }),

  put: <T>(endpoint: string, body?: any) =>
    request<T>(endpoint, { method: 'PUT', body: body ? JSON.stringify(body) : undefined }),

  delete: <T>(endpoint: string, params?: Record<string, any>) =>
    request<T>(endpoint, { method: 'DELETE', params }),

  /** For paginated lists: keeps `meta` next to `data`. */
  list: <T>(endpoint: string, params?: Record<string, any>) =>
    request<{ data: T[]; meta: PageMeta }>(endpoint, { method: 'GET', params, includeEnvelope: true }),
};

export interface PageMeta { total: number; page: number; limit: number; totalPages: number }

// Social Accounts API Endpoints
/** Choices an account offers for a new post. */
export interface PublishOptions {
  boards?: { id: string; name: string }[];
  privacyLevels?: string[];
  commentDisabled?: boolean;
  duetDisabled?: boolean;
  stitchDisabled?: boolean;
  maxVideoSeconds?: number;
}

export const socialAccountsApi = {
  getPlatforms: () => api.get<{ platform: string; available: boolean }[]>('/social-accounts/platforms'),

  getPublishOptions: (accountId: string) => api.get<PublishOptions>(`/social-accounts/${accountId}/publish-options`),

  getAccounts: (workspaceId?: string) => {
    const params: Record<string, any> = {};
    if (workspaceId && workspaceId !== '[object Object]') params.workspaceId = workspaceId;
    return api.get<any[]>('/social-accounts', params);
  },

  getHealth: (workspaceId?: string) => {
    const params: Record<string, any> = {};
    if (workspaceId && workspaceId !== '[object Object]') params.workspaceId = workspaceId;
    return api.get<any>('/social-accounts/health', params);
  },

  getOAuthUrl: (
    platform: string,
    workspaceId?: string,
    frontendUrl?: string,
    display: 'popup' | 'page' = 'page',
  ) => {
    const params: Record<string, any> = { display };
    if (workspaceId && workspaceId !== '[object Object]') params.workspaceId = workspaceId;
    if (frontendUrl) params.frontendUrl = frontendUrl;
    return api.get<{ authUrl: string; state: string; platform: string }>(
      `/social-accounts/oauth/${platform}/authorize`,
      params
    );
  },

  /** Finishes a connection. Only works for the person who started it. */
  completeOAuth: (platform: string, code: string, state: string) =>
    api.post<{ platform: string; accountId: string; accountName: string; connectionType: string; pagesConnected: number }>(`/social-accounts/oauth/${encodeURIComponent(platform)}/complete`, { code, state }),

  connectWhatsApp: (body: { workspaceId: string; phoneNumberId: string; businessAccountId: string; accessToken: string }) =>
    api.post<{ accountName: string; metadata?: { webhookError?: string | null } }>('/whatsapp/connect', body),

  refreshToken: (accountId: string) =>
    api.post<any>(`/social-accounts/${accountId}/refresh`),

  updateAccount: (accountId: string, updateDto: any) =>
    api.patch<any>(`/social-accounts/${accountId}`, updateDto),

  disconnectAccount: (accountId: string) =>
    api.delete<any>(`/social-accounts/${accountId}`),
};

// Posts API Endpoints
export interface FacebookTargetInsights {
  accountId: string | null;
  name: string;
  note?: string;
  metrics?: { views: number | null; likes: number | null; comments: number | null; reactions: number | null; shares: number | null };
  videoViews?: boolean;
}

export interface CalendarEntry {
  _id: string;
  calendarAt: string;
  preview: string;
  status: 'draft' | 'pending_approval' | 'scheduled' | 'publishing' | 'published' | 'partially_published' | 'awaiting_share' | 'failed' | 'archived';
  platforms: string[];
  accountIds: string[];
  userId: { _id: string; name?: string } | null;
  isMine: boolean;
}

export const postsApi = {
  getCalendar: (params: { workspaceId: string; start: string; end: string; after?: string; accountId?: string; platform?: string }, signal?: AbortSignal) =>
    request<{ entries: CalendarEntry[]; nextCursor: string | null }>('/posts/calendar', { params, signal }),
  createPost: (createDto: any) =>
    api.post<any>('/posts', createDto),

  getPosts: (params: { workspaceId: string; status?: string; platform?: string; search?: string; page?: number; limit?: number }) =>
    request<{ data: any[]; meta: { total: number; page: number; limit: number; totalPages: number } }>('/posts', { params, includeEnvelope: true }),

  getPost: (id: string, signal?: AbortSignal) =>
    request<any>(`/posts/${id}`, { signal }),

  getSummary: (workspaceId: string, platform?: string) =>
    api.get<{ total: number; drafts: number; pendingApproval: number; scheduled: number; publishing: number; published: number; failed: number; awaitingShare?: number; partiallyPublished?: number }>('/posts/summary', { workspaceId, platform }),

  getFacebookInsights: (id: string, signal?: AbortSignal) =>
    request<{ targets: FacebookTargetInsights[] }>(`/posts/${id}/facebook-insights`, { signal }),

  updatePost: (id: string, updateDto: any) =>
    api.patch<any>(`/posts/${id}`, updateDto),

  /** `version` is the post's `updatedAt` on screen, so nobody approves text they have not read. */
  approve: (id: string, version: string, publishNow?: boolean) => api.post<any>(`/posts/${id}/approve`, { version, publishNow }),
  reject: (id: string, version: string, note: string) => api.post<any>(`/posts/${id}/reject`, { version, note }),

  deletePost: (id: string) =>
    api.delete<any>(`/posts/${id}`),
};

// Publishing Engine API Endpoints
export const publishingApi = {
  publishNow: (postId: string) =>
    api.post<any>(`/publishing/posts/${postId}/publish-now`),

  retryTarget: (postId: string, accountId: string) =>
    api.post<any>(`/publishing/posts/${postId}/retry-target/${accountId}`),

  /** Assisted publishing: the user shared the post through Facebook's own dialog. */
  markShared: (postId: string, accountId: string, postUrl?: string) =>
    api.post<any>(`/publishing/posts/${postId}/targets/${accountId}/mark-shared`, postUrl ? { postUrl } : {}),
};

// Uploads & Media Library API Endpoints
/** Media record returned by the uploads API. */
export interface UploadedMedia {
  _id: string;
  url: string;
  secureUrl: string;
  thumbnailUrl?: string;
  resourceType: 'image' | 'video' | 'raw';
  mimeType: string;
  originalName: string;
  size: number;
  width?: number;
  height?: number;
  duration?: number;
  createdAt?: string;
}

export interface UploadOptions {
  folder?: string;
  /** 0–100 as the file is sent to the server. */
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}

export const uploadsApi = {
  /**
   * Uploads one file to the media library through the API. Uses XHR so callers get real upload progress
   * (fetch has no upload progress events) and can cancel it.
   */
  upload: async (file: File, workspaceId: string, options: UploadOptions = {}): Promise<UploadedMedia> => {
    const token = await getFreshToken();
    return new Promise((resolve, reject) => {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('workspaceId', workspaceId);
      if (options.folder) formData.append('folder', options.folder);

      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${API_BASE_URL}/uploads`);
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);

      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) options.onProgress?.(Math.min(99, Math.round((e.loaded / e.total) * 100)));
      };
      xhr.onload = () => {
        let body: any = null;
        try {
          body = JSON.parse(xhr.responseText);
        } catch {
          /* non-JSON error page */
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          const media = body?.data ?? body;
          if (!media?.secureUrl && !media?.url) return reject(new Error('Upload finished but no file link was returned.'));
          options.onProgress?.(100);
          return resolve(media as UploadedMedia);
        }
        if (xhr.status === 401) redirectToLogin();
        reject(new Error(extractErrorMessage(body, xhr.status)));
      };
      xhr.onerror = () => reject(new Error('Network error while uploading. Check your connection and try again.'));
      xhr.ontimeout = () => reject(new Error('The upload timed out. Please try again.'));
      xhr.onabort = () => reject(new DOMException('Upload cancelled', 'AbortError'));

      if (options.signal) {
        if (options.signal.aborted) return reject(new DOMException('Upload cancelled', 'AbortError'));
        options.signal.addEventListener('abort', () => xhr.abort(), { once: true });
      }
      xhr.send(formData);
    });
  },

  getGallery: (params: { workspaceId: string; accountId?: string; platform?: string; resourceType?: string; search?: string; page?: number; limit?: number }, signal?: AbortSignal) =>
    request<{ data: UploadedMedia[]; meta: { total: number; page: number; limit: number; totalPages: number } }>('/uploads/gallery', { params, signal, includeEnvelope: true }),

  getSummary: (workspaceId: string, signal?: AbortSignal, accountId?: string, platform?: string) =>
    request<{ total: number; bytes: number; images: number; videos: number; documents: number }>('/uploads/summary', { params: { workspaceId, accountId, platform }, signal }),

  deleteMedia: (id: string) =>
    api.delete<any>(`/uploads/${id}`),
};

// Scheduler & Worker API Endpoints
export const schedulerApi = {
  triggerDuePosts: () =>
    api.post<{ message: string; processedCount: number; timestamp: string }>('/scheduler/trigger-due-posts'),

  getStatus: () =>
    api.get<{ status: string; interval: string; tokenCheckInterval: string; timestamp: string }>('/scheduler/status'),
};

// AI Content Studio API Endpoints
export const aiApi = {
  generateCaption: (dto: { workspaceId: string; topic: string; platform?: string; tone?: string; includeHashtags?: boolean; includeEmojis?: boolean }) =>
    api.post<{ caption: string; platform: string; tone: string; tokensUsed: number; model: string }>('/ai/generate-caption', dto),

  generateHashtags: (dto: { workspaceId: string; keyword: string; count?: number }) =>
    api.post<{ raw: string; hashtags: string[]; count: number; tokensUsed: number }>('/ai/generate-hashtags', dto),

  generateHooks: (dto: { workspaceId: string; topic: string; targetAudience?: string }) =>
    api.post<{ raw: string; hooks: string[]; tokensUsed: number }>('/ai/generate-hooks', dto),

  generateThread: (dto: { workspaceId: string; topic: string; tweetsCount?: number }) =>
    api.post<{ thread: string; tweetsCount: number; tokensUsed: number }>('/ai/generate-thread', dto),

  chat: (dto: { workspaceId: string; message: string }) =>
    api.post<{ message: string; tokensUsed: number; model: string }>('/ai/chat', dto),

  getUsageStats: (workspaceId: string) =>
    api.get<{ usedTokens: number; monthlyLimit: number | null; remainingTokens: number | null; percentUsed: number; totalGenerations: number; tier: string }>('/ai/usage/stats', { workspaceId }),

  getUsageHistory: (workspaceId: string, limit?: number) =>
    api.get<any[]>('/ai/usage/history', { workspaceId, limit }),
};

// Analytics API Endpoints
interface AnalyticsScope { workspaceId: string; accountId?: string; platform?: string }
/** One finished UTC day. Null means no data, not zero. */
export interface HistoryDay { date: string; followers: number | null; views: number | null; engagements: number | null }
export interface BestTimes { analyzedPosts: number; neededPosts: number; times: Array<{ day: string; fromHour: number; toHour: number; posts: number; comparedToUsual: number }> }
export interface AudienceReport { countries: Array<{ country: string; followers: number; percentage: number }>; note: string | null }
export interface SentimentReport { positive: number; neutral: number; negative: number; themes: string[]; analyzedAt: string }

export const analyticsApi = {
  getWorkspaceReport: (workspaceId: string, timeframe: string, accountId?: string, signal?: AbortSignal, platform?: string) =>
    request<WorkspaceReport>('/analytics/workspace-report', { params: { workspaceId, timeframe, accountId, platform }, signal }),
  getAccountMetrics: (workspaceId: string, timeframe: string, accountId: string, signal?: AbortSignal) =>
    request<AccountMetrics>('/analytics/account-metrics', { params: { workspaceId, timeframe, accountId }, signal }),
  getHistory: (params: AnalyticsScope & { timeframe: string }, signal?: AbortSignal) => request<HistoryDay[]>('/analytics/history', { params: { ...params }, signal }),
  getBestTimes: (params: AnalyticsScope & { timezone: string }, signal?: AbortSignal) => request<BestTimes>('/analytics/best-times', { params: { ...params }, signal }),
  getAudience: (params: AnalyticsScope, signal?: AbortSignal) => request<AudienceReport>('/analytics/audience', { params: { ...params }, signal }),
  getSentiment: (workspaceId: string) => api.get<{ report: SentimentReport | null }>('/analytics/sentiment', { workspaceId }),
  analyseSentiment: (workspaceId: string) => api.post<{ report: SentimentReport }>('/analytics/sentiment', { workspaceId }),
};

// Notifications & Alerts API Endpoints
export const notificationsApi = {
  openEvents: async (signal: AbortSignal) => fetch(`${API_BASE_URL}/notifications/events`, {
    headers: { Accept: 'text/event-stream', Authorization: `Bearer ${(await getFreshToken()) || ''}` },
    cache: 'no-store', signal,
  }),
  getNotifications: (params?: { page?: number; limit?: number; unreadOnly?: boolean; platform?: string; category?: string }) =>
    request<{
      data: Array<{
        _id: string;
        title: string;
        message: string;
        type: 'success' | 'error' | 'warning' | 'info';
        category: 'publishing' | 'token_expiry' | 'ai' | 'security' | 'billing' | 'system' | 'inbox' | 'engagement';
        link?: string;
        read: boolean;
        createdAt: string;
        occurredAt?: string;
        platforms?: string[];
        accountName?: string;
        eventType?: string;
        groupCount?: number;
      }>;
      meta: { total: number; page: number; limit: number; totalPages: number; unreadCount: number };
    }>('/notifications', { method: 'GET', params, includeEnvelope: true }),

  getUnreadCount: () =>
    api.get<{ unreadCount: number }>('/notifications/unread-count'),

  markAsRead: (id: string) =>
    api.patch<{ _id: string; read: boolean }>(`/notifications/${id}/read`),

  markAllAsRead: () =>
    api.patch<{ updatedCount: number }>('/notifications/mark-all-read'),

  deleteNotification: (id: string) =>
    api.delete<{ success: boolean }>(`/notifications/${id}`),
};

// Workspaces API Endpoints
export type WorkspaceRole = 'owner' | 'admin' | 'editor' | 'approver' | 'viewer';
export interface WorkspaceMember {
  userId: { _id: string; name: string; email: string; avatar?: string } | string | null;
  role: WorkspaceRole;
  joinedAt: string;
}
export interface Workspace {
  _id: string;
  name: string;
  slug: string;
  ownerId: string;
  members: WorkspaceMember[];
  logo?: string;
  description?: string;
  settings?: Record<string, any>;
  createdAt: string;
}
export interface WorkspaceInvite { _id: string; email: string; role: WorkspaceRole; expiresAt: string; invitedBy?: { name: string } }
export interface MyInvite { _id: string; role: WorkspaceRole; workspaceName: string; invitedByName: string | null; expiresAt: string }

export const workspacesApi = {
  getWorkspaces: () => api.get<Workspace[]>('/workspaces'),

  getInvites: (id: string) => api.get<WorkspaceInvite[]>(`/workspaces/${id}/invites`),
  cancelInvite: (id: string, inviteId: string) => api.delete<unknown>(`/workspaces/${id}/invites/${inviteId}`),
  myInvites: () => api.get<MyInvite[]>('/workspaces/invites'),
  acceptInvite: (inviteId: string) => api.post<{ workspaceId: string; name: string }>(`/workspaces/invites/${inviteId}/accept`),
  declineInvite: (inviteId: string) => api.post<unknown>(`/workspaces/invites/${inviteId}/decline`),

  getWorkspace: (id: string) =>
    api.get<any>(`/workspaces/${id}`),

  createWorkspace: (dto: { name: string; slug?: string; description?: string; logo?: string }) =>
    api.post<any>('/workspaces', dto),

  updateWorkspace: (id: string, dto: { name?: string; description?: string; logo?: string; requireApproval?: boolean }) =>
    api.patch<any>(`/workspaces/${id}`, dto),

  inviteMember: (id: string, dto: { email: string; role: WorkspaceRole }) =>
    api.post<any>(`/workspaces/${id}/members`, dto),

  updateMemberRole: (id: string, memberUserId: string, role: WorkspaceRole) =>
    api.patch<any>(`/workspaces/${id}/members/${memberUserId}/role`, { role }),

  removeMember: (id: string, memberUserId: string) =>
    api.delete<any>(`/workspaces/${id}/members/${memberUserId}`),

  deleteWorkspace: (id: string) =>
    api.delete<{ message: string }>(`/workspaces/${id}`),

  setActiveWorkspace: (id: string) => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('active_workspace_id', id);
      localStorage.removeItem('activeWorkspaceId');
      window.dispatchEvent(new Event('active-workspace-changed'));
    }
  },
};

// Auth API Endpoints
export const newsletterApi = {
  subscribe: (email: string) => api.post<{ message: string }>('/newsletter/subscribe', { email }),
};

export const authApi = {
  socialProviders: () => api.get<string[]>('/auth/providers'),
  completeSocialLogin: (dto: { code: string; nonce: string }) => api.post<{ user: SessionUser; accessToken: string }>('/auth/social/complete', dto),

  login: (dto: { email: string; password: string; remember: boolean }) =>
    api.post<{
      user: SessionUser;
      accessToken: string;
    }>('/auth/login', dto),

  register: (dto: { name: string; email: string; password: string; country?: string }) =>
    api.post<{
      message: string;
      verificationToken: string;
      expiresAt: string;
      email: string;
    }>('/auth/register', dto),

  verifyOtp: (dto: { verificationToken: string; otp: string }) =>
    api.post<{
      message: string;
      user: SessionUser;
      accessToken: string;
    }>('/auth/verify-otp', dto),

  resendOtp: (dto: { email: string }) =>
    api.post<{ message: string; verificationToken: string }>('/auth/resend-otp', dto),

  forgotPassword: (dto: { email: string }) =>
    api.post<{ message: string; resetToken: string }>('/auth/forgot-password', dto),

  verifyForgotOtp: (dto: { resetToken: string; otp: string }) =>
    api.post<{ message: string; resetToken: string }>('/auth/verify-forgot-otp', dto),

  resetPassword: (dto: { resetToken: string; newPassword: string }) =>
    api.post<{ message: string }>('/auth/reset-password', dto),

  logout: () =>
    // keepalive: the request still arrives when the page is left before the answer.
    request<{ message: string }>('/auth/logout', { method: 'POST', keepalive: true }),

  changePassword: (dto: { oldPassword: string; newPassword: string }) => api.post<unknown>('/auth/change-password', dto),
  getSessions: () => api.get<{ sessions: DeviceSession[] }>('/auth/sessions'),
  revokeSession: (sessionId: string) => api.delete<unknown>(`/auth/sessions/${sessionId}`),
  revokeOtherSessions: () => api.delete<unknown>('/auth/sessions'),
};

export interface DeviceSession { sessionId: string; ip?: string; browser?: string; os?: string; device?: string; createdAt?: string; lastActiveAt?: string; current: boolean }

export interface UserProfile { _id: string; name: string; email: string; roles: string[]; status: string; avatar?: string; bio?: string; createdAt: string; lastLoginAt?: string; activeSessions?: number }

export const usersApi = {
  me: () => api.get<UserProfile>('/users/me'),
  updateMe: (dto: { name?: string; bio?: string; avatar?: string }) => api.patch<UserProfile>('/users/me', dto),
};


/** Downloads a file that needs the sign-in to be read. */
async function requestBlob(endpoint: string): Promise<Blob> {
  const response = await fetch(`${API_BASE_URL}${endpoint}`, { headers: { Authorization: `Bearer ${await getFreshToken()}` }, signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(extractErrorMessage(await response.json().catch(() => ({})), response.status));
  return response.blob();
}

export interface CommentPost { postId: string; accountId: string; platform: string; accountName: string; text: string; mediaUrl?: string; url?: string; publishedAt?: string }
export interface CommentItem { id: string; author: string; text: string; createdAt: string; likes: number | null; hidden: boolean; mine: boolean; replies: CommentItem[] }
type CommentTarget = Pick<CommentPost, 'postId' | 'accountId'>;

export const commentsApi = {
  getPosts: (params: { workspaceId: string; accountId?: string; page?: number }) =>
    api.get<{ data: CommentPost[]; accounts: Array<{ _id: string; accountName: string; platform: string }>; meta: { totalPages: number } }>('/comments/posts', params),
  list: ({ postId, accountId }: CommentTarget, after?: string) => api.get<{ comments: CommentItem[]; after?: string }>('/comments', { postId, accountId, after }),
  reply: ({ postId, accountId }: CommentTarget, id: string, text: string) => api.post(`/comments/${id}/reply`, { postId, accountId, text }),
  setHidden: ({ postId, accountId }: CommentTarget, id: string, hidden: boolean) => api.patch(`/comments/${id}`, { postId, accountId, hidden }),
  remove: ({ postId, accountId }: CommentTarget, id: string) => api.delete(`/comments/${id}?postId=${postId}&accountId=${accountId}`),
};

export interface WhatsAppTemplate {
  name: string; language: string; category: string; header: string; body: string; footer: string;
  buttons: string[]; headerVariables: string[]; bodyVariables: string[]; unsupported?: string;
}

// Inbox (Messenger, Instagram, WhatsApp) API Endpoints
export interface InboxAccount {
  _id: string;
  connectionType: 'page' | 'profile';
  accountName: string;
  platform: string;
  profilePictureUrl?: string;
  status: string;
  messagingEnabled: boolean;
  messagingIssue: string | null;
}

export interface InboxConversation {
  _id: string;
  socialAccountId: string;
  platform: string;
  participantId: string;
  participantName?: string | null;
  participantAvatarUrl?: string | null;
  lastMessageText: string;
  lastMessageAt?: string | null;
  lastMessageDirection: 'inbound' | 'outbound';
  lastInboundAt?: string | null;
  unreadCount: number;
  canReply: boolean;
  account: { _id: string; accountName: string; platform: string; profilePictureUrl?: string; status: string } | null;
}

export interface InboxMessage {
  _id: string;
  conversationId: string;
  platformMessageId?: string | null;
  direction: 'inbound' | 'outbound';
  text: string;
  /** `mediaId` marks a WhatsApp file, which is read through `inboxApi.getAttachment`. */
  attachments: Array<{ type: string; url?: string; name?: string; mediaId?: string }>;
  status: 'received' | 'sent' | 'delivered' | 'read' | 'failed';
  errorMessage?: string | null;
  unsent?: boolean;
  sentAt: string;
  sentByUserId?: string | null;
}

export const inboxApi = {
  getConversations: (params: { workspaceId: string; accountId?: string; search?: string; unread?: 'true'; page?: number; limit?: number }) =>
    api.get<{
      data: InboxConversation[];
      meta: { total: number; page: number; limit: number; totalPages: number };
      accounts: InboxAccount[];
    }>('/inbox/conversations', params),

  getUnreadCount: (workspaceId: string) =>
    api.get<{ unreadCount: number; unreadConversations: number }>('/inbox/unread-count', { workspaceId }),

  getMessages: (conversationId: string, params?: { before?: string; beforeId?: string; limit?: number }) =>
    api.get<{ conversation: InboxConversation; data: InboxMessage[]; hasMore: boolean }>(
      `/inbox/conversations/${conversationId}/messages`,
      params,
    ),

  getAttachment: (messageId: string, index: number) => requestBlob(`/inbox/messages/${messageId}/attachments/${index}`),

  getTemplates: (accountId: string) => api.get<WhatsAppTemplate[]>(`/whatsapp/accounts/${accountId}/templates`),

  sendTemplate: (accountId: string, body: { conversationId?: string; to?: string; name: string; language: string; header: string[]; body: string[] }) =>
    api.post<{ conversationId: string }>(`/whatsapp/accounts/${accountId}/template-messages`, body),

  /** Text and files are separate messages: pass one of the two. */
  sendMessage: (conversationId: string, body: { text: string } | { mediaId: string }) =>
    api.post<InboxMessage>(`/inbox/conversations/${conversationId}/messages`, body),

  setTyping: (conversationId: string, typing: boolean) =>
    api.post<{ success: boolean }>(`/inbox/conversations/${conversationId}/typing`, { typing }),

  markAsRead: (conversationId: string) =>
    api.patch<{ success: boolean }>(`/inbox/conversations/${conversationId}/read`),

  syncAccount: (accountId: string, options: { after?: string; includeHistory?: boolean } = {}) =>
    api.post<{ conversationsSynced: number; messagesImported: number; after?: string }>(`/inbox/accounts/${accountId}/sync`, options),
};

/**
 * Returns the active workspace id, falling back to the user's first workspace (and remembering it).
 */
export async function ensureActiveWorkspaceId(): Promise<string> {
  const current = getActiveWorkspaceId();
  if (current && current.length === 24) return current;

  const workspaces = await workspacesApi.getWorkspaces();
  const first = workspaces?.[0]?._id;
  if (typeof first === 'string' && first.length === 24) {
    if (typeof window !== 'undefined') {
      localStorage.setItem('active_workspace_id', first);
      localStorage.setItem('activeWorkspaceId', first);
    }
    return first;
  }
  return '';
}

/** Stream workspace updates using the existing bearer authentication. */
export async function watchInbox(workspaceId: string, signal: AbortSignal, onEvent: (event: { type: string; conversationId?: string }) => void) {
  const response = await fetch(API_BASE_URL + '/inbox/events?workspaceId=' + encodeURIComponent(workspaceId), {
    headers: { Authorization: 'Bearer ' + (await getFreshToken()), Accept: 'text/event-stream' }, signal,
  });
  if (!response.ok || !response.body) throw new Error('Live inbox connection unavailable');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r/g, '');
      let boundary: number;
      while ((boundary = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const data = frame.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('\n');
        if (data) onEvent(JSON.parse(data));
      }
    }
  } finally { reader.releaseLock(); }
}
