# PolyRealms ⚔️ — Online Cloud & Local LAN Strategy

A real-time isometric grid strategy game (`Person vs Person`, `Co-op vs AI`, and `Free-for-All`) built with **Python (FastAPI)** and a zero-dependency **HTML5 Canvas ES-module** renderer.

Runs seamlessly in **two modes** from the exact same codebase:
1. **🌐 Online Multiplayer & Cloud Saves (`polyrealms.just-developer.online`)**: 100% serverless **Vercel + Supabase Postgres + Supabase Realtime WebSocket Broadcast** with shareable Room Codes (`?room=ARENA1`) and cross-device **Commander Save Keys (`PR-XXXXXX`)**.
2. **📡 Offline Local Wi-Fi / LAN Multiplayer (`python run.py`)**: Binds to `0.0.0.0:8000` with native `/ws` WebSockets and zero external CDN requirements.

---

## Highlights

- **6 Original Realms & 24 Bespoke Heroes**:
  - **Solaris** (*Centurion, Hierophant, Artificer, Winged Seraph*)
  - **Frostheim** (*Bearskin Berserker, Frostwing Valkyrie, Runestone Shaman, Mammoth Warlord*)
  - **Dunewind** (*Whirling Dervish, Mirage Djinn, Scorpion Hexer, Royal Camel Lancer*)
  - **Crimsonvale** (*Shadow Assassin, Dragon Samurai, Lotus Monk, Celestial Onmyoji*)
  - **Emeraldia** (*Tide-Caller Druid, Flintlock Corsair, Jade Totem Guardian, Lagoon Siren*)
  - **Obsidian** (*Arch-Lich, Abyssal Warlock, Death Knight, Obsidian Behemoth*)
- **Separate `🏛️ Hero Sanctum` Establishment**: Build 1 dedicated Hero Sanctum (`1/1` max, relocatable by destroying it first for `+2★` salvage) inside your territory to summon your Realm's 4 unique Heroes.
- **18-Skill Radial Constellation Skill Tree**: Unlock **Imperial Roads** (link cities to Capital for `+1 Pop` & `+1★/cycle`), **Martial Warfare** (`+0.6 ATK`), **Bastion Defense** (`+0.6 DEF`), **High Seas Fleet** (`+0.8 Naval ATK/DEF`), **Spirit Recycling** (convert units into Stars), **Hall of Legends**, and **Heroic Ascension**.
- **5 Strategic Map Topologies & Equal Village Spawning**: **Continents & Lakes**, **✚ Crossroads Crucible**, **🛤️ Strategic Canyon Routes**, **⬢ Hexagonal Isle**, and **🌉 Twin Bridges Chasm** (`18×18` to `36×36`), with equal neutral villages per player corner.
- **Persistent Cloud Sessions & Continue Mode**: Pause/save ongoing matches anytime (`⏸️ Save & Lobby`), copy your **`🔑 Save Key: PR-XXXXXX`**, and restore your Commander & saved battles on any browser or device!

---

## ☁️ Deploying Online (`polyrealms.just-developer.online` on Vercel + Supabase)

### 1. Supabase Database Setup (1 minute)
1. Open your Supabase project (or create a free project in your org) -> **SQL Editor**.
2. Paste and run [`supabase/schema.sql`](./supabase/schema.sql) to create `polyrealms_sessions`, `polyrealms_rooms`, and `polyrealms_matches`.
3. In **Project Settings → API**, copy:
   - `Project URL` (`SUPABASE_URL`)
   - `anon` `public` key (`SUPABASE_ANON_KEY`)
   - `service_role` secret key (`SUPABASE_SERVICE_ROLE_KEY`)

### 2. Vercel Project & Subdomain (`polyrealms.just-developer.online`)
1. Go to **Vercel Dashboard → Add New → Project** and import `justdevelopment2592/polyrealms-lan`.
2. Add these **Environment Variables** before clicking **Deploy**:
   - `SUPABASE_URL` = `https://<your-project-ref>.supabase.co`
   - `SUPABASE_ANON_KEY` = `<your-anon-public-key>`
   - `SUPABASE_SERVICE_ROLE_KEY` = `<your-service-role-secret-key>`
3. Once deployed, open **Project Settings → Domains** in Vercel and add:
   - **`polyrealms.just-developer.online`** *(If `just-developer.online` uses Vercel DNS on your account, Vercel provisions SSL automatically; if DNS is external, add a `CNAME` record for `polyrealms` pointing to `cname.vercel-dns.com`).*

### How Players Connect & Restore Saves Online
- **Play Together Over the Internet**: Open `https://polyrealms.just-developer.online/?room=ARENA1` (or click **🎲 New** to generate a private Room Code) and tap **Share Online Room Link** to invite friends anywhere in the world.
- **Save & Restore Sessions Across Devices**: Every player receives a **`🔑 Save Key: PR-XXXXXX`** in the Lobby. Enter that key in **Restore Save** on any laptop, tablet, or phone to restore your Commander identity and resume all paused **Continue Mode** battles!

---

## 📡 Local Wi-Fi / LAN Quick Start

```bash
# 1. Create a virtual environment & install dependencies
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt

# 2. Launch the local LAN server
.venv/bin/python run.py --port 8000
```

## Running Tests

```bash
.venv/bin/python -m unittest discover -s tests -v
```
