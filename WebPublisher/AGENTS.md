# Security for TG Publisher Web

Changes to browser authentication, browser storage and GitHub Pages deployment
must preserve these boundaries.

- Keep Telegram API hash, login codes, 2FA passwords and MTProto session keys
  within the active sign-in/session flow. Never persist plaintext secrets or put secrets in logs, URLs, telemetry, repository files or deployment artifacts.
  Exception: the shared Finder key (TGMA_FINDER_API_ID / TGMA_FINDER_API_HASH)
  comes only from build variables in Cloudflare Workers Builds and is bundled
  into the site, because people sign in with it. Never put it in repository
  files, CI settings, logs or issues: Telegram blocks API IDs published
  openly. Use it only for reading (Finder). Publishing always goes through a
  session made with the person's own key, for the same account.
  Only with explicit opt-in may a versioned encrypted envelope containing API ID, API hash and session be saved in IndexedDB. Never persist the unlocking password, derived key, login code or Telegram password.
  Clear sensitive fields after reading them.
- Offer the sign-in form only in a secure, top-level browser context. Keep the
  static initial state hidden until this check passes. Keep CSP restrictive and
  use text APIs for rendering Telegram or user-provided text.
- Keep third-party code bundled and locked. Install with the lockfile and
  dependency lifecycle scripts disabled in CI. Audit dependencies before
  publication, pin Actions to reviewed commit SHAs and keep Pages write
  permissions limited to the deployment job.
- Before publishing authentication changes, verify startup, that embedded
  pages cannot show the login form, and that a cancelled or failed sign-in does
  not retain sensitive input. Use simulated inputs for automated checks.
- Browser storage is scoped to an origin, not to the repository URL path.
  Other projects under the same GitHub Pages origin share that boundary.
  The form's top-level check is a client-side safeguard. The frame-ancestors
  directive needs an HTTP response header and does not work in a CSP meta tag.
  Keep `_headers` (copied to `dist/`) in sync with the CSP meta tag when adding
  hosts or features; it supplies frame-ancestors, X-Frame-Options and related headers.
- Sign-out must clear local state and the saved encrypted login even when
  Telegram cannot be reached. Treat AUTH_KEY_UNREGISTERED, SESSION_REVOKED and
  similar codes as a lost session: delete the saved copy and return to sign-in.
- Never publish a build made with `TGMA_SKIP_VISION=1`.
- The service worker may cache only the app's own static files. Never cache
  responses that contain Telegram data, listings, drafts or sign-in data, and
  never apply an update without the person's action: a reload ends a session
  that was not saved.

References: [defensive CI review checklist](https://github.com/mukul975/Anthropic-Cybersecurity-Skills/blob/main/skills/implementing-devsecops-security-scanning/SKILL.md),
[OWASP browser storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/HTML5_Security_Cheat_Sheet.html),
[GitHub Actions secure use](https://docs.github.com/en/actions/reference/security/secure-use).

Cloudflare static assets redirect `/index.html` to `/`. The service worker must
store and serve a non-redirected copy for navigations; a redirected response
makes every visit after the first fail. Test the worker against a server that
redirects the same way.

The Telegram library encrypts with WebAssembly when it may. Keep
`'wasm-unsafe-eval'` in `script-src` (meta tag and `_headers`): without it
Chrome falls back to JavaScript, but Safari throws an error the library does
not expect and sign-in hangs after the socket opens. Never add `'unsafe-eval'`.
