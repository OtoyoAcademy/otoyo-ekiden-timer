# Supabase update for v1.1.0

The Ekiden app and OFES continue to share the existing Supabase project `school-events`.

## Do not change

- Authentication → Site URL
- OFES Redirect URLs
- existing `ofes_*` tables
- existing `ekiden_*` tables/data
- existing administrator UID
- existing RLS policies

## Required once for v1.1.0

Open Supabase → SQL Editor and run:

`supabase-patch-v1.1.0.sql`

This only creates/replaces the RPC:

`public.ekiden_update_team_setup(...)`

The RPC lets a logged-in team update only its own team name/run order and submit/withdraw it. Headquarters approval continues to use the existing admin permissions.

## Auth session separation

The web app now creates the Supabase client with:

`storageKey: "school-events-ekiden-auth"`

This separates the Ekiden browser Auth session storage from OFES while keeping the same Supabase project. No Site URL change is made.
