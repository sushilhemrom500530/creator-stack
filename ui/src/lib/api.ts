import type { AccountMetrics, WorkspaceReport } from '@/types/reporting';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL;

export function getAuthToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('token') || localStorage.getItem('accessToken') || null;
}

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

  const token = getAuthToken();

  const headers: HeadersInit = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...customConfig.headers,
  };

  const response = await fetch(url, {
    ...customConfig,
    headers,
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    if (response.status === 401) {
      if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/auth')) {
        localStorage.removeItem('auth_token');
        localStorage.removeItem('access_token');
        localStorage.removeItem('jwt');
        document.cookie = 'auth_token=; path=/; max-age=0';
        document.cookie = 'access_token=; path=/; max-age=0';
        window.location.href = `/auth/login?expired=true&redirect=${encodeURIComponent(window.location.pathname)}`;
      }
    }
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

  delete: <T>(endpoint: string, params?: Record<string, any>) =>
    request<T>(endpoint, { method: 'DELETE', params }),
};

// Social Accounts API Endpoints
export const socialAccountsApi = {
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
    redirectUri?: string,
    frontendUrl?: string,
    display: 'popup' | 'page' = 'page',
  ) => {
    const params: Record<string, any> = { display };
    if (workspaceId && workspaceId !== '[object Object]') params.workspaceId = workspaceId;
    if (redirectUri) params.redirectUri = redirectUri;
    if (frontendUrl) params.frontendUrl = frontendUrl;
    return api.get<{ authUrl: string; state: string; platform: string }>(
      `/social-accounts/oauth/${platform}/authorize`,
      params
    );
  },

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
  status: 'draft' | 'scheduled' | 'publishing' | 'published' | 'partially_published' | 'awaiting_share' | 'failed' | 'archived';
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
    api.get<{ total: number; drafts: number; scheduled: number; publishing: number; published: number; failed: number; awaitingShare?: number; partiallyPublished?: number }>('/posts/summary', { workspaceId, platform }),

  getFacebookInsights: (id: string, signal?: AbortSignal) =>
    request<{ targets: FacebookTargetInsights[] }>(`/posts/${id}/facebook-insights`, { signal }),

  updatePost: (id: string, updateDto: any) =>
    api.patch<any>(`/posts/${id}`, updateDto),

  deletePost: (id: string) =>
    api.delete<any>(`/posts/${id}`),
};

