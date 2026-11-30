"""Stateless Online Multiplayer & Session Persistence Router for Vercel + Supabase (Option A)."""

from __future__ import annotations

import os
import re
import time
import uuid
from typing import Any, Dict, List, Optional, Tuple

from fastapi import APIRouter, Request

from backend.ai import AIController
from backend.cloud_store import CloudStore, _generate_recovery_code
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

online_router = APIRouter(prefix="/api")
cloud_store = CloudStore()

ACTIVE_PLAYER_TTL = 60.0  # Seconds before an idle browser tab is treated as offline in lobby


def clean_room_code(raw: Optional[str]) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9]", "", str(raw or "")).upper()[:10]
    return cleaned or "ARENA1"


def default_room_settings() -> Dict[str, Any]:
    return {
        "mode": "coop",
        "win_condition": "domination",
        "map_size": "medium",
        "map_shape": "continents",
        "ai_count": 3,
        "ai_difficulty": "normal",
    }


def is_online_serverless_mode() -> bool:
    return bool(
        os.environ.get("VERCEL")
        or os.environ.get("POLYREALMS_ONLINE_ONLY") == "1"
    )


def _share_url_for(req: Request, room_code: str) -> str:
    proto = req.headers.get("x-forwarded-proto") or req.url.scheme or "https"
    host = req.headers.get("x-forwarded-host") or req.headers.get("host") or "polyrealms.just-developer.online"
    return f"{proto}://{host}/?room={room_code}"


def _ensure_room(store: CloudStore, room_code: str) -> Dict[str, Any]:
    room = store.get_room(room_code)
    if not room:
        room = store.upsert_room(
            {
                "room_code": room_code,
                "settings": default_room_settings(),
                "players": [],
                "chat_history": [],
                "match_counter": 0,
            }
        )
    return room


def _sync_player_into_room(
    room: Dict[str, Any], sess: Dict[str, Any], now_epoch: float
) -> bool:
    """Update player entry inside room['players'], prune stale entries, and assign Host."""
    players: List[Dict[str, Any]] = list(room.get("players", []))
    fresh: List[Dict[str, Any]] = [
        p
        for p in players
        if p.get("token") == sess["token"]
        or (now_epoch - float(p.get("last_seen", 0))) <= ACTIVE_PLAYER_TTL
    ]

    existing = next((p for p in fresh if p.get("token") == sess["token"]), None)
    if existing:
        existing["faction_id"] = sess["faction_id"]
        existing["name"] = sess["name"]
        existing["tribe_id"] = sess["tribe_id"]
        existing["current_game_id"] = sess.get("current_game_id")
        existing["spectator"] = bool(sess.get("spectator", False))
        existing["last_seen"] = now_epoch
    else:
        fresh.append(
            {
                "token": sess["token"],
                "faction_id": sess["faction_id"],
                "name": sess["name"],
                "tribe_id": sess["tribe_id"],
                "ready": False,
                "is_host": False,
                "spectator": bool(sess.get("spectator", False)),
                "current_game_id": sess.get("current_game_id"),
                "last_seen": now_epoch,
            }
        )

    # Ensure exactly one Host (prefer someone currently in the Lobby)
    lobby_pool = [p for p in fresh if not p.get("current_game_id")]
    pool = lobby_pool if lobby_pool else fresh
    if pool and not any(p.get("is_host") for p in pool):
        for p in fresh:
            p["is_host"] = False
        pool[0]["is_host"] = True

    changed = fresh != room.get("players")
    room["players"] = fresh
    return changed


