/**
 * Preloads and caches agent-sprite-forge transparent RGBA assets per Realm, Character, and 24 Unique Heroes.
 */

const TRIBE_IDS = [
  "solaris",
  "frostheim",
  "dunewind",
  "crimsonvale",
  "emeraldia",
  "obsidian",
];
const UNIT_IDS = [
  "warrior",
  "archer",
  "defender",
  "swordsman",
  "rider",
  "knight",
  "catapult",
  "giant",
  "boat",
];
const HERO_IDS = [
  "solaris_centurion",
  "solaris_hierophant",
  "solaris_artificer",
  "solaris_seraph",
  "frostheim_berserker",
  "frostheim_valkyrie",
  "frostheim_runesmith",
  "frostheim_mammoth",
  "dunewind_dervish",
  "dunewind_djinn",
  "dunewind_scorpion",
  "dunewind_mameluke",
  "crimsonvale_assassin",
  "crimsonvale_samurai",
  "crimsonvale_monk",
  "crimsonvale_onmyoji",
  "emeraldia_druid",
  "emeraldia_corsair",
  "emeraldia_tiki",
  "emeraldia_siren",
  "obsidian_lich",
  "obsidian_warlock",
  "obsidian_dreadknight",
  "obsidian_behemoth",
];
const PROP_IDS = ["ruin", "village", "mountain"];

export class SpriteRegistry {
  constructor() {
    this.images = new Map();
    this.preloadAll();
  }

  _load(key, url) {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    this.images.set(key, img);
  }

  preloadAll() {
    for (const tid of TRIBE_IDS) {
      this._load(`city:${tid}`, `/static/assets/tribes/${tid}/city.png`);
      for (const uid of UNIT_IDS) {
        this._load(`unit:${tid}:${uid}`, `/static/assets/tribes/${tid}/units/${uid}.png`);
      }
    }
    for (const uid of UNIT_IDS) {
      this._load(`char:${uid}`, `/static/assets/characters/${uid}/master.png`);
    }
    for (const hid of HERO_IDS) {
      this._load(`hero:${hid}`, `/static/assets/heroes/${hid}.png`);
    }
    for (const pid of PROP_IDS) {
      this._load(`prop:${pid}`, `/static/assets/props/${pid}.png`);
    }
  }

  _ready(key) {
    const img = this.images.get(key);
    return img && img.complete && img.naturalWidth > 0 ? img : null;
  }

  getCitySprite(tribeId) {
    return this._ready(`city:${tribeId}`);
  }

  getUnitSprite(tribeId, unitType) {
    return (
      this._ready(`unit:${tribeId}:${unitType}`) ||
      this._ready(`char:${unitType}`)
    );
  }

  getHeroSprite(heroId) {
    return this._ready(`hero:${heroId}`);
  }

  getPropSprite(propId) {
    return this._ready(`prop:${propId}`);
  }
}
