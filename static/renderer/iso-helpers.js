/**
 * Shared isometric drawing utilities used by Tribe, Character, and World renderers.
 */

export const TILE_W = 86;
export const TILE_H = 44;
export const HALF_W = TILE_W / 2;
export const HALF_H = TILE_H / 2;

export function shadeColor(hex, percent) {
  const clean = (hex || "#94a3b8").replace("#", "");
  const num = parseInt(clean, 16);
  const r = Math.min(255, Math.max(0, ((num >> 16) & 0xff) + percent));
  const g = Math.min(255, Math.max(0, ((num >> 8) & 0xff) + percent));
  const b = Math.min(255, Math.max(0, (num & 0xff) + percent));
  return `rgb(${r},${g},${b})`;
}

export function drawIsoBox(ctx, cx, cy, w, d, h, roofColor, wallBase = "#e2e8f0") {
  const hw = w / 2;
  const hd = d / 2;

  // Left wall
  ctx.fillStyle = shadeColor(wallBase, -20);
  ctx.beginPath();
  ctx.moveTo(cx - hw, cy - h);
  ctx.lineTo(cx, cy + hd - h);
  ctx.lineTo(cx, cy + hd);
  ctx.lineTo(cx - hw, cy);
  ctx.closePath();
  ctx.fill();

  // Right wall
  ctx.fillStyle = shadeColor(wallBase, -50);
  ctx.beginPath();
  ctx.moveTo(cx + hw, cy - h);
  ctx.lineTo(cx, cy + hd - h);
  ctx.lineTo(cx, cy + hd);
  ctx.lineTo(cx + hw, cy);
  ctx.closePath();
  ctx.fill();

  // Roof diamond
  ctx.fillStyle = roofColor;
  ctx.beginPath();
  ctx.moveTo(cx, cy - hd - h);
  ctx.lineTo(cx + hw, cy - h);
  ctx.lineTo(cx, cy + hd - h);
  ctx.lineTo(cx - hw, cy - h);
  ctx.closePath();
  ctx.fill();
}

export function drawCenteredSprite(ctx, img, cx, footY, drawWidth, drawHeight) {
  if (!img || !img.complete || img.naturalWidth === 0) return false;
  ctx.drawImage(
    img,
    cx - drawWidth / 2,
    footY - drawHeight,
    drawWidth,
    drawHeight
  );
  return true;
}
