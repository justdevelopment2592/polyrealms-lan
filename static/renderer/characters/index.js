import { WarriorCharacter } from "./warrior/WarriorCharacter.js";
import { ArcherCharacter } from "./archer/ArcherCharacter.js";
import { DefenderCharacter } from "./defender/DefenderCharacter.js";
import { SwordsmanCharacter } from "./swordsman/SwordsmanCharacter.js";
import { RiderCharacter } from "./rider/RiderCharacter.js";
import { KnightCharacter } from "./knight/KnightCharacter.js";
import { CatapultCharacter } from "./catapult/CatapultCharacter.js";
import { GiantCharacter } from "./giant/GiantCharacter.js";
import { BoatCharacter } from "./boat/BoatCharacter.js";
import { HeroCharacter } from "./hero/HeroCharacter.js";

const DEFAULT_CHARACTER = new WarriorCharacter();
export const HERO_RENDERER = new HeroCharacter();

export const CHARACTER_RENDERERS = {
  warrior: new WarriorCharacter(),
  archer: new ArcherCharacter(),
  defender: new DefenderCharacter(),
  swordsman: new SwordsmanCharacter(),
  rider: new RiderCharacter(),
  knight: new KnightCharacter(),
  catapult: new CatapultCharacter(),
  giant: new GiantCharacter(),
  boat: new BoatCharacter(),
  hero: HERO_RENDERER,
};

export function getCharacterRenderer(unit) {
  if (unit.embarked) {
    return CHARACTER_RENDERERS.boat;
  }
  if (unit.hero_id || unit.type === "hero") {
    return HERO_RENDERER;
  }
  return CHARACTER_RENDERERS[unit.type] || DEFAULT_CHARACTER;
}