def _build_saved_games_for(
    store: CloudStore, room: Dict[str, Any], viewer_fid: str, is_host: bool
) -> List[Dict[str, Any]]:
    rows = store.list_matches_for_room(room["room_code"])
    players = room.get("players", [])
    out: List[Dict[str, Any]] = []

    for m in rows:
        gid = m["id"]
        active_inside = sum(
            1
            for p in players
            if p.get("current_game_id") == gid and not p.get("spectator")
        )
        snap = m.get("snapshot", {})
        factions_list = snap.get("factions", [])
        my_fac = next((f for f in factions_list if f.get("id") == viewer_fid), None)
        human_names = [f["name"] for f in factions_list if not f.get("is_ai")]
        mode = m.get("mode", "coop")
        mode_label = (
            "Person vs Person"
            if mode == "pvp"
            else "Co-op vs AI"
            if mode == "coop"
            else "Free-for-All"
        )
        shape = m.get("map_shape", "continents")
        status = snap.get("status", m.get("status", "playing"))
        my_tribe_id = my_fac.get("tribe_id") if my_fac else None

        out.append(
            {
                "id": gid,
                "number": m.get("number", 1),
                "mode": mode,
                "mode_label": mode_label,
                "map_size": m.get("map_size", "medium"),
                "map_shape": shape,
                "map_shape_name": MAP_SHAPES.get(shape, {}).get("name", shape),
                "ai_count": m.get("ai_count", 0),
                "cycle": snap.get("cycle_count", m.get("cycle", 1)),
                "status": status,
                "paused": status == "playing" and active_inside == 0,
                "active_players": active_inside,
                "created_at": m.get("created_at", ""),
                "human_names": human_names,
                "is_participant": my_fac is not None,
                "my_tribe_id": my_tribe_id,
                "my_tribe": TRIBES.get(my_tribe_id, {}).get("name") if my_tribe_id else None,
                "my_color": my_fac.get("color") if my_fac else None,
                "my_score": my_fac.get("score", 0) if my_fac else None,
                "my_alive": my_fac.get("alive", False) if my_fac else False,
                "can_delete": is_host or viewer_fid == m.get("creator_faction_id"),
            }
        )
    return out


def _build_lobby_payload(
    store: CloudStore, room: Dict[str, Any], sess: Dict[str, Any], share_url: str
) -> Dict[str, Any]:
    players_out = []
    is_viewer_host = False
    match_nums: Dict[str, int] = {}
    for m in store.list_matches_for_room(room["room_code"]):
        match_nums[m["id"]] = m.get("number", 1)

    for p in room.get("players", []):
        if p["token"] == sess["token"]:
            is_viewer_host = bool(p.get("is_host"))
        tid = p.get("tribe_id", "solaris")
        if tid not in TRIBES:
            tid = "solaris"
        cur_gid = p.get("current_game_id")
        players_out.append(
            {
                "faction_id": p["faction_id"],
                "name": p["name"],
                "tribe_id": tid,
                "tribe_name": TRIBES[tid]["name"],
                "color": TRIBES[tid]["color"],
                "ready": bool(p.get("ready", False)),
                "is_host": bool(p.get("is_host", False)),
                "connected": True,
                "spectator": bool(p.get("spectator", False)),
                "in_match_number": match_nums.get(cur_gid) if cur_gid else None,
            }
        )

    cur_gid = sess.get("current_game_id")
    return {
        "type": "lobby_state",
        "room_code": room["room_code"],
        "in_game": bool(cur_gid and cur_gid in match_nums),
        "current_game_id": cur_gid,
        "lan_url": share_url,
        "settings": room.get("settings") or default_room_settings(),
        "players": players_out,
        "saved_games": _build_saved_games_for(
            store, room, sess["faction_id"], is_viewer_host
        ),
    }


