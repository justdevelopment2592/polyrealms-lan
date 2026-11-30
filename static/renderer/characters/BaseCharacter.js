import { drawCenteredSprite, drawIsoBox } from "../iso-helpers.js";

/**
 * Base class for PolyRealms unit characters.
 * Uses agent-sprite-forge transparent sprites per tribe, with procedural vector fallback.
 */
export class BaseCharacter {
  constructor(config) {
    this.id = config.id;
    this.name = config.name;
    this.spriteWidth = config.spriteWidth || 50;
    this.spriteHeight = config.spriteHeight || 50;
    this.footOffsetY = config.footOffsetY || 8;
    this.headBarOffset = config.headBarOffset || 40;
  }

  draw(ctx, wx, wy, unit, tribeId, color, sprites) {
    const img = sprites.getUnitSprite(tribeId, this.id);
    if (
      drawCenteredSprite(
        ctx,
        img,
        wx,
        wy + this.footOffsetY,
        this.spriteWidth,
        this.spriteHeight
      )
    ) {
      return;
    }
    this.drawProcedural(ctx, wx, wy, unit, color);
  }

  drawProcedural(ctx, wx, wy, unit, color) {
    drawIsoBox(ctx, wx, wy, 10, 7, 13, color, color);
    drawIsoBox(ctx, wx, wy - 13, 8, 6, 6, "#fde68a", "#fcd34d");
  }
}
