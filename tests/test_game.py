"""End-to-end tests for PolyRealms LAN: 24 Bespoke Heroes, Corner Capitals, Map Shapes, Strict Ready & Continue Mode."""

import asyncio
import time
import unittest
from collections import deque
from typing import Any, Dict, List

from backend.ai import AIController
from backend.data import HEROES, MAP_SHAPES, TRIBES
from backend.engine import INCOME_INTERVAL, GameEngine
from backend.main import LANGameServer, app, is_lan_address


class FakeWebSocket:
    def __init__(self) -> None:
        self.sent: List[Dict[str, Any]] = []

    async def send_json(self, payload: Dict[str, Any]) -> None:
        self.sent.append(payload)


class PolyRealmsTests(unittest.TestCase):
    def test_lan_ip_guard(self) -> None:
        self.assertTrue(is_lan_address("127.0.0.1"))
        self.assertTrue(is_lan_address("::1"))
        self.assertTrue(is_lan_address("192.168.1.42"))
        self.assertTrue(is_lan_address("10.0.0.15"))
        self.assertTrue(is_lan_address("172.16.5.9"))
        self.assertTrue(is_lan_address("fe80::1%en0"))
        self.assertFalse(is_lan_address("8.8.8.8"))
        self.assertFalse(is_lan_address("1.1.1.1"))
        self.assertFalse(is_lan_address("203.0.113.5"))
        self.assertFalse(is_lan_address(""))

    def test_24_truly_unique_heroes_and_abilities(self) -> None:
        self.assertEqual(len(HEROES), 24)
        seen_classes = set()
        seen_abilities = set()
        for tid, tspec in TRIBES.items():
            self.assertEqual(len(tspec["heroes"]), 4)
            for hid in tspec["heroes"]:
                h = HEROES[hid]
                self.assertEqual(h["tribe_id"], tid)
                self.assertNotIn(h["class_name"], seen_classes)
                self.assertNotIn(h["ability_id"], seen_abilities)
                seen_classes.add(h["class_name"])
                seen_abilities.add(h["ability_id"])

        # Summon & cast Crimsonvale's Shadow Assassin + Obsidian's Arch-Lich via separate Hero Sanctums!
        eng = GameEngine(
            players_config=[
                {"faction_id": "p1", "name": "Kuro", "tribe_id": "crimsonvale"},
                {"faction_id": "p2", "name": "Mal", "tribe_id": "obsidian"},
            ],
            map_size_key="small",
            map_shape="continents",
            mode="pvp",
            ai_count=0,
        )
        eng.factions["p1"].stars = 80
        eng.factions["p2"].stars = 80
        p1_cap = eng.get_faction_cities("p1")[0]
        p2_cap = eng.get_faction_cities("p2")[0]

        # Heroes CANNOT be summoned without a separate Hero Sanctum establishment!
        ok_no_sanctum, _ = eng.summon_hero("p1", "crimsonvale_assassin")
        self.assertFalse(ok_no_sanctum)

        # Unlock Spirit Recycling -> Hall of Legends & build Hero Sanctums on territory tiles
        for fid, cap in [("p1", p1_cap), ("p2", p2_cap)]:
            eng.factions[fid].techs.update(["free_spirit", "hero_sanctum"])
            sx, sy = next(
                (nx, ny)
                for nx, ny in eng._neighbors(cap.x, cap.y, 1)
                if eng.grid[ny][nx].territory_owner == fid
                and eng.grid[ny][nx].city_id is None
                and eng.grid[ny][nx].terrain in ("field", "forest", "sand", "mountain", "swamp")
            )
            eng.grid[sy][sx].ruin = False
            ok_sanc, msg_sanc = eng.harvest_tile(fid, sx, sy, "build_sanctum")
            self.assertTrue(ok_sanc, msg_sanc)

        # Attempting to build a 2nd Hero Sanctum while 1 exists MUST fail!
        p1_sanc = eng.get_faction_sanctums("p1")[0]
        second_tile = next(
            (nx, ny)
            for nx, ny in eng._neighbors(p1_cap.x, p1_cap.y, 1)
            if (nx, ny) != p1_sanc
            and eng.grid[ny][nx].territory_owner == "p1"
            and eng.grid[ny][nx].city_id is None
            and eng.grid[ny][nx].terrain in ("field", "forest", "sand", "mountain", "swamp")
        )
        eng.grid[second_tile[1]][second_tile[0]].ruin = False
        ok_dup, _ = eng.harvest_tile("p1", second_tile[0], second_tile[1], "build_sanctum")
        self.assertFalse(ok_dup)

        # Destroying the existing Sanctum allows placing it at the new tile!
        ok_destroy, _ = eng.destroy_sanctum("p1", p1_sanc[0], p1_sanc[1])
        self.assertTrue(ok_destroy)
        self.assertEqual(len(eng.get_faction_sanctums("p1")), 0)
        ok_relocate, _ = eng.harvest_tile("p1", second_tile[0], second_tile[1], "build_sanctum")
        self.assertTrue(ok_relocate)
        self.assertEqual(eng.get_faction_sanctums("p1"), [second_tile])

        ok_sum1, _ = eng.summon_hero("p1", "crimsonvale_assassin")
        ok_sum2, _ = eng.summon_hero("p2", "obsidian_lich")
        self.assertTrue(ok_sum1)
        self.assertTrue(ok_sum2)

        assassin = next(u for u in eng.units.values() if u.hero_id == "crimsonvale_assassin")
        lich = next(u for u in eng.units.values() if u.hero_id == "obsidian_lich")

        # Place an enemy warrior near Assassin, wound it, and execute!
        victim = eng._spawn_unit_internal(
            unit_type="warrior",
            owner="p2",
            x=assassin.x,
            y=min(eng.size - 2, assassin.y + 1),
            home_city_id=p2_cap.id,
            ready_at=time.monotonic(),
        )
        victim.hp = 9
        eng.reveal_around("p1", victim.x, victim.y, radius=2)
        assassin.ready_at = time.monotonic() + 5.0
        assassin.ability_ready_at = time.monotonic() - 1.0
        ok_exec, _ = eng.use_hero_ability("p1", assassin.id)
        self.assertTrue(ok_exec)
        self.assertNotIn(victim.id, eng.units)
        # Execute kill resets Assassin's move cooldown!
        self.assertLessEqual(assassin.ready_at, time.monotonic() + 0.05)

        # Arch-Lich (Flying!) drains & raises a slain enemy into a friendly Warrior!
        prey_x = max(1, lich.x - 1)
        prey_y = lich.y
        eng.grid[prey_y][prey_x].terrain = "field"
        if eng.unit_at(prey_x, prey_y):
            del eng.units[eng.unit_at(prey_x, prey_y).id]
        prey = eng._spawn_unit_internal(
            unit_type="warrior",
            owner="p1",
            x=prey_x,
            y=prey_y,
            home_city_id=p1_cap.id,
            ready_at=time.monotonic(),
        )
        prey.hp = 4
        lich.ability_ready_at = time.monotonic() - 1.0
        ok_soul, _ = eng.use_hero_ability("p2", lich.id)
        self.assertTrue(ok_soul)
        risen = eng.unit_at(prey_x, prey_y)
        self.assertIsNotNone(risen)
        self.assertEqual(risen.owner, "p2")

    def test_4_player_corner_capitals_and_map_shapes(self) -> None:
        players = [
            {"faction_id": "p1", "name": "NW", "tribe_id": "solaris"},
            {"faction_id": "p2", "name": "SE", "tribe_id": "frostheim"},
            {"faction_id": "p3", "name": "NE", "tribe_id": "dunewind"},
            {"faction_id": "p4", "name": "SW", "tribe_id": "obsidian"},
        ]
        eng_corners = GameEngine(
            players_config=players,
            map_size_key="small",
            map_shape="continents",
            mode="pvp",
            ai_count=0,
        )
        s = eng_corners.size
        cap_coords = {
            (c.x, c.y) for c in eng_corners.cities.values() if c.is_capital
        }
        self.assertEqual(
            cap_coords,
            {(1, 1), (s - 2, s - 2), (s - 2, 1), (1, s - 2)},
        )

        # Verify every map shape creates valid land-connected routes between capitals!
        for shape_key in MAP_SHAPES:
            eng = GameEngine(
                players_config=players,
                map_size_key="small",
                map_shape=shape_key,
                mode="pvp",
                ai_count=0,
            )
            caps = [(c.x, c.y) for c in eng.cities.values() if c.is_capital]
            self.assertEqual(len(caps), 4)
            start = caps[0]
            visited = {start}
            q = deque([start])
            while q:
                cx, cy = q.popleft()
                for nx, ny in eng._neighbors(cx, cy, 1):
                    if (nx, ny) not in visited and eng.grid[ny][nx].terrain not in (
                        "water",
                        "void",
                        "chasm",
                    ):
                        visited.add((nx, ny))
                        q.append((nx, ny))
            for target_cap in caps[1:]:
                self.assertIn(
                    target_cap,
                    visited,
                    f"Capital {target_cap} not reachable over land in shape '{shape_key}'",
                )

    def test_engine_world_actions_and_scoring(self) -> None:
        players = [
            {"faction_id": "p1", "name": "Alice", "tribe_id": "solaris"},
            {"faction_id": "p2", "name": "Bob", "tribe_id": "dunewind"},
        ]
        eng = GameEngine(
            players_config=players,
            map_size_key="medium",
            mode="coop",
            win_condition="domination",
            ai_count=2,
            ai_difficulty="normal",
        )
        self.assertEqual(len(eng.factions), 4)
        self.assertTrue(eng.are_allied("p1", "p2"))
        self.assertFalse(eng.are_allied("p1", "ai_1"))

        p1_cap = eng.get_faction_cities("p1")[0]
        fruit_tiles = [
            (nx, ny)
            for nx, ny in eng._neighbors(p1_cap.x, p1_cap.y, 1)
            if eng.grid[ny][nx].resource == "fruit"
            and eng.grid[ny][nx].territory_owner == "p1"
        ]
        self.assertGreaterEqual(len(fruit_tiles), 2)
        eng.factions["p1"].stars = 10
        ok1, _ = eng.harvest_tile("p1", fruit_tiles[0][0], fruit_tiles[0][1], "harvest_fruit")
        ok2, _ = eng.harvest_tile("p1", fruit_tiles[1][0], fruit_tiles[1][1], "harvest_fruit")
        self.assertTrue(ok1 and ok2)
        self.assertEqual(p1_cap.level, 2)

        before_stars = eng.factions["p1"].stars
        cycled = eng.tick(INCOME_INTERVAL + 0.1)
        self.assertTrue(cycled)
        self.assertGreater(eng.factions["p1"].stars, before_stars)

    def test_ai_autonomous_decisions(self) -> None:
        eng = GameEngine(
            players_config=[{"faction_id": "p1", "name": "Solo", "tribe_id": "obsidian"}],
            map_size_key="small",
            map_shape="lanes",
            mode="ffa",
            ai_count=2,
            ai_difficulty="hard",
        )
        ai = AIController(eng)
        for fid in ai.next_think_at:
            ai.next_think_at[fid] = time.monotonic() - 1.0
        acted = ai.step()
        self.assertTrue(acted)

    def test_strict_mark_ready_and_pvp_validation(self) -> None:
        async def run_pvp() -> None:
            srv = LANGameServer()
            srv.settings["mode"] = "pvp"
            srv.settings["ai_count"] = 0
            ws1 = FakeWebSocket()
            s1 = await srv.register_or_reconnect(ws1, "tok_p1", "Duelist1")
            ok_solo, _ = await srv.start_match(s1)
            self.assertFalse(ok_solo)

            # Second LAN player connects (ready=False by default) -> MUST BLOCK start_match!
            ws2 = FakeWebSocket()
            s2 = await srv.register_or_reconnect(ws2, "tok_p2", "Duelist2")
            self.assertFalse(s2.ready)
            ok_unready, err_msg = await srv.start_match(s1)
            self.assertFalse(ok_unready)
            self.assertIn("Mark Ready", err_msg)

            # Now Player 2 clicks Mark Ready -> match starts cleanly!
            s2.ready = True
            ok_duel, _ = await srv.start_match(s1)
            self.assertTrue(ok_duel)
            self.assertIsNotNone(srv.engine)
            self.assertEqual(len(srv.engine.factions), 2)

        asyncio.run(run_pvp())

    def test_leave_to_lobby_create_second_game_and_continue(self) -> None:
        async def run_continue() -> None:
            srv = LANGameServer()
            ws = FakeWebSocket()
            s1 = await srv.register_or_reconnect(ws, "tok_cmdr", "Justin")
            s1.tribe_id = "solaris"

            ok1, _ = await srv.start_match(s1)
            self.assertTrue(ok1)
            match1_id = s1.current_game_id
            self.assertIsNotNone(match1_id)

            ok_leave, _ = await srv.leave_to_lobby(s1)
            self.assertTrue(ok_leave)
            lobby_snap = srv.get_lobby_payload_for(s1)
            self.assertFalse(lobby_snap["in_game"])
            self.assertEqual(len(lobby_snap["saved_games"]), 1)
            self.assertTrue(lobby_snap["saved_games"][0]["paused"])

            s1.tribe_id = "obsidian"
            ok2, _ = await srv.start_match(s1)
            self.assertTrue(ok2)
            match2_id = s1.current_game_id
            self.assertNotEqual(match1_id, match2_id)
            self.assertEqual(len(srv.games), 2)

            await srv.leave_to_lobby(s1)
            ok_cont, _ = await srv.continue_game(s1, match1_id)
            self.assertTrue(ok_cont)
            self.assertEqual(s1.current_game_id, match1_id)
            self.assertEqual(ws.sent[-1]["me"]["tribe_id"], "solaris")

        asyncio.run(run_continue())

    def test_asgi_http_and_websocket_handshake(self) -> None:
        async def run_asgi() -> None:
            responses: List[Dict[str, Any]] = []

            async def receive_http() -> Dict[str, Any]:
                return {"type": "http.request", "body": b"", "more_body": False}

            async def send_http(message: Dict[str, Any]) -> None:
                responses.append(message)

            scope_http = {
                "type": "http",
                "asgi": {"version": "3.0"},
                "http_version": "1.1",
                "method": "GET",
                "scheme": "http",
                "path": "/api/info",
                "raw_path": b"/api/info",
                "query_string": b"",
                "headers": [],
                "client": ("192.168.1.25", 54321),
                "server": ("192.168.1.10", 8000),
            }
            await app(scope_http, receive_http, send_http)
            self.assertEqual(responses[0]["status"], 200)

            in_q: asyncio.Queue[Dict[str, Any]] = asyncio.Queue()
            out_q: asyncio.Queue[Dict[str, Any]] = asyncio.Queue()
            await in_q.put({"type": "websocket.connect"})

            scope_ws = {
                "type": "websocket",
                "asgi": {"version": "3.0"},
                "scheme": "ws",
                "path": "/ws",
                "raw_path": b"/ws",
                "query_string": b"name=LANHero",
                "headers": [],
                "client": ("192.168.1.50", 55000),
                "server": ("192.168.1.10", 8000),
            }

            ws_task = asyncio.create_task(app(scope_ws, in_q.get, out_q.put))
            accept_msg = await asyncio.wait_for(out_q.get(), timeout=2.0)
            self.assertEqual(accept_msg["type"], "websocket.accept")

            welcome_raw = await asyncio.wait_for(out_q.get(), timeout=2.0)
            self.assertIn('"type":"welcome"', welcome_raw["text"].replace(" ", ""))

            await in_q.put({"type": "websocket.disconnect", "code": 1000})
            await asyncio.wait_for(ws_task, timeout=2.0)

        asyncio.run(run_asgi())

    def test_roads_capital_link_combat_buffs_and_disband(self) -> None:
        eng = GameEngine(
            players_config=[
                {"faction_id": "p1", "name": "Builder", "tribe_id": "solaris"},
                {"faction_id": "p2", "name": "Rival", "tribe_id": "obsidian"},
            ],
            map_size_key="small",
            map_shape="continents",
            mode="pvp",
            ai_count=0,
        )
        fac = eng.factions["p1"]
        fac.stars = 100

        # 1. ATK & DEF passive tech buffs (battlecraft +0.6 ATK, fortification +0.6 DEF)
        u1 = next(u for u in eng.units.values() if u.owner == "p1")
        base_atk = eng.get_unit_atk(u1)
        base_def = eng.get_unit_def(u1)
        fac.techs.update(["farming", "fortification", "climbing", "smithery", "battlecraft"])
        self.assertAlmostEqual(eng.get_unit_atk(u1), base_atk + 0.6, places=2)
        self.assertAlmostEqual(eng.get_unit_def(u1), base_def + 0.6, places=2)

        # 2. Imperial Roads: pave road connecting a second owned City to Capital (1, 1)
        cap = eng.get_faction_cities("p1")[0]
        self.assertEqual((cap.x, cap.y), (1, 1))
        # Claim or create a city at (4, 1) and clear land between (2,1) and (3,1)
        for rx in (2, 3, 4):
            eng.grid[1][rx].terrain = "field"
            eng.grid[1][rx].road = False
            eng.grid[1][rx].territory_owner = "p1"
        second_city = next(c for c in eng.cities.values() if c.owner is None)
        eng.grid[second_city.y][second_city.x].city_id = None
        second_city.x, second_city.y = 4, 1
        second_city.owner = "p1"
        eng.grid[1][4].city_id = second_city.id
        eng.reveal_around("p1", 3, 1, radius=3)

        fac.techs.update(["riding", "roads"])
        income_before = eng.get_stars_per_cycle("p1")
        pop_before = second_city.pop
        ok_r1, _ = eng.build_road("p1", 2, 1)
        ok_r2, _ = eng.build_road("p1", 3, 1)
        self.assertTrue(ok_r1 and ok_r2)
        self.assertTrue(second_city.connected_to_capital)
        self.assertGreater(second_city.pop + (second_city.level - 1) * 2, pop_before)
        self.assertGreater(eng.get_stars_per_cycle("p1"), income_before)

        # 3. Spirit Recycling: disband unit -> convert to Stars!
        fac.techs.add("free_spirit")
        stars_before = fac.stars
        ok_disband, _ = eng.disband_unit("p1", u1.id)
        self.assertTrue(ok_disband)
        self.assertNotIn(u1.id, eng.units)
        self.assertGreater(fac.stars, stars_before)

    def test_equal_neutral_villages_per_arm_on_cross_and_corners(self) -> None:
        players = [
            {"faction_id": "p1", "name": "North", "tribe_id": "solaris"},
            {"faction_id": "p2", "name": "South", "tribe_id": "frostheim"},
            {"faction_id": "p3", "name": "West", "tribe_id": "dunewind"},
            {"faction_id": "p4", "name": "East", "tribe_id": "crimsonvale"},
        ]
        for shape in ("cross", "continents", "lanes"):
            for _ in range(3):
                eng = GameEngine(
                    players_config=players,
                    map_size_key="medium",
                    map_shape=shape,
                    mode="pvp",
                    ai_count=0,
                )
                mid = eng.size // 2
                caps = [c for c in eng.cities.values() if c.is_capital]
                neutrals = [
                    c
                    for c in eng.cities.values()
                    if c.owner is None and not (c.x == mid and c.y == mid)
                ]
                counts_per_cap = {c.id: 0 for c in caps}
                for v in neutrals:
                    nearest_cap = min(
                        caps, key=lambda c: (v.x - c.x) ** 2 + (v.y - c.y) ** 2
                    )
                    counts_per_cap[nearest_cap.id] += 1

                vals = list(counts_per_cap.values())
                # Every player arm/corner MUST have at least 2 neutral villages and identical count!
                self.assertGreaterEqual(min(vals), 2, f"Too few villages in {shape}: {vals}")
                self.assertEqual(
                    len(set(vals)),
                    1,
                    f"Unequal neutral villages across players in {shape}: {vals}",
                )

    def test_engine_snapshot_roundtrip(self) -> None:
        eng = GameEngine(
            players_config=[
                {"faction_id": "p1", "name": "CloudHost", "tribe_id": "solaris"},
                {"faction_id": "p2", "name": "CloudGuest", "tribe_id": "frostheim"},
            ],
            map_size_key="small",
            map_shape="continents",
            mode="pvp",
            ai_count=0,
        )
        fac = eng.factions["p1"]
        fac.stars = 60
        fac.techs.update(["riding", "roads", "spirituality", "hero_sanctum"])

        # Build a Hero Sanctum + summon a Hero + pave a road
        cap = eng.get_faction_cities("p1")[0]
        sx, sy = cap.x + 1, cap.y
        if eng.unit_at(sx, sy):
            sy = cap.y + 1
            sx = cap.x
        eng.grid[sy][sx].terrain = "field"
        eng.grid[sy][sx].building = None
        eng.grid[sy][sx].resource = None
        eng.grid[sy][sx].territory_owner = "p1"
        ok_sanc, err_s = eng.harvest_tile("p1", sx, sy, "build_sanctum")
        self.assertTrue(ok_sanc, err_s)

        ok_hero, err_h = eng.summon_hero("p1", "solaris_centurion", sx, sy)
        self.assertTrue(ok_hero, err_h)

        snap = eng.to_snapshot()
        restored = GameEngine.from_snapshot(snap)

        self.assertEqual(restored.size, eng.size)
        self.assertEqual(restored.map_shape, eng.map_shape)
        self.assertEqual(restored.factions["p1"].stars, fac.stars)
        self.assertEqual(restored.factions["p1"].techs, fac.techs)
        self.assertEqual(restored.grid[sy][sx].building, "hero_sanctum")
        self.assertEqual(len(restored.units), len(eng.units))
        self.assertEqual(restored.factions["p1"].explored, fac.explored)

        # Ensure restored engine can continue advancing ticks cleanly
        restored.tick(8.5)
        self.assertGreaterEqual(restored.cycle_count, 2)

    def test_online_vercel_api_and_recovery_code_restore(self) -> None:
        import json

        async def post_json(path: str, payload: Dict[str, Any]) -> Dict[str, Any]:
            body_bytes = json.dumps(payload).encode("utf-8")
            sent = False
            responses: List[Dict[str, Any]] = []

            async def receive() -> Dict[str, Any]:
                nonlocal sent
                if not sent:
                    sent = True
                    return {"type": "http.request", "body": body_bytes, "more_body": False}
                return {"type": "http.disconnect"}

            async def send(message: Dict[str, Any]) -> None:
                responses.append(message)

            scope = {
                "type": "http",
                "asgi": {"version": "3.0"},
                "http_version": "1.1",
                "method": "POST",
                "scheme": "https",
                "path": path,
                "raw_path": path.encode("utf-8"),
                "query_string": b"",
                "headers": [(b"content-type", b"application/json"), (b"host", b"polyrealms.just-developer.online")],
                "client": ("203.0.113.42", 443),  # Public internet IP allowed on /api/online/*
                "server": ("polyrealms.just-developer.online", 443),
            }
            await app(scope, receive, send)
            self.assertEqual(responses[0]["status"], 200)
            full_body = b"".join(m.get("body", b"") for m in responses if m["type"] == "http.response.body")
            return json.loads(full_body.decode("utf-8"))

        async def run_online_flow() -> None:
            import uuid
            room_code = f"TRM{uuid.uuid4().hex[:5].upper()}"
            # 1. Connect from public internet IP
            c_res = await post_json("/api/online/connect", {"room_code": room_code, "name": "JustinCloud"})
            events = c_res["events"]
            welcome = next(e for e in events if e["type"] == "welcome")
            token = welcome["token"]
            rec_code = welcome["recovery_code"]
            self.assertTrue(rec_code.startswith("PR-"))

            # 2. Launch Co-op Match online
            s_res = await post_json(
                "/api/online/send",
                {"token": token, "room_code": room_code, "payload": {"type": "start_game"}},
            )
            game_ev = next(e for e in s_res["events"] if e["type"] == "game_state")
            game_id = game_ev["game_id"]

            # 3. Save & Leave to Lobby (Continue Mode persisted in CloudStore)
            l_res = await post_json(
                "/api/online/send",
                {"token": token, "room_code": room_code, "payload": {"type": "leave_to_lobby"}},
            )
            lobby_ev = next(e for e in l_res["events"] if e["type"] == "lobby_state")
            self.assertFalse(lobby_ev["in_game"])
            self.assertTrue(any(g["id"] == game_id for g in lobby_ev["saved_games"]))

            # 4. Restore Commander & Saved Match on a brand-new device using PR-XXXXXX Save Key!
            r_res = await post_json(
                "/api/online/restore",
                {"recovery_code": rec_code, "room_code": room_code},
            )
            r_welcome = next(e for e in r_res["events"] if e["type"] == "welcome")
            self.assertEqual(r_welcome["token"], token)
            self.assertEqual(r_welcome["name"], "JustinCloud")

            # 5. Resume saved match from CloudStore
            cont_res = await post_json(
                "/api/online/send",
                {
                    "token": r_welcome["token"],
                    "room_code": room_code,
                    "payload": {"type": "continue_game", "game_id": game_id},
                },
            )
            resumed_ev = next(e for e in cont_res["events"] if e["type"] == "game_state")
            self.assertEqual(resumed_ev["game_id"], game_id)

            # 5B. Offline-first batched action save + no-op known_seq sync!
            my_fid = resumed_ev["me"]["id"]
            my_unit = next(u for u in resumed_ev["units"] if u["owner"] == my_fid)
            # Find an adjacent valid passable tile to move onto
            ux, uy = my_unit["x"], my_unit["y"]
            target_xy = None
            for dx, dy in [(1, 0), (0, 1), (-1, 0), (0, -1), (1, 1)]:
                nx, ny = ux + dx, uy + dy
                if 0 <= nx < resumed_ev["size"] and 0 <= ny < resumed_ev["size"]:
                    cell = resumed_ev["tiles"][ny][nx]
                    occ = any(u["x"] == nx and u["y"] == ny for u in resumed_ev["units"])
                    if cell and cell["t"] in ("field", "forest", "sand", "swamp") and not occ:
                        target_xy = (nx, ny)
                        break
            self.assertIsNotNone(target_xy)

            batch_res = await post_json(
                "/api/online/send",
                {
                    "token": token,
                    "room_code": room_code,
                    "payload": {
                        "type": "action_batch",
                        "actions": [
                            {
                                "type": "action",
                                "action": "move",
                                "unit_id": my_unit["id"],
                                "x": target_xy[0],
                                "y": target_xy[1],
                            },
                            {
                                "type": "action",
                                "action": "research",
                                "tech_id": "climbing",
                            },
                        ],
                    },
                },
            )
            self.assertTrue(batch_res["ok"])
            saved_ev = next(e for e in batch_res["events"] if e["type"] == "game_state")
            self.assertTrue(saved_ev.get("from_action_save"))
            self.assertGreater(saved_ev["state_seq"], resumed_ev.get("state_seq", 1))
            moved_unit = next(u for u in saved_ev["units"] if u["id"] == my_unit["id"])
            self.assertEqual((moved_unit["x"], moved_unit["y"]), target_xy)
            self.assertIn("climbing", saved_ev["me"]["techs"])

            # Immediate sync with known_seq == saved_ev["state_seq"] MUST be a no-op (zero game_state overwrite!)
            noop_sync = await post_json(
                "/api/online/sync",
                {
                    "token": token,
                    "room_code": room_code,
                    "known_seq": saved_ev["state_seq"],
                },
            )
            self.assertTrue(noop_sync.get("noop"))
            self.assertFalse(any(e["type"] == "game_state" for e in noop_sync["events"]))

            # 6. Second user creates a Named + Passcode-Protected Web Lobby -> Creator MUST be Host!
            c2 = await post_json("/api/online/connect", {"room_code": room_code, "name": "GuestTwo"})
            tok2 = next(e for e in c2["events"] if e["type"] == "welcome")["token"]
            w2_initial = next(e for e in c2["events"] if e["type"] == "welcome")
            self.assertFalse(w2_initial["is_host"])

            custom_lobby_name = f"Dragon Sanctum {room_code}"
            created = await post_json(
                "/api/online/send",
                {
                    "token": tok2,
                    "room_code": room_code,
                    "payload": {
                        "type": "create_lobby",
                        "lobby_name": custom_lobby_name,
                        "passcode": "secret77",
                    },
                },
            )
            c_welcome = next(e for e in created["events"] if e["type"] == "welcome")
            c_lobby = next(e for e in created["events"] if e["type"] == "lobby_state")
            self.assertTrue(c_welcome["is_host"])
            self.assertEqual(c_lobby["lobby_name"], custom_lobby_name)
            self.assertTrue(c_lobby["has_passcode"])
            self.assertEqual(c_lobby["passcode"], "secret77")

            # 7. First user tries joining without passcode -> blocked with passcode_required!
            denied = await post_json(
                "/api/online/send",
                {
                    "token": token,
                    "room_code": room_code,
                    "payload": {"type": "join_lobby", "query": custom_lobby_name, "passcode": ""},
                },
            )
            self.assertFalse(denied["ok"])
            self.assertTrue(any(e["type"] == "passcode_required" for e in denied["events"]))

            # 8. First user joins WITH right passcode -> enters as Guest, Creator stays Host!
            joined = await post_json(
                "/api/online/send",
                {
                    "token": token,
                    "room_code": room_code,
                    "payload": {
                        "type": "join_lobby",
                        "query": custom_lobby_name,
                        "passcode": "secret77",
                    },
                },
            )
            self.assertTrue(joined["ok"])
            j_lobby = next(e for e in joined["events"] if e["type"] == "lobby_state")
            self.assertEqual(j_lobby["lobby_name"], custom_lobby_name)
            host_p = next(p for p in j_lobby["players"] if p["is_host"])
            self.assertEqual(host_p["name"], "GuestTwo")

        asyncio.run(run_online_flow())

    def test_local_create_lobby_creator_is_host_and_passcode(self) -> None:
        async def run_local_lobbies() -> None:
            srv = LANGameServer()
            ws1, ws2 = FakeWebSocket(), FakeWebSocket()
            s1 = await srv.register_or_reconnect(ws1, "lan_u1", "HostOne")
            s2 = await srv.register_or_reconnect(ws2, "lan_u2", "CreatorTwo")
            self.assertTrue(s1.is_host)
            self.assertFalse(s2.is_host)

            # Player 2 creates a named passcode-protected local lobby -> Player 2 becomes Host!
            rm = srv.create_lobby(s2, "Obsidian Citadel", "4321")
            self.assertTrue(s2.is_host)
            self.assertTrue(s1.is_host)  # s1 remains Host of ARENA1
            self.assertEqual(rm.lobby_name, "Obsidian Citadel")
            self.assertEqual(rm.passcode, "4321")

            found = srv.find_room_by_name_or_code("obsidian citadel")
            self.assertIsNotNone(found)
            self.assertEqual(found.room_code, rm.room_code)

            # Player 1 joins Player 2's lobby -> Player 2 (the creator) MUST stay Host!
            s1.room_code = rm.room_code
            srv._ensure_host_assigned()
            self.assertTrue(s2.is_host)
            self.assertFalse(s1.is_host)

        asyncio.run(run_local_lobbies())

    def test_connecting_cities_merges_borders_and_claims_path_resources(self) -> None:
        eng = GameEngine(
            players_config=[
                {"faction_id": "p1", "token": "tok_p1", "name": "SolarisOne", "tribe_id": "solaris"},
                {"faction_id": "p2", "token": "tok_p2", "name": "FrostTwo", "tribe_id": "frostheim"},
            ],
            map_size_key="small",
            map_shape="continents",
            mode="pvp",
            ai_count=0,
        )
        p1, p2 = "p1", "p2"
        fac = eng.factions[p1]
        fac.stars = 100
        fac.techs.update({"riding", "roads", "organization", "farming"})

        # Clear a deterministic test strip in the top row (1..8, y=1..5)
        for y in range(1, 7):
            for x in range(1, 9):
                t = eng.grid[y][x]
                if t.city_id is None:
                    t.terrain = "field"
                    t.road = False
                    t.resource = None
                    t.building = None
                    t.ruin = False
                    t.territory_owner = None
                fac.explored.add((x, y))

        cap = next(c for c in eng.get_faction_cities(p1) if c.is_capital)
        self.assertEqual((cap.x, cap.y), (1, 1))
        eng._claim_city_territory(cap)

        # Spawn and claim a second owned city at (6, 1) (leaving neutral tiles at (3,1) and (4,1))
        eng._spawn_neutral_village_at(6, 1)
        city2 = eng.cities[eng.grid[1][6].city_id]
        city2.owner = p1
        eng._claim_city_territory(city2)

        # Place Fruit on (3, 1) and Crop on (4, 1) along the neutral gap between the two cities
        eng.grid[1][3].resource = "fruit"
        eng.grid[1][4].resource = "crop"
        self.assertIsNone(eng.grid[1][3].territory_owner)
        self.assertIsNone(eng.grid[1][4].territory_owner)

        # Before connecting cities, harvesting neutral path resource (3, 1) is rejected
        ok_before, _ = eng.harvest_tile(p1, 3, 1, "harvest_fruit")
        self.assertFalse(ok_before)

        # Pave a dead-end stub (2, 2) -> (3, 3) -> (3, 4): should NOT expand borders on its own
        self.assertTrue(eng.build_road(p1, 2, 2)[0])
        self.assertTrue(eng.build_road(p1, 3, 3)[0])
        self.assertTrue(eng.build_road(p1, 3, 4)[0])
        self.assertIsNone(eng.grid[3][3].territory_owner)
        self.assertIsNone(eng.grid[4][3].territory_owner)

        # Now pave road connecting Capital (1,1) -> (2,1) -> (3,1) -> (4,1) -> (5,1) -> City2 (6,1)
        for rx in (2, 3, 4, 5):
            ok_rd, msg_rd = eng.build_road(p1, rx, 1)
            self.assertTrue(ok_rd, msg_rd)

        # Connected road path tiles (3, 1) and (4, 1) MUST now belong to p1, while dead-end stubs stay None!
        self.assertEqual(eng.grid[1][3].territory_owner, p1)
        self.assertEqual(eng.grid[1][4].territory_owner, p1)
        self.assertIsNone(eng.grid[3][3].territory_owner)
        self.assertIsNone(eng.grid[4][3].territory_owner)
        self.assertTrue(city2.connected_to_capital)

        # Harvest Fruit at (3, 1) (>1 tile from both cities!) -> succeeds and adds +1 Pop to nearest city (cap at 1,1)
        pop_cap_before = cap.pop
        ok_fruit, msg_fruit = eng.harvest_tile(p1, 3, 1, "harvest_fruit")
        self.assertTrue(ok_fruit, msg_fruit)
        self.assertIsNone(eng.grid[1][3].resource)
        self.assertGreater(cap.pop + (cap.level - 1) * 10, pop_cap_before)

        # Build Farm on Crop at (4, 1) (>1 tile from both cities, closer to city2 at 6,1!) -> succeeds!
        ok_farm, msg_farm = eng.harvest_tile(p1, 4, 1, "build_farm")
        self.assertTrue(ok_farm, msg_farm)
        self.assertEqual(eng.grid[1][4].building, "farm")

        # Diagonal border continuity check: connect City2 (6, 1) diagonally via (5, 2) -> (4, 3) -> City3 (3, 4)
        eng.grid[4][3].road = False
        eng._spawn_neutral_village_at(3, 5)
        city3 = eng.cities[eng.grid[5][3].city_id]
        city3.owner = p1
        eng._claim_city_territory(city3)
        # Put Fruit on corner (4, 2) next to diagonal step (5, 2) <-> (4, 3) (Wait: (5,2) is in city2 3x3, (4,4) is in city3 3x3)
        # Let's place city3 at (2, 5) so (4, 3) is outside both 3x3 rings and steps diagonally (5,2)->(4,3)->(3,4)
        city3.owner = None
        for ny in range(4, 7):
            for nx in range(2, 5):
                eng.grid[ny][nx].territory_owner = None
        eng._spawn_neutral_village_at(2, 5)
        city4 = eng.cities[eng.grid[5][2].city_id]
        city4.owner = p1
        eng._claim_city_territory(city4)
        eng.grid[2][4].resource = "fruit"
        self.assertTrue(eng.build_road(p1, 5, 2)[0])
        self.assertTrue(eng.build_road(p1, 4, 3)[0])
        self.assertTrue(eng.build_road(p1, 3, 4)[0])
        self.assertEqual(eng.grid[3][4].territory_owner, p1)
        # At least one orthogonal corner bridging (5,2)<->(4,3) is owned by p1 (preferring resource tile (4,2)!)
        self.assertEqual(eng.grid[2][4].territory_owner, p1)

        # If Enemy p2 captures City2 (6, 1) and City4 (2, 5), broken corridor tiles release cleanly
        city2.owner = p2
        city4.owner = p2
        eng._claim_city_territory(city2)
        eng._claim_city_territory(city4)
        eng._update_trade_networks()
        self.assertIsNone(eng.grid[1][3].territory_owner)

    def test_cors_online_switch_and_lan_server_info(self) -> None:
        import json

        async def call_http(method: str, path: str, client_ip: str, origin: str = "http://localhost:8000") -> Any:
            sent = False
            responses: List[Dict[str, Any]] = []

            async def receive() -> Dict[str, Any]:
                nonlocal sent
                if not sent:
                    sent = True
                    return {"type": "http.request", "body": b"", "more_body": False}
                return {"type": "http.disconnect"}

            async def send(message: Dict[str, Any]) -> None:
                responses.append(message)

            headers = [(b"host", b"192.168.100.150:8000"), (b"origin", origin.encode("utf-8"))]
            if method == "OPTIONS":
                headers.append((b"access-control-request-method", b"POST"))
            scope = {
                "type": "http",
                "asgi": {"version": "3.0"},
                "http_version": "1.1",
                "method": method,
                "scheme": "http",
                "path": path,
                "raw_path": path.encode("utf-8"),
                "query_string": b"",
                "headers": headers,
                "client": (client_ip, 50000),
                "server": ("192.168.100.150", 8000),
            }
            await app(scope, receive, send)
            hdr_map = {
                k.decode("latin-1").lower(): v.decode("latin-1")
                for k, v in responses[0].get("headers", [])
            }
            body = b"".join(m.get("body", b"") for m in responses if m["type"] == "http.response.body")
            return responses[0]["status"], hdr_map, body

        async def run_checks() -> None:
            # 1. Same-network LAN connector querying /api/info gets server_address + is_local_host_machine=False
            st_info, hdr_info, body_info = await call_http("GET", "/api/info", "192.168.100.205")
            self.assertEqual(st_info, 200)
            self.assertEqual(hdr_info.get("access-control-allow-origin"), "*")
            self.assertEqual(hdr_info.get("access-control-allow-private-network"), "true")
            parsed_info = json.loads(body_info.decode("utf-8"))
            self.assertIn("server_address", parsed_info)
            self.assertTrue(parsed_info["server_address"].endswith(":8000"))
            self.assertFalse(parsed_info["is_local_host_machine"])

            # 1B. Host machine itself (127.0.0.1 or server's own LAN IP) gets is_local_host_machine=True!
            st_host, _, body_host = await call_http("GET", "/api/info", "127.0.0.1")
            self.assertEqual(st_host, 200)
            parsed_host = json.loads(body_host.decode("utf-8"))
            self.assertTrue(parsed_host["is_local_host_machine"])
            own_lan_ip = parsed_host["lan_ip"]
            if own_lan_ip and own_lan_ip != "127.0.0.1":
                _, _, body_own_ip = await call_http("GET", "/api/info", own_lan_ip)
                self.assertTrue(json.loads(body_own_ip.decode("utf-8"))["is_local_host_machine"])

            # 2. Cross-origin OPTIONS preflight to /api/online/connect from local client succeeds with CORS
            st_opt, hdr_opt, _ = await call_http("OPTIONS", "/api/online/connect", "203.0.113.77")
            self.assertEqual(st_opt, 200)
            self.assertEqual(hdr_opt.get("access-control-allow-origin"), "*")

            # 3. Non-LAN public IP trying to access offline LAN /api/info is still blocked (403)
            st_block, _, _ = await call_http("GET", "/api/info", "203.0.113.77")
            self.assertEqual(st_block, 403)

        asyncio.run(run_checks())


if __name__ == "__main__":
    unittest.main()
