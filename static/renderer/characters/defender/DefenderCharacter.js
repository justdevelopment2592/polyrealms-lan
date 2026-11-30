import { BaseCharacter } from "../BaseCharacter.js";

export class DefenderCharacter extends BaseCharacter {
  constructor() {
    super({ id: "defender", name: "Defender", spriteWidth: 48, spriteHeight: 48, footOffsetY: 9, headBarOffset: 39 });
  }

  drawProcedural(ctx, wx, wy, unit, color) {
    super.drawProcedural(ctx, wx, wy, unit, color);
    ctx.fillStyle = color;
    ctx.strokeStyle = "#f8fafc";
    ctx.lineWidth = 1.6;
    ctx.fillRect(wx - 9, wy - 11, 9, 11);
    ctx.strokeRect(wx - 9, wy - 11, 9, 11);
  }
}
