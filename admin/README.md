# Admin dashboard setup

Try it first, no setup: open `/admin/?demo`.

1. Create a free project at supabase.com (Region: closest to you).
2. SQL Editor: paste and run `supabase/schema.sql`.
3. Authentication > Users > Add user: your email and a strong password (12+ characters). Confirm the email there.
4. SQL Editor: run `supabase/make-admin.sql` with your email filled in. It must return one row.
5. Authentication > Sign In / Providers: turn off new user sign-ups.
6. Authentication > URL Configuration: set Site URL to `https://frontlinedigital.co.za/admin/` (needed for "Forgot password?").
7. Project Settings > API Keys: copy the project URL and the **publishable** key into `supabase-config.js`.
   Never put the secret / service_role key in this repo. The repo is public.
8. Commit and push. Open `https://frontlinedigital.co.za/admin/`.
9. Send a test enquiry from your own form and check it shows under Queries.

## Good to know

- The quote form still emails you. The visitor sees "received" if either the email or the database works.
- Supabase pauses free projects after about a week without activity. Emails keep coming, but queries sent while it's paused won't reach the dashboard. Un-pause it from the Supabase site.
- Payments are entered by you (EFT, PayPal, Wise). Nothing here connects to your bank.
- Run `schema.sql` once only, on a new project.
