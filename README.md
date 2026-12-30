# WedPlan Server

WedPlan is a wedding planning platform where customers discover wedding
services (venues, photography, catering, decoration, makeup, fashion) and
book them, vendors list and manage their services, and admins approve
services, manage users and review transactions.

This repository is the **server** (API) only. The client (Next.js) lives in
a separate repository.

## Features

- **Authentication** — Better Auth with email + password and optional
  Google sign-in. Public registration can never create an admin.
- **JWT API tokens** — exchange a Better Auth session for a 7-day JWT
  (`POST /api/auth/token`); protected routes verify it and load the user.
- **Roles** — customer, vendor, admin, enforced server-side on every
  protected route (403 on wrong role, 403 for blocked users).
- **Services** — vendors create services (status starts `pending`); only
  approved + active services are public. Free vendors are limited to
  **3 active services** server-side; Premium is unlimited.
- **Bookings** — customers book approved services; one active booking per
  service + date (409 on duplicate); vendors accept/reject pending
  bookings once; customers cancel their own pending bookings.
- **Dashboards** — vendor, customer and admin stats endpoints.
- **Payments** — Stripe Checkout for the Premium plan ($49/year). Premium
  is activated **only** by the verified Stripe webhook, never from the
  success-page redirect and never by hand.
- **Admin** — user search/block/unblock, service approve/reject/delete,
  transaction list (read-only; no route changes a transaction status).

## Tech Stack

- Node.js, TypeScript (strict mode), Express 5
- MongoDB (native driver, no ODM)
- Better Auth (email + password, Google OAuth)
- JSON Web Tokens (`jsonwebtoken`)
- Stripe (Checkout + webhooks)
- dotenv, cors

## Getting Started (local)

```bash
npm install
cp .env.example .env   # fill in your own values (see below)
npm run seed           # create the admin account (runs via tsx, no build needed)
npm run dev            # start with watch mode via tsx (http://localhost:5000)
```

Build and production start:

```bash
npm run build          # compiles TypeScript to dist/
npm start              # runs the built output: node dist/src/index.js
```

Seed and promote also work from the built output after `npm run build`:
`node dist/scripts/seed.js` and `node dist/scripts/promote.js <email>`.
To make any existing user an admin without building: `npm run promote -- <email>`.

> The server starts even without MongoDB or Stripe configured:
> `GET /api/health` reports `"status": "degraded"` and `"db":
> "disconnected"` instead of crashing. Database routes return 503 until
> MongoDB is connected; payment routes return 503 until Stripe is
> configured.

## Environment Variables

| Variable | Description |
| --- | --- |
| `PORT` | Port the API listens on (default `5000`) |
| `MONGODB_URI` | MongoDB connection string |
| `MONGODB_DB` | Database name (default `wedplan`) |
| `MONGODB_DNS_SERVERS` | Optional comma-separated DNS servers for SRV lookup issues (e.g. `8.8.8.8,1.1.1.1`) |
| `CLIENT_URL` | Client origin, used for CORS and Stripe redirects |
| `SERVER_URL` | Public URL of this server (Better Auth baseURL) |
| `BETTER_AUTH_SECRET` | Better Auth secret |
| `JWT_SECRET` | Secret for the 7-day API JWTs |
| `GOOGLE_CLIENT_ID` | Google OAuth client id (optional) |
| `GOOGLE_CLIENT_SECRET` | Google OAuth client secret (optional) |
| `STRIPE_SECRET_KEY` | Stripe secret key (optional; payments need it) |
| `STRIPE_WEBHOOK_SECRET` | Stripe webhook signing secret (optional) |
| `STRIPE_PREMIUM_PRICE_USD` | Premium price in USD (default `49`) |
| `ADMIN_EMAIL` | Admin email created by `npm run seed` |
| `ADMIN_PASSWORD` | Admin password created by `npm run seed` |

No real secrets are committed anywhere in this repo. `.env` is git-ignored.

## API Endpoints

Base URL: `http://localhost:5000`

### Public

