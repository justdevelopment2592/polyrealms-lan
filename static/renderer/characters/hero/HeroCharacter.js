import { BaseCharacter } from "../BaseCharacter.js";
import { drawCenteredSprite, drawIsoBox } from "../../iso-helpers.js";

/**
 * Renders each of the 24 Unique Bespoke Realm Heroes with rotating arcane sigils,
 * levitating hover animation for flying heroes, and directional sprite transforms.
 */
export class HeroCharacter extends BaseCharacter {
  constructor() {
    super({
      id: "hero",
      name: "Hero",
      spriteWidth: 66,
      spriteHeight: 66,
      footOffsetY: 12,
      headBarOffset: 56,
    });
  }

  drawGroundAura(ctx, wx, wy, heroSpec, time) {
    const aura = (heroSpec && heroSpec.aura) || "#facc15";
    const pulse = 0.88 + Math.sin(time * 4.0) * 0.12;

    ctx.save();
    ctx.translate(wx, wy + 4);

    // Soft radial aura glow
    ctx.fillStyle = aura;
    ctx.globalAlpha = 0.18;
    ctx.beginPath();
    ctx.ellipse(0, 0, 19 * pulse, 10 * pulse, 0, 0, Math.PI * 2);
    ctx.fill();

    // Outer pulsing ring
    ctx.strokeStyle = aura;
    ctx.globalAlpha = 0.82;
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.ellipse(0, 0, 18 * pulse, 9.5 * pulse, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Rotating dashed inner rune circle (squashed to isometric 2:1 plane)
    ctx.scale(1, 0.52);
    ctx.rotate(time * 1.35);
    ctx.setLineDash([5, 5]);
    ctx.lineWidth = 1.8;
    ctx.globalAlpha = 0.72;
    ctx.beginPath();
    ctx.arc(0, 0, 14.5, 0, Math.PI * 2);
    ctx.stroke();

    ctx.restore();
  }

  drawHeroBody(ctx, wx, wy, unit, color, heroSpec, sprites, time, phase = 0) {
    const aura = (heroSpec && heroSpec.aura) || "#facc15";
    const isFlying = Boolean(heroSpec && heroSpec.flying);
    const hoverY = isFlying ? Math.sin(time * 3.5 + phase) * 4.2 - 4.5 : 0;

    const img = sprites.getHeroSprite(unit.hero_id);
    if (
      drawCenteredSprite(
        ctx,
        img,
        wx,
        wy + this.footOffsetY + hoverY,
        this.spriteWidth,
        this.spriteHeight
      )
    ) {
      return;
    }

    drawIsoBox(ctx, wx, wy + hoverY, 14, 10, 19, color, color);
    drawIsoBox(ctx, wx, wy - 19 + hoverY, 10, 8, 8, aura, "#fde047");
  }
}
