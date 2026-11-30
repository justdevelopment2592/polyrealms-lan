import { BaseTribe } from "../BaseTribe.js";

export class SolarisTribe extends BaseTribe {
  constructor() {
    super({
      id: "solaris",
      name: "Solaris",
      color: "#3b82f6",
      accent: "#93c5fd",
      dark: "#1d4ed8",
      wallColor: "#f8fafc",
    });
  }

  drawTree(ctx, x, y, scale) {
    const h = 21 * scale;
    const w = 6.5 * scale;
    ctx.fillStyle = "#5c3f28";
    ctx.fillRect(x - 1.5, y - 3, 3, 5);
    ctx.fillStyle = "#15803d";
    ctx.beginPath();
    ctx.moveTo(x, y - h);
    ctx.lineTo(x - w, y - 2);
    ctx.lineTo(x, y + 1);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#166534";
    ctx.beginPath();
    ctx.moveTo(x, y - h);
    ctx.lineTo(x + w, y - 2);
    ctx.lineTo(x, y + 1);
    ctx.closePath();
    ctx.fill();
  }
}