| Method | Endpoint | Description |
| --- | --- | --- |
| GET | `/api/health` | Server + DB status (`ok` / `degraded`) |
| GET | `/api/services` | Approved + active services. Query: `search`, `category`, `location`, `minPrice`, `maxPrice`, `sort=price_asc\|price_desc`, `limit` |
| GET | `/api/services/:id` | One service (public when approved + active) |

### Auth (Better Auth + JWT)

| Method | Endpoint | Description |
| --- | --- | --- |
| POST | `/api/auth/sign-up/email` | Sign up (role `customer` or `vendor`; `admin` is downgraded) |
| POST | `/api/auth/sign-in/email` | Sign in |
| POST | `/api/auth/sign-out` | Sign out |
| GET | `/api/auth/session` | Current session |
| GET | `/api/auth/sign-in/social` | Google sign-in (when configured) |
| POST | `/api/auth/token` | Exchange a Better Auth session for a 7-day JWT |

Protected routes use `Authorization: Bearer <JWT>`.

### Services (vendor)

| Method | Endpoint | Description |
| --- | --- | --- |
| POST | `/api/services` | Create a service (starts `pending`) |
| GET | `/api/vendor/services` | Own services, any status |
| PUT | `/api/services/:id` | Edit own service |
| DELETE | `/api/services/:id` | Delete own service |
| PATCH | `/api/services/:id/availability` | Toggle `isActive` on own service |

### Bookings

| Method | Endpoint | Description |
| --- | --- | --- |
| POST | `/api/bookings` | Customer books a service (status `pending`) |
| GET | `/api/bookings/my` | Customer's own bookings |
| GET | `/api/vendor/bookings` | Vendor's own bookings |
| PATCH | `/api/bookings/:id/accept` | Vendor accepts a pending booking |
| PATCH | `/api/bookings/:id/reject` | Vendor rejects a pending booking |
| PATCH | `/api/bookings/:id/cancel` | Customer cancels own pending booking |

### Profile & Stats

| Method | Endpoint | Description |
| --- | --- | --- |
| GET | `/api/profile` | Own profile |
| PUT | `/api/profile` | Update `name`, `image`, `businessName` only |
| GET | `/api/vendor/stats` | Vendor dashboard numbers |
| GET | `/api/customer/stats` | Customer dashboard numbers |

### Payments

| Method | Endpoint | Description |
| --- | --- | --- |
| POST | `/api/payments/create-checkout-session` | Vendor creates a Stripe Checkout session (Premium, $49/year) |
| POST | `/api/webhooks/stripe` | Stripe webhook (signature-verified; activates Premium) |

### Admin

| Method | Endpoint | Description |
| --- | --- | --- |
| GET | `/api/admin/stats` | Totals: users, vendors, customers, services, pending services, transactions |
| GET | `/api/admin/users` | Search users (`search`, `role`) |
| PATCH | `/api/admin/users/:id/block` | Block a user |
| PATCH | `/api/admin/users/:id/unblock` | Unblock a user |
| GET | `/api/admin/services` | Search/filter services |
| PATCH | `/api/admin/services/:id/approve` | Approve a service |
| PATCH | `/api/admin/services/:id/reject` | Reject a service |
| DELETE | `/api/admin/services/:id` | Delete a service |
| GET | `/api/admin/transactions` | Transactions, newest first (read-only) |

## Deployment

Deploy this Express API to a Node.js host such as Render or Railway (the
Next.js client is deployed separately to Vercel). Configure the environment
variables above on the hosting provider; do not upload a local `.env` file.
Use `npm install` during install, `npm run build` as the build command, and
`npm start` as the start command. Set `CLIENT_URL` to the deployed Vercel
origin and `SERVER_URL` to the public API origin. Configure the Stripe webhook
to call `https://YOUR_API_HOST/api/webhooks/stripe` and copy its signing secret
into `STRIPE_WEBHOOK_SECRET`. If Google sign-in is enabled, add
`SERVER_URL/api/auth/callback/google` to the Google OAuth authorized redirect
URIs. Run `npm run seed` once after MongoDB is configured to create the admin.

## Admin Demo Login

After `npm run seed`:

- **Email:** `admin@wedplan.com`
- **Password:** `Admin123`

To make any existing user an admin: `npm run promote -- <email>`.

## Links

- Live site: TODO
- Client repository: TODO
- Server repository: TODO
