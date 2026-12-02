# SocialFlow AI (CreatorStack) — Master Production Architecture & UX Blueprint

This document is the **Single Source of Truth** for the backend architecture, provider isolation, database schemas, queue processing, and frontend dashboard UX for SocialFlow AI.

---

## 1. Dual-Engine Architecture Overview

```
                    SocialFlow AI (CreatorStack)
                                │
                          NestJS Backend
                                │
              ┌─────────────────┴─────────────────┐
              │                                   │
         Social Engine                     Messaging Engine
              │                                   │
      ┌───────┼────────┐                      WhatsApp
      │       │        │
   Facebook Instagram Threads
      │       │        │
   LinkedIn   X      TikTok
      │       │        │
   Pinterest YouTube  etc.
```

---

## 2. Core Architectural Separation: `modules/` vs `providers/`

The most critical architectural principle: **Never mix internal domain models with external API communication.**

- **`modules/`**: Owns application logic, MongoDB schemas, authorization, validation, queues, and user state.
- **`providers/`**: Owns external API clients, OAuth handshakes, payload mappers, and third-party rate-limit handling.

```
api/src/
├── common/                     # Cross-cutting utilities, encryption, guards, interceptors
│   ├── utils/
│   │   └── token-encryption.util.ts   # AES-256-GCM token encryption
│   ├── guards/                 # JWT, Workspace, Roles, Permissions
│   └── interceptors/
│
├── config/                     # Environment configuration & validation
│
├── database/                   # Mongoose / MongoDB connection & lifecycle
│
├── redis/                      # Redis connection (Caching)
│
├── queue/                      # BullMQ Queues & Workers
│   ├── queues/                 # publishing.queue, analytics.queue, ai.queue, cleanup.queue
│   └── workers/                # publishing.worker, analytics.worker, ai.worker
│
├── providers/                  # External Third-Party API Adapters
│   ├── social/
│   │   ├── social-provider.interface.ts   # Unified contract
│   │   ├── social-provider.factory.ts     # Provider resolver
│   │   ├── facebook/           # OAuth, Client, Provider, Mapper, Types
│   │   ├── instagram/          # OAuth, Container Client, Provider, Mapper
│   │   ├── threads/            # OAuth, Client, Provider, Mapper
│   │   ├── linkedin/           # OAuth, Client, Provider, Mapper
│   │   ├── twitter/            # OAuth, Client, Provider, Mapper
│   │   └── tiktok/             # OAuth, Client, Provider, Mapper
│   │
│   ├── storage/                # Cloudinary / AWS S3 / Cloudflare R2
│   ├── payment/                # Stripe
│   ├── ai/                     # OpenAI / Anthropic / Gemini
│   └── messaging/              # WhatsApp Business Cloud API
│
└── modules/                    # Internal SaaS Domain Modules
    ├── auth/                   # User login, registration, OTP, JWT
    ├── users/                  # User management & profile
    ├── workspaces/             # Multi-tenancy, agency teams, member roles
    ├── roles/                  # RBAC
    ├── permissions/            # Fine-grained permissions
    ├── social-accounts/        # Connected social accounts, credentials, status
    ├── posts/                  # Post drafts, CRUD, content validation
    ├── publishing/             # Post dispatching, attempts, retry logic
    ├── schedules/              # Post calendar scheduler & timing
    ├── media/                  # Image/video uploads, optimization, public URLs
    ├── analytics/              # Multi-channel stats, engagement metrics
    ├── ai/                     # AI caption, hashtag, thread generator
    ├── notifications/          # In-app alerts, email alerts
    ├── subscriptions/          # Tier limits (posts/mo, accounts limit)
    ├── billing/                # Invoices, transactions, checkout sessions
    ├── audit-logs/             # Security & action audit tracking
    ├── webhooks/               # Meta de-auth, data deletion, Stripe events
    └── health/                 # Health checks
```

> **Note on Cleanup**: Legacy e-commerce modules (`products/`, `categories/`) will be phased out in favor of the core SocialFlow AI domains.

---

## 3. Provider Architecture Contract

Every social network implements the generic `SocialProvider` interface:

```typescript
export interface SocialProvider {
  getAuthorizationUrl(state: string): string;
  exchangeCode(code: string): Promise<TokenResult>;
  getAccount(accessToken: string): Promise<SocialProfile>;
  publishPost(account: SocialAccountContext, post: PublishPostInput): Promise<PublishResult>;
  deletePost(account: SocialAccountContext, externalPostId: string): Promise<void>;
  getAnalytics(account: SocialAccountContext, params: AnalyticsParams): Promise<AnalyticsResult>;
}
```

