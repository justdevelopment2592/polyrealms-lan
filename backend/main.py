"""FastAPI + WebSocket LAN Strategy Server with Multi-Match Continue Mode, Scores & Chat."""

from __future__ import annotations

import asyncio
import ipaddress
import os
import socket
import time
import uuid
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from backend.ai import AIController
from backend.cloud_store import _generate_recovery_code, _generate_room_code
from backend.data import (
    HARVEST_ACTIONS,
    HEROES,
    MAP_SHAPES,
    MAP_SIZES,
    TECH_BRANCHES,
    TECHS,
    TRIBES,
    UNITS,
)
from backend.engine import GameEngine
from backend.online_api import is_online_serverless_mode, online_router

BASE_DIR = Path(__file__).resolve().parent.parent
STATIC_DIR = BASE_DIR / "static"

LAN_NETWORKS = [
    ipaddress.ip_network("127.0.0.0/8"),
    ipaddress.ip_network("10.0.0.0/8"),
    ipaddress.ip_network("172.16.0.0/12"),
    ipaddress.ip_network("192.168.0.0/16"),
    ipaddress.ip_network("169.254.0.0/16"),
    ipaddress.ip_network("100.64.0.0/10"),  # Local CGNAT / Tailscale LAN
    ipaddress.ip_network("::1/128"),
    ipaddress.ip_network("fc00::/7"),
    ipaddress.ip_network("fe80::/10"),
]


def is_lan_address(host: Optional[str]) -> bool:
    """Allow only loopback, RFC1918 private LAN, link-local, and local mesh IPs."""
    if not host:
        return False
    if host in ("localhost", "testclient"):
        return True
    clean_host = host.split("%")[0]
    try:
        ip = ipaddress.ip_address(clean_host)
        if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
            ip = ip.ipv4_mapped
        return any(ip in net for net in LAN_NETWORKS)
    except ValueError:
        return False


def detect_all_lan_ips() -> List[str]:
    """Detect all active private LAN IPv4 addresses on this machine (macOS, Windows & Linux), Wi-Fi prioritized."""
    found: List[str] = []

    def _add(cand: str) -> None:
        c = cand.strip()
        if c and not c.startswith("127.") and not c.startswith("169.254.") and is_lan_address(c):
            if c not in found:
                found.append(c)

    for probe_target in (("192.168.1.1", 80), ("10.255.255.255", 1)):
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
                s.connect(probe_target)
                _add(s.getsockname()[0])
        except OSError:
            pass

    try:
        import re
        import subprocess

        if os.name == "nt":
            out = subprocess.check_output(["ipconfig"], text=True, timeout=1.5, errors="ignore")
            for match in re.findall(r"IPv4[^:]*:\s*([0-9]+\.[0-9]+\.[0-9]+\.[0-9]+)", out):
                _add(match)
        else:
            out = subprocess.check_output(["/sbin/ifconfig"], text=True, timeout=1.5, errors="ignore")
            for line in out.splitlines():
                parts = line.strip().split()
                if len(parts) >= 2 and parts[0] == "inet":
                    _add(parts[1])
    except Exception:
        pass

    try:
        hostname = socket.gethostname()
        for info in socket.getaddrinfo(hostname, None, socket.AF_INET):
            _add(info[4][0])
    except OSError:
        pass

    def _priority(ip_str: str) -> int:
        if ip_str.startswith("192.168."):
            return 0
        if ip_str.startswith("10."):
            return 1
        if ip_str.startswith("172."):
            return 2
        return 3

    found.sort(key=_priority)
    return found


def detect_lan_ip() -> str:
    """Primary local network IPv4 address of the Main Server."""
    ips = detect_all_lan_ips()
    return ips[0] if ips else "127.0.0.1"


def is_server_host_machine(client_host: Optional[str], all_ips: Optional[List[str]] = None) -> bool:
    """Return True when the HTTP/WS client is running directly on this Main Server machine."""
    if not client_host:
        return False
    clean = client_host.split("%")[0]
    if clean in ("127.0.0.1", "::1", "localhost", "testclient", "::ffff:127.0.0.1"):
        return True
    ips = all_ips if all_ips is not None else detect_all_lan_ips()
    return clean in set(ips)


@dataclass
class PlayerSession:
    token: str
    faction_id: str
    name: str
    recovery_code: str = ""
    room_code: str = "ARENA1"
    tribe_id: str = "solaris"
    ready: bool = False
    is_host: bool = False
    spectator: bool = False
    current_game_id: Optional[str] = None
    ws: Optional[WebSocket] = None


def _default_lobby_settings() -> Dict[str, Any]:
    return {
        "mode": "coop",  # "pvp", "coop", or "ffa"
        "win_condition": "domination",  # "domination" or "glory"
        "map_size": "medium",  # "small", "medium", "large", "massive"
        "map_shape": "continents",  # "continents", "cross", "hexagon", "lanes", "twin_bridges"
        "ai_count": 3,
        "ai_difficulty": "normal",  # "easy", "normal", "hard"
    }


@dataclass
class LocalLobbyRoom:
    room_code: str
    lobby_name: str = "Public Arena"
    passcode: str = ""
    creator_faction_id: str = ""
    settings: Dict[str, Any] = field(default_factory=_default_lobby_settings)
    chat_history: List[Dict[str, Any]] = field(default_factory=list)

    def add_chat_message(
        self,
        sender: str,
        text: str,
        color: str = "#94a3b8",
        tribe_name: str = "",
    ) -> Dict[str, Any]:
        msg = {
            "id": uuid.uuid4().hex[:10],
            "sender": sender[:24],
            "text": text.strip()[:240],
            "color": color,
            "tribe": tribe_name,
            "ts": time.strftime("%H:%M:%S"),
        }
        self.chat_history.append(msg)
        if len(self.chat_history) > 100:
            self.chat_history = self.chat_history[-100:]
        return msg


