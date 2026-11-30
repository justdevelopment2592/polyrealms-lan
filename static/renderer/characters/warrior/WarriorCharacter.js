import { BaseCharacter } from "../BaseCharacter.js";

export class WarriorCharacter extends BaseCharacter {
  constructor() {
    super({ id: "warrior", name: "Warrior", spriteWidth: 46, spriteHeight: 46, footOffsetY: 9, headBarOffset: 38 });
  }

  drawProcedural(ctx, wx, wy, unit, color) {
    super.drawProcedural(ctx, wx, wy, unit, color);
    ctx.strokeStyle = "#b45309";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(wx + 5, wy - 5);
    ctx.lineTo(wx + 12, wy - 15);
    ctx.stroke();
  }
}
