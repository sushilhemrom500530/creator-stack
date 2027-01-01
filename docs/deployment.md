# Deployment

The API (`api/`) and web app (`ui/`) are separate services. All settings are listed in `api/.env.example`; the web app needs only `NEXT_PUBLIC_API_URL`, which is fixed at build time.

## Before the first release

1. Set four different random secrets: `JWT_SECRET`, `JWT_REFRESH_SECRET`, `COOKIE_SECRET`, `ENCRYPTION_KEY`. In production the API refuses to start with missing, short or published example secrets. To add or change `ENCRYPTION_KEY` without disconnecting accounts, put the old value in `ENCRYPTION_KEY_PREVIOUS` (the old `JWT_SECRET` if `ENCRYPTION_KEY` was empty).
2. Set `NODE_ENV=production`, `FRONTEND_URL`, `CORS_ORIGIN` (the web app's address) and `MONGODB_URI`.
3. Use one parent domain for both, such as `app.example.com` and `api.example.com`. The login cookie belongs to the API; on unrelated domains (two `*.vercel.app` addresses, for example) Safari and Firefox block it, and people are signed out when the access token expires.
4. Register the webhooks:

| Service | Address | Secret |
|---|---|---|
| Meta (Pages, Instagram) | `/api/v1/social-accounts/webhooks/facebook` | `META_WEBHOOK_VERIFY_TOKEN` |
| WhatsApp | `/api/v1/whatsapp/webhook` | `WHATSAPP_WEBHOOK_VERIFY_TOKEN` |
| Stripe | `/api/v1/billing/webhook` | `STRIPE_WEBHOOK_SECRET` |

## Containers

```bash
docker build -t creator-stack-api api
docker build -t creator-stack-ui --build-arg NEXT_PUBLIC_API_URL=https://api.example.com/api/v1 ui
docker run -d --env-file api/.env -e NODE_ENV=production -p 5000:5000 creator-stack-api
docker run -d -p 3000:3000 creator-stack-ui
```

`GET /health` on the API answers 200 when it can serve requests. Put HTTPS in front of both. Rate limits use the address the proxy reports: set `TRUST_PROXY` to the number of proxies in front of the API (default 1, `0` for none). A wrong number lets visitors fake their address. Several API instances can run together: a scheduled post is claimed in the database, so only one publishes it.

## Scheduled posts on serverless hosting

On a server that is always running, timers publish due posts every 30 seconds and collect analytics during the day. On Vercel and similar hosts the process stops between requests, so **scheduled posts are not published** unless something calls the API. Set `CRON_SECRET` and call these with the header `Authorization: Bearer <CRON_SECRET>`:

| Address | How often |
|---|---|
| `GET /api/v1/cron/publish` | every minute |
| `GET /api/v1/cron/daily` | a few times a day, for example 03:15, 09:15 and 15:15 UTC |

Vercel Cron sends this header itself when the variable is named `CRON_SECRET`, but check that your plan allows a job every minute. Any external scheduler works too. Function time limits can also cut off large video uploads, so an always-running server suits this API better.

## Security behaviour to know about

- Database indexes are created when the API starts, also in production. Some of them prevent duplicates, so check the log after the first start.
- The web app sends a content security policy with a new code on each visit, so pages are rendered per visit and must not be cached by a CDN. Static files still can be.
- If browsers upload to or play media from another host with `fetch`, set `NEXT_PUBLIC_MEDIA_URL` before building the web app.
- Changing requests are accepted only from addresses in `CORS_ORIGIN`.
- `/docs` is off in production unless `ENABLE_DOCS=true`.
- `UPLOAD_MEMORY_MB` (default 250) limits the memory used by uploads; lower it on small servers.
- Run the API with HTTPS and give its database user access only to this database.

## CI

`.github/workflows/ci.yml` runs type checks, unit tests, end-to-end tests against a temporary MongoDB, and the browser tests. It also refuses committed `.env` files, hidden code in config files and packages with serious known problems. It needs no secrets and contacts no social platform.