def _tick_and_serialize_match(
    store: CloudStore,
    match_row: Dict[str, Any],
    viewer_fid: Optional[str],
    spectator: bool,
    advance_clock: bool = True,
) -> Tuple[Dict[str, Any], List[Dict[str, Any]]]:
    """Hydrate GameEngine from Supabase snapshot, advance tick + AI if due, and serialize for viewer."""
    eng = GameEngine.from_snapshot(match_row["snapshot"])
    now_epoch = time.time()
    last_epoch = float(match_row.get("last_tick_epoch") or now_epoch)
    dt = max(0.0, min(5.5, now_epoch - last_epoch))

    mutated = False
    new_log_events: List[Dict[str, Any]] = []

    if advance_clock and eng.status == "playing" and dt >= 1.1:
        cycled = eng.tick(dt)
        ai_acted = False
        has_ai = any(f.is_ai and f.alive for f in eng.factions.values())
        if has_ai:
            ai = AIController(eng)
            now_mono = time.monotonic()
            for fid in ai.next_think_at:
                ai.next_think_at[fid] = now_mono - 0.1
            if ai.step():
                ai_acted = True

        match_row["last_tick_epoch"] = now_epoch
        mutated = cycled or ai_acted or dt >= 2.2

    if eng.pending_announcements:
        logs = list(match_row.get("battle_logs", []))
        for note in eng.pending_announcements:
            entry = {
                "id": uuid.uuid4().hex[:10],
                "text": note,
                "ts": time.strftime("%H:%M:%S"),
            }
            logs.append(entry)
            new_log_events.append({"type": "battle_log", "entry": entry})
        match_row["battle_logs"] = logs[-80:]
        eng.pending_announcements.clear()
        mutated = True

    fx_batch = list(eng.pending_fx)
    eng.pending_fx.clear()

    if mutated:
        match_row["status"] = eng.status
        match_row["cycle"] = eng.cycle_count
        match_row["snapshot"] = eng.to_snapshot()
        store.upsert_match(match_row)

    eff_viewer = (
        viewer_fid if (not spectator and viewer_fid in eng.factions) else None
    )
    game_payload = eng.serialize_for_faction(eff_viewer, fx_batch)
    game_payload["game_id"] = match_row["id"]
    game_payload["match_number"] = match_row.get("number", 1)
    return game_payload, new_log_events


@online_router.get("/config")
async def api_config(req: Request, room: Optional[str] = None):
    rc = clean_room_code(room)
    online_mode = is_online_serverless_mode()
    return {
        "transport": "online" if online_mode else "lan_ws",
        "room_code": rc,
        "supabase_connected": cloud_store.is_supabase_configured,
        "supabase_url": cloud_store.supabase_url if cloud_store.anon_key else "",
        "supabase_anon_key": cloud_store.anon_key,
        "share_url": _share_url_for(req, rc),
    }


@online_router.post("/online/connect")
async def online_connect(req: Request, body: Dict[str, Any]):
    rc = clean_room_code(body.get("room_code"))
    token = str(body.get("token") or "").strip()
    req_name = str(body.get("name") or "").strip()[:20]
    now_epoch = time.time()

    room = _ensure_room(cloud_store, rc)
    sess = cloud_store.get_session_by_token(token) if token else None

    if not sess:
        new_token = token or uuid.uuid4().hex
        used_tribes = {
            p.get("tribe_id")
            for p in room.get("players", [])
            if not p.get("current_game_id")
        }
        default_tribe = next(
            (tid for tid in TRIBES if tid not in used_tribes), "solaris"
        )
        player_idx = len(room.get("players", [])) + 1
        sess = {
            "token": new_token,
            "faction_id": f"p_{uuid.uuid4().hex[:6]}",
            "recovery_code": _generate_recovery_code(),
            "name": req_name or f"Commander {player_idx}",
            "tribe_id": default_tribe,
            "room_code": rc,
            "current_game_id": None,
            "spectator": False,
        }
    else:
        sess["room_code"] = rc
        if req_name and not sess.get("current_game_id"):
            sess["name"] = req_name
        if sess.get("current_game_id"):
            m_check = cloud_store.get_match(sess["current_game_id"])
            if not m_check or m_check.get("room_code") != rc:
                sess["current_game_id"] = None
                sess["spectator"] = False

    sess = cloud_store.upsert_session(sess)
    _sync_player_into_room(room, sess, now_epoch)
    room = cloud_store.upsert_room(room)

    me_room_entry = next(
        (p for p in room["players"] if p["token"] == sess["token"]), {}
    )
    share_url = _share_url_for(req, rc)

    active_match = (
        cloud_store.get_match(sess["current_game_id"])
        if sess.get("current_game_id")
        else None
    )

    welcome_msg = {
        "type": "welcome",
        "token": sess["token"],
        "faction_id": sess["faction_id"],
        "recovery_code": sess["recovery_code"],
        "room_code": rc,
        "name": sess["name"],
        "tribe_id": sess["tribe_id"],
        "is_host": bool(me_room_entry.get("is_host", False)),
        "spectator": bool(sess.get("spectator", False)),
        "lan_url": share_url,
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
            f"Match #{active_match['number']} Chat"
            if active_match
            else f"Room {rc} Chat"
        ),
        "chat_history": (
            active_match.get("chat_history", [])
            if active_match
            else room.get("chat_history", [])
        ),
        "battle_logs": active_match.get("battle_logs", []) if active_match else [],
    }

    events: List[Dict[str, Any]] = [
        welcome_msg,
        _build_lobby_payload(cloud_store, room, sess, share_url),
    ]

    if active_match:
        g_state, log_evts = _tick_and_serialize_match(
            cloud_store,
            active_match,
            sess["faction_id"],
            bool(sess.get("spectator")),
            advance_clock=True,
        )
        events.extend(log_evts)
        events.append(g_state)

    cloud_store.broadcast_room_event(rc, "room_sync", {"ts": now_epoch})
    return {"ok": True, "events": events}


