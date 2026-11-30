import { BaseCharacter } from "../BaseCharacter.js";
import { drawIsoBox } from "../../iso-helpers.js";

export class GiantCharacter extends BaseCharacter {
  constructor() {
    super({ id: "giant", name: "Giant", spriteWidth: 68, spriteHeight: 68, footOffsetY: 12, headBarOffset: 56 });
  }

  drawProcedural(ctx, wx, wy, unit, color) {
    drawIsoBox(ctx, wx, wy, 15, 11, 20, color, color);
    drawIsoBox(ctx, wx, wy - 20, 11, 8, 9, "#facc15", "#fde047");
  }
}