@dataclass
class MatchInstance:
    id: str
    number: int
    mode: str
    map_size: str
    map_shape: str
    win_condition: str
    ai_count: int
    created_at: str
    creator_faction_id: str
    engine: GameEngine
    ai: AIController
    room_code: str = "ARENA1"
    battle_logs: List[Dict[str, Any]] = field(default_factory=list)
    chat_history: List[Dict[str, Any]] = field(default_factory=list)
    last_push: float = 0.0

    def add_battle_log(self, text: str) -> Dict[str, Any]:
        entry = {
            "id": uuid.uuid4().hex[:10],
            "text": text.strip()[:280],
            "ts": time.strftime("%H:%M:%S"),
        }
        self.battle_logs.append(entry)
        if len(self.battle_logs) > 120:
            self.battle_logs = self.battle_logs[-120:]
        return entry

    def add_chat_message(
        self,
        sender: str,
        text: str,
        color: str = "#94a3b8",
        tribe_name: str = "",
    ) -> Dict[str, Any]:
        msg = {
            "id": uuid.uuid4().hex[:10],
            "sender": sender[:24],
            "text": text.strip()[:240],
            "color": color,
            "tribe": tribe_name,
            "ts": time.strftime("%H:%M:%S"),
        }
        self.chat_history.append(msg)
        if len(self.chat_history) > 100:
            self.chat_history = self.chat_history[-100:]
        return msg


