-- Server-side session revocation (R-9.9).
--
-- Session tokens carry the user's session_version at issue time; bumping the
-- column (password change, logout) invalidates every outstanding cookie.
-- Existing sessions issued before this migration have no claim and are
-- treated as version 0, so they stay valid until the next bump.

ALTER TABLE "users" ADD COLUMN "session_version" integer DEFAULT 0 NOT NULL;
