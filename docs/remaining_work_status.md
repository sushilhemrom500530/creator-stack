# CreatorStack: Current Status & Remaining Work

> **Last reviewed:** 2026-12-31, commit `b69af93` plus the uncommitted changes in the working tree.
> **How it was checked:** by reading the code. Both apps typecheck and all 168 API unit tests pass. The e2e/Playwright tests were not run, and nothing was tested against live Meta accounts.
> **Note:** where this file disagrees with `master_product_plan.md` or `production_workflow_schedule.md`, use this file. Those tables mark some unfinished items as complete.

**Legend:** ✅ Done · 🟡 Partly done · ❌ Not started · 🔴 Fix first

When an item is finished, change `[ ]` to `[x]` and update its status in the summary.

## 1. Summary

| Area | API | UI | Status |
|---|:---:|:---:|:---:|
| Register, OTP, login | 🟡 | ✅ | 🔴 |
| Password reset | 🟡 | ✅ | 🔴 |
| Logout and session refresh | ❌ | 🟡 | 🔴 |
| Permissions and route protection | 🟡 | ❌ | 🔴 |
| Facebook, Instagram, Threads connection | ✅ | ✅ | ✅ |
| LinkedIn, X, YouTube, TikTok, Pinterest | ❌ | 🟡 Cards only (no Pinterest) | ❌ |
| Post composer, drafts, publish, retry | ✅ | ✅ | ✅ |
| Instagram/Threads multi-media posts | ❌ | ❌ | ❌ |
| Scheduling (30-second cron) | ✅ | ✅ | ✅ |
| Calendar | ✅ | 🟡 No drag-and-drop | 🟡 |
| Dashboard and live account metrics | ✅ | ✅ | ✅ |
| Historical and advanced analytics | 🟡 | ❌ | 🟡 |
| Media library (Cloudinary) | ✅ | ✅ | ✅ |
| Inbox | 🟡 Messenger only | 🟡 Messenger only | 🟡 |
| Notifications | ✅ | ✅ | ✅ |
| AI assistant | 🟡 | ✅ | 🟡 |
| WhatsApp | 🟡 | ❌ | 🟡 |
| Workspaces and members | 🟡 | ❌ | 🟡 |
| User profile and settings | 🟡 | ❌ | 🟡 |
| Post approval workflow | ❌ | ❌ | ❌ |
| Admin panel | 🟡 | 🟡 Sample data | 🟡 |
| Billing and subscriptions | ❌ | 🟡 Sample data | ❌ |
| CI and deployment setup | ❌ | ❌ | ❌ |

## 2. 🔴 Fix first: security and login

- [ ] **Anyone can reset any user's password.** `POST /auth/forgot-password` returns a reset token to the caller, and `POST /auth/reset-password` accepts that token without the OTP being verified. The token also contains the OTP in readable form, so both must be fixed: accept only the verified token, and keep the OTP on the server. (`api/src/modules/auth/auth.service.ts`)
- [ ] **Deleted and deactivated users can still log in.** Login checks neither `isDeleted` nor `status`. (`api/src/modules/auth/auth.service.ts`)
- [ ] **Any logged-in user can become admin.** `PATCH /users/:id` has no owner or role check and accepts `roles`, `status` and `email`, so users can also edit other accounts. `GET /users/:id` is also open to any logged-in user. (`api/src/modules/users/users.controller.ts`)
- [ ] **Logout does not clear the login token.** Login saves `token` and `accessToken`, but logout and the expired-session handler remove other keys. (`ui/src/hooks/use-auth.ts`, `ui/src/lib/api.ts`)
- [ ] **`POST /auth/logout` does not exist**, although the UI calls it. (`api/src/modules/auth/auth.controller.ts`)
- [ ] **Workspace roles are not enforced on content.** A `viewer` can create and publish posts, because only membership is checked. The inbox, uploads, social accounts, AI and WhatsApp services have the same gap. (`api/src/modules/posts/posts.service.ts` and those services)
- [ ] **WhatsApp webhooks accept unsigned requests.** `verifyWebhookSignature` exists but is never called, and it returns `true` when the signature is missing. (`api/src/modules/whatsapp/`)
- [ ] **No route guard on `/user/*` and `/admin/*` pages.**
- [ ] **The header and sidebar show a hardcoded name and email** instead of the logged-in user. (`ui/src/layout/dashboard/index.tsx`)