class LANGameServer:
    def __init__(self) -> None:
        self.sessions: Dict[str, PlayerSession] = {}  # token -> session
        self.rooms: Dict[str, LocalLobbyRoom] = {
            "ARENA1": LocalLobbyRoom(room_code="ARENA1", lobby_name="Public Arena")
        }
        self.games: Dict[str, MatchInstance] = {}
        self.match_seq: int = 0
        self.port: int = 8000
        self.lock = asyncio.Lock()
        self._loop_task: Optional[asyncio.Task] = None

    def get_or_create_room(
        self, room_code: str = "ARENA1", lobby_name: Optional[str] = None
    ) -> LocalLobbyRoom:
        rc = (room_code or "ARENA1").strip().upper()[:10] or "ARENA1"
        if rc not in self.rooms:
            self.rooms[rc] = LocalLobbyRoom(
                room_code=rc,
                lobby_name=(lobby_name or ("Public Arena" if rc == "ARENA1" else f"Lobby {rc}"))[:32],
            )
        return self.rooms[rc]

    @property
    def settings(self) -> Dict[str, Any]:
        return self.get_or_create_room("ARENA1").settings

    @property
    def chat_history(self) -> List[Dict[str, Any]]:
        return self.get_or_create_room("ARENA1").chat_history

    @property
    def engine(self) -> Optional[GameEngine]:
        """Backwards-compatible pointer to the most recent match engine."""
        if not self.games:
            return None
        last_gid = next(reversed(self.games))
        return self.games[last_gid].engine

    def lan_url(self, room_code: str = "ARENA1") -> str:
        base = f"http://{detect_lan_ip()}:{self.port}"
        if room_code and room_code != "ARENA1":
            return f"{base}/?room={room_code}"
        return base

    def add_chat_message(
        self,
        sender: str,
        text: str,
        color: str = "#94a3b8",
        tribe_name: str = "",
        room_code: str = "ARENA1",
    ) -> Dict[str, Any]:
        return self.get_or_create_room(room_code).add_chat_message(
            sender=sender, text=text, color=color, tribe_name=tribe_name
        )

    async def broadcast_json(self, payload: Dict[str, Any]) -> None:
        dead: List[str] = []
        for token, sess in list(self.sessions.items()):
            if sess.ws is not None:
                try:
                    await sess.ws.send_json(payload)
                except Exception:
                    dead.append(token)
        for token in dead:
            await self.handle_disconnect(token)

    async def broadcast_to_lobby(
        self, payload: Dict[str, Any], room_code: str = "ARENA1"
    ) -> None:
        dead: List[str] = []
        for token, sess in list(self.sessions.items()):
            if (
                sess.ws is not None
                and sess.current_game_id is None
                and sess.room_code == room_code
            ):
                try:
                    await sess.ws.send_json(payload)
                except Exception:
                    dead.append(token)
        for token in dead:
            await self.handle_disconnect(token)

    async def broadcast_to_game(self, game_id: str, payload: Dict[str, Any]) -> None:
        dead: List[str] = []
        for token, sess in list(self.sessions.items()):
            if sess.ws is not None and sess.current_game_id == game_id:
                try:
                    await sess.ws.send_json(payload)
                except Exception:
                    dead.append(token)
        for token in dead:
            await self.handle_disconnect(token)

    def _active_players_in_game(self, game_id: str) -> List[PlayerSession]:
        return [
            s
            for s in self.sessions.values()
            if s.ws is not None and s.current_game_id == game_id and not s.spectator
        ]

    def _serialize_saved_games_for(self, viewer: PlayerSession) -> List[Dict[str, Any]]:
        out: List[Dict[str, Any]] = []
        for gid, match in reversed(list(self.games.items())):
            if match.room_code != viewer.room_code:
                continue
            eng = match.engine
            active_inside = len(self._active_players_in_game(gid))
            my_fac = eng.factions.get(viewer.faction_id)
            mode_label = (
                "Person vs Person"
                if match.mode == "pvp"
                else "Co-op vs AI"
                if match.mode == "coop"
                else "Free-for-All"
            )
            human_names = [
                f.name for f in eng.factions.values() if not f.is_ai
            ]
            out.append(
                {
                    "id": match.id,
                    "number": match.number,
                    "mode": match.mode,
                    "mode_label": mode_label,
                    "map_size": match.map_size,
                    "map_shape": match.map_shape,
                    "map_shape_name": MAP_SHAPES.get(match.map_shape, {}).get("name", match.map_shape),
                    "ai_count": match.ai_count,
                    "cycle": eng.cycle_count,
                    "status": eng.status,  # "playing" or "ended"
                    "paused": eng.status == "playing" and active_inside == 0,
                    "active_players": active_inside,
                    "created_at": match.created_at,
                    "human_names": human_names,
                    "is_participant": my_fac is not None,
                    "my_tribe_id": my_fac.tribe_id if my_fac else None,
                    "my_tribe": TRIBES[my_fac.tribe_id]["name"] if my_fac else None,
                    "my_color": my_fac.color if my_fac else None,
                    "my_score": my_fac.score if my_fac else None,
                    "my_alive": my_fac.alive if my_fac else False,
                    "can_delete": viewer.is_host or viewer.faction_id == match.creator_faction_id,
                }
            )
        return out

    def _serialize_available_lobbies(self, viewer_fid: str) -> List[Dict[str, Any]]:
        out: List[Dict[str, Any]] = []
        for rc, room in self.rooms.items():
            active_p = [
                s for s in self.sessions.values() if s.ws is not None and s.room_code == rc
            ]
            if rc != "ARENA1" and room.creator_faction_id != viewer_fid and not active_p:
                continue
            host_p = next((s for s in active_p if s.is_host), None)
            out.append(
                {
                    "room_code": rc,
                    "lobby_name": room.lobby_name,
                    "has_passcode": bool(room.passcode),
                    "player_count": len(active_p),
                    "host_name": host_p.name if host_p else "Host Offline",
                    "mode": room.settings.get("mode", "coop"),
                    "is_creator": room.creator_faction_id == viewer_fid,
                }
            )
        return out

    def get_lobby_payload_for(self, viewer: PlayerSession) -> Dict[str, Any]:
        room = self.get_or_create_room(viewer.room_code)
        players_list = []
        for s in self.sessions.values():
            if s.ws is None or s.room_code != viewer.room_code:
                continue
            in_match_num = None
            if s.current_game_id and s.current_game_id in self.games:
                in_match_num = self.games[s.current_game_id].number
            players_list.append(
                {
                    "faction_id": s.faction_id,
                    "name": s.name,
                    "tribe_id": s.tribe_id,
                    "tribe_name": TRIBES[s.tribe_id]["name"],
                    "color": TRIBES[s.tribe_id]["color"],
                    "ready": s.ready,
                    "is_host": s.is_host,
                    "connected": True,
                    "spectator": s.spectator,
                    "in_match_number": in_match_num,
                }
            )
        all_ips = detect_all_lan_ips()
        lan_ip = all_ips[0] if all_ips else "127.0.0.1"
        host_player = next((p["name"] for p in players_list if p["is_host"]), "")
        return {
            "type": "lobby_state",
            "room_code": room.room_code,
            "lobby_name": room.lobby_name,
            "has_passcode": bool(room.passcode),
            "passcode": room.passcode if viewer.is_host else "",
            "creator_faction_id": room.creator_faction_id,
            "main_host_name": host_player,
            "in_game": viewer.current_game_id is not None and viewer.current_game_id in self.games,
            "current_game_id": viewer.current_game_id,
            "lan_url": self.lan_url(room.room_code),
            "lan_ip": lan_ip,
            "port": self.port,
            "server_address": f"{lan_ip}:{self.port}",
            "all_server_addresses": [f"{ip}:{self.port}" for ip in all_ips] or [f"127.0.0.1:{self.port}"],
            "settings": room.settings,
            "players": players_list,
            "saved_games": self._serialize_saved_games_for(viewer),
            "available_lobbies": self._serialize_available_lobbies(viewer.faction_id),
        }

    async def broadcast_lobby(self) -> None:
        dead: List[str] = []
        for token, sess in list(self.sessions.items()):
            if sess.ws is None:
                continue
            try:
                await sess.ws.send_json(self.get_lobby_payload_for(sess))
            except Exception:
                dead.append(token)
        for token in dead:
            await self.handle_disconnect(token)

    async def broadcast_game_state(self, game_id: Optional[str] = None) -> None:
        target_ids = [game_id] if game_id else list(self.games.keys())
        dead: List[str] = []

        for gid in target_ids:
            match = self.games.get(gid)
            if not match:
                continue
            eng = match.engine

            # Drain pending battle announcements to this match's Battle Logs
            announcements = list(eng.pending_announcements)
            eng.pending_announcements.clear()
            for note in announcements:
                log_entry = match.add_battle_log(note)
                await self.broadcast_to_game(gid, {"type": "battle_log", "entry": log_entry})

            fx_batch = list(eng.pending_fx)
            eng.pending_fx.clear()

            for token, sess in list(self.sessions.items()):
                if sess.ws is None or sess.current_game_id != gid:
                    continue
                viewer_fid = (
                    sess.faction_id
                    if (not sess.spectator and sess.faction_id in eng.factions)
                    else None
                )
                payload = eng.serialize_for_faction(viewer_fid, fx_batch)
                payload["game_id"] = match.id
                payload["match_number"] = match.number
                try:
                    await sess.ws.send_json(payload)
                except Exception:
                    dead.append(token)

        for token in dead:
            await self.handle_disconnect(token)

    def _ensure_host_assigned(self) -> None:
        # Enforce Creator-is-Host per lobby room, falling back cleanly if creator is away
        for rc, room in self.rooms.items():
            all_room = [
                s for s in self.sessions.values() if s.ws is not None and s.room_code == rc
            ]
            if not all_room:
                continue
            lobby_room = [s for s in all_room if s.current_game_id is None]
            pool = lobby_room if lobby_room else all_room

            if not room.creator_faction_id:
                room.creator_faction_id = pool[0].faction_id

            creator_sess = next(
                (
                    s
                    for s in lobby_room
                    if room.creator_faction_id and s.faction_id == room.creator_faction_id
                ),
                None,
            ) or next(
                (
                    s
                    for s in all_room
                    if room.creator_faction_id and s.faction_id == room.creator_faction_id
                ),
                None,
            )

            if creator_sess is not None:
                for s in all_room:
                    s.is_host = s.token == creator_sess.token
            elif not any(s.is_host for s in pool):
                for s in all_room:
                    s.is_host = False
                pool[0].is_host = True

    def create_lobby(
        self, creator: PlayerSession, raw_name: str, raw_passcode: str
    ) -> LocalLobbyRoom:
        lobby_name = raw_name.strip()[:32] or f"{creator.name}'s Lobby"
        passcode = raw_passcode.strip()[:24]
        new_rc = _generate_room_code()
        while new_rc in self.rooms:
            new_rc = _generate_room_code()

        new_room = LocalLobbyRoom(
            room_code=new_rc,
            lobby_name=lobby_name,
            passcode=passcode,
            creator_faction_id=creator.faction_id,
        )
        self.rooms[new_rc] = new_room
        creator.room_code = new_rc
        creator.current_game_id = None
        creator.spectator = False
        creator.ready = False
        creator.is_host = True
        self._ensure_host_assigned()
        return new_room

    def find_room_by_name_or_code(self, query_str: str) -> Optional[LocalLobbyRoom]:
        q = query_str.strip()
        if not q:
            return None
        if q.upper() in self.rooms:
            return self.rooms[q.upper()]
        q_low = q.lower()
        for r in self.rooms.values():
            if r.lobby_name.strip().lower() == q_low:
                return r
        return None

    async def register_or_reconnect(
        self, ws: WebSocket, token: Optional[str], requested_name: Optional[str]
    ) -> PlayerSession:
        async with self.lock:
            if token and token in self.sessions:
                sess = self.sessions[token]
                sess.ws = ws
                if sess.tribe_id not in TRIBES:
                    sess.tribe_id = "solaris"
                if sess.current_game_id and sess.current_game_id not in self.games:
                    sess.current_game_id = None
                    sess.spectator = False
                if requested_name and sess.current_game_id is None:
                    sess.name = requested_name.strip()[:20] or sess.name
                if sess.current_game_id and sess.current_game_id in self.games:
                    eng = self.games[sess.current_game_id].engine
                    if sess.faction_id in eng.factions:
                        eng.factions[sess.faction_id].connected = True
                self._ensure_host_assigned()
                return sess

            new_token = token or uuid.uuid4().hex
            used_tribes = {
                s.tribe_id for s in self.sessions.values() if s.current_game_id is None
            }
            default_tribe = next(
                (tid for tid in TRIBES if tid not in used_tribes), "solaris"
            )
            player_num = len(self.sessions) + 1
            name = (requested_name or f"Commander {player_num}").strip()[:20]
            if not name:
                name = f"Commander {player_num}"

            # New players always enter the Main Lobby first (can join new game or Continue/Spectate active ones!)
            sess = PlayerSession(
                token=new_token,
                faction_id=f"p_{uuid.uuid4().hex[:6]}",
                name=name,
                recovery_code=_generate_recovery_code(),
                tribe_id=default_tribe,
                ready=False,
                is_host=False,
                spectator=False,
                current_game_id=None,
                ws=ws,
            )
            self.sessions[new_token] = sess
            self._ensure_host_assigned()
            return sess

    def restore_by_recovery_code(
        self, ws: WebSocket, current: PlayerSession, raw_code: str
    ) -> Tuple[Optional[PlayerSession], str]:
        code = raw_code.strip().upper()
        if not code:
            return None, "Enter a Commander Recovery Key (e.g. PR-8K4M2X)."
        target = next(
            (s for s in self.sessions.values() if s.recovery_code.upper() == code),
            None,
        )
        if not target:
            return None, f"No saved session found for '{code}'."
        if target.token != current.token:
            current.ws = None
            if not any(
                current.faction_id in m.engine.factions for m in self.games.values()
            ):
                self.sessions.pop(current.token, None)
            target.ws = ws
        if target.current_game_id and target.current_game_id not in self.games:
            target.current_game_id = None
            target.spectator = False
        self._ensure_host_assigned()
        return target, f"Restored Commander {target.name} ({target.recovery_code})!"

    async def handle_disconnect(self, token: str) -> None:
        sess = self.sessions.get(token)
        if not sess:
            return
        prev_gid = sess.current_game_id
        sess.ws = None

        # Keep session if player belongs to any saved game so they can reconnect & Continue later!
        in_any_saved_game = any(
            sess.faction_id in m.engine.factions for m in self.games.values()
        )
        if not in_any_saved_game:
            del self.sessions[token]
        elif prev_gid and prev_gid in self.games:
            eng = self.games[prev_gid].engine
            if sess.faction_id in eng.factions:
                eng.factions[sess.faction_id].connected = False

        self._ensure_host_assigned()
        await self.broadcast_lobby()
        if prev_gid and prev_gid in self.games:
            await self.broadcast_game_state(prev_gid)

    async def start_match(self, requester: PlayerSession) -> Tuple[bool, str]:
        if not requester.is_host:
            return False, "Only the Lobby Host can launch a new match."

        room = self.get_or_create_room(requester.room_code)
        room_settings = room.settings

        # Gather connected players currently waiting in THIS Lobby
        lobby_players = [
            s
            for s in self.sessions.values()
            if s.ws is not None
            and s.current_game_id is None
            and s.room_code == requester.room_code
        ]
        if not lobby_players:
            return False, "No players in the Lobby."

        mode = room_settings["mode"]
        effective_ai = 0 if mode == "pvp" else int(room_settings["ai_count"])
        if effective_ai == 0 and len(lobby_players) < 2:
            return (
                False,
                "Person vs Person requires at least 2 players in the Lobby! Invite a friend or choose Co-op / FFA with AI.",
            )

        # Require every non-host player in the Lobby to click Mark Ready!
        unready_guests = [
            s.name for s in lobby_players if not s.is_host and not s.ready
        ]
        if unready_guests:
            names = ", ".join(unready_guests)
            return (
                False,
                f"Cannot start yet! Waiting for {names} to click Mark Ready.",
            )

        self.match_seq += 1
        match_num = self.match_seq
        game_id = f"match_{match_num}_{uuid.uuid4().hex[:4]}"

        for s in lobby_players:
            s.spectator = False
            s.ready = False
            if s.tribe_id not in TRIBES:
                s.tribe_id = "solaris"
            s.current_game_id = game_id

        players_cfg = [
            {
                "faction_id": s.faction_id,
                "name": s.name,
                "tribe_id": s.tribe_id,
                "token": s.token,
            }
            for s in lobby_players
        ]
        map_shape = room_settings.get("map_shape", "continents")
        eng = GameEngine(
            players_config=players_cfg,
            map_size_key=room_settings["map_size"],
            map_shape=map_shape,
            mode=mode,
            win_condition=room_settings["win_condition"],
            ai_count=effective_ai,
            ai_difficulty=room_settings["ai_difficulty"],
        )
        ai = AIController(eng)

        match = MatchInstance(
            id=game_id,
            number=match_num,
            mode=mode,
            map_size=room_settings["map_size"],
            map_shape=map_shape,
            win_condition=room_settings["win_condition"],
            ai_count=effective_ai,
            created_at=time.strftime("%H:%M"),
            creator_faction_id=requester.faction_id,
            engine=eng,
            ai=ai,
            room_code=requester.room_code,
            last_push=time.monotonic(),
        )

        if mode == "pvp":
            mode_label = "Person vs Person (Duel — No AI)"
        elif mode == "coop":
            mode_label = f"Co-op Alliance vs {effective_ai} AI"
        else:
            mode_label = f"Free-for-All ({effective_ai} AI)"

        shape_label = MAP_SHAPES.get(map_shape, {}).get("name", map_shape)
        start_entry = match.add_battle_log(
            f"🌍 Match #{match_num} started in {room.lobby_name}! {mode_label} • {shape_label} ({room_settings['map_size'].capitalize()})."
        )
        self.games[game_id] = match

        # Keep at most 10 saved matches in memory
        if len(self.games) > 10:
            oldest_id = next(iter(self.games))
            if not self._active_players_in_game(oldest_id):
                del self.games[oldest_id]

        self._ensure_host_assigned()
        await self.broadcast_to_game(
            game_id,
            {
                "type": "chat_reset",
                "scope": f"Match #{match_num} Chat",
                "messages": match.chat_history,
            },
        )
        await self.broadcast_to_game(
            game_id, {"type": "battle_logs_reset", "logs": [start_entry]}
        )
        await self.broadcast_lobby()
        await self.broadcast_game_state(game_id)
        return True, f"Match #{match_num} started!"

    async def leave_to_lobby(self, session: PlayerSession) -> Tuple[bool, str]:
        """Move just this player back to the Main Lobby while keeping their game in Continue Mode."""
        prev_gid = session.current_game_id
        session.current_game_id = None
        session.spectator = False
        session.ready = False

        if prev_gid and prev_gid in self.games:
            eng = self.games[prev_gid].engine
            if session.faction_id in eng.factions:
                eng.factions[session.faction_id].connected = False

        self._ensure_host_assigned()
        room = self.get_or_create_room(session.room_code)
        if session.ws is not None:
            await session.ws.send_json(
                {
                    "type": "chat_reset",
                    "scope": f"{room.lobby_name} Chat",
                    "messages": room.chat_history,
                }
            )
        await self.broadcast_lobby()
        if prev_gid and prev_gid in self.games:
            await self.broadcast_game_state(prev_gid)
        return True, "Returned to Lobby — click ▶ Continue anytime to resume your match!"

    async def continue_game(
        self, session: PlayerSession, game_id: str
    ) -> Tuple[bool, str]:
        """Resume a saved/ongoing match as participant (or spectator if not in its roster)."""
        match = self.games.get(game_id)
        if not match:
            return False, "That match no longer exists."

        session.current_game_id = game_id
        session.ready = False
        if session.faction_id in match.engine.factions:
            session.spectator = False
            match.engine.factions[session.faction_id].connected = True
        else:
            session.spectator = True

        self._ensure_host_assigned()
        if session.ws is not None:
            await session.ws.send_json(
                {
                    "type": "chat_reset",
                    "scope": f"Match #{match.number} Chat",
                    "messages": match.chat_history,
                }
            )
            await session.ws.send_json(
                {"type": "battle_logs_reset", "logs": match.battle_logs}
            )
        await self.broadcast_lobby()
        await self.broadcast_game_state(game_id)
        return True, f"Resumed Match #{match.number}!"

    async def delete_game(
        self, requester: PlayerSession, game_id: str
    ) -> Tuple[bool, str]:
        match = self.games.get(game_id)
        if not match:
            return False, "Match not found."
        if not (requester.is_host or requester.faction_id == match.creator_faction_id):
            return False, "Only the match creator or Lobby Host can close this match."

        # Move any players currently inside that game back to Lobby
        moved_sessions: List[PlayerSession] = []
        for s in self.sessions.values():
            if s.current_game_id == game_id:
                s.current_game_id = None
                s.spectator = False
                s.ready = False
                moved_sessions.append(s)

        del self.games[game_id]
        self._ensure_host_assigned()
        for s in moved_sessions:
            if s.ws is not None:
                s_room = self.get_or_create_room(s.room_code)
                try:
                    await s.ws.send_json(
                        {
                            "type": "chat_reset",
                            "scope": f"{s_room.lobby_name} Chat",
                            "messages": s_room.chat_history,
                        }
                    )
                except Exception:
                    pass
        await self.broadcast_lobby()
        return True, f"Closed Match #{match.number}."

    async def tick_loop(self) -> None:
        last = time.monotonic()
        while True:
            await asyncio.sleep(0.1)
            now = time.monotonic()
            dt = now - last
            last = now

            if not self.games:
                continue

            async with self.lock:
                for gid, match in list(self.games.items()):
                    if match.engine.status != "playing":
                        continue
                    # Auto-pause when 0 human players are actively inside this match (Continue Mode!)
                    if len(self._active_players_in_game(gid)) == 0:
                        continue

                    cycled = match.engine.tick(dt)
                    ai_acted = match.ai.step()
                    should_push = cycled or ai_acted or (now - match.last_push >= 0.35)
                    if should_push:
                        match.last_push = now
                        await self.broadcast_game_state(gid)
                    if cycled or match.engine.status == "ended":
                        # Refresh lobby saved-game cards (cycle count / status)
                        await self.broadcast_lobby()


