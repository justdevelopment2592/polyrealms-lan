import { BaseTribe } from "../BaseTribe.js";

export class ObsidianTribe extends BaseTribe {
  constructor() {
    super({
      id: "obsidian",
      name: "Obsidian",
      color: "#a855f7",
      accent: "#d8b4fe",
      dark: "#7e22ce",
      wallColor: "#334155",
    });
  }

  drawTree(ctx, x, y, scale) {
    const h = 19 * scale;
    const w = 8 * scale;
    ctx.fillStyle = "#3b0764";
    ctx.fillRect(x - 1.5, y - 3, 3, 5);
    ctx.fillStyle = "#581c87";
    ctx.beginPath();
    ctx.moveTo(x, y - h);
    ctx.lineTo(x - w, y - 2);
    ctx.lineTo(x, y + 1);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#3b0764";
    ctx.beginPath();
    ctx.moveTo(x, y - h);
    ctx.lineTo(x + w, y - 2);
    ctx.lineTo(x, y + 1);
    ctx.closePath();
    ctx.fill();
  }
}
