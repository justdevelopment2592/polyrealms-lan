import { BaseCharacter } from "../BaseCharacter.js";
import { drawIsoBox } from "../../iso-helpers.js";

export class BoatCharacter extends BaseCharacter {
  constructor() {
    super({ id: "boat", name: "War Boat", spriteWidth: 58, spriteHeight: 58, footOffsetY: 12, headBarOffset: 44 });
  }

  drawProcedural(ctx, wx, wy, unit, color) {
    drawIsoBox(ctx, wx, wy + 2, 24, 12, 6, "#92400e", "#78350f");
    ctx.fillStyle = "#f8fafc";
    ctx.beginPath();
    ctx.moveTo(wx, wy - 22);
    ctx.lineTo(wx + 11, wy - 6);
    ctx.lineTo(wx - 3, wy - 5);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = color;
    ctx.fillRect(wx - 2, wy - 25, 8, 4);
  }
}
