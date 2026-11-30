"""Autonomous Real-Time AI Controller with Strategic Route Pathfinding & Hero Summoning."""

from __future__ import annotations

import random
import time
from collections import deque
from typing import Dict, List, Optional, Tuple

from backend.data import HARVEST_ACTIONS, HEROES, TECHS, TRIBES, UNITS
from backend.engine import City, Faction, GameEngine, Unit


class AIController:
    def __init__(self, engine: GameEngine):
        self.engine = engine
        self.next_think_at: Dict[str, float] = {}
        now = time.monotonic()
        for fid, fac in engine.factions.items():
            if fac.is_ai:
                self.next_think_at[fid] = now + random.uniform(0.8, 2.5)

    def _interval_for(self, difficulty: str) -> float:
        if difficulty == "easy":
            return random.uniform(2.0, 2.8)
        if difficulty == "hard":
            return random.uniform(0.6, 1.0)
        return random.uniform(1.1, 1.65)

    def step(self) -> bool:
        if self.engine.status != "playing":
            return False

        now = time.monotonic()
        changed = False
        for fid, fac in list(self.engine.factions.items()):
            if not fac.is_ai or not fac.alive:
                continue
            due = self.next_think_at.get(fid, 0.0)
            if now < due:
                continue
            self.next_think_at[fid] = now + self._interval_for(fac.ai_difficulty)
            if self._act_for_faction(fac, now):
                changed = True
        return changed

    def _act_for_faction(self, fac: Faction, now: float) -> bool:
        changed = False

        if self._try_economy_and_training(fac):
            changed = True

        # Trigger Hero ability if an AI Hero has a ready tactical opportunity
        for u in list(self.engine.units.values()):
            if u.owner == fac.id and u.hero_id and u.ability_ready_at <= now:
                hspec = HEROES.get(u.hero_id, {})
                ab_id = hspec.get("ability_id", "")
                near_enemy_3 = any(
                    not self.engine.are_allied(fac.id, o.owner)
                    and max(abs(o.x - u.x), abs(o.y - u.y)) <= 3
                    for o in self.engine.units.values()
                )
                is_econ_or_buff = ab_id in (
                    "djinn_wish",
                    "chi_harmony",
                    "divine_dawn",
                    "dune_stampede",
                )
                if near_enemy_3 or is_econ_or_buff:
                    ok, _ = self.engine.use_hero_ability(fac.id, u.id)
                    if ok:
                        changed = True
                        break

        ready_units = [
            u
            for u in self.engine.units.values()
            if u.owner == fac.id and u.ready_at <= now
        ]
        if ready_units:
            random.shuffle(ready_units)
            ready_units.sort(key=lambda u: self._unit_urgency(fac, u), reverse=True)
            for u in ready_units[:2]:
                if self._act_with_unit(fac, u):
                    changed = True
                    break

        return changed

    def _unit_urgency(self, fac: Faction, u: Unit) -> int:
        t = self.engine.grid[u.y][u.x]
        if t.city_id:
            c = self.engine.cities[t.city_id]
            if not self.engine.are_allied(fac.id, c.owner):
                return 100
        if t.ruin:
            return 80
        if self.engine.get_valid_targets(u):
            return 60
        return 15 if u.hero_id else 10

    def _try_economy_and_training(self, fac: Faction) -> bool:
        owned_cities = self.engine.get_faction_cities(fac.id)
        if not owned_cities:
            return False

        threatened_cities: List[City] = []
        for c in owned_cities:
            near_enemy = any(
                (eu := self.engine.unit_at(nx, ny)) is not None
                and not self.engine.are_allied(fac.id, eu.owner)
                for nx, ny in self.engine._neighbors(c.x, c.y, radius=2)
            )
            if near_enemy:
                threatened_cities.append(c)

        if threatened_cities:
            for c in threatened_cities:
                if self._try_train_in_city(fac, c, defensive=True):
                    return True

        # Harvest available resources in territory (and build 1 Hero Sanctum if unlocked)
        existing_sanctums = self.engine.get_faction_sanctums(fac.id)
        for c in owned_cities:
            for nx, ny in self.engine._neighbors(c.x, c.y, radius=1):
                tile = self.engine.grid[ny][nx]
                if (
                    tile.territory_owner != fac.id
                    or tile.city_id is not None
                    or tile.building is not None
                    or tile.ruin
                ):
                    continue
                for act_id, act in HARVEST_ACTIONS.items():
                    if act_id == "build_sanctum":
                        # Only build a Sanctum when AI doesn't already have one and tile has no harvestable resource
                        if existing_sanctums or tile.resource is not None:
                            continue
                    if act["req_tech"] not in fac.techs or fac.stars < act["cost"]:
                        continue
                    if act["req_resource"] and tile.resource != act["req_resource"]:
                        continue
                    req_t = act["req_terrain"]
                    if req_t == "land":
                        if tile.terrain not in ("field", "forest", "sand", "mountain", "swamp"):
                            continue
                    elif req_t and tile.terrain != req_t:
                        continue
                    ok, _ = self.engine.harvest_tile(fac.id, nx, ny, act_id)
                    if ok:
                        return True

        # Summon one of the Realm's 4 Heroes at our Hero Sanctum when surplus stars allow!
        sanctums = self.engine.get_faction_sanctums(fac.id)
        if sanctums and fac.stars >= 8 and random.random() < 0.45:
            active_heroes = self.engine.get_active_hero_ids(fac.id)
            realm_heroes = TRIBES[fac.tribe_id].get("heroes", [])
            summonable = [
                hid
                for hid in realm_heroes
                if hid not in active_heroes and HEROES[hid]["cost"] <= fac.stars
            ]
            if summonable:
                chosen_hero = random.choice(summonable)
                sx, sy = random.choice(sanctums)
                ok, _ = self.engine.summon_hero(fac.id, chosen_hero, sx, sy)
                if ok:
                    return True

        # Research technology
        desired_tech = self._pick_desired_tech(fac, owned_cities)
        if desired_tech:
            cost = self.engine.get_tech_cost(fac.id, desired_tech)
            if fac.stars >= cost + (
                1 if len(self._faction_units(fac.id)) >= len(owned_cities) else 3
            ):
                ok, _ = self.engine.research_tech(fac.id, desired_tech)
                if ok:
                    return True

        random.shuffle(owned_cities)
        for c in owned_cities:
            if self._try_train_in_city(fac, c, defensive=False):
                return True

        return False

    def _faction_units(self, fid: str) -> List[Unit]:
        return [u for u in self.engine.units.values() if u.owner == fid]

    def _pick_desired_tech(self, fac: Faction, owned_cities: List[City]) -> Optional[str]:
        unlockable = [
            tid
            for tid, t in TECHS.items()
            if tid not in fac.techs and (t["parent"] is None or t["parent"] in fac.techs)
        ]
        if not unlockable:
            return None

        resources_in_terr: Dict[str, int] = {}
        terrains_in_terr: Dict[str, int] = {}
        for c in owned_cities:
            for nx, ny in self.engine._neighbors(c.x, c.y, radius=1):
                t = self.engine.grid[ny][nx]
                if t.territory_owner == fac.id:
                    if t.resource:
                        resources_in_terr[t.resource] = resources_in_terr.get(t.resource, 0) + 1
                    terrains_in_terr[t.terrain] = terrains_in_terr.get(t.terrain, 0) + 1

        best_tid = None
        best_score = -1.0
        for tid in unlockable:
            s = random.uniform(0.0, 2.5)
            if tid == "organization":
                s += (resources_in_terr.get("fruit", 0) + resources_in_terr.get("oasis", 0)) * 4
            elif tid == "hunting":
                s += resources_in_terr.get("game", 0) * 4
            elif tid == "fishing":
                s += resources_in_terr.get("fish", 0) * 4
            elif tid == "farming":
                s += resources_in_terr.get("crop", 0) * 5 + 3
            elif tid == "archery":
                s += terrains_in_terr.get("forest", 0) * 2.5 + 4
            elif tid == "climbing":
                s += terrains_in_terr.get("mountain", 0) * 2.5 + 2
            elif tid == "smithery":
                s += resources_in_terr.get("ore", 0) * 5 + 6
            elif tid == "riding":
                s += 5
            elif tid == "roads":
                s += 5.5
            elif tid == "chivalry":
                s += 7
            elif tid == "sailing":
                s += terrains_in_terr.get("water", 0) * 2.0 + 2
            elif tid == "navigation":
                s += terrains_in_terr.get("water", 0) * 1.5 + 3
            elif tid == "mathematics":
                s += 5
            elif tid == "fortification":
                s += 6
            elif tid == "battlecraft":
                s += 6.5
            elif tid == "free_spirit":
                s += 4.5
            elif tid == "hero_sanctum":
                s += 7.5
            elif tid == "ascension":
                s += 6.0

            if s > best_score:
                best_score = s
                best_tid = tid
        return best_tid

    def _try_train_in_city(self, fac: Faction, city: City, defensive: bool) -> bool:
        if self.engine.unit_at(city.x, city.y) is not None:
            return False
        if self.engine.get_city_unit_count(city.id) >= city.unit_cap:
            return False

        affordable = [
            utype
            for utype, spec in UNITS.items()
            if spec["trainable"]
            and spec["cost"] <= fac.stars
            and (spec["req_tech"] is None or spec["req_tech"] in fac.techs)
        ]
        if not affordable:
            return False

        if defensive:
            prefs = ["swordsman", "defender", "warrior", "knight", "archer", "rider"]
        else:
            prefs = ["knight", "swordsman", "archer", "rider", "catapult", "defender", "warrior"]

        weighted = [u for u in prefs if u in affordable]
        if not weighted:
            return False
        choice = weighted[0] if random.random() < 0.7 else random.choice(weighted)
        ok, _ = self.engine.train_unit(fac.id, city.id, choice)
        return ok

    def _bfs_distance_map(self, fac: Faction, goal: Tuple[int, int]) -> Dict[Tuple[int, int], int]:
        """Compute true path distance around chasms, void, and untraversable water/mountains."""
        has_climbing = "climbing" in fac.techs
        has_sailing = "sailing" in fac.techs
        dist_map: Dict[Tuple[int, int], int] = {goal: 0}
        q = deque([goal])

        while q:
            cx, cy = q.popleft()
            d = dist_map[(cx, cy)]
            for nx, ny in self.engine._neighbors(cx, cy, 1):
                if (nx, ny) in dist_map:
                    continue
                t = self.engine.grid[ny][nx]
                if t.terrain in ("void", "chasm"):
                    continue
                if t.terrain == "mountain" and not has_climbing:
                    continue
                if t.terrain == "water" and not has_sailing:
                    continue
                dist_map[(nx, ny)] = d + 1
                q.append((nx, ny))
        return dist_map

    def _act_with_unit(self, fac: Faction, unit: Unit) -> bool:
        if unit.kills >= 3 and not unit.veteran:
            ok, _ = self.engine.promote_unit(fac.id, unit.id)
            if ok:
                return True

        tile = self.engine.grid[unit.y][unit.x]
        if tile.city_id:
            city = self.engine.cities[tile.city_id]
            if not self.engine.are_allied(fac.id, city.owner):
                ok, _ = self.engine.capture_city(fac.id, unit.id)
                if ok:
                    return True

        if tile.ruin:
            ok, _ = self.engine.explore_ruin(fac.id, unit.id)
            if ok:
                return True

        targets = self.engine.get_valid_targets(unit)
        if targets:
            targets.sort(
                key=lambda t: (
                    1 if self.engine.grid[t.y][t.x].city_id else 0,
                    -t.hp,
                ),
                reverse=True,
            )
            ok, _ = self.engine.attack_unit(fac.id, unit.id, targets[0].id)
            if ok:
                return True

        if unit.hp <= unit.max_hp * 0.4:
            ok, _ = self.engine.heal_unit(fac.id, unit.id)
            if ok:
                return True

        moves = list(self.engine.get_valid_moves(unit))
        if not moves:
            if unit.hp < unit.max_hp:
                ok, _ = self.engine.heal_unit(fac.id, unit.id)
                return ok
            return False

        goal = self._choose_goal_for_unit(fac, unit)
        if goal:
            dmap = self._bfs_distance_map(fac, goal)
            moves.sort(
                key=lambda m: dmap.get(m, 9999) + random.uniform(0, 0.35)
            )
        else:
            random.shuffle(moves)

        best_mx, best_my = moves[0]
        ok, _ = self.engine.move_unit(fac.id, unit.id, best_mx, best_my)
        return ok

    def _choose_goal_for_unit(
        self, fac: Faction, unit: Unit
    ) -> Optional[Tuple[int, int]]:
        candidates: List[Tuple[float, Tuple[int, int]]] = []

        for c in self.engine.cities.values():
            if (c.x, c.y) not in fac.explored:
                continue
            if self.engine.are_allied(fac.id, c.owner):
                continue
            occ = self.engine.unit_at(c.x, c.y)
            if occ and self.engine.are_allied(fac.id, occ.owner):
                continue
            dist = max(abs(unit.x - c.x), abs(unit.y - c.y))
            priority = 22.0 if c.owner is None else 26.0
            candidates.append((priority - dist * 0.9, (c.x, c.y)))

        for ex, ey in fac.explored:
            if self.engine.grid[ey][ex].ruin and self.engine.unit_at(ex, ey) is None:
                dist = max(abs(unit.x - ex), abs(unit.y - ey))
                candidates.append((18.0 - dist * 0.9, (ex, ey)))

        for other in self.engine.units.values():
            if self.engine.are_allied(fac.id, other.owner):
                continue
            if (other.x, other.y) not in fac.explored:
                continue
            dist = max(abs(unit.x - other.x), abs(unit.y - other.y))
            candidates.append((17.0 - dist * 0.85, (other.x, other.y)))

        # Frontier exploration (ignoring void & chasm)
        frontier: List[Tuple[int, int]] = []
        for ex, ey in fac.explored:
            t_cur = self.engine.grid[ey][ex]
            if t_cur.terrain in ("void", "chasm"):
                continue
            for nx, ny in self.engine._neighbors(ex, ey, 1):
                nt = self.engine.grid[ny][nx]
                if nt.terrain in ("void", "chasm"):
                    continue
                if (nx, ny) not in fac.explored:
                    if t_cur.terrain != "water" or "sailing" in fac.techs:
                        frontier.append((ex, ey))
                        break
        if frontier:
            sample = random.sample(frontier, min(14, len(frontier)))
            for fx, fy in sample:
                dist = max(abs(unit.x - fx), abs(unit.y - fy))
                candidates.append((13.0 - dist * 0.8, (fx, fy)))

        if not candidates:
            return None
        candidates.sort(key=lambda item: item[0], reverse=True)
        return candidates[0][1]
