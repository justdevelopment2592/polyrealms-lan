import { BaseTribe } from "../BaseTribe.js";

export class CrimsonvaleTribe extends BaseTribe {
  constructor() {
    super({
      id: "crimsonvale",
      name: "Crimsonvale",
      color: "#ef4444",
      accent: "#fca5a5",
      dark: "#b91c1c",
      wallColor: "#f8fafc",
    });
  }

  drawTree(ctx, x, y, scale) {
    const h = 17 * scale;
    ctx.fillStyle = "#5c3f28";
    ctx.fillRect(x - 1.5, y - 6 * scale, 3, 7 * scale);
    ctx.fillStyle = "#fb7185";
    ctx.beginPath();
    ctx.arc(x - 2 * scale, y - h * 0.68, 6.5 * scale, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f43f5e";
    ctx.beginPath();
    ctx.arc(x + 3 * scale, y - h * 0.62, 5.5 * scale, 0, Math.PI * 2);
    ctx.fill();
  }
}
