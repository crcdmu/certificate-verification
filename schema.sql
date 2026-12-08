-- ==============================================================================
-- Certificate Verification Portal - Database Schema & Security Functions
-- Campus Recruitment & Placement Cell (CR&PC), Dhanamanjuri University
-- ==============================================================================

-- 1. Certificates Table
CREATE TABLE IF NOT EXISTS public.certificates (
    id TEXT PRIMARY KEY,                 -- PBKDF2-SHA-256 derived hash (hex)
    cert_id TEXT,                        -- Optional plaintext Certificate ID for admin management & QR generation
    name TEXT NOT NULL,                  -- Candidate full name
    programme TEXT NOT NULL,             -- Training / Internship programme
    term TEXT NOT NULL DEFAULT '',       -- Academic term / batch / duration (e.g. '2026-2027')
    issued_on TEXT NOT NULL,             -- Issue date string (e.g. 'June 2026')
    status TEXT NOT NULL DEFAULT 'Valid',-- 'Valid' or 'Verified' (active, case-insensitive); any other value (e.g. 'Revoked', 'Expired') is inactive
    notes TEXT NOT NULL DEFAULT '',      -- Optional admin remarks / metadata
    qr_svg TEXT,                         -- Auto-generated verification QR SVG
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Non-destructive migration for existing deployments
ALTER TABLE public.certificates
    ADD COLUMN IF NOT EXISTS cert_id TEXT,
    ADD COLUMN IF NOT EXISTS term TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS notes TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS qr_svg TEXT,
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

-- 2. Lightweight Keep-Alive Ping Function
-- Used by /api/keep-alive to ping the database without querying sensitive tables
CREATE OR REPLACE FUNCTION public.ping()
RETURNS timestamptz
LANGUAGE sql
STABLE
AS $$ 
  SELECT now(); 
$$;

GRANT EXECUTE ON FUNCTION public.ping() TO anon, authenticated;

-- 3. Secure Atomic Certificate Lookup by Hash
-- Returns at most 1 certificate matching the exact PBKDF2 hash.
-- Prevents bulk enumeration or direct SELECT * table dumps by public anon role.
DROP FUNCTION IF EXISTS public.get_certificate_by_hash(text);
CREATE OR REPLACE FUNCTION public.get_certificate_by_hash(p_hash text)
RETURNS TABLE (
    name text,
    programme text,
    term text,
    issued_on text,
    status text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    RETURN QUERY
    SELECT c.name, c.programme, c.term, c.issued_on, c.status
    FROM public.certificates c
    WHERE c.id = p_hash
    LIMIT 1;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_certificate_by_hash(text) TO anon, authenticated;

-- 4. Rate Limiting Table & Atomic Increment RPC
CREATE TABLE IF NOT EXISTS public.rate_limits (
    ip TEXT PRIMARY KEY,
    count INT NOT NULL DEFAULT 1,
    first_request TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Non-destructive migration for existing deployments with legacy column names
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'rate_limits' AND column_name = 'request_count'
    ) AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'rate_limits' AND column_name = 'count'
    ) THEN
        ALTER TABLE public.rate_limits RENAME COLUMN request_count TO count;
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'rate_limits' AND column_name = 'last_request'
    ) AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'rate_limits' AND column_name = 'first_request'
    ) THEN
        ALTER TABLE public.rate_limits RENAME COLUMN last_request TO first_request;
    END IF;
END
$$;

ALTER TABLE public.rate_limits
    ADD COLUMN IF NOT EXISTS count INT NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS first_request TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_rate_limits_first_request
    ON public.rate_limits (first_request);

CREATE OR REPLACE FUNCTION public.increment_rate_limit(
    client_ip TEXT, 
    max_reqs INT, 
    window_seconds INT
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    rec RECORD;
    now_ts TIMESTAMPTZ := now();
    time_diff INTERVAL;
BEGIN
    -- Opportunistic cleanup: purge stale IP records older than 1 hour to prevent table bloat
    DELETE FROM public.rate_limits WHERE first_request < (now_ts - INTERVAL '1 hour');

    -- Atomic row lock to serialize concurrent queries for the same client_ip
    SELECT * INTO rec FROM public.rate_limits WHERE ip = client_ip FOR UPDATE;

    IF rec IS NULL THEN
        INSERT INTO public.rate_limits (ip, count, first_request)
        VALUES (client_ip, 0, now_ts)
        ON CONFLICT (ip) DO NOTHING;

        SELECT * INTO rec FROM public.rate_limits WHERE ip = client_ip FOR UPDATE;
    END IF;

    time_diff := now_ts - rec.first_request;
    IF time_diff > make_interval(secs => window_seconds) THEN
        UPDATE public.rate_limits
        SET count = 1, first_request = now_ts
        WHERE ip = client_ip;
        RETURN json_build_object('allowed', true, 'remaining', max_reqs - 1);
    ELSIF rec.count >= max_reqs THEN
        RETURN json_build_object('allowed', false, 'remaining', 0);
    ELSE
        UPDATE public.rate_limits
        SET count = rec.count + 1
        WHERE ip = client_ip;
        RETURN json_build_object('allowed', true, 'remaining', max_reqs - (rec.count + 1));
    END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.increment_rate_limit(text, int, int) TO anon, authenticated;

-- 5. Certificate Edit History (Admin Audit Log)
CREATE TABLE IF NOT EXISTS public.certificate_history (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    certificate_id TEXT NOT NULL,          -- PBKDF2-SHA-256 certificate hash (retained even after deletion)
    cert_id TEXT,                          -- Plaintext Certificate ID snapshot at time of event
    action TEXT NOT NULL CHECK (action IN ('created', 'updated', 'deleted')),
    changes JSONB NOT NULL DEFAULT '[]'::jsonb,
    snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_certificate_history_cert_created
    ON public.certificate_history (certificate_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_certificate_history_created
    ON public.certificate_history (created_at DESC);

-- 6. Row Level Security (RLS) Configuration
-- Lock down direct public table reading. All client lookups must go through get_certificate_by_hash().
ALTER TABLE public.certificates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.certificate_history ENABLE ROW LEVEL SECURITY;

-- Revoke direct table access from public roles
REVOKE ALL ON TABLE public.certificates FROM anon;
REVOKE ALL ON TABLE public.rate_limits FROM anon;
REVOKE ALL ON TABLE public.certificate_history FROM anon, authenticated;

-- Ensure execute permissions on security definer RPC functions
GRANT EXECUTE ON FUNCTION public.get_certificate_by_hash(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_rate_limit(text, int, int) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ping() TO anon, authenticated;
