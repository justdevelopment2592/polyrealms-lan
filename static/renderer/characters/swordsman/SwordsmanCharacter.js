import { BaseCharacter } from "../BaseCharacter.js";
import { drawIsoBox } from "../../iso-helpers.js";

export class SwordsmanCharacter extends BaseCharacter {
  constructor() {
    super({ id: "swordsman", name: "Swordsman", spriteWidth: 50, spriteHeight: 50, footOffsetY: 9, headBarOffset: 41 });
  }

  drawProcedural(ctx, wx, wy, unit, color) {
    drawIsoBox(ctx, wx, wy, 11, 8, 14, color, color);
    drawIsoBox(ctx, wx, wy - 14, 9, 7, 7, "#cbd5e1", "#94a3b8");
    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(wx + 6, wy - 5);
    ctx.lineTo(wx + 15, wy - 17);
    ctx.stroke();
  }
}
