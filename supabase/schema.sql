-- ============================================================================
-- PolyRealms Online (polyrealms.just-developer.online) — Supabase SQL Schema
-- Run this once in your Supabase Dashboard -> SQL Editor -> New Query
-- ============================================================================

-- 1. Persistent Player Sessions & Cross-Device Recovery Codes (e.g. PR-8K4M)
CREATE TABLE IF NOT EXISTS public.polyrealms_sessions (
  token TEXT PRIMARY KEY,
  faction_id TEXT NOT NULL,
  recovery_code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  tribe_id TEXT NOT NULL DEFAULT 'solaris',
  room_code TEXT NOT NULL DEFAULT 'ARENA1',
  current_game_id TEXT,
  spectator BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_polyrealms_sessions_recovery
  ON public.polyrealms_sessions (recovery_code);

CREATE INDEX IF NOT EXISTS idx_polyrealms_sessions_room
  ON public.polyrealms_sessions (room_code);

-- 2. Online Multiplayer Rooms (Settings, Ready States & Scoped Lobby Chat)
CREATE TABLE IF NOT EXISTS public.polyrealms_rooms (
  room_code TEXT PRIMARY KEY,
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  players JSONB NOT NULL DEFAULT '[]'::jsonb,
  chat_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  match_counter INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Saved & Active Matches (Continue Mode Snapshots, Match Chat & Battle Logs)
CREATE TABLE IF NOT EXISTS public.polyrealms_matches (
  id TEXT PRIMARY KEY,
  room_code TEXT NOT NULL DEFAULT 'ARENA1',
  number INTEGER NOT NULL DEFAULT 1,
  creator_faction_id TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'coop',
  map_size TEXT NOT NULL DEFAULT 'medium',
  map_shape TEXT NOT NULL DEFAULT 'continents',
  ai_count INTEGER NOT NULL DEFAULT 3,
  status TEXT NOT NULL DEFAULT 'playing',
  cycle INTEGER NOT NULL DEFAULT 1,
  last_tick_epoch DOUBLE PRECISION NOT NULL DEFAULT 0,
  snapshot JSONB NOT NULL,
  chat_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  battle_logs JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_polyrealms_matches_room
  ON public.polyrealms_matches (room_code, updated_at DESC);

-- Lock tables behind Row-Level Security (Vercel Serverless uses SUPABASE_SERVICE_ROLE_KEY;
-- browsers only use SUPABASE_ANON_KEY for ephemeral Realtime WebSocket Broadcasts, so fog-of-war stays cheat-proof!)
ALTER TABLE public.polyrealms_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.polyrealms_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.polyrealms_matches ENABLE ROW LEVEL SECURITY;