@online_router.post("/online/restore")
async def online_restore(req: Request, body: Dict[str, Any]):
    code = str(body.get("recovery_code") or "").strip().upper()
    sess = cloud_store.get_session_by_recovery_code(code)
    if not sess:
        return {
            "ok": False,
            "events": [
                {
                    "type": "toast",
                    "level": "error",
                    "text": f"No saved Commander session found for code '{code}'.",
                }
            ],
        }

    target_room = clean_room_code(body.get("room_code") or sess.get("room_code"))
    resp = await online_connect(
        req,
        {
            "token": sess["token"],
            "name": sess["name"],
            "room_code": target_room,
        },
    )
    resp["events"].append(
        {
            "type": "toast",
            "level": "info",
            "text": f"✓ Restored Commander {sess['name']} ({code})!",
        }
    )
    return resp


@online_router.post("/online/sync")
async def online_sync(req: Request, body: Dict[str, Any]):
    token = str(body.get("token") or "").strip()
    rc = clean_room_code(body.get("room_code"))
    sess = cloud_store.get_session_by_token(token)
    if not sess:
        return await online_connect(req, {"token": token, "room_code": rc})

    now_epoch = time.time()
    room = _ensure_room(cloud_store, rc)
    if _sync_player_into_room(room, sess, now_epoch):
        room = cloud_store.upsert_room(room)

    share_url = _share_url_for(req, rc)
    events: List[Dict[str, Any]] = []

    cur_gid = sess.get("current_game_id")
    if cur_gid:
        m_row = cloud_store.get_match(cur_gid)
        if m_row:
            g_state, log_evts = _tick_and_serialize_match(
                cloud_store,
                m_row,
                sess["faction_id"],
                bool(sess.get("spectator")),
                advance_clock=True,
            )
            events.extend(log_evts)
            events.append(g_state)
            events.append(
                {
                    "type": "sync_chat_snapshot",
                    "scope": f"Match #{m_row.get('number', 1)} Chat",
                    "messages": m_row.get("chat_history", []),
                    "logs": m_row.get("battle_logs", []),
                }
            )
            return {"ok": True, "events": events}
        sess["current_game_id"] = None
        cloud_store.upsert_session(sess)

    events.append(_build_lobby_payload(cloud_store, room, sess, share_url))
    events.append(
        {
            "type": "sync_chat_snapshot",
            "scope": f"Room {rc} Chat",
            "messages": room.get("chat_history", []),
        }
    )
    return {"ok": True, "events": events}


