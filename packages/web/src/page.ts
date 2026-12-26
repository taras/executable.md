/**
 * Fixed security headers for loopback browser pages served by `@executablemd/web`.
 *
 * The headers are fixed and restrictive, and no caller setting relaxes them.
 * `default-src 'none'` denies every resource class that is not named, so media,
 * frames, objects, workers, fonts, and manifests are all forbidden without
 * being listed. `script-src 'self'` and `style-src 'self'` admit only
 * same-origin assets declared on the page server — no inline scripts, no inline
 * styles, no `unsafe-eval`, and no external, `blob:`, or `data:` URLs.
 */

export const CONTENT_SECURITY_POLICY: string = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

export const SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy": CONTENT_SECURITY_POLICY,
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "no-store",
};
