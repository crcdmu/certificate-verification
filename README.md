# Certificate Verification Portal – CR&PC, Dhanamanjuri University

Unofficial certificate verification portal for the **Campus Recruitment & Placement Cell (CR&PC)** of Dhanamanjuri University, Imphal, Manipur.  
Employers, recruiters, and students can instantly verify the authenticity of certificates issued by CR&PC.

> **Live URL:** [https://verification-dmu.vercel.app](https://verification-dmu.vercel.app)

---

## Table of Contents

- [Features](#features)
- [Architecture](#architecture)
- [How It Works](#how-it-works)
- [Tech Stack](#tech-stack)
- [Project Structure](#project-structure)
- [Database Schema & RPC](#database-schema--rpc)
- [Environment Variables](#environment-variables)
- [Security](#security)
- [Contributing](#contributing)
- [License](#license)

---

## Features

- **Instant verification** – Enter a Certificate ID (`CRC-YYYYMMDD-XXX[XX]`) or scan a QR code via camera or image upload to verify records in real-time.
- **Compact & legacy QR compatibility** – Supports compact Version 2 QR links (`/[code]`), direct `?id=CRC-...` links, raw Certificate IDs, and allowlisted `q.me-qr.com` dynamic QR redirects.
- **Zero-dependency QR Studio (`/qr`)** – Generates low-density SVG and PNG QR codes directly in the app without third-party redirects or expiry.
- **Protected Admin Console (`/admin`)** – Password-gated administration dashboard with 30-minute HMAC-signed HTTP-only sessions, certificate CRUD with mandatory `"confirm"` safeguards, QR generation, and persistent edit history (`certificate_history`).
- **Hashed-key lookup architecture** – Primary keys use 100,000-iteration PBKDF2-SHA-256 hashes; Row Level Security blocks public table reads so anonymous lookups go strictly through `get_certificate_by_hash()`.
- **Rate-limited & abuse-protected** – Atomic PostgreSQL IP rate limiting (10 requests per 60-second window per IP) on verification and admin login, plus origin/CORS validation.
- **Automated Keep-Alive** – Scheduled Vercel Cron job pings the database daily via `/api/keep-alive` with timing-safe bearer token verification.
- **Security headers & theme support** – Security headers (`Content-Security-Policy`, `Strict-Transport-Security`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`) configured in `next.config.ts`, with persistent light/dark theme support and print-ready verification statements.

---

## Architecture

```text
[ Browser / QR Code Scanner ]
              │
              ▼
   [ Next.js App Router (Vercel) ]
  ├── /                (VerificationPortal + QrScannerModal)
  ├── /[code]          (Compact QR code -> /?id=CRC-... redirect)
  ├── /qr              (Standalone QR Generator)
  ├── /admin           (Admin Console: CRUD, QR Studio, Edit History)
  └── /privacy, /terms (Legal pages)
              │
      ┌───────┼──────────────────────────────┐
      │ (POST /api/verify)     (Admin APIs)  │ (GET /api/keep-alive via Cron)
      ▼                        ▼             ▼
[ /api/verify ]        [ /api/admin/* ]  [ /api/keep-alive ]
  ├── CORS & Validation  ├── HMAC Cookie   ├── Timing-safe CRON_SECRET
  ├── IP Rate Limit RPC  ├── Service Role  └── ping() RPC
  ├── PBKDF2 Hashing     └── History Log
  └── Hash Lookup RPC
      │                        │             │
      └────────────────────────┴─────────────┘
                               ▼
                   [ Supabase PostgreSQL ]
                     ├── certificates
                     ├── rate_limits + increment_rate_limit()
                     ├── certificate_history
                     └── get_certificate_by_hash(), ping()
```

---

## How It Works

1. **User Input / QR Scan:** A user enters a Certificate ID (`CRC-YYYYMMDD-XXX` to `CRC-YYYYMMDD-XXXXX`), scans a printed QR code (compact `/[code]`, `?id=CRC-...`, raw ID, or `q.me-qr.com` link), or opens a verification link directly.
2. **API Verification (`POST /api/verify`):**
   - Validates request origin against `ALLOWED_ORIGINS`.
   - Enforces IP rate limiting (10 requests / 60s) via `increment_rate_limit`.
   - Validates Certificate ID format (`/CRC-\d{8}-[A-Z0-9]{3,5}/`) or resolves allowlisted `q.me-qr.com` redirects (up to 3 hops, 64 KB body cap).
   - Computes an asynchronous 100,000-iteration **PBKDF2-SHA-256** hash with `SECRET_SALT`.
   - Calls `get_certificate_by_hash(p_hash)` on Supabase and returns the matched record plus a verification QR SVG.
3. **Display & Print:** The frontend renders verified details (`Active` for `Valid`/`Verified`, `Inactive` warning for other statuses) with print-ready letterhead formatting and verification QR code.
4. **Database Keep-Alive:** Vercel Cron triggers `GET /api/keep-alive` daily (`0 0 * * *`) using `CRON_SECRET`.

---

## Tech Stack

| Layer               | Technology                                  | Details                                                     |
|---------------------|---------------------------------------------|-------------------------------------------------------------|
| **Framework**       | [Next.js 16](https://nextjs.org) + React 19 | App Router, TypeScript, Turbopack, Route Handlers           |
| **Hosting & Cron**  | [Vercel](https://vercel.com)                | Serverless functions, Edge network, Cron jobs (`vercel.json`) |
| **Database & RLS**  | [Supabase](https://supabase.com)            | PostgreSQL, RLS, `SECURITY DEFINER` RPCs                    |
| **Dependencies**    | `@supabase/supabase-js`, `jsqr`             | Supabase client and QR image decoding                       |

---

## Project Structure

```text
.
├── app/
│   ├── [code]/page.tsx              # Compact base36 QR path -> /?id= redirect
│   ├── admin/page.tsx               # Admin Console page (dynamic, noindex)
│   ├── api/
│   │   ├── admin/
│   │   │   ├── certificates/route.ts# Admin CRUD & edit history API
│   │   │   ├── login/route.ts       # Password verification & HMAC cookie issue
│   │   │   ├── logout/route.ts      # Session cookie clearing
│   │   │   └── session/route.ts     # Session validity check
│   │   ├── keep-alive/route.ts      # Authenticated cron ping endpoint
│   │   └── verify/route.ts          # Public certificate verification endpoint
│   ├── privacy/page.tsx             # Privacy Policy page
│   ├── qr/page.tsx                  # Standalone QR Generator page
│   ├── terms/page.tsx               # Terms of Use page
│   ├── globals.css                  # Global, dark-mode, admin, and print styles
│   ├── layout.tsx                   # Root layout, metadata, theme hydration
│   └── page.tsx                     # Main verification portal
├── components/                      # Client & shared UI components
├── lib/
│   ├── qr/                          # Zero-dependency QR encoder, SVG, PNG export
│   ├── state-machines/              # Pure state machines for UI & rate limiting
│   ├── admin-auth.ts                # Password & HMAC session token helpers
│   ├── admin-certificates.ts        # Admin CRUD, schema fallbacks, audit logging
│   ├── server-verification.ts       # PBKDF2 hashing, CORS, /api/verify handler
│   ├── supabase.ts                  # Anon & service-role Supabase clients
│   └── verification.ts              # Validation, compact codes, QR URL resolution
├── public/                          # Static assets, icons, sitemap.xml
├── test/                            # Node test runner suites (node --test)
├── next.config.ts                   # Security headers & Turbopack config
├── schema.sql                       # PostgreSQL tables, indexes, RPCs, and RLS
└── vercel.json                      # Vercel Cron schedule
```

---

## Database Schema & RPC

Run `schema.sql` in the Supabase SQL Editor to create and migrate all objects:

- **`public.certificates`**: `id` (`TEXT` PK, PBKDF2-SHA-256 hex), `cert_id`, `name`, `programme`, `term`, `issued_on`, `status`, `notes`, `qr_svg`, `updated_at`.
- **`public.rate_limits`**: `ip` (`TEXT` PK), `count`, `first_request` (indexed, purged opportunistically after 1 hour).
- **`public.certificate_history`**: Immutable admin audit log (`created`, `updated`, `deleted`) with `changes` diffs and `snapshot` JSONB.
- **RPCs (`SECURITY DEFINER`)**: `get_certificate_by_hash(p_hash)`, `increment_rate_limit(client_ip, max_reqs, window_seconds)`, and `ping()`.

---

## Environment Variables

Configure the following variables in `.env.local` or Vercel project settings (see `.env.example`):

| Variable Name               | Required | Description                                                                 |
|-----------------------------|----------|-----------------------------------------------------------------------------|
| `SUPABASE_URL`              | Yes      | Supabase project URL (`https://xyz.supabase.co`)                            |
| `SUPABASE_ANON_KEY`         | Yes      | Supabase anon / public API key                                              |
| `SUPABASE_SERVICE_ROLE_KEY` | For `/admin` | Server-only service role key for admin reads/writes (never expose to client) |
| `ADMIN_PASSWORD`            | For `/admin` | Server-only password required to unlock `/admin` (no default fallback)      |
| `ADMIN_SESSION_SECRET`      | No       | Optional dedicated HMAC secret for admin session cookies (defaults to `SECRET_SALT`) |
| `SECRET_SALT`               | Yes      | Secret salt for PBKDF2 hashing (minimum 32 characters)                      |
| `ALLOWED_ORIGINS`           | No       | Comma-separated list of allowed CORS origins                                |
| `CRON_SECRET`               | Yes      | Shared secret token for authenticating Vercel Cron `/api/keep-alive` pings  |
| `PORT`                      | No       | Local server port (defaults to `3000`)                                      |

---

## Security

- **Security Headers (`next.config.ts`):** `Content-Security-Policy`, `Strict-Transport-Security`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and `Permissions-Policy`.
- **Hashed-Key Storage & RLS:** Primary keys are 100,000-iteration PBKDF2-SHA-256 hashes; direct table reads are revoked from `anon` and lookups run through `get_certificate_by_hash()`.
- **Fail-Closed Admin Auth:** `/api/admin/login` rejects requests when `ADMIN_PASSWORD` or session secret is unconfigured, enforces IP rate limiting, and issues `HttpOnly`, `SameSite=Lax`, 30-minute HMAC-SHA-256 session cookies.
- **Safe QR SVG Rendering:** Stored SVGs are validated against a strict static-geometry allowlist before rendering.
- **Timing-Safe Comparisons:** `crypto.timingSafeEqual` is used for cron bearer tokens, admin passwords (via SHA-256 digests), and session signatures.

---

## Contributing

This portal is maintained by the Interns of Campus Recruitment & Placement Cell, Dhanamanjuri University.  
To contribute or report issues, please contact: [crcdmu.manipur@gmail.com](mailto:crcdmu.manipur@gmail.com)

---

## License

This project is proprietary and built specifically for the **Campus Recruitment & Placement Cell, Dhanamanjuri University**.
