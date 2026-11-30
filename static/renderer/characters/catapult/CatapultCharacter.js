import { BaseCharacter } from "../BaseCharacter.js";
import { drawIsoBox } from "../../iso-helpers.js";

export class CatapultCharacter extends BaseCharacter {
  constructor() {
    super({ id: "catapult", name: "Catapult", spriteWidth: 54, spriteHeight: 54, footOffsetY: 11, headBarOffset: 38 });
  }

  drawProcedural(ctx, wx, wy, unit, color) {
    drawIsoBox(ctx, wx, wy + 2, 20, 12, 6, "#b45309", "#78350f");
    ctx.strokeStyle = "#fde68a";
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(wx - 4, wy - 4);
    ctx.lineTo(wx + 10, wy - 17);
    ctx.stroke();
  }
}
