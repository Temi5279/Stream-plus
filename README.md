# WatchStream Plus (`plus.watchstream.app`)

A pure HTML, CSS, and ES6 module streaming & Box Office web app styled with a **Midnight Obsidian + Apple Liquid Glass + Royal Blue + Champagne Gold** design system. Built with zero frameworks or build steps for instant deployment on GitHub Pages.

## Project Structure

```text
watchstream-plus/
├── index.html              # Home (/) — Featured Hero + Box Office & Indie rows
├── box-office/index.html   # Box Office (/box-office/) — Pay-per-view rental catalog
├── library/index.html      # Library (/library/) — Protected rentals & watch history
├── watch/index.html        # Player (/watch/) — Custom video player + telemetry monitor
├── auth/index.html         # Account (/auth/) — Supabase Sign In / Sign Up screen
├── css/
│   └── style.css       # Global design system & responsive layouts
├── js/
│   ├── config.js       # Supabase URL/key, R2 base URL, shared v2 client
│   ├── guard.js        # Session & Box Office rental playback guard
│   ├── auth.js         # Sign in, sign up, sign out, navbar profile menu
│   ├── db.js           # Movies, rentals, and watch_logs telemetry queries
│   ├── player.js       # Custom MP4/HLS player + watch-time batch syncing
│   └── ui.js           # Reusable navbar, cards, modals, toasts & page router
└── assets/
    └── images/         # 16:9 cinematic indie film stills
```

## Supabase Schema Setup

The app already connects to your Supabase project in `js/config.js` using the official v2 CDN client. Create these tables in the Supabase SQL Editor to enable full live persistence (until then, the UI seamlessly falls back to curated preview data and local queueing):

```sql
-- 1. Watch-time telemetry (matches js/db.js exactly)
create table if not exists public.watch_logs (
  log_id uuid primary key default gen_random_uuid(),
  timestamp timestamptz not null default now(),
  user_id text not null,
  creator_id text not null,
  video_id text not null,
  duration_watched_seconds integer not null check (duration_watched_seconds > 0)
);

-- 2. Box Office rental entitlements
create table if not exists public.rentals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  movie_id text not null,
  amount_paid numeric(6,2) not null,
  rented_at timestamptz not null default now(),
  expires_at timestamptz not null,
  status text not null default 'active'
);

-- 3. Optional catalog table (falls back to CURATED_CATALOG in js/db.js if empty)
create table if not exists public.movies (
  id text primary key,
  creator_id text not null,
  title text not null,
  tagline text,
  synopsis text,
  genre text,
  year integer,
  duration text,
  duration_seconds integer,
  rating text,
  quality text,
  director text,
  cinematographer text,
  country text,
  poster_url text,
  stream_url text,
  trailer_url text,
  is_featured boolean default false,
  is_box_office boolean default false,
  price numeric(6,2) default 0
);
```

## Local Preview

Because ES6 modules (`type="module"`) require HTTP rather than `file://`, serve the folder with any static server:

```bash
python3 -m http.server 4173 --directory watchstream-plus
```

## GitHub Pages Deployment

Push the contents of `watchstream-plus/` to the root of your repository and enable **Settings → Pages → Deploy from a branch** with your custom domain `plus.watchstream.app`.