### Provider Internal Structure (Example: Facebook)
- `facebook.oauth.ts`: Generates OAuth dialog URL, exchanges short-lived for long-lived tokens.
- `facebook.client.ts`: Raw HTTP requests to `graph.facebook.com`.
- `facebook.provider.ts`: Implements `SocialProvider` interface methods.
- `facebook.mapper.ts`: Maps Meta API responses to standardized CreatorStack DTOs.
- `facebook.types.ts`: Meta Graph API request/response typings.

---

## 4. Frontend Dashboard Qualification & UX Enhancement Map

Based on `ui/src/app/(dashboard)/user/`, here is the qualification of current sections and the **high-value sections to add** for an exceptional SaaS experience:

### Current Dashboard Pages (Qualified)
| Current UI Route | Module Mapping | UX Purpose |
| :--- | :--- | :--- |
| `/dashboard` | `analytics`, `posts` | High-level metrics, upcoming scheduled posts, quick actions. |
| `/connected-accounts` | `social-accounts` | Grid of platforms (FB, IG, Threads, LinkedIn, etc.) with Connect / Reconnect / Disconnect cards. |
| `/create-post` | `posts`, `ai`, `media` | Multi-channel composer with live preview tabs (FB preview, IG preview, Threads preview), AI caption button, media uploader. |
| `/posts` | `posts`, `publishing` | Tabbed view (`All`, `Drafts`, `Scheduled`, `Published`, `Failed`) with retry action. |
| `/calendar` | `schedules` | Month/Week/Day interactive calendar with drag-and-drop rescheduling. |
| `/media-library` | `media` | Grid of images/videos, tags, storage quota indicator, direct "Attach to Post". |
| `/ai-assistant` | `ai` | Viral hook generator, hashtag suggestions, content repurposing assistant. |
| `/analytics` | `analytics` | Engagement graphs, top-performing posts, follower growth per platform. |
| `/notifications` | `notifications` | Live feed of publishing successes, failed attempts, and token expiration alerts. |

---

### Recommended New Dashboard Sections for Superior UX

To make SocialFlow AI feel like a top-tier SaaS (competitor to Buffer/Later/Hootsuite), these sections should be integrated:

```
Dashboard Sidebar Navigation
├── 📊 Overview (/dashboard)
├── 🏢 Workspace Switcher (Header Dropdown)  <-- [NEW: Multi-brand / Agency support]
│
├── ✍️ Create & Publish
│   ├── 📝 Compose Post (/create-post)
│   ├── 📅 Content Calendar (/calendar)
│   ├── 📋 Post History & Queue (/posts)
│   ├── ⏳ Approval Queue (/approvals)      <-- [NEW: Team/Client review workflow]
│   └── 🎨 Media Library (/media-library)
│
├── 🤖 AI Growth Studio
│   ├── ✨ AI Caption & Hook Studio (/ai-studio)
│   └── 🔗 Smart Bio / Link-in-Bio (/link-in-bio) <-- [NEW: Creator landing page]
│
├── 💬 Unified Inbox (/inbox)               <-- [NEW: Comments & WhatsApp/IG DMs]
│
├── 📈 Insights & Reports
│   ├── 📊 Analytics (/analytics)
│   └── 📑 Export PDF Reports (/reports)    <-- [NEW: Automated agency reports]
│
└── ⚙️ Management
    ├── 🔌 Connected Accounts (/connected-accounts)
    ├── 👥 Team & Workspaces (/workspaces)   <-- [NEW: Invite team members / clients]
    ├── 💳 Plan & Billing (/billing)        <-- [NEW: Stripe subscription / post limits]
    └── ⚙️ Account Settings (/settings)
```

#### Detailed Breakdown of New UX Enhancements:

1. **Workspace / Brand Switcher (Top Navigation)**:
   - Allows users managing multiple brands or client accounts to switch workspaces in 1 click without logging out.
2. **Approval Workflow (`/approvals`)**:
   - For social media managers and agency clients. Junior creator submits post $\rightarrow$ Client approves $\rightarrow$ Auto-scheduled.
3. **Smart Link-in-Bio (`/link-in-bio`)**:
   - Gives creators a customized micro-landing page for their Instagram/TikTok bio with clickable links to their products/posts.
