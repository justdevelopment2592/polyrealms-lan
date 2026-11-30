"""Core Real-Time Grid Strategy Engine with Map Shapes, Corner Capitals & 24 Realm Heroes."""

from __future__ import annotations

import heapq
import math
import random
import time
import uuid
from collections import deque
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Set, Tuple

from backend.data import HARVEST_ACTIONS, HEROES, MAP_SHAPES, MAP_SIZES, TECHS, TRIBES, UNITS

INCOME_INTERVAL = 5.0


@dataclass
class Tile:
    x: int
    y: int
    terrain: str  # void, chasm, field, forest, mountain, water, sand, swamp, road
    resource: Optional[str] = None  # fruit, oasis, game, fish, crop, ore
    building: Optional[str] = None  # farm, lumber_hut, mine, port, hero_sanctum
    city_id: Optional[str] = None
    territory_owner: Optional[str] = None
    ruin: bool = False
    road: bool = False


@dataclass
class City:
    id: str
    name: str
    x: int
    y: int
    owner: Optional[str]
    level: int = 1
    pop: int = 0
    is_capital: bool = False
    original_owner: Optional[str] = None
    connected_to_capital: bool = False
    trade_rewarded_factions: Set[str] = field(default_factory=set)

    @property
    def pop_needed(self) -> int:
        return self.level + 1

    @property
    def unit_cap(self) -> int:
        return self.level + 1


@dataclass
class Unit:
    id: str
    type: str  # warrior..giant OR "hero"
    owner: str
    x: int
    y: int
    hp: int
    max_hp: int
    hero_id: Optional[str] = None
    embarked: bool = False
    veteran: bool = False
    kills: int = 0
    home_city_id: Optional[str] = None
    ready_at: float = 0.0
    cooldown_duration: float = 3.0
    ability_ready_at: float = 0.0
    ability_cd_duration: float = 10.0


@dataclass
class Faction:
    id: str
    name: str
    tribe_id: str
    color: str
    is_ai: bool = False
    ai_difficulty: str = "normal"
    player_token: Optional[str] = None
    connected: bool = True
    alive: bool = True
    stars: int = 5
    techs: Set[str] = field(default_factory=set)
    explored: Set[Tuple[int, int]] = field(default_factory=set)
    kills: int = 0
    score: int = 0
    score_breakdown: Dict[str, int] = field(default_factory=dict)
    sanctum_pop_claimed: bool = False


