import { BaseTribe } from "../BaseTribe.js";

export class FrostheimTribe extends BaseTribe {
  constructor() {
    super({
      id: "frostheim",
      name: "Frostheim",
      color: "#64748b",
      accent: "#cbd5e1",
      dark: "#334155",
      wallColor: "#94a3b8",
    });
  }

  drawTree(ctx, x, y, scale) {
    super.drawTree(ctx, x, y, scale);
    const h = 19 * scale;
    ctx.fillStyle = "#f1f5f9";
    ctx.beginPath();
    ctx.moveTo(x, y - h);
    ctx.lineTo(x - 4 * scale, y - h + 6 * scale);
    ctx.lineTo(x + 4 * scale, y - h + 6 * scale);
    ctx.closePath();
    ctx.fill();
  }
}