4. **Unified Social & Messaging Inbox (`/inbox`)**:
   - Read and respond to Facebook/Instagram comments and WhatsApp customer queries from one single screen.
5. **Team & Permissions (`/workspaces/team`)**:
   - Invite copywriters, designers, and managers with custom roles (`Admin`, `Editor`, `Approver`, `Viewer`).
6. **Billing & Usage Bar (`/billing`)**:
   - Visual progress bars showing: *Posts this month (e.g. 84/100)*, *Connected Accounts (4/5)*, *AI Tokens remaining*.

---

## 5. Master Development Phase Order

1. **Phase 1: Foundation & Security**
   - Clean up legacy modules.
   - Setup AES-256 token encryption util & `workspaces` module.
   - Implement `SocialAccount` schema & generic `SocialProvider` interface.
2. **Phase 2: Facebook Page Engine**
   - Facebook OAuth 2.0 $\rightarrow$ Page fetching $\rightarrow$ Token persistence.
   - `FacebookProvider` for publishing text, single image, and link posts.
3. **Phase 3: Instagram Professional Engine**
   - Fetch linked IG Business Account from Facebook Page.
   - `InstagramProvider` with 2-step media container async flow.
4. **Phase 4: Threads Engine**
   - Threads OAuth $\rightarrow$ `ThreadsProvider` for text, image, and link posting.
5. **Phase 5: Queue & Scheduling Engine**
   - BullMQ publishing worker + retry logic + exponential backoff.
   - Delayed jobs for scheduled calendar posts.
   - Automatic 30-day token refresh cron.
6. **Phase 6: AI Content Studio**
   - OpenAI / Gemini integration for captions, hashtags, and multi-platform text repurposing.
7. **Phase 7: Analytics & Reports**
   - Periodic metric sync worker (impressions, likes, shares, clicks).
8. **Phase 8: Workspace Collaboration & Billing**
   - Team invitations, approval workflows, Stripe subscriptions.
9. **Phase 9: Additional Social Channels**
   - LinkedIn, X (Twitter), TikTok, Pinterest, YouTube.
10. **Phase 10: Messaging Engine (WhatsApp Business)**
    - Cloud API for template messages and 1-on-1 customer interaction.

## Facebook notifications (implemented)

The notification center is `/user/notifications`; the dashboard header bell shows the authenticated user's unread count. Both share one authenticated Server-Sent Events (SSE) connection per browser tab at `GET /api/v1/notifications/events`. MongoDB change streams detect notification writes from any API instance or worker. Recipient-scoped events invalidate the list and unread count without exposing notification content in the stream. Read and dismiss changes synchronize across tabs. Filtering and pagination run on the API, so older notifications remain accessible. Platform metadata supports Facebook, Instagram, X, LinkedIn, Threads, TikTok, YouTube and Pinterest. Facebook is the only social event ingestion integration implemented here.

The stream sends heartbeats, reconnects with backoff, and reloads the database snapshot after reconnecting. Connections rotate every minute to revalidate authentication and close at JWT expiry. Normal live delivery does not poll REST; a visible-tab refresh every 30 seconds is used only while streaming is unavailable. The UI reports live, reconnecting, or offline status. MongoDB must support change streams (replica set or sharded cluster, including Atlas). Reverse proxies must allow streaming, disable response buffering, and allow idle periods longer than the 15-second heartbeat. The endpoint sends `Cache-Control: no-cache, no-transform` and `X-Accel-Buffering: no`; it uses an Authorization header rather than a token in the URL.

- Publishing outcomes from CreatorStack include platform labels and a link to the post.
- Signed Page `feed` webhooks create individual notifications for comments, likes/reactions and shares reported by Meta. Engagement is matched to a CreatorStack post using the same workspace and connected account; bare video IDs and Page-prefixed IDs are supported. Page-authored events and removal events are ignored.
- Messenger inbound messages retain their text and link to the conversation. Opening a conversation marks its related message notifications read. Outbound echoes and delivery/read receipts do not create alerts.
- Facebook connection alerts are created when publishing or Messenger detects a rejected token, or a token refresh fails. The connected account's error-notification preference is respected. This is not a feed of Facebook login or personal-account security alerts.
- Notifications use an atomic event-key upsert. Dismissal retains the event identity, preventing retries from restoring a dismissed alert. Failed webhook writes return HTTP 503 for redelivery. A duplicate Messenger delivery can recover a failed notification write.