## 3. ❌ Not started

### Billing
- [ ] Plans and subscriptions in the API
- [ ] Stripe checkout and webhook
- [ ] Plan limits (accounts, members, AI usage)
- [ ] Connect the pricing page and the admin billing pages

### More social platforms
Connecting any of these currently returns "not yet implemented".
- [ ] LinkedIn
- [ ] X (Twitter)
- [ ] YouTube
- [ ] TikTok
- [ ] Pinterest (also needs a UI card)

### Other
- [ ] Post approval workflow, including a reviewer/approver role
- [ ] Google and Facebook login (the buttons only show a message)
- [ ] CI pipeline and deployment configuration

## 4. 🟡 Partly done

### Admin panel
Only Notifications uses the API. The other pages use sample data.
- [ ] Dashboard
- [ ] Users (list, create, update and delete endpoints already exist)
- [ ] Account management
- [ ] Workspaces
- [ ] Connected platforms
- [ ] Posts and post details
- [ ] Analytics
- [ ] AI management
- [ ] Subscription plans and subscribers
- [ ] Transactions
- [ ] Reports
- [ ] Support
- [ ] Settings (the page is only a heading; the API keeps settings in memory, so they reset on restart)

### Workspaces and user settings
The workspace API and the password and session endpoints exist; the UI is missing.
- [ ] Workspace switcher and create/edit screens
- [ ] Member invite, role change and removal screens
- [ ] Invites for people who have not registered yet (API)
- [ ] User profile and settings page
- [ ] Change password and active sessions screens

### Sessions
- [ ] Refresh endpoint and UI support (a refresh token is issued, but nothing can use it)
- [ ] Make revoking a session actually end it (access tokens are not checked against sessions)

### Publishing and calendar
- [ ] Instagram carousels (only the first file is published)
- [ ] Threads multi-media posts (only the first file is published)
- [ ] Drag-and-drop rescheduling in the calendar
- [ ] Real job queue, if needed (`QueueService` only writes a log line; BullMQ is not installed)

### Inbox and WhatsApp
- [x] Messenger replies with photos and files, emoji, quick replies, typing/seen signals, retry and an unread filter (tested with a mocked API; not yet with a live conversation)
- [ ] Turn on delivery and read receipts for Pages connected earlier: Connected Accounts → Manage → Refresh Token, once per Page
- [ ] Instagram messages
- [ ] Viewing and replying to comments (Facebook comments only create notifications)
- [ ] WhatsApp screens for connecting, templates and chat
- [ ] Save incoming WhatsApp messages and delivery updates (they are only logged)

### Analytics and AI
- [ ] Collect daily analytics history (nothing writes snapshots)
- [ ] Audience location, sentiment and best time to post (the endpoints return empty results)
- [ ] Enforce the AI monthly limit (it is shown but not applied)
- [ ] Show an error when AI is unavailable, instead of returning canned text

### Infrastructure
- [ ] S3 storage (uploads and deletes always return an error)
- [ ] Write audit log entries (the read endpoint exists, but nothing records events)
- [ ] Test the full flow with live Meta accounts

## 5. Suggested order

1. Security and login fixes (section 2)
2. Workspace screens and user settings
3. Admin APIs and pages, starting with users and workspaces
4. Stripe billing
5. LinkedIn and X
6. Inbox and WhatsApp expansion
7. Analytics history and the remaining items
