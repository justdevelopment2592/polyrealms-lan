import { BaseTribe } from "./BaseTribe.js";
import { SolarisTribe } from "./solaris/SolarisTribe.js";
import { FrostheimTribe } from "./frostheim/FrostheimTribe.js";
import { DunewindTribe } from "./dunewind/DunewindTribe.js";
import { CrimsonvaleTribe } from "./crimsonvale/CrimsonvaleTribe.js";
import { EmeraldiaTribe } from "./emeraldia/EmeraldiaTribe.js";
import { ObsidianTribe } from "./obsidian/ObsidianTribe.js";

const DEFAULT_TRIBE = new BaseTribe({
  id: "neutral",
  name: "Neutral",
  color: "#94a3b8",
  accent: "#cbd5e1",
  dark: "#475569",
});

export const TRIBE_RENDERERS = {
  solaris: new SolarisTribe(),
  frostheim: new FrostheimTribe(),
  dunewind: new DunewindTribe(),
  crimsonvale: new CrimsonvaleTribe(),
  emeraldia: new EmeraldiaTribe(),
  obsidian: new ObsidianTribe(),
};

export function getTribeRenderer(tribeId) {
  return TRIBE_RENDERERS[tribeId] || DEFAULT_TRIBE;
}
