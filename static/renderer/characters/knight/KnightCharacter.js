import { BaseCharacter } from "../BaseCharacter.js";
import { drawIsoBox } from "../../iso-helpers.js";

export class KnightCharacter extends BaseCharacter {
  constructor() {
    super({ id: "knight", name: "Knight", spriteWidth: 58, spriteHeight: 58, footOffsetY: 11, headBarOffset: 47 });
  }

  drawProcedural(ctx, wx, wy, unit, color) {
    drawIsoBox(ctx, wx, wy + 2, 19, 10, 8, "#e2e8f0", "#cbd5e1");
    drawIsoBox(ctx, wx, wy - 6, 10, 7, 12, color, color);
    drawIsoBox(ctx, wx, wy - 18, 8, 6, 6, "#cbd5e1", "#94a3b8");
  }
}