// WhatsApp Messaging API Endpoints
export const whatsappApi = {
  sendText: (dto: any) => api.post<any>('/whatsapp/send-text', dto),
  sendMedia: (dto: any) => api.post<any>('/whatsapp/send-media', dto),
  sendTemplate: (dto: any) => api.post<any>('/whatsapp/send-template', dto),
  getTemplates: (workspaceId: string) => api.get<any[]>('/whatsapp/templates', { workspaceId }),
  getPhoneNumbers: (workspaceId: string) => api.get<any[]>('/whatsapp/phone-numbers', { workspaceId }),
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
   * Uploads one file to Cloudinary through the API. Uses XHR so callers get real upload progress
   * (fetch has no upload progress events) and can cancel it.
   */
  uploadCloudinary: (file: File, workspaceId: string, options: UploadOptions = {}): Promise<UploadedMedia> =>
    new Promise((resolve, reject) => {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('workspaceId', workspaceId);
      if (options.folder) formData.append('folder', options.folder);

      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${API_BASE_URL}/uploads/cloudinary`);
      const token = getAuthToken();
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
        if (xhr.status === 401 && typeof window !== 'undefined') {
          window.location.href = `/auth/login?expired=true&redirect=${encodeURIComponent(window.location.pathname)}`;
        }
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
    }),

  uploadS3: async (file: File, workspaceId: string, folder = 'creator-stack') => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('workspaceId', workspaceId);
    formData.append('folder', folder);

    const token = getAuthToken();
    const res = await fetch(`${API_BASE_URL}/uploads/s3`, {
      method: 'POST',
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: formData,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.message || 'Upload failed');
    return data?.data || data;
  },

  uploadMultiple: async (files: File[], workspaceId: string, provider: 'cloudinary' | 's3' = 'cloudinary', folder = 'creator-stack') => {
    const formData = new FormData();
    files.forEach((file) => formData.append('files', file));
    formData.append('workspaceId', workspaceId);
    formData.append('provider', provider);
    formData.append('folder', folder);

    const token = getAuthToken();
    const res = await fetch(`${API_BASE_URL}/uploads/multiple`, {
      method: 'POST',
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: formData,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.message || 'Batch upload failed');
    return data?.data || data;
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

  chat: (dto: { workspaceId: string; message: string; history?: any[] }) =>
    api.post<{ message: string; tokensUsed: number; model: string }>('/ai/chat', dto),

  getUsageStats: (workspaceId: string) =>
    api.get<{ usedTokens: number; monthlyLimit: number; remainingTokens: number; percentUsed: number; totalGenerations: number; tier: string }>('/ai/usage/stats', { workspaceId }),

  getUsageHistory: (workspaceId: string, limit?: number) =>
    api.get<any[]>('/ai/usage/history', { workspaceId, limit }),
};

// Analytics API Endpoints
export const analyticsApi = {
  getWorkspaceReport: (workspaceId: string, timeframe: string, accountId?: string, signal?: AbortSignal, platform?: string) =>
    request<WorkspaceReport>('/analytics/workspace-report', { params: { workspaceId, timeframe, accountId, platform }, signal }),
  getAccountMetrics: (workspaceId: string, timeframe: string, accountId: string, signal?: AbortSignal) =>
    request<AccountMetrics>('/analytics/account-metrics', { params: { workspaceId, timeframe, accountId }, signal }),
  getOverview: (workspaceId: string, timeframe = '30d') =>
    api.get<{
      timeframe: string;
      stats: Array<{ title: string; value: string; raw: number; change: string; isPositive: boolean }>;
      platformDistribution: Array<{ platform: string; label: string; percentage: number; impressions: number; color: string }>;
      connectedAccountsCount: number;
      publishedPostsCount: number;
    }>('/analytics/overview', { workspaceId, timeframe }),

  getTrends: (workspaceId: string, days = 7) =>
    api.get<{ categories: string[]; series: Array<{ name: string; data: number[] }> }>('/analytics/trends', { workspaceId, days }),

  getGeography: (workspaceId: string) =>
    api.get<{ regions: Array<{ id: string; country: string; flag: string; percentage: number; reach: string; lat: number; lng: number }> }>('/analytics/geography', { workspaceId }),

  getSentiment: (workspaceId: string) =>
    api.get<{ overallScore: number; positive: number; neutral: number; negative: number; totalAnalyzed: number; trend: string; topThemes: Array<{ theme: string; sentiment: string }> }>('/analytics/sentiment', { workspaceId }),

  getBestTimeToPost: (workspaceId: string) =>
    api.get<{ recommendations: Array<{ platform: string; dayOfWeek: string; bestTime: string; expectedBoost: string }> }>('/analytics/best-time-to-post', { workspaceId }),
};

// Notifications & Alerts API Endpoints
export const notificationsApi = {
  openEvents: (signal: AbortSignal) => fetch(`${API_BASE_URL}/notifications/events`, {
    headers: { Accept: 'text/event-stream', Authorization: `Bearer ${getAuthToken() || ''}` },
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
export const workspacesApi = {
  getWorkspaces: () =>
    api.get<Array<{
      _id: string;
      name: string;
      slug: string;
      ownerId: string;
      members: Array<{ userId: { _id: string; name: string; email: string; avatar?: string } | string; role: 'owner' | 'admin' | 'editor' | 'viewer'; joinedAt: string }>;
      logo?: string;
      description?: string;
      settings?: Record<string, any>;
      createdAt: string;
    }>>('/workspaces'),

  getWorkspace: (id: string) =>
    api.get<any>(`/workspaces/${id}`),

  createWorkspace: (dto: { name: string; slug?: string; description?: string; logo?: string }) =>
    api.post<any>('/workspaces', dto),

  updateWorkspace: (id: string, dto: { name?: string; description?: string; logo?: string; settings?: Record<string, any> }) =>
    api.patch<any>(`/workspaces/${id}`, dto),

  inviteMember: (id: string, dto: { email: string; role: 'owner' | 'admin' | 'editor' | 'viewer' }) =>
    api.post<any>(`/workspaces/${id}/members`, dto),

  updateMemberRole: (id: string, memberUserId: string, role: 'owner' | 'admin' | 'editor' | 'viewer') =>
    api.patch<any>(`/workspaces/${id}/members/${memberUserId}/role`, { role }),

  removeMember: (id: string, memberUserId: string) =>
    api.delete<any>(`/workspaces/${id}/members/${memberUserId}`),

  deleteWorkspace: (id: string) =>
    api.delete<{ message: string }>(`/workspaces/${id}`),

  setActiveWorkspace: (id: string) => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('active_workspace_id', id);
      window.dispatchEvent(new Event('active-workspace-changed'));
    }
  },
};

// Auth API Endpoints
export const authApi = {
  login: (dto: { email: string; password: string }) =>
    api.post<{
      user: { id: string; name: string; email: string; roles: string[]; lastLoginAt?: string };
      accessToken: string;
      refreshToken?: string;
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
      user: { id: string; name: string; email: string; roles: string[] };
      accessToken: string;
      refreshToken?: string;
    }>('/auth/verify-otp', dto),

  resendOtp: (dto: { email: string }) =>
    api.post<{ message: string; verificationToken: string }>('/auth/resend-otp', dto),

  forgotPassword: (dto: { email: string }) =>
    api.post<{ message: string; resetToken: string }>('/auth/forgot-password', dto),

  verifyForgotOtp: (dto: { resetToken: string; otp: string }) =>
    api.post<{ message: string; verifiedToken: string }>('/auth/verify-forgot-otp', dto),

  resetPassword: (dto: { verifiedToken: string; newPassword: string }) =>
    api.post<{ message: string }>('/auth/reset-password', dto),

  logout: () =>
    api.post<{ message: string }>('/auth/logout'),
};


// Inbox (Facebook Messenger) API Endpoints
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
  attachments: Array<{ type: string; url?: string; name?: string }>;
  status: 'received' | 'sent' | 'delivered' | 'read' | 'failed';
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

  /** Messenger sends text and files as separate messages: pass one of the two. */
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
    headers: { Authorization: 'Bearer ' + getAuthToken(), Accept: 'text/event-stream' }, signal,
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
