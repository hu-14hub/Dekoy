# DEKOY account activation

Use the Thropic / Dekoy project, reference phievivvidgkvtygbuly. Keep the free plan. No custom domain is necessary for the Google sign-in test. Do not enter a Google secret, SMTP key, password, link or code in chat, source files or the desktop app configuration.

## 1. Enable Google first

1. Open [Google Auth Platform](https://console.cloud.google.com/auth/overview). Select or create a dedicated project without activating billing. Set app name DEKOY, support and contact email you control, External audience and Testing. Add your own account under [Audience](https://console.cloud.google.com/auth/audience) for the pilot if prompted.
2. In [Data access](https://console.cloud.google.com/auth/scopes), request only openid, userinfo.email and userinfo.profile. No Gmail or Drive access.
3. Under [Clients](https://console.cloud.google.com/auth/clients/create) choose **Web application**. Supabase hosts the OAuth callback. Use the authorized JavaScript origin http://127.0.0.1:4180 if requested. The single **Authorized redirect URI** is

   `https://phievivvidgkvtygbuly.supabase.co/auth/v1/callback`

4. In [Supabase Authentication → Sign In / Providers → Google](https://supabase.com/dashboard/project/phievivvidgkvtygbuly/auth/providers), enable Google and copy the client ID and client secret directly from Google. Leave security checks enabled. Save. See [Supabase Google setup](https://supabase.com/docs/guides/auth/social-login/auth-google).
5. [Supabase URL Configuration](https://supabase.com/dashboard/project/phievivvidgkvtygbuly/auth/url-configuration) already has the exact app return URL `http://127.0.0.1:4180/account-confirmed`. Keep it. Avoid wildcards. Do not substitute this URL for the Google redirect URI above.
6. Run the accounts preview on each Windows PC. Use the checklist in TEST-ACCOUNTS.txt. No installer or separate local server setup required. Sign into your own test account on both machines. Never give someone else your password. Keep the Account panel open while following the browser prompt. Confirm the returned email inside the preview.
7. Before general availability, review Google branding, app audience, privacy disclosures, support and any verification Google requests. Testing mode does not establish public access.

## 2. Enable public email signup and password recovery

The [built-in Supabase sender](https://supabase.com/docs/guides/auth/auth-smtp) is team-only. This is separate from Google. Keep email confirmation and secure email changes enabled.

1. For a no-cost pilot, use a [Brevo Free](https://help.brevo.com/hc/en-us/articles/208580669-FAQs-What-are-the-limits-of-the-Free-plan) account you control. Verify a dedicated sender and confirm Brevo enables transactional sending. Decline paid upgrades. Free mailboxes can be rewritten or rejected. [Brevo describes this as temporary](https://help.brevo.com/hc/en-us/articles/14925263522578-Comply-with-Gmail-Yahoo-and-Microsoft-s-requirements-for-email-senders). If a verified domain is required, stop and keep Google-only testing. Do not promise reliable public mail until delivery works.
2. Get the SMTP login and create an [SMTP key](https://help.brevo.com/hc/en-us/articles/7924908994450-Send-transactional-emails-using-Brevo-SMTP) inside Brevo.
3. In [Supabase Authentication → Emails](https://supabase.com/dashboard/project/phievivvidgkvtygbuly/auth/templates), open SMTP Settings and enable custom SMTP. Enter sender name DEKOY, verified sender address, host smtp-relay.brevo.com, port 587, Brevo SMTP login and the SMTP key as the password. Do not use your mailbox password. Save. Leave the link templates and the confirmation checks enabled. Disable mail click tracking so verification links stay intact.
4. Check the sending limits on both services. Use an address outside the Supabase team for a real registration test. Follow the confirmation link on the same PC. Log in, sign out, choose Forgot password, follow the reset link on that PC, set a new password and sign in again.
5. Test Change email using two inboxes you own. Confirm both messages. Sign back in with the new address. This changes the DEKOY address only.
6. To test deletion use only a disposable account you deliberately created for deletion. Export first, sign in again, select Delete account, type DELETE and confirm within five minutes. Expect the guest library and a rejected old login. Deleting DEKOY does not delete Google. Do not test on a personal account.

## Verification boundary

The sync fix is on main at 4cf67a3. Account access changes are on the local feature branch. The hosted delete-self function is active with JWT verification. An unauthenticated request was rejected. The cloud database passed rolled-back tests of all 49 new settings, fractional progress, stale writes and cross-account isolation. Local browser tests simulate Google and Supabase responses. Real sign-in, mail delivery, deletion of an actual disposable account and two physical PCs require owner testing.