game_server = LANGameServer()


@asynccontextmanager
async def lifespan(app: FastAPI):
    if not is_online_serverless_mode():
        game_server._loop_task = asyncio.create_task(game_server.tick_loop())
        print("\n" + "=" * 62)
        print("  ⚔️  POLYREALMS — Real-Time Strategy Server Ready!")
        print(f"  🏠 Local Host URL : http://localhost:{game_server.port}")
        print(f"  📡 LAN Join URL   : {game_server.lan_url()}")
        print("  ☁️  Cloud Ready    : Vercel + Supabase Online Router Enabled")
        print("=" * 62 + "\n")
    try:
        yield
    finally:
        if game_server._loop_task:
            game_server._loop_task.cancel()


app = FastAPI(title="PolyRealms", lifespan=lifespan)
app.include_router(online_router)


def _allow_request_origin(client_host: Optional[str], path: str = "") -> bool:
    if (
        is_online_serverless_mode()
        or os.environ.get("ALLOW_INTERNET") == "1"
        or path == "/api/config"
        or path.startswith("/api/online")
    ):
        return True
    return is_lan_address(client_host)


@app.middleware("http")
async def enforce_lan_only(request: Request, call_next):
    if request.method == "OPTIONS":
        resp = await call_next(request)
        resp.headers["Access-Control-Allow-Private-Network"] = "true"
        resp.headers.setdefault("Access-Control-Allow-Origin", "*")
        return resp
    client_host = request.client.host if request.client else None
    if not _allow_request_origin(client_host, request.url.path):
        return JSONResponse(
            status_code=403,
            content={"error": "LAN access only. Set ALLOW_INTERNET=1 or deploy to Vercel for WAN play."},
        )
    resp = await call_next(request)
    resp.headers["Access-Control-Allow-Private-Network"] = "true"
    return resp


