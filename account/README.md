# DEKOY Desktop accounts

[Thropic / Dekoy](https://supabase.com/dashboard/project/phievivvidgkvtygbuly) is a Supabase Free project in Mumbai. The desktop service uses the project reference and a publishable key. Never supply a service key, account password, access token or database password in configuration. Leave email verification on.

## Watch history resets

For an existing deployment, apply [history-generation.sql](history-generation.sql) once in the project SQL editor before rolling out to mixed client versions. Fresh installations include the same check in schema.sql. The RPC rejects writes that drop or decrease a stored historyGeneration, including writes by older clients that discard unknown fields. Update those clients before syncing again.

## Try an account

1. Open Settings → Account in the accounts build. If you want to keep a guest library, use Settings → Library backup → Export library first. That JSON contains private viewing data and pictures. Store it privately.
2. With Google enabled, choose Continue with Google, sign in through the system browser and confirm the displayed email in DEKOY. For email and password, use a Thropic team email until custom SMTP is active. Keep the app open, follow the email link on the same PC and return to sign in.
3. Import a guest backup from Library backup only if it belongs to this account. Import fills gaps and keeps existing values. Check for Synced, then reopen. Test with a second Windows device signed into the same account. Change a goal on the second device and check the first after reconnecting or choosing Sync now.
4. Sign out on a shared PC. This restores the separate guest view and removes the active browser cache and session file. It does not erase local SQLite backup records or revoke sessions on other devices. Use separate Windows users on shared machines.

Only http://127.0.0.1:4180/account-confirmed was added to the project's redirect allowlist. No wildcard. The built-in Supabase mail service restricts recipients to project team addresses and rate limits email. For wider registration configure a verified [custom SMTP sender](https://supabase.com/docs/guides/auth/auth-smtp) in the dashboard first. No paid plan or external sender has been configured. Do not invite ordinary users into the dashboard. Review email retries, recovery, account deletion, privacy terms and free quotas before opening enrollment.

## Authentication and account controls

The desktop service opens the fixed Supabase authorization URL in the Windows default browser. No Google client secret ships. OAuth and email recovery use a fresh PKCE verifier in Node memory, the exact loopback callback above and a ten-minute deadline. Keep the app and Account panel open. A recovery grant can set a password only. Reset completion signs out the temporary session. Changing a DEKOY password or email leaves Google credentials intact.

Confirm email changes in both inboxes, then sign in again. For deletion, sign in again, export first and type DELETE. The delete-self Edge Function requires a verified user token and a password or OAuth login within five minutes. The server derives the target from the verified user. The profile foreign key cascades. Successful deletion removes the active session, user cache and SQLite profile rows on this PC. Guest data, exports, copies on other devices, Google accounts and provider backups are separate. The Edge Function uses server-managed credentials. Never include its environment in a desktop package.

## What travels

A signed-in account syncs its display name, avatar and banner, goal and activity, list and recent IDs, catalog references, episode history and fractional positions, release markers, autoplay, playback source and provider preferences. Home, library, playback, video, audio, subtitle appearance, AutoSync, subtitle provider switches, appearance, reminders, storage and network settings also travel. The cache policy travels while cached content, reminder receipts, media, provider credentials, device identifiers and sessions stay local. The shortcut reference has no editable controls.

Settings use an optional field in the existing v2 snapshot. Only recognized choices and switches are accepted. Older snapshots that omit a setting leave the local choice intact. Manual import fills missing settings and keeps current choices. Install the updated client on both devices. Older builds can omit settings on upload. A device that still has the settings can restore them, but a value erased everywhere before this fix cannot be reconstructed. The original guest library is never uploaded automatically. The web demo has no account backend.

The WebView2 cache mirrors portable fields to %LOCALAPPDATA%\Dekoy\Profiles\library.sqlite. SQLite holds a current and previous snapshot per owner in plain form. Losing the guest browser binding can disconnect its backup. Session tokens live in Node and in a Windows DPAPI file under Dekoy\Sessions. On sign-out, server logout is best effort if offline. A rejected refresh requires sign-in again.

Sync runs on sign-in, reconnect, recent changes, return to foreground and a two-minute poll while the app is running. It checks revisions before reading the full snapshot. Uploads are coalesced during playback. Incoming changes can reload the view and wait while playback or profile editing is active. Offline edits stay local. SQLite keeps a per-account merge baseline containing a library digest and portable preferences. Independent preferences merge automatically. The library is handled as a unit. If both devices change the library or the same option differently, export a backup and choose which side wins for the conflict. Other settings survive either choice. Data is bounded to 8 MiB in the app and 10 MiB for the database JSON representation. Large pictures can hit WebView2 limits or exhaust free bandwidth sooner. Monitor usage.

## Maintenance

The one-time schema.sql migration is already applied. The private schema must stay outside exposed schemas. The HTTPS client verifies the caller using the Auth user endpoint. Row-level security restricts reads to the owner. The revision-checked write function derives its owner from auth.uid(). Use no admin credentials in the desktop build.

On Windows with Node 24+, Edge and playwright-core available, run node --test tests/profile-store.cjs, node tests/account-browser.cjs, node tests/profile-browser.cjs and node tests/settings-studio.cjs. These use disposable data and simulated Auth. A real signup, email delivery, sign-in and two physical devices remain separate acceptance checks.
