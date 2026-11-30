# PolyRealms LAN ⚔️

A real-time isometric grid strategy game built for **LAN multiplayer** (`Person vs Person`, `Co-op vs AI`, and `Free-for-All`) using **Python (FastAPI + WebSockets)** and an offline-capable **HTML5 Canvas ES-module** renderer.

## Highlights

- **100% Offline-Capable LAN Multiplayer**: Binds to `0.0.0.0` so anyone on the same Wi-Fi / local network can join directly in their desktop or mobile browser via the displayed LAN Join URL — zero external CDN dependencies and automatic WAN IP blocking.
- **6 Original Realms & 24 Bespoke Heroes**:
  - **Solaris** (*Centurion, Hierophant, Artificer, Winged Seraph*)
  - **Frostheim** (*Bearskin Berserker, Frostwing Valkyrie, Runestone Shaman, Mammoth Warlord*)
  - **Dunewind** (*Whirling Dervish, Mirage Djinn, Scorpion Hexer, Royal Camel Lancer*)
  - **Crimsonvale** (*Shadow Assassin, Dragon Samurai, Lotus Monk, Celestial Onmyoji*)
  - **Emeraldia** (*Tide-Caller Druid, Flintlock Corsair, Jade Totem Guardian, Lagoon Siren*)
  - **Obsidian** (*Arch-Lich, Abyssal Warlock, Death Knight, Obsidian Behemoth*)
- **Separate `🏛️ Hero Sanctum` Establishment**: Construct a dedicated Hero Sanctum (`1/1` limit, relocatable via Destroy) inside your territory to summon your Realm's 4 unique Heroes with custom active abilities.
- **18-Skill Radial Constellation Skill Tree**: Unlock **Imperial Roads** (link cities to your Capital for `+1 Pop` & `+1★/cycle`), **Martial Warfare** (`+0.6 ATK`), **Bastion Defense** (`+0.6 DEF`), **High Seas Fleet** (`+0.8 Naval ATK/DEF`), **Spirit Recycling** (convert units into Stars), **Hall of Legends**, and **Heroic Ascension**.
- **5 Strategic Map Topologies & Equal Village Spawning**: Choose **Continents & Lakes**, **✚ Crossroads Crucible**, **🛤️ Strategic Canyon Routes**, **⬢ Hexagonal Isle**, or **🌉 Twin Bridges Chasm** across sizes from `18×18` up to `36×36`, with corner-most Capitals and equal neutral villages per player sector.
- **Multi-Match Continue Mode & Scoped Chat**: Pause/save ongoing battles to return to the Main Lobby, launch or spectate additional matches, and chat per lobby/match alongside separated Battle Logs.

## Quick Start

```bash
# 1. Create a virtual environment & install dependencies
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt

# 2. Launch the LAN server
.venv/bin/python run.py --port 8000
```

1. Open `http://localhost:8000` on the host device.
2. Share the **LAN Join URL** shown in the Lobby banner (e.g. `http://192.168.x.x:8000`) with other players on your Wi-Fi / LAN.
3. Have all connected challengers click **Mark Ready**, choose your map shape & mode, and launch the battle!

## Running Tests

```bash
.venv/bin/python -m unittest discover -s tests -v
```
