import { BaseTribe } from "../BaseTribe.js";

export class DunewindTribe extends BaseTribe {
  constructor() {
    super({
      id: "dunewind",
      name: "Dunewind",
      color: "#eab308",
      accent: "#fef08a",
      dark: "#a16207",
      wallColor: "#fef3c7",
    });
  }

  drawTree(ctx, x, y, scale) {
    const h = 18 * scale;
    ctx.strokeStyle = "#92400e";
    ctx.lineWidth = 2.6 * scale;
    ctx.beginPath();
    ctx.moveTo(x, y + 1);
    ctx.quadraticCurveTo(x + 2 * scale, y - h * 0.5, x + 1 * scale, y - h);
    ctx.stroke();

    ctx.fillStyle = "#65a30d";
    for (const dx of [-8, -4, 4, 8]) {
      ctx.beginPath();
      ctx.moveTo(x + 1 * scale, y - h);
      ctx.lineTo(x + dx * scale, y - h + 5 * scale);
      ctx.lineTo(x + dx * 0.4 * scale, y - h + 2 * scale);
      ctx.closePath();
      ctx.fill();
    }
  }
}
