import { drawCenteredSprite, drawIsoBox } from "../iso-helpers.js";

/**
 * Base class for PolyRealms Tribes. Each tribe overrides architecture, crest, and biome flora.
 */
export class BaseTribe {
  constructor(config) {
    this.id = config.id;
    this.name = config.name;
    this.color = config.color;
    this.accent = config.accent;
    this.dark = config.dark;
    this.wallColor = config.wallColor || "#f1f5f9";
  }

  drawCity(ctx, wx, wy, city, sprites) {
    const cityImg = sprites.getCitySprite(this.id);
    const levelScale = 1 + Math.min(3, city.level - 1) * 0.14;
    const drawW = 68 * levelScale;
    const drawH = 68 * levelScale;

    // Stone base plinth
    drawIsoBox(ctx, wx, wy + 4, 42, 21, 5, "#cbd5e1", "#94a3b8");

    if (drawCenteredSprite(ctx, cityImg, wx, wy + 12, drawW, drawH)) {
      if (city.level >= 4) {
        // Golden imperial beacon for Giant-tier cities
        ctx.fillStyle = "#facc15";
        ctx.beginPath();
        ctx.arc(wx, wy - drawH + 8, 4.2, 0, Math.PI * 2);
        ctx.fill();
      }
      return;
    }

    // Procedural architectural fallback before sprite loads
    this.drawProceduralCity(ctx, wx, wy, city);
  }

  drawProceduralCity(ctx, wx, wy, city) {
    const centralH = 13 + Math.min(4, city.level) * 5;
    drawIsoBox(ctx, wx, wy, 18, 10, centralH, this.color, this.wallColor);
    if (city.level >= 2) {
      drawIsoBox(ctx, wx - 11, wy + 4, 12, 7, 11, this.color, this.wallColor);
    }
    if (city.level >= 3) {
      drawIsoBox(ctx, wx + 11, wy + 3, 12, 7, 14, this.color, this.wallColor);
    }
    if (city.level >= 4) {
      drawIsoBox(ctx, wx, wy - 7, 11, 6, centralH + 7, "#facc15", "#fef9c3");
    }
  }

  drawTree(ctx, x, y, scale) {
    const h = 19 * scale;
    const w = 9 * scale;
    ctx.fillStyle = "#5c3f28";
    ctx.fillRect(x - 1.5, y - 3, 3, 5);

    ctx.fillStyle = "#16a34a";
    ctx.beginPath();
    ctx.moveTo(x, y - h);
    ctx.lineTo(x - w, y - 2);
    ctx.lineTo(x, y + 1);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "#14532d";
    ctx.beginPath();
    ctx.moveTo(x, y - h);
    ctx.lineTo(x + w, y - 2);
    ctx.lineTo(x, y + 1);
    ctx.closePath();
    ctx.fill();
  }
}
