import { BaseCharacter } from "../BaseCharacter.js";
import { drawIsoBox } from "../../iso-helpers.js";

export class RiderCharacter extends BaseCharacter {
  constructor() {
    super({ id: "rider", name: "Rider", spriteWidth: 54, spriteHeight: 54, footOffsetY: 11, headBarOffset: 44 });
  }

  drawProcedural(ctx, wx, wy, unit, color) {
    drawIsoBox(ctx, wx, wy + 2, 18, 9, 7, "#92400e", "#78350f");
    drawIsoBox(ctx, wx, wy - 5, 9, 7, 11, color, color);
    drawIsoBox(ctx, wx, wy - 16, 8, 6, 6, "#fde68a", "#fcd34d");
  }
}
