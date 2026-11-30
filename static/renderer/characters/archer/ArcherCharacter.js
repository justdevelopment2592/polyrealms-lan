import { BaseCharacter } from "../BaseCharacter.js";

export class ArcherCharacter extends BaseCharacter {
  constructor() {
    super({ id: "archer", name: "Archer", spriteWidth: 48, spriteHeight: 48, footOffsetY: 9, headBarOffset: 39 });
  }

  drawProcedural(ctx, wx, wy, unit, color) {
    super.drawProcedural(ctx, wx, wy, unit, color);
    ctx.strokeStyle = "#fde047";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(wx + 6, wy - 8, 6, -Math.PI * 0.45, Math.PI * 0.45);
    ctx.stroke();
  }
}
