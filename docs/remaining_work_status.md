# CreatorStack: Current Status & Remaining Work

> **Last reviewed:** 2027-01-01, after the freeze and dead-link fixes.
> **How it was checked:** API unit and end-to-end tests against a real temporary MongoDB, and browser tests of the web app against the real API. **Every outside service was simulated**: nothing has been tested against live Meta, WhatsApp, LinkedIn, X, YouTube, TikTok, Pinterest, Stripe, Google, AI or S3 accounts.
> **Note:** where this file disagrees with `master_product_plan.md` or `production_workflow_schedule.md`, use this file.

**Legend:** ✅ Done and tested · 🔌 Built and tested with a simulated service; needs a check with a real account · ❌ Not done

## 1. Summary

| Area | Status |
|---|:---:|
| Register, OTP, login, password reset, sessions | ✅ |
| Google and Facebook login | 🔌 |
| Permissions and route protection | ✅ |
| Facebook, Instagram, Threads | 🔌 New parts only: carousels, multi-media posts, comments |
| LinkedIn, X, YouTube, TikTok, Pinterest | 🔌 |
| Composer, drafts, publishing, retry, scheduling | ✅ |
| Calendar with drag-and-drop | ✅ |
| Post approval workflow | ✅ |
| Dashboard and live account metrics | ✅ |
| Analytics history, best times, audience, sentiment | 🔌 |
| Media library | ✅ Cloudinary · 🔌 S3 |
| Inbox: Messenger, Instagram, WhatsApp, comments | 🔌 |
| Notifications | ✅ |
| AI assistant and limits | 🔌 |
| Workspaces, members, invites, profile and settings | ✅ |
| Admin panel | ✅ |
| Billing and subscriptions | 🔌 |
| CI and deployment setup | 🔌 Written; not yet run on GitHub or built with Docker |

## 2. What is left: needs your accounts

- [ ] **Urgent:** replace every secret in `api/.env`. The login secrets are published in this repository's history, and commits `300fd1c` to `4463b2c` (20 Aug to 4 Sep 2026) contained a backdoor in `api/eslint.config.ts` that could run any code on a developer's computer
- [ ] Publish, reply and read metrics once with real Facebook, Instagram and Threads accounts
- [ ] Turn on delivery and read receipts for Pages connected earlier: Connected Accounts → Manage → Refresh Token, once per Page
- [ ] Add the comment and Instagram message permissions to the Meta app, set `META_INBOX_PERMISSIONS=true`, and reconnect the accounts
- [ ] WhatsApp: connect a number with a permanent system-user token from the same Meta app, and set the webhook
- [ ] Create developer apps for LinkedIn, X, YouTube (Google), TikTok and Pinterest, then connect and publish once on each. TikTok posts stay private until TikTok audits the app; Pinterest trial access cannot publish public Pins
- [ ] Stripe: add the webhook and `STRIPE_WEBHOOK_SECRET`, then run one test-mode purchase, plan change and cancellation
- [ ] AI: set `GEMINI_API_KEY` or `OPENAI_API_KEY` and try each tool. Without one, the app says AI is unavailable
- [ ] Google and Facebook login: add the callback addresses to both apps (see `api/.env.example`)
- [ ] S3, if you want it instead of Cloudinary: set `MEDIA_STORAGE=s3` and upload once
- [ ] Have the new Terms of Service page (`/terms`) checked by a lawyer, and make sure `support@creatorstack.io` receives email: the demo, API access and contact links write to it
- [ ] Hosting: read [deployment.md](deployment.md). Scheduled posts need an always-running server or an outside scheduler

## 3. Known limits

- Analytics for LinkedIn, X, YouTube, TikTok and Pinterest are shown as not supported.
- Daily history starts the day after an account is connected; past days cannot be filled in.
- Audience location covers Instagram and Threads. Facebook is left out because Meta may have retired that metric.
- WhatsApp files are kept by Meta for about 7 days and are not copied to the media library.
- Each person has one subscription, which covers the workspaces they own.

- Newsletter addresses are stored in the `newslettersubscribers` collection. Nothing sends newsletters yet, and there is no screen that lists the addresses.
- `npm run lint` reports many old style problems in `api` and `ui`. CI does not run it.

## 4. Completed items

### Security and login
- [x] Security review of API and web app (2027-01-01): attack tests in `api/test/hardening.e2e-spec.ts` and `ui/tests/security.spec.ts`
- [x] Password reset requires the verified OTP; the OTP stays on the server
- [x] Deleted and deactivated users cannot log in
- [x] Only admins can change roles, status and other people's accounts
- [x] Logout ends the session on the server and clears the browser
- [x] Refresh endpoint; revoked sessions stop working at once
- [x] Workspace roles are enforced on content, inbox, uploads, accounts, AI and WhatsApp
- [x] WhatsApp webhooks require a valid signature
- [x] Route guard on `/user/*` and `/admin/*`; the header shows the real user
- [x] New passwords need at least 8 characters everywhere
- [x] "Keep me signed in" works: without it, the sign-in ends with the browser

### Product
- [x] Workspace switcher, create/edit, members, roles, and invites for people without an account
- [x] Profile, password and active sessions screens
- [x] All admin pages use the API
- [x] Stripe plans, checkout, webhook and plan limits, connected to pricing and admin pages
- [x] LinkedIn, X, YouTube, TikTok and Pinterest connection and publishing
- [x] Instagram carousels and Threads multi-media posts
- [x] Post approval with an approver role, requested changes and protection against approving a changed post
- [x] Drag-and-drop rescheduling, plus an exact date and time in the post preview
- [x] Instagram messages, comments, and WhatsApp connection, templates and chat with delivery status
- [x] Daily analytics history, best posting times, audience location and message sentiment
- [x] AI monthly limit enforced; an error is shown when AI is unavailable
- [x] Google and Facebook login

- [x] Requests have time limits, so a stuck server shows an error with a retry instead of loading forever
- [x] Every button and link on the public pages leads somewhere; the newsletter forms save the address

### Infrastructure
- [x] Job queue decision: due posts are claimed in MongoDB, which is safe with several servers. The unused `QueueService` was removed
- [x] S3 storage
- [x] Audit log entries for login, users, workspaces, members, connected accounts, billing, settings and support
- [x] CI pipeline, Dockerfiles and deployment guide