### Live delivery setup

1. Configure `META_APP_SECRET` and `META_WEBHOOK_VERIFY_TOKEN` on the API. In the Meta app, set the Page webhook callback to `https://<public-api-host>/api/v1/social-accounts/webhooks/facebook`, using the same verify token. A localhost URL is not reachable by Meta; use an HTTPS tunnel to the local API for development or a hosted API.
2. Subscribe the app to the Page `feed` and Messenger fields used by `FACEBOOK_PAGE_WEBHOOK_FIELDS`. The Page must grant the required permissions, including `pages_manage_metadata` and `pages_show_list` for feed delivery and `pages_messaging` for Messenger. Complete the applicable Meta app review/access requirements for real users. See [Meta's Page webhook setup](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/webhooks-for-pages) and [Page event reference](https://developers.facebook.com/docs/graph-api/webhooks/reference/page/).
3. Connect or reconnect the Facebook Page in Connected Accounts. Check its **Messenger inbox & notifications** status. For an existing connection, use **Refresh Token** to retry webhook registration; if permissions are missing, reconnect with the required permissions granted.
4. Publish a Page post through `/user/create-post`. From a different Facebook account, add a comment, react, and send the Page a Messenger message. Verify the notification text, Page name, post/conversation link and unread count. Share notifications depend on what Meta exposes for that event; private shares and personal-profile activity cannot be promised.

There is no backfill of historical Facebook notifications. Full Facebook notification wording, personal Messenger inboxes, login alerts and every private share are not available through this Page integration. Events show the details Meta actually sends, using “Someone” when no actor name is provided.

### Production index rollout

Development creates schema indexes automatically. Production disables automatic index creation. Before enabling this notification code in production, create these additive indexes in the application's MongoDB database (existing records have no `eventKey`):

```javascript
db.notifications.createIndex(
  { userId: 1, eventKey: 1 },
  { unique: true, partialFilterExpression: { eventKey: { $type: 'string' } } }
);
db.notifications.createIndex({ userId: 1, platforms: 1, createdAt: -1 });
```

The unique index is required for concurrent webhook deduplication.

Messenger message IDs are also unique **per connected account**, so the same Page can deliver to multiple workspaces. Existing installations must replace the old global `platformMessageId_1` index. The checked-in migration creates the replacement first, then removes only that exact obsolete unique index. It does not delete or rewrite messages:

```sh
cd api
npm run notifications:indexes
npm run notifications:indexes -- --apply
```

The first command only inspects indexes. The migration is repeatable and covered by the MongoDB integration suite.

### Verification and diagnostics

```sh
cd api
npm test -- --runInBand
npm run test:notifications:integration
npm run test:notifications:browser
npm run notifications:health
```

Integration tests use actual Nest HTTP routing, JWT authentication, validation, services, schemas and MongoDB. Each run creates a uniquely named `cs_notif_test_*` database and guards cleanup against the exact generated name. Set `NOTIFICATIONS_TEST_MONGODB_URI` in CI, or use the URI already configured in `api/.env`. Outgoing Meta calls and email delivery are substituted; these tests never publish to Facebook or send email.

Browser tests require UI dependencies installed and the Next dev server running at `http://127.0.0.1:3000`. They run headless Chrome against the real UI, routing notification API requests to the isolated test server. Override `NOTIFICATIONS_TEST_UI_URL` and `NOTIFICATIONS_TEST_BROWSER` when needed. Desktop/light and mobile/dark screenshots are saved under `api/.tmp/notification-browser/`.

Coverage includes publishing and failure alerts, individual engagement events, signed webhook verification, concurrent duplicates, dismissal persistence, recipient isolation, platform/category filters, stable pagination, Messenger read state, multiple workspaces, postbacks without message IDs, browser read/dismiss actions, request failures, filter changes during mutations, focus refresh, and responsive dark mode. Realtime tests exercise database writes that bypass the notification service, authenticated SSE delivery, token expiry, cursor failures, snapshot recovery, live browser updates without periodic REST polling, offline reconnection, cross-tab read state, and fallback refresh. Unit tests also cover retry publishing and assisted-share confirmation notifications.

`notifications:health` is read-only. It reports connected Page/profile counts, stored connection health, and the Meta app's actual Page webhook subscription. A Page can report a successful `subscribed_apps` registration while the app itself still has no Page callback. In that case, a public HTTPS callback must be configured before live activity can arrive. A local-only URL cannot receive Meta events.