app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/info")
async def api_info(request: Request):
    all_ips = detect_all_lan_ips()
    lan_ip = all_ips[0] if all_ips else "127.0.0.1"
    client_host = request.client.host if request.client else None
    arena_host = next(
        (
            s.name
            for s in game_server.sessions.values()
            if s.ws is not None and s.is_host and s.room_code == "ARENA1"
        ),
        "",
    )
    return {
        "lan_url": game_server.lan_url(),
        "lan_ip": lan_ip,
        "port": game_server.port,
        "server_address": f"{lan_ip}:{game_server.port}",
        "all_server_addresses": [f"{ip}:{game_server.port}" for ip in all_ips]
        or [f"127.0.0.1:{game_server.port}"],
        "is_local_host_machine": is_server_host_machine(client_host, all_ips),
        "main_host_name": arena_host,
        "active_matches": len(game_server.games),
        "players_online": sum(1 for s in game_server.sessions.values() if s.ws is not None),
    }


@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket):
    client_host = ws.client.host if ws.client else None
    if not _allow_request_origin(client_host, "/ws"):
        await ws.close(code=1008, reason="LAN access only")
        return

    await ws.accept()
    token_param = ws.query_params.get("token")
    name_param = ws.query_params.get("name")
    room_param = (ws.query_params.get("room") or "").strip().upper()[:10]
    pass_param = (ws.query_params.get("passcode") or "").strip()

    role_param = (ws.query_params.get("role") or "").strip().lower()
    is_owner_machine = is_server_host_machine(client_host)

    session = await game_server.register_or_reconnect(ws, token_param, name_param)
    pending_passcode_prompt: Optional[Dict[str, Any]] = None

    if role_param == "host" and is_owner_machine:
        async with game_server.lock:
            rm_claim = game_server.get_or_create_room(session.room_code)
            rm_claim.creator_faction_id = session.faction_id
            game_server._ensure_host_assigned()

    if room_param and room_param != session.room_code:
        async with game_server.lock:
            target_r = game_server.rooms.get(room_param)
            if target_r:
                if (
                    target_r.passcode
                    and session.faction_id != target_r.creator_faction_id
                    and pass_param != target_r.passcode
                ):
                    pending_passcode_prompt = {
                        "type": "passcode_required",
                        "room_code": target_r.room_code,
                        "lobby_name": target_r.lobby_name,
                        "text": f"🔒 '{target_r.lobby_name}' requires a passcode.",
                    }
                else:
                    session.room_code = target_r.room_code
                    session.current_game_id = None
                    session.ready = False
                    game_server._ensure_host_assigned()

    cur_room = game_server.get_or_create_room(session.room_code)
    active_match = (
        game_server.games.get(session.current_game_id)
        if session.current_game_id
        else None
    )

    def _make_welcome(sess: PlayerSession, act_m: Optional[MatchInstance]) -> Dict[str, Any]:
        rm = game_server.get_or_create_room(sess.room_code)
        all_ips = detect_all_lan_ips()
        lan_ip = all_ips[0] if all_ips else "127.0.0.1"
        return {
            "type": "welcome",
            "token": sess.token,
            "faction_id": sess.faction_id,
            "recovery_code": sess.recovery_code,
            "room_code": rm.room_code,
            "name": sess.name,
            "tribe_id": sess.tribe_id,
            "is_host": sess.is_host,
            "is_server_owner": is_owner_machine,
            "spectator": sess.spectator,
            "lan_url": game_server.lan_url(rm.room_code),
            "lan_ip": lan_ip,
            "port": game_server.port,
            "server_address": f"{lan_ip}:{game_server.port}",
            "all_server_addresses": [f"{ip}:{game_server.port}" for ip in all_ips]
            or [f"127.0.0.1:{game_server.port}"],
            "catalog": {
                "tribes": TRIBES,
                "heroes": HEROES,
                "tech_branches": TECH_BRANCHES,
                "techs": TECHS,
                "units": UNITS,
                "harvest_actions": HARVEST_ACTIONS,
                "map_sizes": MAP_SIZES,
                "map_shapes": MAP_SHAPES,
            },
            "chat_scope": (
                f"Match #{act_m.number} Chat" if act_m else f"{rm.lobby_name} Chat"
            ),
            "chat_history": (
                act_m.chat_history if act_m else rm.chat_history
            ),
            "battle_logs": act_m.battle_logs if act_m else [],
        }

    await ws.send_json(_make_welcome(session, active_match))
    if pending_passcode_prompt:
        await ws.send_json(pending_passcode_prompt)

    await game_server.broadcast_lobby()
    if active_match is not None:
        await game_server.broadcast_game_state(active_match.id)

    try:
        while True:
            data = await ws.receive_json()
            msg_type = data.get("type")

            async with game_server.lock:
                game_server._ensure_host_assigned()

                if msg_type == "establish_main_server":
                    cur_rm = game_server.get_or_create_room(session.room_code)
                    other_host_active = any(
                        s.ws is not None
                        and s.room_code == cur_rm.room_code
                        and s.token != session.token
                        and s.faction_id == cur_rm.creator_faction_id
                        for s in game_server.sessions.values()
                    )
                    if is_owner_machine or not other_host_active:
                        cur_rm.creator_faction_id = session.faction_id
                        game_server._ensure_host_assigned()
                        srv_addr = f"{detect_lan_ip()}:{game_server.port}"
                        await ws.send_json(_make_welcome(session, None))
                        await ws.send_json(
                            {
                                "type": "toast",
                                "level": "info",
                                "text": f"👑 Established as Main Server Host! Share Host IP: {srv_addr}",
                            }
                        )
                        await game_server.broadcast_lobby()
                    else:
                        await ws.send_json(
                            {
                                "type": "toast",
                                "level": "warn",
                                "text": "Another Main Server Host is already active in this room — click + Create Lobby to host your own room!",
                            }
                        )

                elif msg_type == "create_lobby":
                    raw_name = str(data.get("lobby_name") or "")
                    raw_pass = str(data.get("passcode") or "")
                    new_rm = game_server.create_lobby(session, raw_name, raw_pass)
                    lock_tag = " (🔒 Passcode Set)" if new_rm.passcode else " (🌐 Open)"
                    await ws.send_json(_make_welcome(session, None))
                    await ws.send_json(
                        {
                            "type": "toast",
                            "level": "info",
                            "text": f"👑 Created '{new_rm.lobby_name}'{lock_tag} — you are the Host!",
                        }
                    )
                    await game_server.broadcast_lobby()

                elif msg_type == "join_lobby":
                    q_str = str(data.get("query") or data.get("room_code") or "").strip()
                    p_str = str(data.get("passcode") or "").strip()
                    target_rm = game_server.find_room_by_name_or_code(q_str)
                    if not target_rm and q_str.upper() == "ARENA1":
                        target_rm = game_server.get_or_create_room("ARENA1")
                    if not target_rm:
                        await ws.send_json(
                            {
                                "type": "toast",
                                "level": "error",
                                "text": f"Lobby '{q_str}' not found. Check the name/code or click + Create Lobby!",
                            }
                        )
                    elif (
                        target_rm.passcode
                        and session.faction_id != target_rm.creator_faction_id
                        and p_str != target_rm.passcode
                    ):
                        await ws.send_json(
                            {
                                "type": "passcode_required",
                                "room_code": target_rm.room_code,
                                "lobby_name": target_rm.lobby_name,
                                "text": (
                                    "Incorrect passcode!"
                                    if p_str
                                    else f"🔒 Enter passcode to join '{target_rm.lobby_name}'."
                                ),
                            }
                        )
                    else:
                        session.room_code = target_rm.room_code
                        session.current_game_id = None
                        session.spectator = False
                        session.ready = False
                        game_server._ensure_host_assigned()
                        await ws.send_json(_make_welcome(session, None))
                        await ws.send_json(
                            {
                                "type": "toast",
                                "level": "info",
                                "text": f"Joined '{target_rm.lobby_name}'!",
                            }
                        )
                        await game_server.broadcast_lobby()

                elif msg_type == "restore_session":
                    restored, msg = game_server.restore_by_recovery_code(
                        ws, session, str(data.get("recovery_code", ""))
                    )
                    if restored is None:
                        await ws.send_json({"type": "toast", "level": "error", "text": msg})
                    else:
                        session = restored
                        act_m = (
                            game_server.games.get(session.current_game_id)
                            if session.current_game_id
                            else None
                        )
                        await ws.send_json(_make_welcome(session, act_m))
                        await ws.send_json({"type": "toast", "level": "info", "text": msg})
                        await game_server.broadcast_lobby()
                        if act_m is not None:
                            await game_server.broadcast_game_state(act_m.id)

                elif msg_type == "chat":
                    raw_text = str(data.get("text", "")).strip()
                    if raw_text:
                        tribe = TRIBES.get(session.tribe_id, TRIBES["solaris"])
                        color = tribe["color"]
                        cur_match = (
                            game_server.games.get(session.current_game_id)
                            if session.current_game_id
                            else None
                        )
                        if cur_match is not None:
                            if session.faction_id in cur_match.engine.factions:
                                fac = cur_match.engine.factions[session.faction_id]
                                color = fac.color
                                tribe = TRIBES.get(fac.tribe_id, tribe)
                            cmsg = cur_match.add_chat_message(
                                sender=session.name,
                                text=raw_text,
                                color=color,
                                tribe_name=(
                                    tribe["name"] if not session.spectator else "Spectator"
                                ),
                            )
                            await game_server.broadcast_to_game(
                                cur_match.id, {"type": "chat_message", "message": cmsg}
                            )
                        else:
                            cmsg = game_server.add_chat_message(
                                sender=session.name,
                                text=raw_text,
                                color=color,
                                tribe_name=tribe["name"],
                                room_code=session.room_code,
                            )
                            await game_server.broadcast_to_lobby(
                                {"type": "chat_message", "message": cmsg},
                                room_code=session.room_code,
                            )

                elif msg_type == "update_profile":
                    if session.current_game_id is None:
                        new_name = str(data.get("name", session.name)).strip()[:20]
                        if new_name:
                            session.name = new_name
                        new_tribe = str(data.get("tribe_id", session.tribe_id))
                        if new_tribe in TRIBES:
                            session.tribe_id = new_tribe
                        if "ready" in data:
                            session.ready = bool(data["ready"])
                        await game_server.broadcast_lobby()

                elif msg_type == "update_settings":
                    if session.is_host and session.current_game_id is None:
                        rm_cfg = game_server.get_or_create_room(session.room_code).settings
                        if data.get("mode") in ("pvp", "coop", "ffa"):
                            rm_cfg["mode"] = data["mode"]
                        if data.get("win_condition") in ("domination", "glory"):
                            rm_cfg["win_condition"] = data["win_condition"]
                        if data.get("map_size") in MAP_SIZES:
                            rm_cfg["map_size"] = data["map_size"]
                        if data.get("map_shape") in MAP_SHAPES:
                            rm_cfg["map_shape"] = data["map_shape"]
                        if "ai_count" in data:
                            raw_ai = int(data["ai_count"])
                            if rm_cfg["mode"] == "pvp":
                                rm_cfg["ai_count"] = 0
                            elif rm_cfg["mode"] == "coop":
                                rm_cfg["ai_count"] = max(1, min(5, raw_ai or 3))
                            else:
                                rm_cfg["ai_count"] = max(0, min(5, raw_ai))
                        elif rm_cfg["mode"] == "pvp":
                            rm_cfg["ai_count"] = 0
                        elif rm_cfg["mode"] == "coop" and rm_cfg["ai_count"] == 0:
                            rm_cfg["ai_count"] = 3

                        if data.get("ai_difficulty") in ("easy", "normal", "hard"):
                            rm_cfg["ai_difficulty"] = data["ai_difficulty"]
                        await game_server.broadcast_lobby()

                elif msg_type == "refresh_lobby":
                    if session.current_game_id is None:
                        if data.get("name"):
                            nm = str(data["name"]).strip()[:20]
                            if nm:
                                session.name = nm
                        if data.get("tribe_id") in TRIBES:
                            session.tribe_id = data["tribe_id"]
                        loc_cfg = data.get("settings")
                        if session.is_host and isinstance(loc_cfg, dict):
                            rm_cfg = game_server.get_or_create_room(session.room_code).settings
                            if loc_cfg.get("mode") in ("pvp", "coop", "ffa"):
                                rm_cfg["mode"] = loc_cfg["mode"]
                            if loc_cfg.get("win_condition") in ("domination", "glory"):
                                rm_cfg["win_condition"] = loc_cfg["win_condition"]
                            if loc_cfg.get("map_size") in MAP_SIZES:
                                rm_cfg["map_size"] = loc_cfg["map_size"]
                            if loc_cfg.get("map_shape") in MAP_SHAPES:
                                rm_cfg["map_shape"] = loc_cfg["map_shape"]
                            if "ai_count" in loc_cfg:
                                raw_ai = int(loc_cfg["ai_count"])
                                rm_cfg["ai_count"] = (
                                    0
                                    if rm_cfg["mode"] == "pvp"
                                    else max(1, min(5, raw_ai or 3))
                                    if rm_cfg["mode"] == "coop"
                                    else max(0, min(5, raw_ai))
                                )
                            if loc_cfg.get("ai_difficulty") in ("easy", "normal", "hard"):
                                rm_cfg["ai_difficulty"] = loc_cfg["ai_difficulty"]
                    await game_server.broadcast_lobby()
                    await ws.send_json(
                        {"type": "toast", "level": "info", "text": "✓ Lobby & saved sessions refreshed!"}
                    )

                elif msg_type == "start_game":
                    if data.get("name"):
                        nm = str(data["name"]).strip()[:20]
                        if nm:
                            session.name = nm
                    if data.get("tribe_id") in TRIBES:
                        session.tribe_id = data["tribe_id"]
                    loc_cfg = data.get("settings")
                    if session.is_host and isinstance(loc_cfg, dict):
                        rm_cfg = game_server.get_or_create_room(session.room_code).settings
                        if loc_cfg.get("mode") in ("pvp", "coop", "ffa"):
                            rm_cfg["mode"] = loc_cfg["mode"]
                        if loc_cfg.get("win_condition") in ("domination", "glory"):
                            rm_cfg["win_condition"] = loc_cfg["win_condition"]
                        if loc_cfg.get("map_size") in MAP_SIZES:
                            rm_cfg["map_size"] = loc_cfg["map_size"]
                        if loc_cfg.get("map_shape") in MAP_SHAPES:
                            rm_cfg["map_shape"] = loc_cfg["map_shape"]
                        if "ai_count" in loc_cfg:
                            raw_ai = int(loc_cfg["ai_count"])
                            rm_cfg["ai_count"] = (
                                0
                                if rm_cfg["mode"] == "pvp"
                                else max(1, min(5, raw_ai or 3))
                                if rm_cfg["mode"] == "coop"
                                else max(0, min(5, raw_ai))
                            )
                        if loc_cfg.get("ai_difficulty") in ("easy", "normal", "hard"):
                            rm_cfg["ai_difficulty"] = loc_cfg["ai_difficulty"]
                    ok, info = await game_server.start_match(session)
                    if not ok:
                        await ws.send_json({"type": "toast", "level": "error", "text": info})

                elif msg_type in ("return_lobby", "leave_to_lobby"):
                    ok, info = await game_server.leave_to_lobby(session)
                    await ws.send_json(
                        {"type": "toast", "level": "info" if ok else "error", "text": info}
                    )

                elif msg_type == "continue_game":
                    gid = str(data.get("game_id", ""))
                    ok, info = await game_server.continue_game(session, gid)
                    await ws.send_json(
                        {"type": "toast", "level": "info" if ok else "error", "text": info}
                    )

                elif msg_type == "delete_game":
                    gid = str(data.get("game_id", ""))
                    ok, info = await game_server.delete_game(session, gid)
                    await ws.send_json(
                        {"type": "toast", "level": "info" if ok else "error", "text": info}
                    )

                elif msg_type == "action" and session.current_game_id is not None:
                    cur_match = game_server.games.get(session.current_game_id)
                    if not cur_match:
                        continue
                    if session.spectator:
                        await ws.send_json(
                            {"type": "toast", "level": "warn", "text": "Spectators cannot issue commands."}
                        )
                        continue

                    eng = cur_match.engine
                    fid = session.faction_id
                    act = data.get("action")
                    ok, info = False, "Unknown command."

                    if act == "move":
                        ok, info = eng.move_unit(
                            fid, str(data.get("unit_id")), int(data.get("x")), int(data.get("y"))
                        )
                    elif act == "attack":
                        ok, info = eng.attack_unit(
                            fid, str(data.get("unit_id")), str(data.get("target_id"))
                        )
                    elif act == "heal":
                        ok, info = eng.heal_unit(fid, str(data.get("unit_id")))
                    elif act == "promote":
                        ok, info = eng.promote_unit(fid, str(data.get("unit_id")))
                    elif act == "capture":
                        ok, info = eng.capture_city(fid, str(data.get("unit_id")))
                    elif act == "explore_ruin":
                        ok, info = eng.explore_ruin(fid, str(data.get("unit_id")))
                    elif act == "harvest":
                        ok, info = eng.harvest_tile(
                            fid,
                            int(data.get("x")),
                            int(data.get("y")),
                            str(data.get("harvest_id")),
                        )
                    elif act == "train":
                        ok, info = eng.train_unit(
                            fid, str(data.get("city_id")), str(data.get("unit_type"))
                        )
                    elif act == "summon_hero":
                        sx = int(data["x"]) if "x" in data and data["x"] is not None else None
                        sy = int(data["y"]) if "y" in data and data["y"] is not None else None
                        ok, info = eng.summon_hero(
                            fid, str(data.get("hero_id")), sx, sy
                        )
                    elif act == "disband":
                        ok, info = eng.disband_unit(fid, str(data.get("unit_id")))
                    elif act == "destroy_sanctum":
                        ok, info = eng.destroy_sanctum(
                            fid, int(data.get("x")), int(data.get("y"))
                        )
                    elif act == "build_road":
                        ok, info = eng.build_road(
                            fid, int(data.get("x")), int(data.get("y"))
                        )
                    elif act == "use_ability":
                        ok, info = eng.use_hero_ability(fid, str(data.get("unit_id")))
                    elif act == "research":
                        ok, info = eng.research_tech(fid, str(data.get("tech_id")))

                    if ok:
                        cur_match.last_push = time.monotonic()
                        await game_server.broadcast_game_state(cur_match.id)
                    else:
                        await ws.send_json({"type": "toast", "level": "warn", "text": info})

    except WebSocketDisconnect:
        await game_server.handle_disconnect(session.token)
    except Exception:
        await game_server.handle_disconnect(session.token)


# Serve frontend assets
STATIC_DIR.mkdir(parents=True, exist_ok=True)
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


@app.get("/")
async def index():
    index_path = STATIC_DIR / "index.html"
    if not index_path.exists():
        raise HTTPException(status_code=404, detail="Frontend not built yet.")
    return FileResponse(str(index_path))
