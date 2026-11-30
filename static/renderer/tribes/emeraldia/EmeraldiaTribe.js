import { BaseTribe } from "../BaseTribe.js";

export class EmeraldiaTribe extends BaseTribe {
  constructor() {
    super({
      id: "emeraldia",
      name: "Emeraldia",
      color: "#10b981",
      accent: "#6ee7b7",
      dark: "#047857",
      wallColor: "#fde68a",
    });
  }

  drawTree(ctx, x, y, scale) {
    const h = 18 * scale;
    ctx.strokeStyle = "#b45309";
    ctx.lineWidth = 2.6 * scale;
    ctx.beginPath();
    ctx.moveTo(x, y + 1);
    ctx.quadraticCurveTo(x - 2 * scale, y - h * 0.5, x - 1 * scale, y - h);
    ctx.stroke();

    ctx.fillStyle = "#10b981";
    for (const dx of [-9, -4, 4, 9]) {
      ctx.beginPath();
      ctx.moveTo(x - 1 * scale, y - h);
      ctx.lineTo(x + dx * scale, y - h + 6 * scale);
      ctx.lineTo(x + dx * 0.45 * scale, y - h + 2 * scale);
      ctx.closePath();
      ctx.fill();
    }
  }
}