@online_router.post("/online/send")
async def online_send(req: Request, body: Dict[str, Any]):
    token = str(body.get("token") or "").strip()
    rc = clean_room_code(body.get("room_code"))
    payload = body.get("payload") or {}
    msg_type = payload.get("type")

    sess = cloud_store.get_session_by_token(token)
    if not sess:
        return await online_connect(req, {"token": token, "room_code": rc})

    now_epoch = time.time()
    room = _ensure_room(cloud_store, rc)
    _sync_player_into_room(room, sess, now_epoch)
    me_entry = next(
        (p for p in room["players"] if p["token"] == sess["token"]), None
    )
    share_url = _share_url_for(req, rc)
    events: List[Dict[str, Any]] = []

    # 1. CHAT
    if msg_type == "chat":
        raw_text = str(payload.get("text", "")).strip()[:240]
        if raw_text:
            tribe = TRIBES.get(sess["tribe_id"], TRIBES["solaris"])
            cmsg = {
                "id": uuid.uuid4().hex[:10],
                "sender": sess["name"][:24],
                "text": raw_text,
                "color": tribe["color"],
                "tribe": tribe["name"] if not sess.get("spectator") else "Spectator",
                "ts": time.strftime("%H:%M:%S"),
            }
            if sess.get("current_game_id"):
                m_row = cloud_store.get_match(sess["current_game_id"])
                if m_row:
                    hist = list(m_row.get("chat_history", []))
                    hist.append(cmsg)
                    m_row["chat_history"] = hist[-100:]
                    cloud_store.upsert_match(m_row)
            else:
                hist = list(room.get("chat_history", []))
                hist.append(cmsg)
                room["chat_history"] = hist[-100:]
                room = cloud_store.upsert_room(room)

            events.append({"type": "chat_message", "message": cmsg})
            cloud_store.broadcast_room_event(rc, "chat", {"message": cmsg, "game_id": sess.get("current_game_id")})
        return {"ok": True, "events": events}

    # 2. UPDATE PROFILE & MARK READY
    if msg_type == "update_profile":
        if not sess.get("current_game_id"):
            new_name = str(payload.get("name", sess["name"])).strip()[:20]
            if new_name:
                sess["name"] = new_name
            new_tribe = str(payload.get("tribe_id", sess["tribe_id"]))
            if new_tribe in TRIBES:
                sess["tribe_id"] = new_tribe
            if me_entry:
                me_entry["name"] = sess["name"]
                me_entry["tribe_id"] = sess["tribe_id"]
                if "ready" in payload:
                    me_entry["ready"] = bool(payload["ready"])
            sess = cloud_store.upsert_session(sess)
            room = cloud_store.upsert_room(room)
            events.append(_build_lobby_payload(cloud_store, room, sess, share_url))
            cloud_store.broadcast_room_event(rc, "room_sync", {"ts": now_epoch})
        return {"ok": True, "events": events}

    # 3. UPDATE LOBBY SETTINGS (HOST ONLY)
    if msg_type == "update_settings":
        if me_entry and me_entry.get("is_host") and not sess.get("current_game_id"):
            settings = dict(room.get("settings") or default_room_settings())
            if payload.get("mode") in ("pvp", "coop", "ffa"):
                settings["mode"] = payload["mode"]
            if payload.get("win_condition") in ("domination", "glory"):
                settings["win_condition"] = payload["win_condition"]
            if payload.get("map_size") in MAP_SIZES:
                settings["map_size"] = payload["map_size"]
            if payload.get("map_shape") in MAP_SHAPES:
                settings["map_shape"] = payload["map_shape"]
            if "ai_count" in payload:
                raw_ai = int(payload["ai_count"])
                if settings["mode"] == "pvp":
                    settings["ai_count"] = 0
                elif settings["mode"] == "coop":
                    settings["ai_count"] = max(1, min(5, raw_ai or 3))
                else:
                    settings["ai_count"] = max(0, min(5, raw_ai))
            if payload.get("ai_difficulty") in ("easy", "normal", "hard"):
                settings["ai_difficulty"] = payload["ai_difficulty"]

            room["settings"] = settings
            room = cloud_store.upsert_room(room)
            events.append(_build_lobby_payload(cloud_store, room, sess, share_url))
            cloud_store.broadcast_room_event(rc, "room_sync", {"ts": now_epoch})
        return {"ok": True, "events": events}

    # 4. START NEW MATCH (WITH STRICT MARK READY CHECK!)
    if msg_type == "start_game":
        if not me_entry or not me_entry.get("is_host"):
            return {"ok": False, "events": [{"type": "toast", "level": "error", "text": "Only the Room Host can launch a match."}]}

        lobby_players = [
            p for p in room.get("players", []) if not p.get("current_game_id")
        ]
        settings = room.get("settings") or default_room_settings()
        mode = settings.get("mode", "coop")
        ai_count = 0 if mode == "pvp" else int(settings.get("ai_count", 3))

        if (mode == "pvp" or ai_count == 0) and len(lobby_players) < 2:
            return {"ok": False, "events": [{"type": "toast", "level": "error", "text": "Person vs Person requires at least 2 players in the room!"}]}

        unready = [
            p["name"]
            for p in lobby_players
            if not p.get("is_host") and not p.get("ready")
        ]
        if unready:
            return {
                "ok": False,
                "events": [
                    {
                        "type": "toast",
                        "level": "error",
                        "text": f"Cannot start yet! Waiting for {', '.join(unready)} to click Mark Ready.",
                    }
                ],
            }

        players_cfg = [
            {
                "faction_id": p["faction_id"],
                "name": p["name"],
                "tribe_id": p["tribe_id"],
                "token": p["token"],
            }
            for p in lobby_players
        ]
        eng = GameEngine(
            players_config=players_cfg,
            map_size_key=settings.get("map_size", "medium"),
            map_shape=settings.get("map_shape", "continents"),
            mode=mode,
            win_condition=settings.get("win_condition", "domination"),
            ai_count=ai_count,
            ai_difficulty=settings.get("ai_difficulty", "normal"),
        )

        match_num = int(room.get("match_counter", 0)) + 1
        room["match_counter"] = match_num
        gid = f"match_{uuid.uuid4().hex[:8]}"
        start_log = {
            "id": uuid.uuid4().hex[:10],
            "text": f"🌍 Match #{match_num} started in Room {rc}!",
            "ts": time.strftime("%H:%M:%S"),
        }
        match_row = {
            "id": gid,
            "room_code": rc,
            "number": match_num,
            "creator_faction_id": sess["faction_id"],
            "mode": mode,
            "map_size": settings.get("map_size", "medium"),
            "map_shape": settings.get("map_shape", "continents"),
            "ai_count": ai_count,
            "status": "playing",
            "cycle": 1,
            "last_tick_epoch": now_epoch,
            "snapshot": eng.to_snapshot(),
            "chat_history": [],
            "battle_logs": [start_log],
            "created_at": time.strftime("%H:%M:%S"),
        }
        cloud_store.upsert_match(match_row)

        # Move all participating lobby players into the new match
        for p in room["players"]:
            if not p.get("current_game_id"):
                p["current_game_id"] = gid
                p["ready"] = False
                p["spectator"] = False
                p_sess = cloud_store.get_session_by_token(p["token"])
                if p_sess:
                    p_sess["current_game_id"] = gid
                    p_sess["spectator"] = False
                    cloud_store.upsert_session(p_sess)

        sess["current_game_id"] = gid
        sess["spectator"] = False
        _sync_player_into_room(room, sess, now_epoch)
        room = cloud_store.upsert_room(room)

        g_state = eng.serialize_for_faction(sess["faction_id"], [])
        g_state["game_id"] = gid
        g_state["match_number"] = match_num

        events.extend(
            [
                {"type": "chat_reset", "scope": f"Match #{match_num} Chat", "messages": []},
                {"type": "battle_logs_reset", "logs": [start_log]},
                _build_lobby_payload(cloud_store, room, sess, share_url),
                g_state,
            ]
        )
        cloud_store.broadcast_room_event(rc, "match_started", {"game_id": gid})
        return {"ok": True, "events": events}

    # 5. SAVE & RETURN TO LOBBY (CONTINUE MODE)
    if msg_type in ("leave_to_lobby", "return_lobby"):
        old_gid = sess.get("current_game_id")
        sess["current_game_id"] = None
        sess["spectator"] = False
        if me_entry:
            me_entry["current_game_id"] = None
            me_entry["ready"] = False
            me_entry["spectator"] = False
        sess = cloud_store.upsert_session(sess)
        _sync_player_into_room(room, sess, now_epoch)
        room = cloud_store.upsert_room(room)

        events.extend(
            [
                {"type": "chat_reset", "scope": f"Room {rc} Chat", "messages": room.get("chat_history", [])},
                {"type": "battle_logs_reset", "logs": []},
                _build_lobby_payload(cloud_store, room, sess, share_url),
                {"type": "toast", "level": "info", "text": "Match saved to cloud Continue Mode!"},
            ]
        )
        cloud_store.broadcast_room_event(rc, "room_sync", {"left_game": old_gid})
        return {"ok": True, "events": events}

    # 6. CONTINUE / RESUME SAVED MATCH
    if msg_type == "continue_game":
        gid = str(payload.get("game_id") or "")
        m_row = cloud_store.get_match(gid)
        if not m_row:
            return {"ok": False, "events": [{"type": "toast", "level": "error", "text": "Saved match no longer exists."}]}

        snap_fids = {f["id"] for f in m_row.get("snapshot", {}).get("factions", [])}
        is_part = sess["faction_id"] in snap_fids
        sess["current_game_id"] = gid
        sess["spectator"] = not is_part
        if me_entry:
            me_entry["current_game_id"] = gid
            me_entry["ready"] = False
            me_entry["spectator"] = not is_part

        # Reset last_tick_epoch on resume so paused time doesn't jump ahead
        m_row["last_tick_epoch"] = now_epoch
        cloud_store.upsert_match(m_row)
        sess = cloud_store.upsert_session(sess)
        _sync_player_into_room(room, sess, now_epoch)
        room = cloud_store.upsert_room(room)

        g_state, _ = _tick_and_serialize_match(
            cloud_store, m_row, sess["faction_id"], not is_part, advance_clock=False
        )
        events.extend(
            [
                {
                    "type": "chat_reset",
                    "scope": f"Match #{m_row['number']} Chat",
                    "messages": m_row.get("chat_history", []),
                },
                {"type": "battle_logs_reset", "logs": m_row.get("battle_logs", [])},
                _build_lobby_payload(cloud_store, room, sess, share_url),
                g_state,
                {
                    "type": "toast",
                    "level": "info",
                    "text": f"Resumed Match #{m_row['number']}!",
                },
            ]
        )
        cloud_store.broadcast_room_event(rc, "room_sync", {"resumed": gid})
        return {"ok": True, "events": events}

    # 7. DELETE SAVED MATCH
    if msg_type == "delete_game":
        gid = str(payload.get("game_id") or "")
        m_row = cloud_store.get_match(gid)
        if m_row and (
            (me_entry and me_entry.get("is_host"))
            or sess["faction_id"] == m_row.get("creator_faction_id")
        ):
            cloud_store.delete_match(gid)
            for p in room["players"]:
                if p.get("current_game_id") == gid:
                    p["current_game_id"] = None
                    p["spectator"] = False
            room = cloud_store.upsert_room(room)
            events.append(_build_lobby_payload(cloud_store, room, sess, share_url))
            events.append({"type": "toast", "level": "info", "text": f"Closed Match #{m_row.get('number', '')}."})
            cloud_store.broadcast_room_event(rc, "room_sync", {"deleted": gid})
        return {"ok": True, "events": events}

    # 8. IN-GAME ACTIONS
    if msg_type == "action" and sess.get("current_game_id"):
        if sess.get("spectator"):
            return {"ok": False, "events": [{"type": "toast", "level": "warn", "text": "Spectators cannot issue commands."}]}

        m_row = cloud_store.get_match(sess["current_game_id"])
        if not m_row:
            return {"ok": False, "events": [{"type": "toast", "level": "error", "text": "Match not found."}]}

        eng = GameEngine.from_snapshot(m_row["snapshot"])
        fid = sess["faction_id"]
        act = payload.get("action")
        ok, info = False, "Unknown command."

        if act == "move":
            ok, info = eng.move_unit(
                fid, str(payload.get("unit_id")), int(payload.get("x")), int(payload.get("y"))
            )
        elif act == "attack":
            ok, info = eng.attack_unit(
                fid, str(payload.get("unit_id")), str(payload.get("target_id"))
            )
        elif act == "heal":
            ok, info = eng.heal_unit(fid, str(payload.get("unit_id")))
        elif act == "promote":
            ok, info = eng.promote_unit(fid, str(payload.get("unit_id")))
        elif act == "capture":
            ok, info = eng.capture_city(fid, str(payload.get("unit_id")))
        elif act == "explore_ruin":
            ok, info = eng.explore_ruin(fid, str(payload.get("unit_id")))
        elif act == "harvest":
            ok, info = eng.harvest_tile(
                fid, int(payload.get("x")), int(payload.get("y")), str(payload.get("harvest_id"))
            )
        elif act == "train":
            ok, info = eng.train_unit(
                fid, str(payload.get("city_id")), str(payload.get("unit_type"))
            )
        elif act == "summon_hero":
            sx = int(payload["x"]) if "x" in payload and payload["x"] is not None else None
            sy = int(payload["y"]) if "y" in payload and payload["y"] is not None else None
            ok, info = eng.summon_hero(fid, str(payload.get("hero_id")), sx, sy)
        elif act == "disband":
            ok, info = eng.disband_unit(fid, str(payload.get("unit_id")))
        elif act == "destroy_sanctum":
            ok, info = eng.destroy_sanctum(fid, int(payload.get("x")), int(payload.get("y")))
        elif act == "build_road":
            ok, info = eng.build_road(fid, int(payload.get("x")), int(payload.get("y")))
        elif act == "use_ability":
            ok, info = eng.use_hero_ability(fid, str(payload.get("unit_id")))
        elif act == "research":
            ok, info = eng.research_tech(fid, str(payload.get("tech_id")))

        if not ok:
            return {"ok": False, "events": [{"type": "toast", "level": "warn", "text": info}]}

        if eng.pending_announcements:
            logs = list(m_row.get("battle_logs", []))
            for note in eng.pending_announcements:
                entry = {
                    "id": uuid.uuid4().hex[:10],
                    "text": note,
                    "ts": time.strftime("%H:%M:%S"),
                }
                logs.append(entry)
                events.append({"type": "battle_log", "entry": entry})
            m_row["battle_logs"] = logs[-80:]
            eng.pending_announcements.clear()

        fx_batch = list(eng.pending_fx)
        eng.pending_fx.clear()

        m_row["status"] = eng.status
        m_row["cycle"] = eng.cycle_count
        m_row["snapshot"] = eng.to_snapshot()
        cloud_store.upsert_match(m_row)

        g_state = eng.serialize_for_faction(fid, fx_batch)
        g_state["game_id"] = m_row["id"]
        g_state["match_number"] = m_row.get("number", 1)
        events.append(g_state)

        cloud_store.broadcast_room_event(
            rc, "game_action", {"game_id": m_row["id"], "fx": fx_batch}
        )
        return {"ok": True, "events": events}

    return {"ok": True, "events": events}