class GameEngine:
    def __init__(
        self,
        players_config: List[Dict[str, Any]],
        map_size_key: str = "medium",
        map_shape: str = "continents",
        mode: str = "coop",
        win_condition: str = "domination",
        ai_count: int = 3,
        ai_difficulty: str = "normal",
        _skip_init: bool = False,
    ):
        self.size = MAP_SIZES.get(map_size_key, 24)
        self.map_size_key = map_size_key
        self.map_shape = map_shape if map_shape in MAP_SHAPES else "continents"
        self.mode = mode  # "pvp", "coop", or "ffa"
        self.win_condition = win_condition  # "domination" or "glory"
        self.glory_target = 4000
        self.ai_difficulty = ai_difficulty

        self.started_at = time.monotonic()
        self.income_timer = 0.0
        self.cycle_count = 1
        self.state_seq = 1
        self.status = "playing"
        self.winner_info: Optional[Dict[str, Any]] = None

        self.grid: List[List[Tile]] = []
        self.cities: Dict[str, City] = {}
        self.units: Dict[str, Unit] = {}
        self.factions: Dict[str, Faction] = {}
        self.pending_fx: List[Dict[str, Any]] = []
        self.pending_announcements: List[str] = []
        self.used_city_names: Set[str] = set()

        if not _skip_init:
            self._setup_factions(players_config, ai_count, ai_difficulty)
            self._generate_world()
            self.recompute_all_scores()

    # ------------------------------------------------------------------
    # Unit Spec Lookup (Standard Units + 24 Heroes)
    # ------------------------------------------------------------------
    def get_unit_spec(self, unit: Unit) -> Dict[str, Any]:
        if unit.hero_id and unit.hero_id in HEROES:
            return HEROES[unit.hero_id]
        return UNITS[unit.type]

    # ------------------------------------------------------------------
    # Setup & Procedural World + Map Shape Generation
    # ------------------------------------------------------------------
    def _setup_factions(
        self, players_config: List[Dict[str, Any]], ai_count: int, ai_difficulty: str
    ) -> None:
        used_tribes: Set[str] = set()
        palette_fallbacks = [
            "#3b82f6",
            "#ef4444",
            "#10b981",
            "#eab308",
            "#a855f7",
            "#64748b",
            "#f97316",
            "#ec4899",
            "#06b6d4",
        ]
        used_colors: Set[str] = set()

        for p in players_config:
            tribe_id = p.get("tribe_id", "solaris")
            if tribe_id not in TRIBES:
                tribe_id = "solaris"
            tribe = TRIBES[tribe_id]
            color = tribe["color"]
            if color in used_colors:
                for c in palette_fallbacks:
                    if c not in used_colors:
                        color = c
                        break
            used_colors.add(color)
            used_tribes.add(tribe_id)

            fid = p["faction_id"]
            self.factions[fid] = Faction(
                id=fid,
                name=p["name"],
                tribe_id=tribe_id,
                color=color,
                is_ai=False,
                player_token=p.get("token"),
                connected=True,
                stars=5,
                techs={tribe["start_tech"]},
            )

        effective_ai = 0 if self.mode == "pvp" else max(0, ai_count)
        available_tribes = [t for t in TRIBES.keys() if t not in used_tribes]
        random.shuffle(available_tribes)
        all_tribes = list(TRIBES.keys())

        max_ai = min(effective_ai, max(0, 8 - len(players_config)))
        for i in range(max_ai):
            tribe_id = available_tribes.pop() if available_tribes else all_tribes[i % len(all_tribes)]
            tribe = TRIBES[tribe_id]
            color = tribe["color"]
            if color in used_colors:
                for c in palette_fallbacks:
                    if c not in used_colors:
                        color = c
                        break
            used_colors.add(color)

            fid = f"ai_{i + 1}"
            ai_name = f"{tribe['name']} AI"
            if sum(1 for f in self.factions.values() if f.name.startswith(tribe["name"])) > 0:
                ai_name = f"{tribe['name']} AI {i + 1}"

            self.factions[fid] = Faction(
                id=fid,
                name=ai_name,
                tribe_id=tribe_id,
                color=color,
                is_ai=True,
                ai_difficulty=ai_difficulty,
                connected=True,
                stars=5 if ai_difficulty != "hard" else 7,
                techs={tribe["start_tech"]},
            )

    def _generate_city_name(self, tribe_id: str) -> str:
        syllables = TRIBES.get(tribe_id, TRIBES["solaris"])["syllables"]
        for _ in range(30):
            count = random.choice([2, 2, 3])
            parts = random.sample(syllables, min(count, len(syllables)))
            raw = "".join(parts).lower().capitalize()
            if len(raw) >= 4 and raw not in self.used_city_names:
                self.used_city_names.add(raw)
                return raw
        fallback = f"Citadel-{len(self.used_city_names) + 1}"
        self.used_city_names.add(fallback)
        return fallback

    def _in_bounds(self, x: int, y: int) -> bool:
        return 0 <= x < self.size and 0 <= y < self.size

    def _neighbors(self, x: int, y: int, radius: int = 1) -> List[Tuple[int, int]]:
        res = []
        for dy in range(-radius, radius + 1):
            for dx in range(-radius, radius + 1):
                if dx == 0 and dy == 0:
                    continue
                nx, ny = x + dx, y + dy
                if self._in_bounds(nx, ny):
                    res.append((nx, ny))
        return res

    def _is_playable_in_shape(self, x: int, y: int) -> bool:
        s = self.size
        mid = (s - 1) / 2.0
        if self.map_shape == "cross":
            arm_half = max(3.0, s * 0.21)
            return abs(x - mid) <= arm_half or abs(y - mid) <= arm_half
        if self.map_shape == "hexagon":
            dx = abs(x - mid) / mid
            dy = abs(y - mid) / mid
            return dy <= 0.94 and (dx + dy * 0.58) <= 1.18
        return True

    def _paint_road_line(self, x1: int, y1: int, x2: int, y2: int, width: int = 0) -> None:
        steps = max(abs(x2 - x1), abs(y2 - y1), 1)
        for i in range(steps + 1):
            t = i / steps
            lx = int(round(x1 + (x2 - x1) * t))
            ly = int(round(y1 + (y2 - y1) * t))
            for dy in range(-width, width + 1):
                for dx in range(-width, width + 1):
                    nx, ny = lx + dx, ly + dy
                    if self._in_bounds(nx, ny) and self.grid[ny][nx].terrain != "void":
                        if dx == 0 and dy == 0:
                            self.grid[ny][nx].terrain = "road"
                            self.grid[ny][nx].road = True
                        else:
                            self.grid[ny][nx].terrain = "field"

    def _apply_strategic_topology(self) -> None:
        s = self.size
        mid = s // 2
        if self.map_shape == "cross":
            # Carve grand crossroads converging on the central Crucible
            self._paint_road_line(1, mid, s - 2, mid, width=0)
            self._paint_road_line(mid, 1, mid, s - 2, width=0)
            for dy in range(-2, 3):
                for dx in range(-2, 3):
                    nx, ny = mid + dx, mid + dy
                    if self._in_bounds(nx, ny):
                        self.grid[ny][nx].terrain = "field"

        elif self.map_shape == "lanes":
            # Build impassable volcanic chasm walls blocking direct diagonal rushes,
            # forcing armies through outer perimeter passes or the winding S-corridor!
            b1 = max(4, int(s * 0.30))
            b2 = min(s - 5, int(s * 0.70))
            for y in range(2, s - 2):
                for x in range(2, s - 2):
                    # Two vertical chasm walls with staggered gates + central chamber
                    if x in (b1, b1 + 1) and not (2 <= y <= 4 or mid - 1 <= y <= mid + 1):
                        self.grid[y][x].terrain = "chasm"
                    if x in (b2 - 1, b2) and not (s - 5 <= y <= s - 3 or mid - 1 <= y <= mid + 1):
                        self.grid[y][x].terrain = "chasm"
                    # Horizontal central dividers blocking straight vertical corner-to-corner rush
                    if y in (b1, b1 + 1) and (b1 + 2 <= x <= b2 - 2) and not (mid - 1 <= x <= mid + 1):
                        self.grid[y][x].terrain = "chasm"
                    if y in (b2 - 1, b2) and (b1 + 2 <= x <= b2 - 2) and not (mid - 1 <= x <= mid + 1):
                        self.grid[y][x].terrain = "chasm"

            # Carve stone causeways through the 3 strategic routes!
            # Top & Bottom outer passes
            self._paint_road_line(1, 2, s - 2, 2, width=0)
            self._paint_road_line(1, s - 3, s - 2, s - 3, width=0)
            self._paint_road_line(2, 1, 2, s - 2, width=0)
            self._paint_road_line(s - 3, 1, s - 3, s - 2, width=0)
            # Central winding S-pass through the middle fortress nexus
            self._paint_road_line(2, mid, s - 3, mid, width=0)
            self._paint_road_line(mid, 2, mid, s - 3, width=0)

        elif self.map_shape == "twin_bridges":
            # Deep diagonal/vertical rift splitting West & East, crossed only by 2 fortified Stone Bridges!
            bridge_y1 = max(3, int(s * 0.25))
            bridge_y2 = min(s - 4, int(s * 0.75))
            for y in range(s):
                for x in range(mid - 2, mid + 3):
                    if not self._in_bounds(x, y):
                        continue
                    if abs(y - bridge_y1) <= 1 or abs(y - bridge_y2) <= 1:
                        self.grid[y][x].terrain = "road" if y in (bridge_y1, bridge_y2) else "field"
                    elif abs(x - mid) <= 1:
                        self.grid[y][x].terrain = "chasm"
                    else:
                        self.grid[y][x].terrain = "water"

            # Connect corners to the two bridges
            self._paint_road_line(1, 1, mid, bridge_y1, width=0)
            self._paint_road_line(s - 2, 1, mid, bridge_y1, width=0)
            self._paint_road_line(1, s - 2, mid, bridge_y2, width=0)
            self._paint_road_line(s - 2, s - 2, mid, bridge_y2, width=0)

    def _pick_capital_positions(self, num_factions: int) -> List[Tuple[int, int]]:
        s = self.size
        mid = s // 2

        if self.map_shape == "cross":
            # Outer ends of the 4 cross arms first!
            anchors = [
                (mid, 1),
                (mid, s - 2),
                (1, mid),
                (s - 2, mid),
                (max(2, mid - 3), 2),
                (min(s - 3, mid + 3), s - 3),
                (2, min(s - 3, mid + 3)),
                (s - 3, max(2, mid - 3)),
            ]
            return anchors[:num_factions]

        if self.map_shape == "hexagon":
            # Find playable tiles with all 8 neighbors playable (so 3x3 territory is intact),
            # then pick farthest-from-center outer vertices via greedy max-min distance!
            valid = []
            cx, cy = (s - 1) / 2.0, (s - 1) / 2.0
            for y in range(1, s - 1):
                for x in range(1, s - 1):
                    if self.grid[y][x].terrain == "void":
                        continue
                    if sum(1 for nx, ny in self._neighbors(x, y, 1) if self.grid[ny][nx].terrain != "void") >= 6:
                        valid.append((x, y))
            valid.sort(key=lambda pt: math.hypot(pt[0] - cx, pt[1] - cy), reverse=True)
            chosen: List[Tuple[int, int]] = [valid[0]]
            for _ in range(1, num_factions):
                best_pt = valid[0]
                best_score = -1.0
                for pt in valid[: max(40, len(valid) // 3)]:
                    min_d = min(math.hypot(pt[0] - ox, pt[1] - oy) for ox, oy in chosen)
                    edge_bonus = math.hypot(pt[0] - cx, pt[1] - cy) * 0.25
                    if min_d + edge_bonus > best_score:
                        best_score = min_d + edge_bonus
                        best_pt = pt
                chosen.append(best_pt)
            return chosen

        # Corner-most tiles for Square maps (continents, lanes, twin_bridges)!
        # (1, 1), (s-2, s-2), (s-2, 1), (1, s-2) put 4 players in the exact 4 outer corners!
        corner_anchors = [
            (1, 1),              # Top-Left Corner
            (s - 2, s - 2),      # Bottom-Right Corner (opposite for 2P!)
            (s - 2, 1),          # Top-Right Corner
            (1, s - 2),          # Bottom-Left Corner
            (mid, 1),            # Top-Mid Edge (5th+)
            (mid, s - 2),        # Bottom-Mid Edge
            (1, mid),            # Left-Mid Edge
            (s - 2, mid),        # Right-Mid Edge
        ]
        return corner_anchors[:num_factions]

    def _ensure_land_connectivity(self, capitals: List[Tuple[int, int]]) -> None:
        """Guarantee every capital can walk to every other capital without crossing chasm/water."""
        if len(capitals) < 2:
            return
        walkable = {"field", "forest", "sand", "swamp", "road"}

        def reachable_from(start: Tuple[int, int]) -> Set[Tuple[int, int]]:
            seen = {start}
            q = deque([start])
            while q:
                cx, cy = q.popleft()
                for nx, ny in self._neighbors(cx, cy, 1):
                    if (nx, ny) not in seen and self.grid[ny][nx].terrain in walkable:
                        seen.add((nx, ny))
                        q.append((nx, ny))
            return seen

        reach = reachable_from(capitals[0])
        for target in capitals[1:]:
            if target in reach:
                continue
            # Carve a bridge avoiding void; on lanes/twin_bridges route via center/waypoint
            x1, y1 = capitals[0]
            x2, y2 = target
            self._paint_road_line(x1, y1, x2, y2, width=0)
            reach = reachable_from(capitals[0])

    def _generate_world(self) -> None:
        s = self.size
        elev = [[0.52 for _ in range(s)] for _ in range(s)]
        moisture = [[0.5 for _ in range(s)] for _ in range(s)]
        blobs = max(14, (s * s) // 16)
        for _ in range(blobs):
            bx = random.uniform(1, s - 2)
            by = random.uniform(1, s - 2)
            radius = random.uniform(2.5, 5.8)
            delta = random.choice([0.35, 0.32, 0.28, -0.40])
            m_delta = random.uniform(-0.35, 0.35)
            for y in range(s):
                for x in range(s):
                    dist = math.hypot(x - bx, y - by)
                    if dist < radius:
                        factor = 1.0 - dist / radius
                        elev[y][x] += delta * factor
                        moisture[y][x] += m_delta * factor

        self.grid = []
        for y in range(s):
            row: List[Tile] = []
            for x in range(s):
                if not self._is_playable_in_shape(x, y):
                    row.append(Tile(x=x, y=y, terrain="void"))
                    continue

                val = elev[y][x]
                mval = moisture[y][x]
                if val < 0.23:
                    terrain = "water"
                elif val < 0.31:
                    terrain = "sand"
                else:
                    r = random.random()
                    if r < 0.15:
                        terrain = "mountain"
                    elif mval > 0.68 and r < 0.36:
                        terrain = "swamp"
                    elif mval < 0.34 and r < 0.32:
                        terrain = "sand"
                    elif r < 0.50:
                        terrain = "forest"
                    else:
                        terrain = "field"
                row.append(Tile(x=x, y=y, terrain=terrain))
            self.grid.append(row)

        # Apply tactical topology (crossroads, chasm lanes, twin bridges)
        self._apply_strategic_topology()

        faction_list = list(self.factions.values())
        num_factions = len(faction_list)
        capitals = self._pick_capital_positions(num_factions)

        # Clear 3x3 playable area around each Capital (never overwrite void)
        for cx_pos, cy_pos in capitals:
            self.grid[cy_pos][cx_pos].terrain = "field"
            for nx, ny in self._neighbors(cx_pos, cy_pos, 1):
                if self.grid[ny][nx].terrain in ("chasm", "water"):
                    self.grid[ny][nx].terrain = "field"

        self._ensure_land_connectivity(capitals)

        # Place Capitals, starter resources, and starting Units
        now = time.monotonic()
        for fac, (cx_pos, cy_pos) in zip(faction_list, capitals):
            tile = self.grid[cy_pos][cx_pos]
            tile.terrain = "field"
            tile.resource = None

            city_id = f"city_{uuid.uuid4().hex[:8]}"
            city = City(
                id=city_id,
                name=self._generate_city_name(fac.tribe_id),
                x=cx_pos,
                y=cy_pos,
                owner=fac.id,
                level=1,
                pop=0,
                is_capital=True,
                original_owner=fac.id,
            )
            self.cities[city_id] = city
            tile.city_id = city_id
            self._claim_city_territory(city)

            adj = [
                (nx, ny)
                for nx, ny in self._neighbors(cx_pos, cy_pos, 1)
                if self.grid[ny][nx].terrain not in ("void", "chasm", "road")
            ]
            if len(adj) < 2:
                adj = [
                    (nx, ny)
                    for nx, ny in self._neighbors(cx_pos, cy_pos, 1)
                    if self.grid[ny][nx].terrain != "void"
                ]
            random.shuffle(adj)
            self._seed_starter_resources(fac.tribe_id, adj)

            start_unit_type = "warrior"
            if fac.tribe_id == "dunewind":
                start_unit_type = "rider"
            elif fac.tribe_id == "obsidian":
                start_unit_type = "swordsman"

            self._spawn_unit_internal(
                unit_type=start_unit_type,
                owner=fac.id,
                x=cx_pos,
                y=cy_pos,
                home_city_id=city_id,
                ready_at=now,
            )
            self.reveal_around(fac.id, cx_pos, cy_pos, radius=2)

        # Place Equal Neutral Villages per Player Corner / Cross Arm + Central Contested Village!
        city_coords = self._place_equal_neutral_villages(capitals)

        # Populate natural resources
        for y in range(s):
            for x in range(s):
                t = self.grid[y][x]
                if t.city_id or t.resource is not None or t.terrain in ("void", "chasm", "road"):
                    continue
                near_city = any(max(abs(x - cx_), abs(y - cy_)) <= 1 for cx_, cy_ in city_coords)
                chance_mult = 1.45 if near_city else 0.78
                r = random.random()
                if t.terrain == "field":
                    if r < 0.22 * chance_mult:
                        t.resource = "fruit"
                    elif r < 0.36 * chance_mult:
                        t.resource = "crop"
                elif t.terrain == "sand":
                    if r < 0.28 * chance_mult:
                        t.resource = "oasis"
                elif t.terrain == "forest":
                    if r < 0.34 * chance_mult:
                        t.resource = "game"
                elif t.terrain == "swamp":
                    if r < 0.22 * chance_mult:
                        t.resource = "fruit"
                elif t.terrain == "mountain":
                    if r < 0.36 * chance_mult:
                        t.resource = "ore"
                elif t.terrain == "water":
                    has_land = any(
                        self.grid[ny][nx].terrain not in ("water", "void", "chasm")
                        for nx, ny in self._neighbors(x, y, 1)
                    )
                    if has_land and r < 0.34 * chance_mult:
                        t.resource = "fish"

        # Place Ancient Ruins
        ruin_candidates = [
            (x, y)
            for y in range(s)
            for x in range(s)
            if self.grid[y][x].city_id is None
            and self.grid[y][x].terrain in ("field", "forest", "mountain", "sand", "swamp")
            and all(max(abs(x - cx_), abs(y - cy_)) >= 4 for cx_, cy_ in capitals)
        ]
        random.shuffle(ruin_candidates)
        for rx, ry in ruin_candidates[: max(5, s // 3)]:
            self.grid[ry][rx].ruin = True
            self.grid[ry][rx].resource = None

    def _spawn_neutral_village_at(self, vx: int, vy: int) -> None:
        vid = f"city_{uuid.uuid4().hex[:8]}"
        v_city = City(
            id=vid,
            name=self._generate_city_name(random.choice(list(TRIBES.keys()))),
            x=vx,
            y=vy,
            owner=None,
            level=1,
            pop=0,
            is_capital=False,
        )
        self.cities[vid] = v_city
        tile = self.grid[vy][vx]
        if tile.terrain != "road":
            tile.terrain = "field"
        tile.resource = None
        tile.city_id = vid
        # Ensure the village isn't stranded on a single tiny island tile
        land_neighbors = sum(
            1
            for nx, ny in self._neighbors(vx, vy, 1)
            if self.grid[ny][nx].terrain not in ("void", "chasm", "water")
        )
        if land_neighbors < 2:
            for nx, ny in self._neighbors(vx, vy, 1):
                if self.grid[ny][nx].terrain == "water":
                    self.grid[ny][nx].terrain = "field"
                    land_neighbors += 1
                    if land_neighbors >= 3:
                        break

    def _place_equal_neutral_villages(
        self, capitals: List[Tuple[int, int]]
    ) -> List[Tuple[int, int]]:
        """Guarantee every player corner / Cross arm receives the exact same count of neutral villages."""
        s = self.size
        mid = s // 2
        num_factions = len(capitals)
        city_coords: List[Tuple[int, int]] = list(capitals)

        # 1. Central Crucible contested village (equidistant prize in the middle of Cross/Arena!)
        if (
            self._in_bounds(mid, mid)
            and self.grid[mid][mid].terrain not in ("void", "chasm")
            and all(max(abs(mid - ox), abs(mid - oy)) >= 3 for ox, oy in city_coords)
        ):
            self._spawn_neutral_village_at(mid, mid)
            city_coords.append((mid, mid))

        if num_factions == 0:
            return city_coords

        per_player_quota = {
            "small": 2,
            "medium": 3,
            "large": 4,
            "massive": 5,
        }.get(self.map_size_key, 3)

        # Partition playable map tiles into strictly owned Voronoi sectors per Capital
        sectors_land: List[List[Tuple[int, int, float]]] = [[] for _ in range(num_factions)]
        sectors_fallback: List[List[Tuple[int, int, float]]] = [[] for _ in range(num_factions)]

        for y in range(1, s - 1):
            for x in range(1, s - 1):
                t = self.grid[y][x]
                if t.terrain in ("void", "chasm") or t.city_id is not None:
                    continue
                dists = sorted(
                    (math.hypot(x - cx_, y - cy_), idx)
                    for idx, (cx_, cy_) in enumerate(capitals)
                )
                min_d, owner_idx = dists[0]
                if min_d < 2.8:
                    continue
                if len(dists) > 1 and (dists[1][0] - min_d) < 0.35:
                    continue  # Borderline equidistant tile — keep out of private sector quotas

                if t.terrain in ("field", "forest", "sand", "swamp"):
                    sectors_land[owner_idx].append((x, y, min_d))
                else:
                    # Mountain / Water / Road inside this player's arm can be terraformed if needed!
                    sectors_fallback[owner_idx].append((x, y, min_d))

        # Place villages round-by-round; only commit a round when ALL players get 1 village!
        for slot in range(per_player_quota):
            ideal_dist = 4.2 + slot * 3.2
            round_picks: List[Tuple[int, int]] = []
            temp_coords = list(city_coords)

            for idx in range(num_factions):
                # Prefer natural non-road land near ideal expansion distance, with deterministic-shuffled tiebreak
                land_cands = list(sectors_land[idx])
                random.shuffle(land_cands)
                land_cands.sort(key=lambda item: abs(item[2] - ideal_dist))

                fb_cands = list(sectors_fallback[idx])
                random.shuffle(fb_cands)
                fb_cands.sort(key=lambda item: abs(item[2] - ideal_dist))

                chosen_pt: Optional[Tuple[int, int]] = None
                for min_spacing in (3, 2):
                    for cx_cand, cy_cand, _ in land_cands + fb_cands:
                        if all(
                            max(abs(cx_cand - ox), abs(cy_cand - oy)) >= min_spacing
                            for ox, oy in temp_coords
                        ):
                            chosen_pt = (cx_cand, cy_cand)
                            break
                    if chosen_pt is not None:
                        break

                if chosen_pt is None:
                    break
                round_picks.append(chosen_pt)
                temp_coords.append(chosen_pt)

            # Commit round ONLY if every single player got their equal village!
            if len(round_picks) == num_factions:
                for vx, vy in round_picks:
                    self._spawn_neutral_village_at(vx, vy)
                    city_coords.append((vx, vy))
            else:
                break

        return city_coords

    def _seed_starter_resources(self, tribe_id: str, adj: List[Tuple[int, int]]) -> None:
        if len(adj) < 2:
            return
        if tribe_id == "solaris":
            for x, y in adj[:2]:
                self.grid[y][x].terrain = "field"
                self.grid[y][x].resource = "fruit"
        elif tribe_id == "frostheim":
            for x, y in adj[:2]:
                self.grid[y][x].terrain = "forest"
                self.grid[y][x].resource = "game"
        elif tribe_id == "dunewind":
            self.grid[adj[0][1]][adj[0][0]].terrain = "sand"
            self.grid[adj[0][1]][adj[0][0]].resource = "oasis"
            self.grid[adj[1][1]][adj[1][0]].terrain = "field"
            self.grid[adj[1][1]][adj[1][0]].resource = "crop"
        elif tribe_id == "crimsonvale":
            self.grid[adj[0][1]][adj[0][0]].terrain = "mountain"
            self.grid[adj[0][1]][adj[0][0]].resource = "ore"
            self.grid[adj[1][1]][adj[1][0]].terrain = "field"
            self.grid[adj[1][1]][adj[1][0]].resource = "fruit"
        elif tribe_id == "emeraldia":
            for x, y in adj[:2]:
                self.grid[y][x].terrain = "water"
                self.grid[y][x].resource = "fish"
        elif tribe_id == "obsidian":
            self.grid[adj[0][1]][adj[0][0]].terrain = "mountain"
            self.grid[adj[0][1]][adj[0][0]].resource = "ore"
            self.grid[adj[1][1]][adj[1][0]].terrain = "mountain"
            self.grid[adj[1][1]][adj[1][0]].resource = "ore"

    def _claim_city_territory(self, city: City) -> None:
        if not city.owner:
            return
        self.grid[city.y][city.x].territory_owner = city.owner
        for nx, ny in self._neighbors(city.x, city.y, radius=1):
            t = self.grid[ny][nx]
            if t.terrain not in ("void", "chasm") and t.territory_owner is None and t.city_id is None:
                t.territory_owner = city.owner
        self.reveal_around(city.owner, city.x, city.y, radius=2)

    # ------------------------------------------------------------------
    # Alliances, Vision, Units & Economy
    # ------------------------------------------------------------------
    def are_allied(self, fid_a: Optional[str], fid_b: Optional[str]) -> bool:
        if not fid_a or not fid_b:
            return False
        if fid_a == fid_b:
            return True
        if self.mode == "coop":
            fa = self.factions.get(fid_a)
            fb = self.factions.get(fid_b)
            if fa and fb:
                return fa.is_ai == fb.is_ai
        return False

    def reveal_around(self, faction_id: str, cx: int, cy: int, radius: int = 1) -> None:
        fac = self.factions.get(faction_id)
        if not fac:
            return
        targets = [fac]
        if self.mode == "coop" and not fac.is_ai:
            targets = [f for f in self.factions.values() if not f.is_ai]

        for dy in range(-radius, radius + 1):
            for dx in range(-radius, radius + 1):
                nx, ny = cx + dx, cy + dy
                if self._in_bounds(nx, ny) and self.grid[ny][nx].terrain != "void":
                    for tf in targets:
                        tf.explored.add((nx, ny))

    def unit_at(self, x: int, y: int) -> Optional[Unit]:
        for u in self.units.values():
            if u.x == x and u.y == y:
                return u
        return None

    def get_faction_cities(self, faction_id: str) -> List[City]:
        return [c for c in self.cities.values() if c.owner == faction_id]

    def get_city_unit_count(self, city_id: str) -> int:
        # Heroes have dedicated Hero slots and do not consume regular city garrison cap
        return sum(
            1
            for u in self.units.values()
            if u.home_city_id == city_id and u.hero_id is None
        )

    def get_active_hero_ids(self, faction_id: str) -> Set[str]:
        return {
            u.hero_id
            for u in self.units.values()
            if u.owner == faction_id and u.hero_id is not None
        }

    def get_faction_sanctums(self, faction_id: str) -> List[Tuple[int, int]]:
        """Return coordinates of all separate Hero Sanctum establishments owned by faction."""
        res: List[Tuple[int, int]] = []
        for y in range(self.size):
            for x in range(self.size):
                t = self.grid[y][x]
                if (
                    t.building == "hero_sanctum"
                    and t.territory_owner == faction_id
                    and t.city_id is None
                ):
                    res.append((x, y))
        return res

    def _tile_has_road_network(self, x: int, y: int) -> bool:
        t = self.grid[y][x]
        return t.road or t.terrain == "road" or t.city_id is not None

    def get_unit_atk(self, unit: Unit) -> float:
        spec = self.get_unit_spec(unit)
        fac = self.factions.get(unit.owner)
        val = 2.5 if unit.embarked else float(spec["atk"])
        if fac:
            if "battlecraft" in fac.techs:
                val += 0.6
            if unit.embarked and "navigation" in fac.techs:
                val += 0.8
        return round(val, 2)

    def get_unit_def(self, unit: Unit) -> float:
        spec = self.get_unit_spec(unit)
        fac = self.factions.get(unit.owner)
        val = 2.0 if unit.embarked else float(spec["def"])
        if fac:
            if "fortification" in fac.techs:
                val += 0.6
            if unit.embarked and "navigation" in fac.techs:
                val += 0.8
        return round(val, 2)

    def _sync_connected_road_borders(self) -> None:
        """Connect Realm territory borders along road paths linking 2+ owned cities and claim path resources."""
        base_city_tiles: Dict[str, Set[Tuple[int, int]]] = {fid: set() for fid in self.factions}
        for c in self.cities.values():
            if c.owner and c.owner in base_city_tiles and self.factions[c.owner].alive:
                for nx, ny in [(c.x, c.y)] + self._neighbors(c.x, c.y, 1):
                    base_city_tiles[c.owner].add((nx, ny))

        prev_owners: Dict[Tuple[int, int], Optional[str]] = {}
        for y in range(self.size):
            for x in range(self.size):
                t = self.grid[y][x]
                owner = t.territory_owner
                prev_owners[(x, y)] = owner
                if owner is not None:
                    fac_owner = self.factions.get(owner)
                    if not fac_owner or not fac_owner.alive:
                        t.territory_owner = None
                        if t.building == "hero_sanctum":
                            t.building = None
                    elif (x, y) not in base_city_tiles[owner] and t.building != "hero_sanctum":
                        # Dynamic road corridor tile: release first so broken/captured links update cleanly
                        t.territory_owner = None

        # Ensure every owned city retains its core 3x3 territory if any tile was just freed
        for c in self.cities.values():
            if c.owner and self.factions[c.owner].alive:
                for nx, ny in [(c.x, c.y)] + self._neighbors(c.x, c.y, 1):
                    nt = self.grid[ny][nx]
                    if (
                        nt.terrain not in ("void", "chasm")
                        and (nt.city_id is None or nt.city_id == c.id)
                        and nt.territory_owner is None
                    ):
                        nt.territory_owner = c.owner

        for fid, fac in self.factions.items():
            if not fac.alive:
                continue
            owned = self.get_faction_cities(fid)
            if len(owned) < 2:
                continue

            city_nodes = sorted((c.x, c.y) for c in owned)
            city_set = set(city_nodes)

            # Build candidate link nodes (owned cities + friendly/neutral roads + owned ports)
            valid_nodes: Set[Tuple[int, int]] = set()
            for y in range(self.size):
                for x in range(self.size):
                    t = self.grid[y][x]
                    if t.terrain in ("void", "chasm"):
                        continue
                    if t.territory_owner is not None and t.territory_owner != fid:
                        continue
                    is_own_city = bool(t.city_id and self.cities[t.city_id].owner == fid)
                    is_road_tile = t.road or t.terrain == "road"
                    is_own_port = t.building == "port" and t.territory_owner == fid
                    if is_own_city or is_road_tile or is_own_port:
                        valid_nodes.add((x, y))

            # Partition into connected components; keep only components with >= 2 owned cities,
            # and iteratively peel degree<=1 non-city dead-end road stubs!
            peeled_nodes: Set[Tuple[int, int]] = set()
            seen_comp: Set[Tuple[int, int]] = set()
            for start in sorted(valid_nodes):
                if start in seen_comp:
                    continue
                comp: Set[Tuple[int, int]] = {start}
                q_comp: deque[Tuple[int, int]] = deque([start])
                seen_comp.add(start)
                while q_comp:
                    cx, cy = q_comp.popleft()
                    for nx, ny in self._neighbors(cx, cy, 1):
                        if (nx, ny) in valid_nodes and (nx, ny) not in seen_comp:
                            seen_comp.add((nx, ny))
                            comp.add((nx, ny))
                            q_comp.append((nx, ny))

                if sum(1 for pt in comp if pt in city_set) < 2:
                    continue

                adj_comp: Dict[Tuple[int, int], Set[Tuple[int, int]]] = {
                    pt: {nb for nb in self._neighbors(pt[0], pt[1], 1) if nb in comp}
                    for pt in comp
                }
                leaf_q: deque[Tuple[int, int]] = deque(
                    pt for pt, nbs in adj_comp.items() if pt not in city_set and len(nbs) <= 1
                )
                removed: Set[Tuple[int, int]] = set()
                while leaf_q:
                    leaf = leaf_q.popleft()
                    if leaf in removed or leaf in city_set:
                        continue
                    if len(adj_comp[leaf]) > 1:
                        continue
                    removed.add(leaf)
                    for nb in list(adj_comp[leaf]):
                        adj_comp[nb].discard(leaf)
                        if nb not in city_set and nb not in removed and len(adj_comp[nb]) <= 1:
                            leaf_q.append(nb)
                    adj_comp[leaf].clear()

                peeled_nodes.update(comp - removed)

            active_cities = [pt for pt in city_nodes if pt in peeled_nodes]
            if len(active_cities) < 2:
                continue

            # Shortest paths from each active city (prefer player-paved roads over natural map causeways)
            dist_steps: Dict[Tuple[int, int], Dict[Tuple[int, int], int]] = {}
            parents: Dict[Tuple[int, int], Dict[Tuple[int, int], Tuple[int, int]]] = {}
            for src in active_cities:
                best_cost: Dict[Tuple[int, int], Tuple[int, int]] = {src: (0, 0)}
                par: Dict[Tuple[int, int], Tuple[int, int]] = {}
                pq: List[Tuple[int, int, int, int]] = [(0, 0, src[0], src[1])]
                while pq:
                    steps_c, nat_c, cx, cy = heapq.heappop(pq)
                    if (steps_c, nat_c) > best_cost.get((cx, cy), (999999, 999999)):
                        continue
                    for dy in (-1, 0, 1):
                        for dx in (-1, 0, 1):
                            if dx == 0 and dy == 0:
                                continue
                            nx, ny = cx + dx, cy + dy
                            if (nx, ny) not in peeled_nodes:
                                continue
                            nt = self.grid[ny][nx]
                            nat_pen = 1 if (nt.terrain == "road" and not nt.city_id) else 0
                            cand = (steps_c + 1, nat_c + nat_pen)
                            if cand < best_cost.get((nx, ny), (999999, 999999)):
                                best_cost[(nx, ny)] = cand
                                par[(nx, ny)] = (cx, cy)
                                heapq.heappush(pq, (cand[0], cand[1], nx, ny))
                dist_steps[src] = {pt: cost[0] for pt, cost in best_cost.items()}
                parents[src] = par

            corridor_nodes: Set[Tuple[int, int]] = set()
            for i, cu in enumerate(active_cities):
                for cv in active_cities[i + 1 :]:
                    d_uv = dist_steps[cu].get(cv)
                    if d_uv is None:
                        continue
                    # Skip pairs relayed right through an intermediate owned city
                    relayed = any(
                        cw != cu
                        and cw != cv
                        and dist_steps[cu].get(cw, 999999) + dist_steps[cw].get(cv, 999999) <= d_uv + 1
                        for cw in active_cities
                    )
                    if relayed:
                        continue

                    cur = cv
                    while cur != cu:
                        corridor_nodes.add(cur)
                        cur = parents[cu][cur]
                    corridor_nodes.add(cu)

                    # Include slight player-paved road detours (<= d_uv + 2) routed onto nearby resources
                    for pt in peeled_nodes:
                        pt_tile = self.grid[pt[1]][pt[0]]
                        if pt_tile.road and pt_tile.terrain != "road":
                            du = dist_steps[cu].get(pt, 999999)
                            dv = dist_steps[cv].get(pt, 999999)
                            if du + dv <= d_uv + 2:
                                corridor_nodes.add(pt)

            if not corridor_nodes:
                continue

            for rx, ry in sorted(corridor_nodes):
                rt = self.grid[ry][rx]
                if rt.territory_owner is None:
                    rt.territory_owner = fid
                self.reveal_around(fid, rx, ry, radius=1)

            # Bridge diagonal corridor steps so orthogonal border rendering forms one continuous border!
            for x1, y1 in sorted(corridor_nodes):
                for dx, dy in ((1, 1), (-1, 1), (1, -1), (-1, -1)):
                    x2, y2 = x1 + dx, y1 + dy
                    if (x2, y2) not in corridor_nodes or (x1, y1) >= (x2, y2):
                        continue
                    c1 = (x2, y1)
                    c2 = (x1, y2)
                    c1_owned = self._in_bounds(*c1) and self.grid[c1[1]][c1[0]].territory_owner == fid
                    c2_owned = self._in_bounds(*c2) and self.grid[c2[1]][c2[0]].territory_owner == fid
                    if c1_owned or c2_owned:
                        continue

                    corner_cands: List[Tuple[Tuple[int, int, int, int], int, int]] = []
                    for idx, (cx, cy) in enumerate((c1, c2)):
                        if not self._in_bounds(cx, cy):
                            continue
                        ct = self.grid[cy][cx]
                        if ct.terrain in ("void", "chasm") or ct.city_id is not None or ct.territory_owner is not None:
                            continue
                        score = (
                            1 if (ct.road or ct.terrain == "road") else 0,
                            1 if ct.resource is not None else 0,
                            1 if ct.terrain in ("field", "forest", "sand", "mountain", "swamp") else 0,
                            -idx,
                        )
                        corner_cands.append((score, cx, cy))
                    if corner_cands:
                        corner_cands.sort(reverse=True)
                        _, bx, by = corner_cands[0]
                        self.grid[by][bx].territory_owner = fid
                        self.reveal_around(fid, bx, by, radius=1)

            newly_claimed = [
                (x, y)
                for y in range(self.size)
                for x in range(self.size)
                if self.grid[y][x].territory_owner == fid
                and prev_owners.get((x, y)) != fid
                and (x, y) not in base_city_tiles[fid]
            ]
            if newly_claimed:
                res_tiles = [
                    (x, y, self.grid[y][x].resource)
                    for x, y in newly_claimed
                    if self.grid[y][x].resource is not None
                ]
                for rx, ry, rname in res_tiles[:2]:
                    self.pending_fx.append(
                        {
                            "type": "harvest",
                            "at": [rx, ry],
                            "color": fac.color,
                            "text": f"🚩 {str(rname).upper()} YOURS!",
                        }
                    )
                if not res_tiles:
                    mx, my = newly_claimed[len(newly_claimed) // 2]
                    self.pending_fx.append(
                        {
                            "type": "harvest",
                            "at": [mx, my],
                            "color": fac.color,
                            "text": "🔗 BORDERS CONNECTED!",
                        }
                    )

    def _update_trade_networks(self) -> None:
        """Compute Road & Port trade links and merge connected city borders."""
        self._sync_connected_road_borders()
        for c in self.cities.values():
            c.connected_to_capital = False

        for fid, fac in self.factions.items():
            if not fac.alive:
                continue
            owned = self.get_faction_cities(fid)
            if not owned:
                continue
            cap = next(
                (c for c in owned if c.is_capital and c.original_owner == fid),
                None,
            ) or next((c for c in owned if c.is_capital), None)
            if not cap:
                continue

            cap.connected_to_capital = True
            has_sailing = "sailing" in fac.techs

            # BFS over connected roads, allied cities, and allied ports (+ water hops <= 8)
            visited_land: Set[Tuple[int, int]] = {(cap.x, cap.y)}
            best_water_dist: Dict[Tuple[int, int], int] = {}
            q: deque[Tuple[int, int, int]] = deque([(cap.x, cap.y, 0)])  # (x, y, water_steps)

            while q:
                cx, cy, w_steps = q.popleft()
                cur_tile = self.grid[cy][cx]
                on_water = cur_tile.terrain == "water" and cur_tile.building != "port"

                for nx, ny in self._neighbors(cx, cy, 1):
                    nt = self.grid[ny][nx]
                    if nt.terrain in ("void", "chasm"):
                        continue
                    # Enemy unit or enemy territory blockades trade
                    if nt.territory_owner is not None and not self.are_allied(
                        fid, nt.territory_owner
                    ):
                        continue
                    occ = self.unit_at(nx, ny)
                    if occ and not self.are_allied(fid, occ.owner):
                        continue

                    is_allied_city = bool(
                        nt.city_id and self.are_allied(fid, self.cities[nt.city_id].owner)
                    )
                    is_allied_port = bool(
                        nt.building == "port" and self.are_allied(fid, nt.territory_owner)
                    )
                    is_road_tile = nt.road or nt.terrain == "road"

                    if not on_water:
                        # Land / City / Port -> adjacent Road, City, or Port
                        if (is_road_tile or is_allied_city or is_allied_port) and (
                            nx,
                            ny,
                        ) not in visited_land:
                            visited_land.add((nx, ny))
                            q.append((nx, ny, 0))
                        # From an allied Port -> embark trade across water
                        elif (
                            has_sailing
                            and cur_tile.building == "port"
                            and nt.terrain == "water"
                        ):
                            if best_water_dist.get((nx, ny), 99) > 1:
                                best_water_dist[(nx, ny)] = 1
                                q.append((nx, ny, 1))
                    else:
                        # Currently crossing water from a Port
                        if is_allied_port and (nx, ny) not in visited_land:
                            visited_land.add((nx, ny))
                            q.append((nx, ny, 0))
                        elif nt.terrain == "water" and w_steps < 8:
                            nxt_w = w_steps + 1
                            if best_water_dist.get((nx, ny), 99) > nxt_w:
                                best_water_dist[(nx, ny)] = nxt_w
                                q.append((nx, ny, nxt_w))

            for c in owned:
                if c.id == cap.id:
                    continue
                if (c.x, c.y) in visited_land:
                    c.connected_to_capital = True
                    if fid not in c.trade_rewarded_factions:
                        c.trade_rewarded_factions.add(fid)
                        self._add_city_population(c, 1)
                        self._add_city_population(cap, 1)
                        self.pending_announcements.append(
                            f"🛤️ {fac.name} linked {c.name} to Capital {cap.name} (+1 Pop each & +1★/cycle)!"
                        )
                        self.pending_fx.append(
                            {
                                "type": "promote",
                                "at": [c.x, c.y],
                                "color": "#facc15",
                                "text": "🔗 CAPITAL LINKED!",
                            }
                        )

    def get_stars_per_cycle(self, faction_id: str) -> int:
        fac = self.factions.get(faction_id)
        if not fac or not fac.alive:
            return 0
        owned = self.get_faction_cities(faction_id)
        if not owned:
            return 0
        income = sum(c.level for c in owned)
        # Connected cities generate +1★/cycle Trade Route income!
        income += sum(1 for c in owned if not c.is_capital and c.connected_to_capital)
        if any(c.is_capital for c in owned):
            income += 1
        if fac.is_ai and fac.ai_difficulty == "hard":
            income += 1
        return income

    def get_tech_cost(self, faction_id: str, tech_id: str) -> int:
        tech = TECHS[tech_id]
        num_cities = max(1, len(self.get_faction_cities(faction_id)))
        return 4 + tech["tier"] * num_cities

    def _spawn_unit_internal(
        self,
        unit_type: str,
        owner: str,
        x: int,
        y: int,
        home_city_id: Optional[str],
        ready_at: float,
        hero_id: Optional[str] = None,
    ) -> Unit:
        spec = HEROES[hero_id] if hero_id else UNITS[unit_type]
        uid = f"u_{uuid.uuid4().hex[:8]}"
        cooldown_dur = spec["cooldown"]
        base_hp = int(spec["hp"])
        ab_cd = float(spec.get("ability_cd", 10.0)) if hero_id else 0.0
        fac = self.factions.get(owner)
        if hero_id and fac and "ascension" in fac.techs:
            base_hp += 5
            ab_cd = round(ab_cd * 0.8, 2)
        u = Unit(
            id=uid,
            type="hero" if hero_id else unit_type,
            hero_id=hero_id,
            owner=owner,
            x=x,
            y=y,
            hp=base_hp,
            max_hp=base_hp,
            embarked=(self.grid[y][x].terrain == "water"),
            home_city_id=home_city_id,
            ready_at=ready_at,
            cooldown_duration=cooldown_dur,
            ability_ready_at=time.monotonic() + 2.0 if hero_id else 0.0,
            ability_cd_duration=ab_cd,
        )
        self.units[uid] = u
        rad = 2 if (self.grid[y][x].terrain == "mountain" or hero_id) else 1
        self.reveal_around(owner, x, y, radius=rad)
        return u

    # ------------------------------------------------------------------
    # Real-Time Tick Loop
    # ------------------------------------------------------------------
    def tick(self, dt: float) -> bool:
        if self.status != "playing":
            return False

        self.income_timer += dt
        cycled = False
        if self.income_timer >= INCOME_INTERVAL:
            self.income_timer -= INCOME_INTERVAL
            self.cycle_count += 1
            cycled = True
            for fac in self.factions.values():
                if fac.alive:
                    fac.stars += self.get_stars_per_cycle(fac.id)
            self.recompute_all_scores()
            self._check_victory()

        return cycled

    # ------------------------------------------------------------------
    # Movement & Combat Rules
    # ------------------------------------------------------------------
    def get_valid_moves(self, unit: Unit) -> Set[Tuple[int, int]]:
        fac = self.factions.get(unit.owner)
        if not fac or not fac.alive:
            return set()

        spec = self.get_unit_spec(unit)
        is_flying = bool(spec.get("flying")) and not unit.embarked
        max_mp = 2.0 if unit.embarked else float(spec["move"])
        has_climbing = "climbing" in fac.techs or is_flying
        has_sailing = "sailing" in fac.techs

        best_rem: Dict[Tuple[int, int], float] = {(unit.x, unit.y): max_mp}
        queue = deque([(unit.x, unit.y, max_mp)])
        reachable: Set[Tuple[int, int]] = set()

        while queue:
            cx, cy, rem = queue.popleft()
            if rem <= 0.01:
                continue

            for nx, ny in self._neighbors(cx, cy, 1):
                tile = self.grid[ny][nx]
                if tile.terrain in ("void", "chasm"):
                    continue

                occ = self.unit_at(nx, ny)
                if occ and not self.are_allied(unit.owner, occ.owner):
                    continue

                if tile.terrain == "mountain" and not has_climbing:
                    continue
                if tile.terrain == "water" and not has_sailing:
                    continue

                from_water = self.grid[cy][cx].terrain == "water"
                to_water = tile.terrain == "water"
                step_on_road = self._tile_has_road_network(cx, cy) and self._tile_has_road_network(nx, ny)
                if from_water != to_water:
                    new_rem = 0.0
                elif step_on_road and not to_water:
                    new_rem = rem - 0.5
                elif tile.terrain in ("mountain", "forest", "swamp") and not to_water and not is_flying:
                    new_rem = 0.0
                else:
                    new_rem = rem - 1.0

                near_enemy = any(
                    (u := self.unit_at(ex, ey)) is not None
                    and not self.are_allied(unit.owner, u.owner)
                    for ex, ey in self._neighbors(nx, ny, 1)
                )
                if near_enemy:
                    new_rem = 0.0

                if (nx, ny) not in best_rem or new_rem > best_rem[(nx, ny)] + 0.01:
                    best_rem[(nx, ny)] = max(0.0, new_rem)
                    if occ is None:
                        reachable.add((nx, ny))
                    if new_rem > 0.01:
                        queue.append((nx, ny, new_rem))

        return reachable

    def get_valid_targets(self, unit: Unit) -> List[Unit]:
        fac = self.factions.get(unit.owner)
        if not fac or not fac.alive:
            return []
        spec = self.get_unit_spec(unit)
        rng = 2 if unit.embarked else spec["range"]
        targets: List[Unit] = []
        for other in self.units.values():
            if self.are_allied(unit.owner, other.owner):
                continue
            if (other.x, other.y) not in fac.explored:
                continue
            dist = max(abs(unit.x - other.x), abs(unit.y - other.y))
            if dist <= rng:
                targets.append(other)
        return targets

    def _set_unit_cooldown(self, unit: Unit, duration: Optional[float] = None) -> None:
        spec = self.get_unit_spec(unit)
        dur = duration if duration is not None else spec["cooldown"]
        unit.cooldown_duration = dur
        unit.ready_at = time.monotonic() + dur

    # ------------------------------------------------------------------
    # Player & AI Actions
    # ------------------------------------------------------------------
    def move_unit(self, faction_id: str, unit_id: str, tx: int, ty: int) -> Tuple[bool, str]:
        if self.status != "playing":
            return False, "Match has ended."
        unit = self.units.get(unit_id)
        if not unit or unit.owner != faction_id:
            return False, "Unit not controlled by you."
        now = time.monotonic()
        if unit.ready_at > now:
            return False, "Unit is still on cooldown."
        if not self._in_bounds(tx, ty):
            return False, "Out of bounds."

        valid = self.get_valid_moves(unit)
        if (tx, ty) not in valid:
            return False, "Tile cannot be reached."

        old_x, old_y = unit.x, unit.y
        unit.x, unit.y = tx, ty
        dest_tile = self.grid[ty][tx]
        unit.embarked = dest_tile.terrain == "water"

        vision_r = 2 if (dest_tile.terrain == "mountain" or unit.hero_id) else 1
        self.reveal_around(faction_id, tx, ty, radius=vision_r)
        self._set_unit_cooldown(unit)

        self.pending_fx.append(
            {
                "type": "move",
                "unit_id": unit.id,
                "from": [old_x, old_y],
                "to": [tx, ty],
                "color": self.factions[faction_id].color,
            }
        )
        self.recompute_all_scores()
        self._check_victory()
        return True, "Moved."

    def attack_unit(self, faction_id: str, attacker_id: str, target_id: str) -> Tuple[bool, str]:
        if self.status != "playing":
            return False, "Match has ended."
        attacker = self.units.get(attacker_id)
        defender = self.units.get(target_id)
        if not attacker or attacker.owner != faction_id:
            return False, "Invalid attacker."
        if not defender or self.are_allied(faction_id, defender.owner):
            return False, "Invalid target."

        now = time.monotonic()
        if attacker.ready_at > now:
            return False, "Unit is still on cooldown."

        atk_spec = self.get_unit_spec(attacker)
        def_spec = self.get_unit_spec(defender)

        rng = 2 if attacker.embarked else atk_spec["range"]
        dist = max(abs(attacker.x - defender.x), abs(attacker.y - defender.y))
        if dist > rng:
            return False, "Target out of range."

        atk_stat = self.get_unit_atk(attacker)
        def_stat = self.get_unit_def(defender)

        def_tile = self.grid[defender.y][defender.x]
        def_bonus = 1.0
        if def_tile.city_id and self.cities[def_tile.city_id].owner == defender.owner:
            def_bonus = 1.5
        elif def_tile.terrain == "mountain":
            def_bonus = 1.5
        elif def_tile.terrain == "forest":
            def_bonus = 1.25
        elif def_tile.terrain == "swamp":
            def_bonus = 1.15

        atk_hp_ratio = min(1.25, attacker.hp / max(1, attacker.max_hp))
        def_hp_ratio = min(1.25, defender.hp / max(1, defender.max_hp))

        atk_force = atk_stat * atk_hp_ratio
        def_force = def_stat * def_hp_ratio * def_bonus
        total_force = max(0.01, atk_force + def_force)

        dmg_to_def = max(1, int(round((atk_force / total_force) * atk_stat * 4.5)))
        defender.hp -= dmg_to_def

        retaliation_dmg = 0
        killed = defender.hp <= 0
        tx, ty = defender.x, defender.y
        ax, ay = attacker.x, attacker.y

        if killed:
            def_owner_name = (
                self.factions[defender.owner].name
                if defender.owner in self.factions
                else "Enemy"
            )
            del self.units[defender.id]
            attacker.kills += 1
            self.factions[faction_id].kills += 1
            self.pending_announcements.append(
                f"🗡️ {self.factions[faction_id].name}'s {atk_spec['name']} defeated {def_owner_name}'s {def_spec['name']}!"
            )

            is_melee = (not attacker.embarked) and atk_spec["range"] == 1 and dist == 1
            fac = self.factions[faction_id]
            can_step = def_tile.terrain not in ("void", "chasm")
            if def_tile.terrain == "mountain" and "climbing" not in fac.techs and not atk_spec.get("flying"):
                can_step = False
            if def_tile.terrain == "water" and "sailing" not in fac.techs:
                can_step = False

            if is_melee and can_step and self.unit_at(tx, ty) is None:
                attacker.x, attacker.y = tx, ty
                attacker.embarked = def_tile.terrain == "water"
                self.reveal_around(
                    faction_id,
                    tx,
                    ty,
                    radius=2 if (def_tile.terrain == "mountain" or attacker.hero_id) else 1,
                )

            if attacker.type == "knight" and not attacker.embarked:
                self._set_unit_cooldown(attacker, duration=0.35)
            else:
                self._set_unit_cooldown(attacker)
        else:
            def_rng = 2 if defender.embarked else def_spec["range"]
            if dist <= def_rng:
                retaliation_dmg = max(1, int(round((def_force / total_force) * def_stat * 4.5)))
                attacker.hp -= retaliation_dmg
                if attacker.hp <= 0:
                    def_owner_name = (
                        self.factions[defender.owner].name
                        if defender.owner in self.factions
                        else "Defender"
                    )
                    del self.units[attacker.id]
                    defender.kills += 1
                    if defender.owner in self.factions:
                        self.factions[defender.owner].kills += 1
                    self.pending_announcements.append(
                        f"🛡️ {def_owner_name}'s {def_spec['name']} repelled and slayed {self.factions[faction_id].name}'s {atk_spec['name']}!"
                    )
            if attacker.id in self.units:
                self._set_unit_cooldown(attacker)

        is_ranged = attacker.embarked or atk_spec["range"] > 1 or dist > 1
        self.pending_fx.append(
            {
                "type": "attack",
                "attacker_id": attacker.id,
                "defender_id": defender.id,
                "unit_type": "boat" if attacker.embarked else attacker.type,
                "hero_id": attacker.hero_id,
                "ranged": is_ranged,
                "from": [ax, ay],
                "to": [tx, ty],
                "dmg": dmg_to_def,
                "retaliation": retaliation_dmg,
                "killed": killed,
                "color": self.factions[faction_id].color,
            }
        )
        self.recompute_all_scores()
        self._check_eliminations_and_victory()
        return True, "Attack resolved."

    # ------------------------------------------------------------------
    # Unique Hero Summoning (ONLY via Separate Hero Sanctum Establishment!)
    # ------------------------------------------------------------------
    def summon_hero(
        self,
        faction_id: str,
        hero_id: str,
        sanctum_x: Optional[int] = None,
        sanctum_y: Optional[int] = None,
    ) -> Tuple[bool, str]:
        if self.status != "playing":
            return False, "Match has ended."
        fac = self.factions.get(faction_id)
        if not fac or not fac.alive:
            return False, "Invalid faction."

        sanctums = self.get_faction_sanctums(faction_id)
        if not sanctums:
            return (
                False,
                "Heroes are produced at a Hero Sanctum! Research Hall of Legends & build a Hero Sanctum in your territory.",
            )

        hspec = HEROES.get(hero_id)
        if not hspec or hspec["tribe_id"] != fac.tribe_id:
            return False, "Hero does not belong to your Realm."
        if hero_id in self.get_active_hero_ids(faction_id):
            return False, f"{hspec['name']} is already active on the battlefield!"
        if fac.stars < hspec["cost"]:
            return False, f"Requires {hspec['cost']}★ Stars to summon {hspec['name']}."

        ordered_sanctums = list(sanctums)
        if (
            sanctum_x is not None
            and sanctum_y is not None
            and (sanctum_x, sanctum_y) in sanctums
        ):
            ordered_sanctums.remove((sanctum_x, sanctum_y))
            ordered_sanctums.insert(0, (sanctum_x, sanctum_y))

        allow_mtn = bool(hspec.get("flying")) or ("climbing" in fac.techs)
        spawn_pos: Optional[Tuple[int, int]] = None
        chosen_sanctum: Optional[Tuple[int, int]] = None
        for sx, sy in ordered_sanctums:
            candidate = self._find_free_spawn_tile(sx, sy, allow_mountain=allow_mtn)
            if candidate is not None:
                spawn_pos = candidate
                chosen_sanctum = (sx, sy)
                break

        if not spawn_pos or not chosen_sanctum:
            return False, "Hero Sanctum and adjacent tiles are blocked — move a unit first."

        fac.stars -= hspec["cost"]
        now = time.monotonic()
        self._spawn_unit_internal(
            unit_type="hero",
            owner=faction_id,
            x=spawn_pos[0],
            y=spawn_pos[1],
            home_city_id=None,
            ready_at=now + 1.2,
            hero_id=hero_id,
        )
        self.pending_announcements.append(
            f"🦸 {fac.name} summoned Hero {hspec['name']} ({hspec['class_name']}) at their Hero Sanctum!"
        )
        self.pending_fx.append(
            {
                "type": "promote",
                "at": [spawn_pos[0], spawn_pos[1]],
                "color": hspec["aura"],
                "text": f"🦸 {hspec['name'].upper()}!",
            }
        )
        self.recompute_all_scores()
        self._check_victory()
        return True, f"Summoned {hspec['name']} ({hspec['class_name']}) at Hero Sanctum!"

    def _deal_ability_dmg(
        self, caster: Unit, target: Unit, dmg: int, color: str
    ) -> bool:
        """Apply true ability damage and handle kill credit & FX. Returns True if slain."""
        target.hp -= dmg
        killed = target.hp <= 0
        self.pending_fx.append(
            {
                "type": "attack",
                "from": [caster.x, caster.y],
                "to": [target.x, target.y],
                "dmg": dmg,
                "retaliation": 0,
                "killed": killed,
                "color": color,
            }
        )
        if killed and target.id in self.units:
            del self.units[target.id]
            caster.kills += 1
            if caster.owner in self.factions:
                self.factions[caster.owner].kills += 1
        return killed

    def use_hero_ability(self, faction_id: str, unit_id: str) -> Tuple[bool, str]:
        if self.status != "playing":
            return False, "Match has ended."
        unit = self.units.get(unit_id)
        if not unit or unit.owner != faction_id or not unit.hero_id:
            return False, "Selected unit is not one of your Heroes."

        hspec = HEROES.get(unit.hero_id)
        if not hspec:
            return False, "Unknown Hero."

        now = time.monotonic()
        if unit.ability_ready_at > now:
            rem = unit.ability_ready_at - now
            return False, f"{hspec['ability_name']} is recharging ({rem:.1f}s)."

        ab_id = hspec["ability_id"]
        ab_name = hspec["ability_name"]
        aura = hspec["aura"]
        fac = self.factions[faction_id]

        def visible_enemies_in_range(rng: int) -> List[Unit]:
            return [
                o
                for o in list(self.units.values())
                if not self.are_allied(faction_id, o.owner)
                and (o.x, o.y) in fac.explored
                and max(abs(o.x - unit.x), abs(o.y - unit.y)) <= rng
            ]

        def enemies_in_radius(rng: int) -> List[Unit]:
            return [
                o
                for o in list(self.units.values())
                if not self.are_allied(faction_id, o.owner)
                and max(abs(o.x - unit.x), abs(o.y - unit.y)) <= rng
            ]

        def allies_in_radius(rng: int, include_self: bool = True) -> List[Unit]:
            return [
                o
                for o in list(self.units.values())
                if self.are_allied(faction_id, o.owner)
                and (include_self or o.id != unit.id)
                and max(abs(o.x - unit.x), abs(o.y - unit.y)) <= rng
            ]

        fx_start_idx = len(self.pending_fx)

        # ---- SOLARIS ----
        if ab_id == "phalanx_wall":
            unit.hp = min(unit.max_hp + 8, unit.hp + 8)
            shielded = 1
            for ally in allies_in_radius(1, include_self=False):
                ally.hp = min(ally.max_hp + 5, ally.hp + 5)
                shielded += 1
            summary = f"{ab_name} ({shielded} shielded)!"

        elif ab_id == "divine_dawn":
            healed = 0
            for ally in allies_in_radius(3, include_self=True):
                ally.hp = min(ally.max_hp, ally.hp + 7)
                ally.ready_at = min(ally.ready_at, now)
                healed += 1
            summary = f"{ab_name} ({healed} blessed)!"

        elif ab_id == "sunbeam_lance":
            foes = visible_enemies_in_range(4)
            if not foes:
                return False, "No visible enemy within 4 tiles!"
            foes.sort(key=lambda o: o.hp, reverse=True)
            self._deal_ability_dmg(unit, foes[0], 10, aura)
            summary = f"{ab_name} (-10 HP)!"

        elif ab_id == "heavens_wrath":
            self.reveal_around(faction_id, unit.x, unit.y, radius=4)
            foes = enemies_in_radius(2)
            for foe in foes:
                self._deal_ability_dmg(unit, foe, 6, aura)
            summary = f"{ab_name} ({len(foes)} smitten)!"

        # ---- FROSTHEIM ----
        elif ab_id == "bloodfrenzy":
            unit.hp = min(unit.max_hp, unit.hp + 5)
            unit.ready_at = now
            summary = f"{ab_name} (+5 HP & Ready)!"

        elif ab_id == "valkyrie_freeze":
            foes = enemies_in_radius(2)
            for foe in foes:
                killed = self._deal_ability_dmg(unit, foe, 4, aura)
                if not killed:
                    foe.ready_at = max(foe.ready_at, now) + 6.0
                    foe.cooldown_duration = max(foe.cooldown_duration, 6.0)
            summary = f"{ab_name} ({len(foes)} frozen)!"

        elif ab_id == "rune_ward":
            allies = allies_in_radius(2, include_self=True)
            for ally in allies:
                ally.hp = min(ally.max_hp + 6, ally.hp + 6)
            summary = f"{ab_name} ({len(allies)} warded)!"

        elif ab_id == "mammoth_trample":
            foes = enemies_in_radius(1)
            for foe in foes:
                killed = self._deal_ability_dmg(unit, foe, 9, aura)
                if not killed:
                    foe.ready_at = max(foe.ready_at, now) + 3.0
                    foe.cooldown_duration = max(foe.cooldown_duration, 3.0)
            summary = f"{ab_name} ({len(foes)} trampled)!"

        # ---- DUNEWIND ----
        elif ab_id == "sand_whirlwind":
            foes = enemies_in_radius(1)
            for foe in foes:
                self._deal_ability_dmg(unit, foe, 6, aura)
            unit.ready_at = now
            summary = f"{ab_name} ({len(foes)} slashed & Ready)!"

        elif ab_id == "djinn_wish":
            fac.stars += 7
            unit.hp = min(unit.max_hp, unit.hp + 5)
            self.reveal_around(faction_id, unit.x, unit.y, radius=4)
            summary = f"{ab_name} (+7★ & Vision)!"

        elif ab_id == "venom_hex":
            foes = enemies_in_radius(2)
            for foe in foes:
                killed = self._deal_ability_dmg(unit, foe, 5, aura)
                if not killed:
                    foe.ready_at = max(foe.ready_at, now) + 5.0
                    foe.cooldown_duration = max(foe.cooldown_duration, 5.0)
            summary = f"{ab_name} ({len(foes)} poisoned)!"

        elif ab_id == "dune_stampede":
            allies = allies_in_radius(2, include_self=True)
            for ally in allies:
                ally.hp = min(ally.max_hp, ally.hp + 5)
                ally.ready_at = min(ally.ready_at, now)
            summary = f"{ab_name} ({len(allies)} rallied)!"

        # ---- CRIMSONVALE ----
        elif ab_id == "shadow_execute":
            foes = visible_enemies_in_range(2)
            if not foes:
                return False, "No visible enemy within 2 tiles to assassinate!"
            # Prioritize wounded targets that can be executed
            foes.sort(key=lambda o: (1 if o.hp < o.max_hp else 0, -o.hp), reverse=True)
            target = foes[0]
            dmg = 12 if target.hp < target.max_hp else 7
            killed = self._deal_ability_dmg(unit, target, dmg, aura)
            if killed:
                unit.ready_at = now
            summary = f"{ab_name} (-{dmg} HP{' • EXECUTED!' if killed else ''})!"

        elif ab_id == "dragon_slash":
            foes = enemies_in_radius(2)
            for foe in foes:
                self._deal_ability_dmg(unit, foe, 6, aura)
            summary = f"{ab_name} ({len(foes)} struck)!"

        elif ab_id == "chi_harmony":
            allies = allies_in_radius(2, include_self=True)
            for ally in allies:
                ally.hp = min(ally.max_hp, ally.hp + 6)
            fac.stars += 4
            summary = f"{ab_name} (+4★ & {len(allies)} healed)!"

        elif ab_id == "spirit_fox_fire":
            foes = visible_enemies_in_range(3)
            if not foes:
                return False, "No visible enemies within 3 tiles!"
            foes.sort(key=lambda o: o.hp)
            targets = foes[:3]
            for foe in targets:
                self._deal_ability_dmg(unit, foe, 5, aura)
            summary = f"{ab_name} ({len(targets)} foxfires)!"

        # ---- EMERALDIA ----
        elif ab_id == "maelstrom":
            foes = enemies_in_radius(2)
            for foe in foes:
                killed = self._deal_ability_dmg(unit, foe, 4, aura)
                if not killed:
                    foe.ready_at = max(foe.ready_at, now) + 6.0
                    foe.cooldown_duration = max(foe.cooldown_duration, 6.0)
            summary = f"{ab_name} ({len(foes)} swept)!"

        elif ab_id == "broadside_plunder":
            foes = visible_enemies_in_range(3)
            if not foes:
                return False, "No visible enemy within 3 tiles!"
            foes.sort(key=lambda o: o.hp)
            self._deal_ability_dmg(unit, foes[0], 8, aura)
            fac.stars += 4
            summary = f"{ab_name} (-8 HP & +4★)!"

        elif ab_id == "jade_fortress":
            unit.hp = min(unit.max_hp + 10, unit.hp + 10)
            for ally in allies_in_radius(1, include_self=False):
                ally.hp = min(ally.max_hp, ally.hp + 4)
            summary = f"{ab_name} (+10 Jade Shield)!"

        elif ab_id == "siren_song":
            for ally in allies_in_radius(2, include_self=True):
                ally.hp = min(ally.max_hp, ally.hp + 6)
            foes = enemies_in_radius(2)
            for foe in foes:
                foe.ready_at = max(foe.ready_at, now) + 6.0
                foe.cooldown_duration = max(foe.cooldown_duration, 6.0)
            summary = f"{ab_name} ({len(foes)} lulled)!"

        # ---- OBSIDIAN ----
        elif ab_id == "soul_harvest":
            foes = enemies_in_radius(2)
            raised = 0
            for foe in foes:
                fx_x, fx_y = foe.x, foe.y
                killed = self._deal_ability_dmg(unit, foe, 5, aura)
                unit.hp = min(unit.max_hp + 4, unit.hp + 3)
                if killed and self.unit_at(fx_x, fx_y) is None:
                    ftile = self.grid[fx_y][fx_x]
                    if ftile.terrain not in ("void", "chasm", "water"):
                        self._spawn_unit_internal(
                            unit_type="warrior",
                            owner=faction_id,
                            x=fx_x,
                            y=fx_y,
                            home_city_id=unit.home_city_id,
                            ready_at=now + 1.5,
                        )
                        raised += 1
            summary = (
                f"{ab_name} ({len(foes)} drained, {raised} risen)!"
                if raised
                else f"{ab_name} ({len(foes)} drained)!"
            )

        elif ab_id == "hellfire_rift":
            foes = visible_enemies_in_range(3)
            if not foes:
                return False, "No visible enemy within 3 tiles!"
            foes.sort(key=lambda o: o.hp, reverse=True)
            primary = foes[0]
            px, py = primary.x, primary.y
            self._deal_ability_dmg(unit, primary, 9, aura)
            splashed = 0
            for other in list(self.units.values()):
                if other.id == primary.id or self.are_allied(faction_id, other.owner):
                    continue
                if max(abs(other.x - px), abs(other.y - py)) <= 1:
                    self._deal_ability_dmg(unit, other, 4, aura)
                    splashed += 1
            summary = f"{ab_name} (-9 HP + {splashed} splash)!"

        elif ab_id == "dread_siphon":
            foes = enemies_in_radius(1)
            for foe in foes:
                self._deal_ability_dmg(unit, foe, 7, aura)
            unit.hp = min(unit.max_hp, unit.hp + 6)
            summary = f"{ab_name} ({len(foes)} cleaved & +6 HP)!"

        elif ab_id == "obsidian_quake":
            unit.hp = min(unit.max_hp + 6, unit.hp + 6)
            foes = enemies_in_radius(1)
            for foe in foes:
                self._deal_ability_dmg(unit, foe, 9, aura)
            summary = f"{ab_name} (+6 Shield & {len(foes)} crushed)!"

        else:
            return False, "Unknown ability."

        skill_targets: List[List[int]] = []
        for sub_fx in self.pending_fx[fx_start_idx:]:
            if "to" in sub_fx and sub_fx["to"] not in skill_targets:
                skill_targets.append(sub_fx["to"])

        cd_mult = 0.8 if "ascension" in fac.techs else 1.0
        effective_cd = round(hspec["ability_cd"] * cd_mult, 2)
        unit.ability_cd_duration = effective_cd
        unit.ability_ready_at = now + effective_cd
        self.pending_announcements.append(
            f"✨ {fac.name}'s {hspec['name']} ({hspec['class_name']}) unleashed {ab_name}!"
        )
        self.pending_fx.append(
            {
                "type": "skill",
                "caster_id": unit.id,
                "hero_id": unit.hero_id,
                "ability_id": ab_id,
                "ability_name": ab_name,
                "at": [unit.x, unit.y],
                "targets": skill_targets,
                "color": aura,
                "text": f"✨ {ab_name.upper()}!",
            }
        )
        self.recompute_all_scores()
        self._check_eliminations_and_victory()
        return True, summary

    def disband_unit(self, faction_id: str, unit_id: str) -> Tuple[bool, str]:
        """Remove a friendly character/Hero and convert them into Stars (requires Spirit Recycling)."""
        if self.status != "playing":
            return False, "Match has ended."
        fac = self.factions.get(faction_id)
        if not fac or not fac.alive:
            return False, "Invalid faction."
        if "free_spirit" not in fac.techs:
            return False, "Requires Spirit Recycling tech to convert units into Stars."
        unit = self.units.get(unit_id)
        if not unit or unit.owner != faction_id:
            return False, "Selected unit does not belong to you."

        spec = self.get_unit_spec(unit)
        refund = max(1, (int(spec["cost"]) + 1) // 2)
        ux, uy = unit.x, unit.y
        del self.units[unit.id]
        fac.stars += refund

        self.pending_fx.append(
            {"type": "harvest", "at": [ux, uy], "text": f"♻️ +{refund}★"}
        )
        self.recompute_all_scores()
        return True, f"Converted {spec['name']} into +{refund}★ Stars!"

    def build_road(self, faction_id: str, x: int, y: int) -> Tuple[bool, str]:
        """Pave an Imperial Road to speed movement and connect Cities to the Capital."""
        if self.status != "playing":
            return False, "Match has ended."
        if not self._in_bounds(x, y):
            return False, "Invalid coordinates."
        fac = self.factions.get(faction_id)
        if not fac or not fac.alive:
            return False, "Invalid faction."
        if "roads" not in fac.techs:
            return False, "Requires Imperial Roads technology."
        if (x, y) not in fac.explored:
            return False, "Tile has not been explored yet."

        tile = self.grid[y][x]
        if tile.city_id is not None or tile.road or tile.terrain == "road":
            return False, "Tile already has a road or city."
        if tile.terrain == "mountain":
            if "climbing" not in fac.techs:
                return False, "Requires Climbing technology to pave a Mountain Pass road."
        elif tile.terrain not in ("field", "forest", "sand", "swamp"):
            return False, "Roads can only be paved on passable land tiles."
        if tile.territory_owner is not None and not self.are_allied(
            faction_id, tile.territory_owner
        ):
            return False, "Cannot pave roads inside enemy territory."

        road_cost = 2
        if fac.stars < road_cost:
            return False, f"Requires {road_cost}★ Stars to pave a Road."

        fac.stars -= road_cost
        tile.road = True
        self.pending_fx.append({"type": "harvest", "at": [x, y], "text": "🛤️ Road"})
        self._update_trade_networks()
        self.recompute_all_scores()
        self._check_victory()
        return True, "Paved Imperial Road!"

    # ------------------------------------------------------------------
    # Standard Unit & City Actions
    # ------------------------------------------------------------------
    def heal_unit(self, faction_id: str, unit_id: str) -> Tuple[bool, str]:
        if self.status != "playing":
            return False, "Match has ended."
        unit = self.units.get(unit_id)
        if not unit or unit.owner != faction_id:
            return False, "Invalid unit."
        if unit.ready_at > time.monotonic():
            return False, "Unit is still on cooldown."
        if unit.hp >= unit.max_hp:
            return False, "Unit is already at full health."

        tile = self.grid[unit.y][unit.x]
        in_friendly = self.are_allied(faction_id, tile.territory_owner)
        heal_amt = 5 if (in_friendly and unit.hero_id) else (4 if in_friendly else 2)
        actual = min(heal_amt, unit.max_hp - unit.hp)
        unit.hp += actual
        self._set_unit_cooldown(unit)

        self.pending_fx.append({"type": "heal", "at": [unit.x, unit.y], "amount": actual})
        return True, f"Healed +{actual} HP."

    def promote_unit(self, faction_id: str, unit_id: str) -> Tuple[bool, str]:
        if self.status != "playing":
            return False, "Match has ended."
        unit = self.units.get(unit_id)
        if not unit or unit.owner != faction_id:
            return False, "Invalid unit."
        if unit.veteran or unit.kills < 3:
            return False, "Requires 3 kills to promote."

        unit.veteran = True
        unit.max_hp += 5
        unit.hp = unit.max_hp
        self.pending_fx.append({"type": "promote", "at": [unit.x, unit.y], "text": "VETERAN!"})
        return True, "Promoted to Veteran (+5 Max HP & Full Heal)!"

    def capture_city(self, faction_id: str, unit_id: str) -> Tuple[bool, str]:
        if self.status != "playing":
            return False, "Match has ended."
        unit = self.units.get(unit_id)
        if not unit or unit.owner != faction_id:
            return False, "Invalid unit."
        if unit.ready_at > time.monotonic():
            return False, "Wait for cooldown before capturing."

        tile = self.grid[unit.y][unit.x]
        if not tile.city_id:
            return False, "No city on this tile."
        city = self.cities[tile.city_id]
        if self.are_allied(faction_id, city.owner):
            return False, "City is already allied."

        prev_owner = city.owner
        city.owner = faction_id
        for nx, ny in [(city.x, city.y)] + self._neighbors(city.x, city.y, 1):
            nt = self.grid[ny][nx]
            if nt.terrain not in ("void", "chasm") and (nt.city_id is None or nt.city_id == city.id):
                if prev_owner is None or nt.territory_owner == prev_owner:
                    nt.territory_owner = faction_id

        self.reveal_around(faction_id, city.x, city.y, radius=2)
        unit.home_city_id = city.id
        self._set_unit_cooldown(unit)

        fac = self.factions[faction_id]
        if prev_owner is None:
            fac.stars += 2
            msg = f"🏴 {fac.name} claimed the village of {city.name}!"
        else:
            prev_name = self.factions[prev_owner].name
            fac.stars += 4
            cap_tag = " (CAPITAL)" if city.is_capital else ""
            msg = f"⚔️ {fac.name} captured {city.name}{cap_tag} from {prev_name}!"

        self.pending_announcements.append(msg)
        self.pending_fx.append(
            {"type": "capture", "at": [city.x, city.y], "color": fac.color, "text": "CAPTURED!"}
        )
        self._update_trade_networks()
        self.recompute_all_scores()
        self._check_eliminations_and_victory()
        return True, f"Captured {city.name}!"

    def explore_ruin(self, faction_id: str, unit_id: str) -> Tuple[bool, str]:
        if self.status != "playing":
            return False, "Match has ended."
        unit = self.units.get(unit_id)
        if not unit or unit.owner != faction_id:
            return False, "Invalid unit."
        if unit.ready_at > time.monotonic():
            return False, "Unit is still on cooldown."

        tile = self.grid[unit.y][unit.x]
        if not tile.ruin:
            return False, "No ruin here."

        tile.ruin = False
        fac = self.factions[faction_id]
        self._set_unit_cooldown(unit, duration=1.5)

        available_techs = [
            tid
            for tid, t in TECHS.items()
            if tid not in fac.techs and (t["parent"] is None or t["parent"] in fac.techs)
        ]
        roll = random.random()
        if roll < 0.38:
            fac.stars += 10
            reward_text = "+10 Stars!"
        elif roll < 0.72 and available_techs:
            free_tech = random.choice(available_techs)
            fac.techs.add(free_tech)
            reward_text = f"Discovered {TECHS[free_tech]['name']}!"
        else:
            self.reveal_around(faction_id, unit.x, unit.y, radius=4)
            fac.stars += 5
            reward_text = "Astral Map (+Vision & +5★)!"

        self.pending_announcements.append(
            f"🏛️ {fac.name} explored Ancient Ruins: {reward_text}"
        )
        self.pending_fx.append({"type": "ruin", "at": [unit.x, unit.y], "text": reward_text})
        self.recompute_all_scores()
        self._check_victory()
        return True, reward_text

    def harvest_tile(
        self, faction_id: str, x: int, y: int, action_id: str
    ) -> Tuple[bool, str]:
        if self.status != "playing":
            return False, "Match has ended."
        if not self._in_bounds(x, y):
            return False, "Invalid coordinates."
        action = HARVEST_ACTIONS.get(action_id)
        if not action:
            return False, "Unknown harvest action."

        fac = self.factions.get(faction_id)
        if not fac or not fac.alive:
            return False, "Invalid faction."
        if action["req_tech"] not in fac.techs:
            return False, f"Requires {TECHS[action['req_tech']]['name']}."

        if action["building"] == "hero_sanctum" and len(self.get_faction_sanctums(faction_id)) >= 1:
            return (
                False,
                "Only 1 Hero Sanctum can exist at a time! Destroy your existing Hero Sanctum before placing a new one.",
            )

        tile = self.grid[y][x]
        if tile.territory_owner != faction_id or tile.city_id is not None:
            return False, "Tile must be inside your city territory (not on a city)."
        if tile.building is not None:
            return False, "Tile already has an establishment."
        if tile.ruin:
            return False, "Explore the Ancient Ruin on this tile first."
        if action["req_resource"] and tile.resource != action["req_resource"]:
            return False, "Required resource not present."
        req_terr = action["req_terrain"]
        if req_terr == "land":
            if tile.terrain not in ("field", "forest", "sand", "mountain", "swamp", "road"):
                return False, "Must be built on a land tile in your territory."
        elif req_terr and tile.terrain != req_terr:
            return False, "Wrong terrain type."
        if fac.stars < action["cost"]:
            return False, "Not enough Stars."

        owned_cities = self.get_faction_cities(faction_id)
        if not owned_cities:
            return False, "You do not control any cities."
        owner_city = min(
            owned_cities,
            key=lambda c: (max(abs(c.x - x), abs(c.y - y)), abs(c.x - x) + abs(c.y - y), c.id),
        )

        fac.stars -= action["cost"]
        if action["consumes_resource"]:
            tile.resource = None
        if action["building"]:
            tile.building = action["building"]

        if action["building"] == "hero_sanctum":
            if not fac.sanctum_pop_claimed:
                fac.sanctum_pop_claimed = True
                self._add_city_population(owner_city, action["pop"])
            self.pending_announcements.append(
                f"🏛️ {fac.name} constructed their Hero Sanctum near {owner_city.name}!"
            )
            self.pending_fx.append(
                {"type": "promote", "at": [x, y], "color": "#c084fc", "text": "🏛️ HERO SANCTUM!"}
            )
        else:
            self._add_city_population(owner_city, action["pop"])
            self.pending_fx.append({"type": "harvest", "at": [x, y], "text": f"+{action['pop']} Pop"})

        if action["building"] == "port":
            self._update_trade_networks()
        self.recompute_all_scores()
        self._check_victory()
        return True, f"{action['name']} completed!"

    def destroy_sanctum(self, faction_id: str, x: int, y: int) -> Tuple[bool, str]:
        """Destroy the faction's existing Hero Sanctum so a new one can be placed elsewhere."""
        if self.status != "playing":
            return False, "Match has ended."
        if not self._in_bounds(x, y):
            return False, "Invalid coordinates."
        fac = self.factions.get(faction_id)
        if not fac or not fac.alive:
            return False, "Invalid faction."

        tile = self.grid[y][x]
        if tile.building != "hero_sanctum" or tile.territory_owner != faction_id:
            return False, "No owned Hero Sanctum on this tile."

        tile.building = None
        salvage = 2
        fac.stars += salvage
        self.pending_fx.append(
            {
                "type": "harvest",
                "at": [x, y],
                "color": "#f87171",
                "text": f"💥 Destroyed (+{salvage}★)",
            }
        )
        self.recompute_all_scores()
        return True, f"Hero Sanctum destroyed (+{salvage}★) — you can now place a new one!"

    def _add_city_population(self, city: City, amount: int) -> None:
        city.pop += amount
        fac = self.factions.get(city.owner) if city.owner else None
        while city.pop >= city.pop_needed:
            city.pop -= city.pop_needed
            city.level += 1
            if fac:
                if city.level == 2:
                    fac.stars += 3
                elif city.level == 3:
                    fac.stars += 5
                    self.reveal_around(fac.id, city.x, city.y, radius=3)
                elif city.level >= 4:
                    spawn_pos = self._find_free_spawn_tile(city.x, city.y)
                    if spawn_pos:
                        self._spawn_unit_internal(
                            unit_type="giant",
                            owner=fac.id,
                            x=spawn_pos[0],
                            y=spawn_pos[1],
                            home_city_id=city.id,
                            ready_at=time.monotonic() + 2.0,
                        )
                        self.pending_announcements.append(
                            f"👑 {city.name} reached Level {city.level} and summoned a GIANT for {fac.name}!"
                        )
                self.pending_fx.append(
                    {"type": "levelup", "at": [city.x, city.y], "text": f"LEVEL {city.level}!"}
                )

    def _find_free_spawn_tile(
        self, cx: int, cy: int, allow_mountain: bool = False
    ) -> Optional[Tuple[int, int]]:
        valid_terr = {"field", "forest", "sand", "swamp", "road"}
        if allow_mountain:
            valid_terr.add("mountain")
        if self.grid[cy][cx].terrain in valid_terr and self.unit_at(cx, cy) is None:
            return (cx, cy)
        for nx, ny in self._neighbors(cx, cy, 1):
            t = self.grid[ny][nx]
            if t.terrain in valid_terr and self.unit_at(nx, ny) is None:
                return (nx, ny)
        return None

    def train_unit(
        self, faction_id: str, city_id: str, unit_type: str
    ) -> Tuple[bool, str]:
        if self.status != "playing":
            return False, "Match has ended."
        city = self.cities.get(city_id)
        if not city or city.owner != faction_id:
            return False, "You do not own this city."
        spec = UNITS.get(unit_type)
        if not spec or not spec["trainable"]:
            return False, "Unit cannot be trained."

        fac = self.factions[faction_id]
        if spec["req_tech"] and spec["req_tech"] not in fac.techs:
            return False, f"Requires {TECHS[spec['req_tech']]['name']}."
        if fac.stars < spec["cost"]:
            return False, "Not enough Stars."
        if self.unit_at(city.x, city.y) is not None:
            return False, "City tile is currently occupied."
        if self.get_city_unit_count(city.id) >= city.unit_cap:
            return False, f"City unit limit reached ({city.unit_cap}). Upgrade city or summon a Hero!"

        fac.stars -= spec["cost"]
        now = time.monotonic()
        u = self._spawn_unit_internal(
            unit_type=unit_type,
            owner=faction_id,
            x=city.x,
            y=city.y,
            home_city_id=city.id,
            ready_at=now + spec["cooldown"] * 0.65,
        )
        self.pending_fx.append({"type": "train", "at": [city.x, city.y], "unit_type": u.type})
        self.recompute_all_scores()
        self._check_victory()
        return True, f"Trained {spec['name']}!"

    def research_tech(self, faction_id: str, tech_id: str) -> Tuple[bool, str]:
        if self.status != "playing":
            return False, "Match has ended."
        tech = TECHS.get(tech_id)
        if not tech:
            return False, "Unknown technology."
        fac = self.factions.get(faction_id)
        if not fac or not fac.alive:
            return False, "Invalid faction."
        if tech_id in fac.techs:
            return False, "Already researched."
        if tech["parent"] and tech["parent"] not in fac.techs:
            return False, f"Unlock {TECHS[tech['parent']]['name']} first."

        cost = self.get_tech_cost(faction_id, tech_id)
        if fac.stars < cost:
            return False, "Not enough Stars."

        fac.stars -= cost
        fac.techs.add(tech_id)
        if tech_id == "ascension":
            for u in self.units.values():
                if u.owner == faction_id and u.hero_id:
                    u.max_hp += 5
                    u.hp += 5
                    u.ability_cd_duration = round(u.ability_cd_duration * 0.8, 2)
        if tech_id in ("roads", "sailing"):
            self._update_trade_networks()
        if tech["tier"] >= 2:
            self.pending_announcements.append(f"🔬 {fac.name} researched {tech['name']}!")
        self.recompute_all_scores()
        self._check_victory()
        return True, f"Researched {tech['name']}!"

    # ------------------------------------------------------------------
    # Scoring, Elimination & Victory Conditions
    # ------------------------------------------------------------------
    def recompute_all_scores(self) -> None:
        territory_counts: Dict[str, int] = {fid: 0 for fid in self.factions}
        for row in self.grid:
            for t in row:
                if t.territory_owner in territory_counts:
                    territory_counts[t.territory_owner] += 1

        for fid, fac in self.factions.items():
            owned_cities = self.get_faction_cities(fid)
            owned_units = [u for u in self.units.values() if u.owner == fid]

            city_pts = sum(100 + (c.level - 1) * 65 + c.pop * 15 for c in owned_cities)
            terr_pts = territory_counts[fid] * 20
            unit_pts = sum(
                self.get_unit_spec(u)["cost"] * 12 + (25 if u.veteran else 0)
                for u in owned_units
            )
            tech_pts = sum(TECHS[tid]["tier"] * 100 for tid in fac.techs if tid in TECHS)
            explore_pts = len(fac.explored) * 4
            combat_pts = fac.kills * 35

            fac.score_breakdown = {
                "cities": city_pts,
                "territory": terr_pts,
                "military": unit_pts,
                "science": tech_pts,
                "exploration": explore_pts,
                "combat": combat_pts,
            }
            fac.score = city_pts + terr_pts + unit_pts + tech_pts + explore_pts + combat_pts

    def _check_eliminations_and_victory(self) -> None:
        for fid, fac in self.factions.items():
            if not fac.alive:
                continue
            if len(self.get_faction_cities(fid)) == 0:
                fac.alive = False
                to_remove = [uid for uid, u in self.units.items() if u.owner == fid]
                for uid in to_remove:
                    del self.units[uid]
                self.pending_announcements.append(
                    f"💀 {fac.name} ({TRIBES[fac.tribe_id]['name']}) has been eliminated!"
                )
        self.recompute_all_scores()
        self._check_victory()

    def _check_victory(self) -> None:
        if self.status != "playing":
            return

        alive_factions = [f for f in self.factions.values() if f.alive]
        if self.mode == "coop":
            humans_alive = [f for f in alive_factions if not f.is_ai]
            ais_alive = [f for f in alive_factions if f.is_ai]
            if not ais_alive and humans_alive:
                self._end_game(
                    winner_label="LAN Alliance Victory!",
                    winners=[f.name for f in self.factions.values() if not f.is_ai],
                    reason="All computer realms were defeated!",
                )
                return
            if not humans_alive:
                self._end_game(
                    winner_label="Computer Coalition Wins!",
                    winners=[f.name for f in ais_alive],
                    reason="All LAN players lost their cities.",
                )
                return
        else:
            if len(alive_factions) == 1 and len(self.factions) > 1:
                w = alive_factions[0]
                self._end_game(
                    winner_label=f"{w.name} Wins!",
                    winners=[w.name],
                    reason="Total Domination achieved!",
                )
                return

        if self.win_condition == "glory":
            for fac in alive_factions:
                if fac.score >= self.glory_target:
                    if self.mode == "coop" and not fac.is_ai:
                        self._end_game(
                            winner_label="LAN Alliance Glory Victory!",
                            winners=[f.name for f in self.factions.values() if not f.is_ai],
                            reason=f"{fac.name} surpassed {self.glory_target:,} Glory points!",
                        )
                    else:
                        self._end_game(
                            winner_label=f"{fac.name} Wins by Glory!",
                            winners=[fac.name],
                            reason=f"Reached {fac.score:,} / {self.glory_target:,} Glory points!",
                        )
                    return

    def _end_game(self, winner_label: str, winners: List[str], reason: str) -> None:
        self.status = "ended"
        self.winner_info = {
            "title": winner_label,
            "winners": winners,
            "reason": reason,
        }
        self.pending_announcements.append(f"🏆 {winner_label} — {reason}")

    # ------------------------------------------------------------------
    # State Serialization (Per-Faction Astral Shroud Fog of War)
    # ------------------------------------------------------------------
    def get_leaderboard(self) -> List[Dict[str, Any]]:
        ranked = sorted(
            self.factions.values(),
            key=lambda f: (f.alive, f.score),
            reverse=True,
        )
        return [
            {
                "id": f.id,
                "name": f.name,
                "tribe_id": f.tribe_id,
                "tribe_name": TRIBES[f.tribe_id]["name"],
                "color": f.color,
                "is_ai": f.is_ai,
                "connected": f.connected,
                "alive": f.alive,
                "score": f.score,
                "cities": len(self.get_faction_cities(f.id)),
                "kills": f.kills,
                "breakdown": f.score_breakdown,
            }
            for f in ranked
        ]

    def serialize_for_faction(
        self, viewer_fid: Optional[str], fx_list: List[Dict[str, Any]]
    ) -> Dict[str, Any]:
        now = time.monotonic()
        viewer = self.factions.get(viewer_fid) if viewer_fid else None
        reveal_all = self.status == "ended" or viewer is None
        explored_set = viewer.explored if viewer else set()

        tiles_out: List[List[Optional[Dict[str, Any]]]] = []
        for y in range(self.size):
            row_out: List[Optional[Dict[str, Any]]] = []
            for x in range(self.size):
                t = self.grid[y][x]
                if t.terrain == "void":
                    row_out.append({"t": "void"})
                elif not reveal_all and (x, y) not in explored_set:
                    row_out.append(None)  # Unexplored Astral Shadow Shroud
                else:
                    row_out.append(
                        {
                            "t": t.terrain,
                            "r": t.resource,
                            "b": t.building,
                            "c": t.city_id,
                            "o": t.territory_owner,
                            "ruin": t.ruin,
                            "rd": t.road or t.terrain == "road",
                        }
                    )
            tiles_out.append(row_out)

        cities_out = []
        for c in self.cities.values():
            if reveal_all or (c.x, c.y) in explored_set:
                cities_out.append(
                    {
                        "id": c.id,
                        "name": c.name,
                        "x": c.x,
                        "y": c.y,
                        "owner": c.owner,
                        "level": c.level,
                        "pop": c.pop,
                        "pop_needed": c.pop_needed,
                        "unit_cap": c.unit_cap,
                        "unit_count": self.get_city_unit_count(c.id),
                        "is_capital": c.is_capital,
                        "connected": c.connected_to_capital,
                    }
                )

        units_out = []
        for u in self.units.values():
            if reveal_all or (u.x, u.y) in explored_set:
                rem = max(0.0, round(u.ready_at - now, 2))
                ab_rem = max(0.0, round(u.ability_ready_at - now, 2)) if u.hero_id else 0.0
                units_out.append(
                    {
                        "id": u.id,
                        "type": u.type,
                        "hero_id": u.hero_id,
                        "owner": u.owner,
                        "x": u.x,
                        "y": u.y,
                        "hp": u.hp,
                        "max_hp": u.max_hp,
                        "atk": self.get_unit_atk(u),
                        "def": self.get_unit_def(u),
                        "embarked": u.embarked,
                        "veteran": u.veteran,
                        "kills": u.kills,
                        "cd_rem": rem,
                        "cd_total": round(u.cooldown_duration, 2),
                        "ab_rem": ab_rem,
                        "ab_total": round(u.ability_cd_duration, 2),
                    }
                )

        me_data = None
        if viewer:
            tech_costs = {tid: self.get_tech_cost(viewer.id, tid) for tid in TECHS}
            me_data = {
                "id": viewer.id,
                "name": viewer.name,
                "tribe_id": viewer.tribe_id,
                "color": viewer.color,
                "alive": viewer.alive,
                "stars": viewer.stars,
                "income": self.get_stars_per_cycle(viewer.id),
                "techs": list(viewer.techs),
                "tech_costs": tech_costs,
                "active_heroes": list(self.get_active_hero_ids(viewer.id)),
                "sanctums": [[sx, sy] for sx, sy in self.get_faction_sanctums(viewer.id)],
                "score": viewer.score,
            }

        factions_meta = {
            fid: {
                "id": f.id,
                "name": f.name,
                "tribe_id": f.tribe_id,
                "color": f.color,
                "is_ai": f.is_ai,
                "alive": f.alive,
            }
            for fid, f in self.factions.items()
        }

        visible_fx = []
        for fx in fx_list:
            if reveal_all:
                visible_fx.append(fx)
            elif "at" in fx and tuple(fx["at"]) in explored_set:
                visible_fx.append(fx)
            elif "targets" in fx and any(tuple(pt) in explored_set for pt in fx["targets"]):
                visible_fx.append(fx)
            elif "to" in fx and (
                tuple(fx["to"]) in explored_set or tuple(fx["from"]) in explored_set
            ):
                visible_fx.append(fx)

        return {
            "type": "game_state",
            "state_seq": self.state_seq,
            "status": self.status,
            "mode": self.mode,
            "map_shape": self.map_shape,
            "win_condition": self.win_condition,
            "glory_target": self.glory_target,
            "size": self.size,
            "cycle": self.cycle_count,
            "income_progress": round(self.income_timer / INCOME_INTERVAL, 3),
            "income_interval": INCOME_INTERVAL,
            "me": me_data,
            "factions": factions_meta,
            "leaderboard": self.get_leaderboard(),
            "tiles": tiles_out,
            "cities": cities_out,
            "units": units_out,
            "fx": visible_fx,
            "winner": self.winner_info,
        }

    # ------------------------------------------------------------------
    # Cloud / Database Snapshot Save & Restore (Supabase & Continue Mode)
    # ------------------------------------------------------------------
    def to_snapshot(self) -> Dict[str, Any]:
        now = time.monotonic()
        grid_snap: List[List[Dict[str, Any]]] = []
        for row in self.grid:
            r_list: List[Dict[str, Any]] = []
            for t in row:
                cell: Dict[str, Any] = {"t": t.terrain}
                if t.resource:
                    cell["r"] = t.resource
                if t.building:
                    cell["b"] = t.building
                if t.city_id:
                    cell["c"] = t.city_id
                if t.territory_owner:
                    cell["o"] = t.territory_owner
                if t.ruin:
                    cell["ruin"] = True
                if t.road:
                    cell["rd"] = True
                r_list.append(cell)
            grid_snap.append(r_list)

        factions_snap = [
            {
                "id": f.id,
                "name": f.name,
                "tribe_id": f.tribe_id,
                "color": f.color,
                "is_ai": f.is_ai,
                "ai_difficulty": f.ai_difficulty,
                "player_token": f.player_token,
                "connected": f.connected,
                "alive": f.alive,
                "stars": f.stars,
                "techs": sorted(f.techs),
                "explored": [[ex, ey] for ex, ey in f.explored],
                "kills": f.kills,
                "score": f.score,
                "score_breakdown": f.score_breakdown,
                "sanctum_pop_claimed": f.sanctum_pop_claimed,
            }
            for f in self.factions.values()
        ]

        cities_snap = [
            {
                "id": c.id,
                "name": c.name,
                "x": c.x,
                "y": c.y,
                "owner": c.owner,
                "level": c.level,
                "pop": c.pop,
                "is_capital": c.is_capital,
                "original_owner": c.original_owner,
                "connected_to_capital": c.connected_to_capital,
                "trade_rewarded_factions": sorted(c.trade_rewarded_factions),
            }
            for c in self.cities.values()
        ]

        units_snap = [
            {
                "id": u.id,
                "type": u.type,
                "owner": u.owner,
                "x": u.x,
                "y": u.y,
                "hp": u.hp,
                "max_hp": u.max_hp,
                "hero_id": u.hero_id,
                "embarked": u.embarked,
                "veteran": u.veteran,
                "kills": u.kills,
                "home_city_id": u.home_city_id,
                "cd_rem": max(0.0, round(u.ready_at - now, 2)),
                "cooldown_duration": u.cooldown_duration,
                "ab_rem": max(0.0, round(u.ability_ready_at - now, 2)),
                "ability_cd_duration": u.ability_cd_duration,
            }
            for u in self.units.values()
        ]

        return {
            "v": 2,
            "state_seq": self.state_seq,
            "saved_epoch": round(time.time(), 3),
            "size": self.size,
            "map_size_key": self.map_size_key,
            "map_shape": self.map_shape,
            "mode": self.mode,
            "win_condition": self.win_condition,
            "glory_target": self.glory_target,
            "ai_difficulty": self.ai_difficulty,
            "income_timer": round(self.income_timer, 3),
            "cycle_count": self.cycle_count,
            "status": self.status,
            "winner_info": self.winner_info,
            "used_city_names": sorted(self.used_city_names),
            "grid": grid_snap,
            "factions": factions_snap,
            "cities": cities_snap,
            "units": units_snap,
        }

    @classmethod
    def from_snapshot(cls, snap: Dict[str, Any]) -> "GameEngine":
        eng = cls(
            players_config=[],
            map_size_key=snap.get("map_size_key", "medium"),
            map_shape=snap.get("map_shape", "continents"),
            mode=snap.get("mode", "coop"),
            win_condition=snap.get("win_condition", "domination"),
            ai_count=0,
            ai_difficulty=snap.get("ai_difficulty", "normal"),
            _skip_init=True,
        )
        eng.size = int(snap.get("size", eng.size))
        eng.state_seq = int(snap.get("state_seq", 1))
        eng.glory_target = int(snap.get("glory_target", 4000))
        eng.income_timer = float(snap.get("income_timer", 0.0))
        eng.cycle_count = int(snap.get("cycle_count", 1))
        eng.status = str(snap.get("status", "playing"))
        eng.winner_info = snap.get("winner_info")
        eng.used_city_names = set(snap.get("used_city_names", []))

        eng.grid = []
        for y, row in enumerate(snap.get("grid", [])):
            t_row: List[Tile] = []
            for x, cell in enumerate(row):
                t_row.append(
                    Tile(
                        x=x,
                        y=y,
                        terrain=cell.get("t", "field"),
                        resource=cell.get("r"),
                        building=cell.get("b"),
                        city_id=cell.get("c"),
                        territory_owner=cell.get("o"),
                        ruin=bool(cell.get("ruin", False)),
                        road=bool(cell.get("rd", False)) or cell.get("t") == "road",
                    )
                )
            eng.grid.append(t_row)

        for fd in snap.get("factions", []):
            fac = Faction(
                id=fd["id"],
                name=fd["name"],
                tribe_id=fd["tribe_id"],
                color=fd["color"],
                is_ai=bool(fd.get("is_ai", False)),
                ai_difficulty=fd.get("ai_difficulty", "normal"),
                player_token=fd.get("player_token"),
                connected=bool(fd.get("connected", True)),
                alive=bool(fd.get("alive", True)),
                stars=int(fd.get("stars", 5)),
                techs=set(fd.get("techs", [])),
                explored={tuple(pt) for pt in fd.get("explored", [])},
                kills=int(fd.get("kills", 0)),
                score=int(fd.get("score", 0)),
                score_breakdown=dict(fd.get("score_breakdown", {})),
                sanctum_pop_claimed=bool(fd.get("sanctum_pop_claimed", False)),
            )
            eng.factions[fac.id] = fac

        for cd in snap.get("cities", []):
            city = City(
                id=cd["id"],
                name=cd["name"],
                x=int(cd["x"]),
                y=int(cd["y"]),
                owner=cd.get("owner"),
                level=int(cd.get("level", 1)),
                pop=int(cd.get("pop", 0)),
                is_capital=bool(cd.get("is_capital", False)),
                original_owner=cd.get("original_owner"),
                connected_to_capital=bool(cd.get("connected_to_capital", False)),
                trade_rewarded_factions=set(cd.get("trade_rewarded_factions", [])),
            )
            eng.cities[city.id] = city

        now = time.monotonic()
        saved_epoch = float(snap.get("saved_epoch") or 0.0)
        elapsed = (
            max(0.0, time.time() - saved_epoch) if saved_epoch > 0 else 0.0
        )
        for ud in snap.get("units", []):
            rem_cd = max(0.0, float(ud.get("cd_rem", 0.0)) - elapsed)
            rem_ab = max(0.0, float(ud.get("ab_rem", 0.0)) - elapsed)
            unit = Unit(
                id=ud["id"],
                type=ud["type"],
                owner=ud["owner"],
                x=int(ud["x"]),
                y=int(ud["y"]),
                hp=int(ud["hp"]),
                max_hp=int(ud["max_hp"]),
                hero_id=ud.get("hero_id"),
                embarked=bool(ud.get("embarked", False)),
                veteran=bool(ud.get("veteran", False)),
                kills=int(ud.get("kills", 0)),
                home_city_id=ud.get("home_city_id"),
                ready_at=now + rem_cd,
                cooldown_duration=float(ud.get("cooldown_duration", 3.0)),
                ability_ready_at=now + rem_ab,
                ability_cd_duration=float(ud.get("ability_cd_duration", 10.0)),
            )
            eng.units[unit.id] = unit

        eng.recompute_all_scores()
        return eng
