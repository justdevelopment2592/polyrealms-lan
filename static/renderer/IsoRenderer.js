import {
  HALF_H,
  HALF_W,
  drawCenteredSprite,
  drawIsoBox,
  shadeColor,
} from "./iso-helpers.js";
import { SpriteRegistry } from "./sprite-registry.js";
import { getTribeRenderer } from "./tribes/index.js";
import { HERO_RENDERER, getCharacterRenderer } from "./characters/index.js";

function hashIdPhase(idStr) {
  let h = 0;
  const s = String(idStr || "");
  for (let i = 0; i < s.length; i++) {
    h = (h * 31 + s.charCodeAt(i)) | 0;
  }
  return ((Math.abs(h) % 628) / 100.0);
}

export class IsoRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.sprites = new SpriteRegistry();

    this.camX = 0;
    this.camY = 280;
    this.zoom = window.innerWidth < 768 ? 0.8 : 0.95;
    this.hoveredTile = null;

    this.unitVisuals = new Map();
    this.floatingTexts = [];
    this.ripples = [];
    this.particles = [];
    this.projectiles = [];
    this.slashArcs = [];
    this.skillEffects = [];

    this.time = 0;
    this.catalogHeroes = {};

    this.resize();
    window.addEventListener("resize", () => this.resize());
  }

  setCatalog(catalog) {
    if (catalog && catalog.heroes) {
      this.catalogHeroes = catalog.heroes;
    }
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.canvas.getBoundingClientRect();
    this.width = rect.width || window.innerWidth;
    this.height = rect.height || window.innerHeight;
    this.canvas.width = Math.floor(this.width * dpr);
    this.canvas.height = Math.floor(this.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  gridToWorld(gx, gy) {
    return {
      wx: (gx - gy) * HALF_W,
      wy: (gx + gy) * HALF_H,
    };
  }

  gridToScreen(gx, gy) {
    const { wx, wy } = this.gridToWorld(gx, gy);
    return {
      sx: this.width / 2 + (wx - this.camX) * this.zoom,
      sy: this.height / 2 + (wy - this.camY) * this.zoom,
    };
  }

  screenToGrid(clientX, clientY) {
    const wx = (clientX - this.width / 2) / this.zoom + this.camX;
    const wy = (clientY - this.height / 2) / this.zoom + this.camY;
    const u = wx / HALF_W;
    const v = wy / HALF_H;
    const gx = Math.round((u + v) / 2);
    const gy = Math.round((v - u) / 2);
    return { gx, gy };
  }

  centerOnGrid(gx, gy) {
    const { wx, wy } = this.gridToWorld(gx, gy);
    this.camX = wx;
    this.camY = wy;
  }

  _ensureUnitVis(uid, gx, gy) {
    let vis = this.unitVisuals.get(uid);
    if (!vis) {
      vis = {
        rx: gx,
        ry: gy,
        facingX: 1,       // +1 = face right, -1 = face left (horizontal mirror)
        facingY: 1,       // +1 = down/toward camera, -1 = up/away
        dir: "right",     // "left" | "right" | "up" | "down"
        moveTime: 0,
        dustAccum: 0,
        phase: hashIdPhase(uid),
        lunge: null,      // { dx, dy, t, dur }
        hitTimer: 0,
        castAnim: null,   // { t, dur, color }
      };
      this.unitVisuals.set(uid, vis);
    }
    return vis;
  }

  _updateUnitDirection(vis, fromGx, fromGy, toGx, toGy) {
    const { wx: x1, wy: y1 } = this.gridToWorld(fromGx, fromGy);
    const { wx: x2, wy: y2 } = this.gridToWorld(toGx, toGy);
    const dwx = x2 - x1;
    const dwy = y2 - y1;
    if (Math.hypot(dwx, dwy) < 0.5) return;

    if (dwx < -1.5) vis.facingX = -1;
    else if (dwx > 1.5) vis.facingX = 1;

    if (dwy < -1.5) vis.facingY = -1;
    else if (dwy > 1.5) vis.facingY = 1;

    if (Math.abs(dwx) >= Math.abs(dwy) * 0.85) {
      vis.dir = dwx < 0 ? "left" : "right";
    } else {
      vis.dir = dwy < 0 ? "up" : "down";
    }
  }

  _spawnBurstParticles(wx, wy, count, color, speed = 55, lift = -30, size = 3.2) {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
      const spd = speed * (0.55 + Math.random() * 0.65);
      const maxL = 0.42 + Math.random() * 0.35;
      this.particles.push({
        wx,
        wy,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd * 0.55 + lift,
        gravity: 110,
        color,
        size: size * (0.75 + Math.random() * 0.5),
        life: maxL,
        maxLife: maxL,
      });
    }
  }

  ingestFX(fxList) {
    if (!fxList || !fxList.length) return;
    for (const fx of fxList) {
      if (fx.type === "move") {
        const [fxX, fxY] = fx.from;
        const [tx, ty] = fx.to;
        const vis = this._ensureUnitVis(fx.unit_id, fxX, fxY);
        vis.rx = fxX;
        vis.ry = fxY;
        this._updateUnitDirection(vis, fxX, fxY, tx, ty);
        const { wx, wy } = this.gridToWorld(fxX, fxY);
        this._spawnBurstParticles(wx, wy + 2, 5, "rgba(226,232,240,0.65)", 26, -12, 2.6);
      } else if (fx.type === "attack") {
        const [tx, ty] = fx.to;
        const [ax, ay] = fx.from;
        const { wx: awx, wy: awy } = this.gridToWorld(ax, ay);
        const { wx: twx, wy: twy } = this.gridToWorld(tx, ty);
        const dwx = twx - awx;
        const dwy = twy - awy;

        if (fx.attacker_id) {
          const atkVis = this._ensureUnitVis(fx.attacker_id, ax, ay);
          this._updateUnitDirection(atkVis, ax, ay, tx, ty);
          if (fx.ranged) {
            atkVis.lunge = { dx: -dwx * 0.1, dy: -dwy * 0.1, t: 0, dur: 0.24 };
          } else {
            atkVis.lunge = { dx: dwx * 0.44, dy: dwy * 0.44, t: 0, dur: 0.30 };
          }
        }
        if (fx.defender_id) {
          const defVis = this.unitVisuals.get(fx.defender_id);
          if (defVis) defVis.hitTimer = 0.32;
        }

        if (fx.ranged) {
          // Spawn animated ranged projectile!
          let style = "arrow";
          if (fx.unit_type === "catapult") style = "boulder";
          else if (fx.unit_type === "boat" || fx.hero_id === "emeraldia_corsair") style = "cannon";
          else if (fx.hero_id && fx.hero_id !== "solaris_artificer") style = "orb";

          if (style === "cannon") {
            this._spawnBurstParticles(awx, awy - 8, 6, "#cbd5e1", 32, -16, 3.5);
          }

          this.projectiles.push({
            ax: awx,
            ay: awy - 14,
            tx: twx,
            ty: twy - 10,
            gx: tx,
            gy: ty,
            style,
            color: fx.color || "#facc15",
            t: 0,
            dur: style === "boulder" ? 0.44 : 0.28,
            dmgText: fx.killed ? `-${fx.dmg} 💀` : `-${fx.dmg}`,
          });
        } else {
          // Immediate melee slash arc + impact sparks!
          const angle = Math.atan2(dwy, dwx);
          this.slashArcs.push({
            wx: twx,
            wy: twy - 8,
            angle,
            color: fx.color || "#f8fafc",
            life: 0.28,
            maxLife: 0.28,
            xSlash: false,
          });
          this._spawnBurstParticles(twx, twy - 6, fx.killed ? 14 : 9, fx.color || "#fde047", 68, -36, 3.4);
          this.floatingTexts.push({
            gx: tx,
            gy: ty,
            text: fx.killed ? `-${fx.dmg} 💀` : `-${fx.dmg}`,
            color: "#f87171",
            life: 1.35,
            maxLife: 1.35,
          });
          this.ripples.push({
            gx: tx,
            gy: ty,
            color: fx.color || "#ef4444",
            life: 0.55,
            maxLife: 0.55,
          });
        }

        if (fx.retaliation > 0) {
          this.floatingTexts.push({
            gx: ax,
            gy: ay,
            text: `-${fx.retaliation}`,
            color: "#fb923c",
            life: 1.25,
            maxLife: 1.25,
          });
        }
      } else if (fx.type === "skill") {
        const [cx, cy] = fx.at;
        const { wx: cwx, wy: cwy } = this.gridToWorld(cx, cy);
        const aura = fx.color || "#facc15";

        if (fx.caster_id) {
          const cVis = this._ensureUnitVis(fx.caster_id, cx, cy);
          cVis.castAnim = { t: 0, dur: 0.68, color: aura };
          if (fx.targets && fx.targets.length > 0) {
            this._updateUnitDirection(cVis, cx, cy, fx.targets[0][0], fx.targets[0][1]);
          }
        }

        this.floatingTexts.push({
          gx: cx,
          gy: cy,
          text: fx.text || "✨ SKILL!",
          color: aura,
          life: 1.75,
          maxLife: 1.75,
        });

        this._spawnHeroSkillEffect(fx, cwx, cwy, aura);
      } else if (fx.type === "heal") {
        const { wx, wy } = this.gridToWorld(fx.at[0], fx.at[1]);
        this._spawnBurstParticles(wx, wy - 4, 8, "#4ade80", 28, -45, 3.0);
        this.floatingTexts.push({
          gx: fx.at[0],
          gy: fx.at[1],
          text: `+${fx.amount} HP`,
          color: "#4ade80",
          life: 1.2,
          maxLife: 1.2,
        });
      } else if (fx.type === "train") {
        const { wx, wy } = this.gridToWorld(fx.at[0], fx.at[1]);
        this._spawnBurstParticles(wx, wy, 10, "#60a5fa", 42, -35, 3.0);
        this.ripples.push({
          gx: fx.at[0],
          gy: fx.at[1],
          color: "#60a5fa",
          life: 0.6,
          maxLife: 0.6,
        });
      } else if (
        fx.type === "harvest" ||
        fx.type === "levelup" ||
        fx.type === "capture" ||
        fx.type === "ruin" ||
        fx.type === "promote"
      ) {
        const { wx, wy } = this.gridToWorld(fx.at[0], fx.at[1]);
        this._spawnBurstParticles(wx, wy - 4, 12, fx.color || "#facc15", 52, -45, 3.3);
        this.floatingTexts.push({
          gx: fx.at[0],
          gy: fx.at[1],
          text: fx.text || "★",
          color: fx.color || "#facc15",
          life: 1.65,
          maxLife: 1.65,
        });
        this.ripples.push({
          gx: fx.at[0],
          gy: fx.at[1],
          color: fx.color || "#facc15",
          life: 0.75,
          maxLife: 0.75,
        });
      }
    }
  }

  _spawnHeroSkillEffect(fx, cwx, cwy, aura) {
    const ab = fx.ability_id || "";
    const targets = fx.targets || [];

    // Always spawn caster pillar + shockwave
    this.skillEffects.push({
      kind: "pillar",
      wx: cwx,
      wy: cwy,
      color: aura,
      t: 0,
      dur: 0.65,
    });

    if (ab === "shadow_execute" && targets.length > 0) {
      const { wx: twx, wy: twy } = this.gridToWorld(targets[0][0], targets[0][1]);
      this.skillEffects.push({
        kind: "dash_beam",
        x1: cwx,
        y1: cwy - 10,
        x2: twx,
        y2: twy - 10,
        color: "#ef4444",
        t: 0,
        dur: 0.42,
      });
      this.slashArcs.push({
        wx: twx,
        wy: twy - 10,
        angle: 0,
        color: "#ef4444",
        life: 0.45,
        maxLife: 0.45,
        xSlash: true,
      });
      this._spawnBurstParticles(twx, twy - 8, 16, "#ef4444", 82, -40, 3.8);
    } else if (ab === "hellfire_rift" || ab === "heavens_wrath" || ab === "sunbeam_lance") {
      const pts = targets.length > 0 ? targets : [fx.at];
      for (const [tx, ty] of pts) {
        const { wx: twx, wy: twy } = this.gridToWorld(tx, ty);
        this.skillEffects.push({
          kind: "skyfall",
          wx: twx,
          wy: twy,
          color: aura,
          t: 0,
          dur: 0.58,
        });
      }
    } else if (
      ab === "sand_whirlwind" ||
      ab === "dragon_slash" ||
      ab === "dread_siphon" ||
      ab === "mammoth_trample" ||
      ab === "obsidian_quake"
    ) {
      this.skillEffects.push({
        kind: "cyclone",
        wx: cwx,
        wy: cwy,
        color: aura,
        radius: ab === "dragon_slash" ? 86 : 58,
        t: 0,
        dur: 0.65,
      });
      this._spawnBurstParticles(cwx, cwy - 4, 18, aura, 78, -28, 3.6);
    } else if (
      ab === "valkyrie_freeze" ||
      ab === "maelstrom" ||
      ab === "siren_song" ||
      ab === "venom_hex"
    ) {
      this.skillEffects.push({
        kind: "nova",
        wx: cwx,
        wy: cwy,
        color: aura,
        shards: ab === "valkyrie_freeze",
        t: 0,
        dur: 0.72,
      });
      this._spawnBurstParticles(cwx, cwy - 4, 16, aura, 70, -22, 3.5);
    } else if (ab === "soul_harvest") {
      this.skillEffects.push({
        kind: "nova",
        wx: cwx,
        wy: cwy,
        color: "#c084fc",
        shards: false,
        t: 0,
        dur: 0.65,
      });
      for (const [tx, ty] of targets) {
        const { wx: twx, wy: twy } = this.gridToWorld(tx, ty);
        // Soul orbs siphoning BACK into the Arch-Lich!
        this.projectiles.push({
          ax: twx,
          ay: twy - 10,
          tx: cwx,
          ty: cwy - 18,
          gx: fx.at[0],
          gy: fx.at[1],
          style: "orb",
          color: "#d8b4fe",
          t: 0,
          dur: 0.42,
          dmgText: null,
        });
      }
    } else if (ab === "spirit_fox_fire" || ab === "broadside_plunder") {
      for (const [tx, ty] of targets) {
        const { wx: twx, wy: twy } = this.gridToWorld(tx, ty);
        this.projectiles.push({
          ax: cwx,
          ay: cwy - 18,
          tx: twx,
          ty: twy - 10,
          gx: tx,
          gy: ty,
          style: ab === "broadside_plunder" ? "cannon" : "orb",
          color: aura,
          t: 0,
          dur: 0.34,
          dmgText: null,
        });
      }
    } else {
      // Sanctuary / Shieldwall / Rune Ward / Golden Wish / Lotus Harmony / Stampede
      this.skillEffects.push({
        kind: "dome",
        wx: cwx,
        wy: cwy,
        color: aura,
        t: 0,
        dur: 0.78,
      });
      this._spawnBurstParticles(cwx, cwy - 8, 16, aura, 52, -55, 3.4);
    }
  }

  render(dt, state, selection, validMoves, validTargets) {
    this.time += dt;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);

    // Animated starlit astral backdrop
    this._drawAstralStars(ctx);

    if (!state || !state.tiles) {
      this._drawAmbientBackdrop(ctx);
      return;
    }

    const size = state.size;
    const cityMap = new Map();
    for (const c of state.cities) {
      cityMap.set(`${c.x},${c.y}`, c);
    }

    // Update smooth directional unit movement, lunges, hit-shakes & dust trails!
    const activeIds = new Set();
    for (const u of state.units) {
      activeIds.add(u.id);
      const vis = this._ensureUnitVis(u.id, u.x, u.y);

      const dx = u.x - vis.rx;
      const dy = u.y - vis.ry;
      const dist = Math.hypot(dx, dy);

      if (dist > 0.015) {
        this._updateUnitDirection(vis, vis.rx, vis.ry, u.x, u.y);
        // Smooth constant + ease-out walk speed so stride & direction are clearly visible
        const step = Math.min(dist, (4.8 + dist * 4.2) * dt);
        vis.rx += (dx / dist) * step;
        vis.ry += (dy / dist) * step;
        vis.moveTime += dt;
        vis.dustAccum += dt;

        if (vis.dustAccum >= 0.075) {
          vis.dustAccum = 0;
          const { wx, wy } = this.gridToWorld(vis.rx, vis.ry);
          const trailColor = u.embarked
            ? "rgba(186, 230, 253, 0.78)"
            : u.hero_id
              ? "rgba(253, 224, 71, 0.65)"
              : "rgba(226, 232, 240, 0.55)";
          this.particles.push({
            wx: wx - vis.facingX * 5 + (Math.random() - 0.5) * 5,
            wy: wy + 4 - vis.facingY * 3,
            vx: -vis.facingX * 12 + (Math.random() - 0.5) * 10,
            vy: -vis.facingY * 8 - 8,
            gravity: 18,
            color: trailColor,
            size: u.embarked ? 3.4 : 2.8,
            life: 0.34,
            maxLife: 0.34,
          });
        }
      } else {
        vis.rx = u.x;
        vis.ry = u.y;
        vis.moveTime = 0;
      }

      if (vis.lunge) {
        vis.lunge.t += dt;
        if (vis.lunge.t >= vis.lunge.dur) vis.lunge = null;
      }
      if (vis.hitTimer > 0) {
        vis.hitTimer = Math.max(0, vis.hitTimer - dt);
      }
      if (vis.castAnim) {
        vis.castAnim.t += dt;
        if (vis.castAnim.t >= vis.castAnim.dur) vis.castAnim = null;
      }
    }

    for (const id of this.unitVisuals.keys()) {
      if (!activeIds.has(id)) this.unitVisuals.delete(id);
    }

    ctx.save();
    ctx.translate(this.width / 2, this.height / 2);
    ctx.scale(this.zoom, this.zoom);
    ctx.translate(-this.camX, -this.camY);

    const moveSet = validMoves || new Set();
    const targetIds = new Set((validTargets || []).map((t) => t.id));

    // Painter's sweep (back to front) — Living Map Tiles & Animated Props
    for (let diag = 0; diag <= (size - 1) * 2; diag++) {
      for (let gx = 0; gx < size; gx++) {
        const gy = diag - gx;
        if (gy < 0 || gy >= size) continue;

        const tile = state.tiles[gy][gx];
        if (tile && tile.t === "void") {
          continue;
        }

        const { wx, wy } = this.gridToWorld(gx, gy);

        if (!tile) {
          this._drawShadowShroudTile(ctx, wx, wy, gx, gy);
          continue;
        }

        const isWater = tile.t === "water";
        const isChasm = tile.t === "chasm";
        const waterWaveOffset = isWater
          ? Math.sin(this.time * 2.4 + gx * 0.7 + gy * 0.6) * 1.4
          : 0;
        const yDrop = (isChasm ? 8 : isWater ? 5 : 0) + waterWaveOffset;
        const depth = isChasm ? 18 : isWater ? 11 : 16;

        this._drawTilePrism(ctx, state, wx, wy + yDrop, depth, tile, gx, gy);

        if (tile.rd && !isWater) {
          this._drawRoadConnections(ctx, state, gx, gy, wx, wy + yDrop);
        }

        const terrFac = tile.o ? state.factions[tile.o] : null;
        if (terrFac) {
          this._drawTerritoryBorders(ctx, state, gx, gy, wx, wy + yDrop, terrFac.color);
        }

        const isSelectedTile = selection && selection.x === gx && selection.y === gy;
        const isHovered =
          this.hoveredTile && this.hoveredTile.gx === gx && this.hoveredTile.gy === gy;

        if (isSelectedTile) {
          const selPulse = 2.4 + Math.sin(this.time * 6) * 0.5;
          this._strokeDiamond(ctx, wx, wy + yDrop, "#facc15", selPulse);
        } else if (isHovered) {
          this._strokeDiamond(ctx, wx, wy + yDrop, "rgba(255,255,255,0.55)", 1.6);
        }

        if (moveSet.has(`${gx},${gy}`)) {
          this._drawMoveIndicator(ctx, wx, wy + yDrop);
        }

        const city = cityMap.get(`${gx},${gy}`);
        if (city) {
          this._drawCityTile(ctx, wx, wy, city, state);
        } else {
          const terrTribeId = terrFac ? terrFac.tribe_id : null;
          const terrColor = terrFac ? terrFac.color : "#c084fc";
          this._drawTileFeatures(ctx, wx, wy + yDrop, tile, gx, gy, terrTribeId, terrColor);
        }
      }
    }

    // Ground combat & skill ripples
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const rp = this.ripples[i];
      rp.life -= dt;
      if (rp.life <= 0) {
        this.ripples.splice(i, 1);
        continue;
      }
      const { wx, wy } = this.gridToWorld(rp.gx, rp.gy);
      const prog = 1 - rp.life / rp.maxLife;
      ctx.save();
      ctx.strokeStyle = rp.color;
      ctx.globalAlpha = 1 - prog;
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.ellipse(wx, wy, 14 + prog * 36, 7 + prog * 19, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Units & Heroes sorted by visual depth
    const sortedUnits = [...state.units].sort((a, b) => {
      const va = this.unitVisuals.get(a.id) || { rx: a.x, ry: a.y };
      const vb = this.unitVisuals.get(b.id) || { rx: b.x, ry: b.y };
      return va.rx + va.ry - (vb.rx + vb.ry);
    });

    for (const u of sortedUnits) {
      const vis = this._ensureUnitVis(u.id, u.x, u.y);
      const { wx, wy } = this.gridToWorld(vis.rx, vis.ry);
      const fac = state.factions[u.owner];
      const color = fac ? fac.color : "#cbd5e1";
      const tribeId = fac ? fac.tribe_id : "solaris";
      const isSelectedUnit = selection && selection.unitId === u.id;
      const isTarget = targetIds.has(u.id);
      const onCity = cityMap.has(`${Math.round(vis.rx)},${Math.round(vis.ry)}`);

      this._drawUnitWithClass(
        ctx,
        wx,
        wy - (onCity ? 12 : u.embarked ? -4 : 2),
        u,
        vis,
        tribeId,
        color,
        isSelectedUnit,
        isTarget,
        state.me && u.owner === state.me.id
      );
    }

    // Active Hero Skill VFX Overlays (Pillars, Cyclones, Meteors, Frost Novas, Domes)
    this._updateAndDrawSkillEffects(ctx, dt);

    // Ranged Projectiles (Arrows, Boulders, Cannonballs, Arcane Orbs)
    this._updateAndDrawProjectiles(ctx, dt);

    // Melee & Assassin Slash Arcs
    this._updateAndDrawSlashArcs(ctx, dt);

    // Burst, Trail & Healing Particles
    this._updateAndDrawParticles(ctx, dt);

    // Top-Layer Click Tooltip Overlay (drawn LAST so mountains/cities/units NEVER clip it!)
    if (selection) {
      this._drawSelectedTooltipOverlay(ctx, state, selection, cityMap);
    }

    // Floating combat & reward texts
    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const ft = this.floatingTexts[i];
      ft.life -= dt;
      if (ft.life <= 0) {
        this.floatingTexts.splice(i, 1);
        continue;
      }
      const { wx, wy } = this.gridToWorld(ft.gx, ft.gy);
      const prog = 1 - ft.life / ft.maxLife;
      ctx.save();
      ctx.globalAlpha = Math.min(1, ft.life * 1.8);
      ctx.font = "900 14px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.textAlign = "center";
      ctx.strokeStyle = "rgba(0,0,0,0.85)";
      ctx.lineWidth = 3.5;
      const yPos = wy - 36 - prog * 30;
      ctx.strokeText(ft.text, wx, yPos);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, wx, yPos);
      ctx.restore();
    }

    ctx.restore();
  }

  // ------------------------------------------------------------------
  // Projectiles, Slash Arcs, Skill VFX & Particle Renderers
  // ------------------------------------------------------------------
  _updateAndDrawProjectiles(ctx, dt) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.t += dt;
      const prog = Math.min(1, p.t / p.dur);

      const arcLift = p.style === "boulder" ? 58 : p.style === "cannon" ? 24 : 28;
      const curX = p.ax + (p.tx - p.ax) * prog;
      const curY =
        p.ay + (p.ty - p.ay) * prog - Math.sin(prog * Math.PI) * arcLift;

      // Tangent angle for directional arrows/bolts
      const eps = 0.04;
      const p2 = Math.min(1, prog + eps);
      const nx = p.ax + (p.tx - p.ax) * p2;
      const ny = p.ay + (p.ty - p.ay) * p2 - Math.sin(p2 * Math.PI) * arcLift;
      const ang = Math.atan2(ny - curY, nx - curX);

      ctx.save();
      if (p.style === "boulder") {
        // Fiery siege rock + trailing ember
        if (Math.random() < 0.65) {
          this.particles.push({
            wx: curX,
            wy: curY,
            vx: (Math.random() - 0.5) * 14,
            vy: -12,
            gravity: 10,
            color: "#fb923c",
            size: 3.0,
            life: 0.25,
            maxLife: 0.25,
          });
        }
        ctx.translate(curX, curY);
        ctx.rotate(this.time * 12);
        ctx.fillStyle = "#57534e";
        ctx.strokeStyle = "#f97316";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, 6.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (p.style === "cannon") {
        ctx.fillStyle = "#1e293b";
        ctx.strokeStyle = "#facc15";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(curX, curY, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (p.style === "orb") {
        ctx.shadowColor = p.color;
        ctx.shadowBlur = 10;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(curX, curY, 5.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(curX, curY, 2.4, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Streaking Arrow / Sun-Arbalest Bolt
        ctx.translate(curX, curY);
        ctx.rotate(ang);
        ctx.strokeStyle = p.color || "#fde047";
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(-11, 0);
        ctx.lineTo(7, 0);
        ctx.stroke();
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.moveTo(10, 0);
        ctx.lineTo(4, -3.2);
        ctx.lineTo(4, 3.2);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();

      if (prog >= 1) {
        // Impact explosion!
        this._spawnBurstParticles(
          p.tx,
          p.ty,
          p.style === "boulder" ? 16 : 9,
          p.style === "boulder" ? "#f97316" : p.color,
          p.style === "boulder" ? 78 : 52,
          -34,
          p.style === "boulder" ? 3.8 : 3.0
        );
        this.ripples.push({
          gx: p.gx,
          gy: p.gy,
          color: p.style === "boulder" ? "#f97316" : p.color,
          life: 0.55,
          maxLife: 0.55,
        });
        if (p.dmgText) {
          this.floatingTexts.push({
            gx: p.gx,
            gy: p.gy,
            text: p.dmgText,
            color: "#f87171",
            life: 1.3,
            maxLife: 1.3,
          });
        }
        this.projectiles.splice(i, 1);
      }
    }
  }

  _updateAndDrawSlashArcs(ctx, dt) {
    for (let i = this.slashArcs.length - 1; i >= 0; i--) {
      const s = this.slashArcs[i];
      s.life -= dt;
      if (s.life <= 0) {
        this.slashArcs.splice(i, 1);
        continue;
      }
      const prog = 1 - s.life / s.maxLife;
      ctx.save();
      ctx.translate(s.wx, s.wy);
      ctx.globalAlpha = 1 - prog * 0.85;

      if (s.xSlash) {
        // Twin intersecting Assassin X-Slash!
        const len = 18 + prog * 10;
        ctx.strokeStyle = s.color;
        ctx.lineWidth = 4.2 * (1 - prog * 0.5);
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(-len, -len * 0.7);
        ctx.lineTo(len, len * 0.7);
        ctx.moveTo(len, -len * 0.7);
        ctx.lineTo(-len, len * 0.7);
        ctx.stroke();

        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 1.6;
        ctx.stroke();
      } else {
        ctx.rotate(s.angle);
        const r = 16 + prog * 11;
        ctx.strokeStyle = s.color;
        ctx.lineWidth = 5 * (1 - prog * 0.6);
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.arc(0, 0, r, -Math.PI * 0.45, Math.PI * 0.45);
        ctx.stroke();

        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2 * (1 - prog * 0.6);
        ctx.beginPath();
        ctx.arc(1.5, 0, r, -Math.PI * 0.35, Math.PI * 0.35);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  _updateAndDrawSkillEffects(ctx, dt) {
    for (let i = this.skillEffects.length - 1; i >= 0; i--) {
      const ef = this.skillEffects[i];
      ef.t += dt;
      if (ef.t >= ef.dur) {
        this.skillEffects.splice(i, 1);
        continue;
      }
      const prog = ef.t / ef.dur;
      const alpha = Math.sin(prog * Math.PI);

      ctx.save();
      if (ef.kind === "pillar") {
        const w = 18 * (1 - prog * 0.45);
        const grad = ctx.createLinearGradient(ef.wx, ef.wy + 6, ef.wx, ef.wy - 115);
        grad.addColorStop(0, ef.color);
        grad.addColorStop(1, "rgba(255,255,255,0)");
        ctx.globalAlpha = alpha * 0.75;
        ctx.fillStyle = grad;
        ctx.fillRect(ef.wx - w, ef.wy - 115, w * 2, 121);
      } else if (ef.kind === "skyfall") {
        // Descending sky beam / void meteor!
        const dropProg = Math.min(1, prog * 1.65);
        const my = ef.wy - (1 - dropProg) * 165;
        ctx.globalAlpha = 1 - prog * 0.7;
        ctx.strokeStyle = ef.color;
        ctx.lineWidth = 7 * (1 - prog * 0.5);
        ctx.beginPath();
        ctx.moveTo(ef.wx + (1 - dropProg) * 28, my - 55);
        ctx.lineTo(ef.wx, my);
        ctx.stroke();

        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(ef.wx, my, 8, 0, Math.PI * 2);
        ctx.fill();

        if (dropProg >= 0.98) {
          ctx.strokeStyle = ef.color;
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.ellipse(ef.wx, ef.wy, 42 * prog, 22 * prog, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
      } else if (ef.kind === "cyclone") {
        ctx.translate(ef.wx, ef.wy);
        ctx.scale(1, 0.52);
        ctx.rotate(prog * Math.PI * 5);
        ctx.globalAlpha = (1 - prog) * 0.9;
        ctx.strokeStyle = ef.color;
        ctx.lineWidth = 4;
        const r = ef.radius * (0.35 + prog * 0.65);
        for (let b = 0; b < 3; b++) {
          const start = (b * Math.PI * 2) / 3;
          ctx.beginPath();
          ctx.arc(0, 0, r, start, start + Math.PI * 0.48);
          ctx.stroke();
        }
      } else if (ef.kind === "nova") {
        const r = 82 * prog;
        ctx.globalAlpha = (1 - prog) * 0.88;
        ctx.strokeStyle = ef.color;
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.ellipse(ef.wx, ef.wy, r, r * 0.52, 0, 0, Math.PI * 2);
        ctx.stroke();

        if (ef.shards) {
          // Frost crystal spikes!
          for (let k = 0; k < 8; k++) {
            const a = (k * Math.PI) / 4;
            const sx = ef.wx + Math.cos(a) * r * 0.85;
            const sy = ef.wy + Math.sin(a) * r * 0.44;
            ctx.fillStyle = "#e0f2fe";
            ctx.beginPath();
            ctx.moveTo(sx, sy - 11 * (1 - prog));
            ctx.lineTo(sx + 4, sy);
            ctx.lineTo(sx - 4, sy);
            ctx.closePath();
            ctx.fill();
          }
        }
      } else if (ef.kind === "dome") {
        const r = 24 + prog * 46;
        ctx.globalAlpha = alpha * 0.55;
        ctx.fillStyle = ef.color;
        ctx.beginPath();
        ctx.ellipse(ef.wx, ef.wy, r, r * 0.55, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = (1 - prog) * 0.95;
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2.4;
        ctx.stroke();
      } else if (ef.kind === "dash_beam") {
        ctx.globalAlpha = 1 - prog;
        ctx.strokeStyle = ef.color;
        ctx.lineWidth = 5 * (1 - prog);
        ctx.beginPath();
        ctx.moveTo(ef.x1, ef.y1);
        ctx.lineTo(ef.x2, ef.y2);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  _updateAndDrawParticles(ctx, dt) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life -= dt;
      if (pt.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      pt.vy += pt.gravity * dt;
      pt.wx += pt.vx * dt;
      pt.wy += pt.vy * dt;

      const alpha = Math.max(0, pt.life / pt.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.wx, pt.wy, pt.size * (0.5 + alpha * 0.5), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // ------------------------------------------------------------------
  // Backdrop & Living Map Tile Renderers
  // ------------------------------------------------------------------
  _drawAstralStars(ctx) {
    ctx.save();
    for (let i = 0; i < 42; i++) {
      const sx = ((i * 197 + Math.sin(this.time * 0.25 + i) * 6) % Math.max(1, Math.floor(this.width)));
      const sy = ((i * 131) % Math.max(1, Math.floor(this.height)));
      const twinkle = 0.22 + 0.42 * Math.abs(Math.sin(this.time * 1.7 + i * 1.3));
      ctx.fillStyle = i % 5 === 0 ? `rgba(250, 204, 21, ${twinkle.toFixed(2)})` : `rgba(148, 163, 255, ${twinkle.toFixed(2)})`;
      ctx.fillRect(sx, sy, i % 3 === 0 ? 2.2 : 1.5, i % 3 === 0 ? 2.2 : 1.5);
    }
    ctx.restore();
  }

  _drawAmbientBackdrop(ctx) {
    ctx.save();
    ctx.translate(this.width * 0.5, this.height * 0.52);
    for (let y = -4; y <= 4; y++) {
      for (let x = -4; x <= 4; x++) {
        const wx = (x - y) * 46;
        const wy = (x + y) * 24 + Math.sin(this.time * 1.4 + x * 0.6 + y * 0.6) * 4;
        ctx.fillStyle =
          (x + y) % 2 === 0 ? "rgba(59,130,246,0.08)" : "rgba(16,185,129,0.08)";
        ctx.strokeStyle = "rgba(148,163,184,0.12)";
        ctx.beginPath();
        ctx.moveTo(wx, wy - 22);
        ctx.lineTo(wx + 44, wy);
        ctx.lineTo(wx, wy + 22);
        ctx.lineTo(wx - 44, wy);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  _drawShadowShroudTile(ctx, wx, wy, gx, gy) {
    const wave = Math.sin(this.time * 1.7 + gx * 0.65 + gy * 0.55);
    const cy = wy + 2 + wave * 0.9;
    const h = 10;

    ctx.fillStyle = (gx + gy) % 2 === 0 ? "#0c152b" : "#0f1a34";
    ctx.beginPath();
    ctx.moveTo(wx, cy - HALF_H * 0.96);
    ctx.lineTo(wx + HALF_W * 0.96, cy);
    ctx.lineTo(wx, cy + HALF_H * 0.96);
    ctx.lineTo(wx - HALF_W * 0.96, cy);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = `rgba(99, 102, 241, ${(0.18 + wave * 0.07).toFixed(2)})`;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = "#080e1e";
    ctx.beginPath();
    ctx.moveTo(wx - HALF_W * 0.96, cy);
    ctx.lineTo(wx, cy + HALF_H * 0.96);
    ctx.lineTo(wx, cy + HALF_H * 0.96 + h);
    ctx.lineTo(wx - HALF_W * 0.96, cy + h);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "#050914";
    ctx.beginPath();
    ctx.moveTo(wx + HALF_W * 0.96, cy);
    ctx.lineTo(wx, cy + HALF_H * 0.96);
    ctx.lineTo(wx, cy + HALF_H * 0.96 + h);
    ctx.lineTo(wx + HALF_W * 0.96, cy + h);
    ctx.closePath();
    ctx.fill();

    if ((gx * 7 + gy * 13) % 5 === 0) {
      ctx.fillStyle = `rgba(129, 140, 248, ${(0.28 + wave * 0.18).toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(wx, cy, 1.9, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  _drawTilePrism(ctx, state, wx, wy, depth, tile, gx, gy) {
    let topColor = "#4ade80";
    let leftColor = "#78553a";
    let rightColor = "#5c3f28";

    if (tile.t === "field") {
      topColor = (gx + gy) % 2 === 0 ? "#57cc67" : "#4ec35e";
    } else if (tile.t === "forest") {
      topColor = (gx + gy) % 2 === 0 ? "#2e944b" : "#298844";
    } else if (tile.t === "sand") {
      topColor = (gx + gy) % 2 === 0 ? "#eab308" : "#df9f07";
      leftColor = "#a16207";
      rightColor = "#854d0e";
    } else if (tile.t === "swamp") {
      topColor = (gx + gy) % 2 === 0 ? "#1f6f5b" : "#1b6150";
      leftColor = "#134e4a";
      rightColor = "#0f3d3a";
    } else if (tile.t === "road") {
      topColor = (gx + gy) % 2 === 0 ? "#6f7f94" : "#66768b";
      leftColor = "#526071";
      rightColor = "#3f4b59";
    } else if (tile.t === "mountain") {
      topColor = "#6b7280";
      leftColor = "#4b5563";
      rightColor = "#374151";
    } else if (tile.t === "water") {
      const wave = Math.sin(this.time * 2.4 + gx * 0.8 + gy * 0.7) * 7;
      topColor = shadeColor("#0ea5e9", Math.round(wave));
      leftColor = "#0284c7";
      rightColor = "#0369a1";
    } else if (tile.t === "chasm") {
      topColor = "#18181b";
      leftColor = "#27272a";
      rightColor = "#09090b";
    }

    ctx.fillStyle = topColor;
    ctx.beginPath();
    ctx.moveTo(wx, wy - HALF_H);
    ctx.lineTo(wx + HALF_W, wy);
    ctx.lineTo(wx, wy + HALF_H);
    ctx.lineTo(wx - HALF_W, wy);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = "rgba(255,255,255,0.09)";
    ctx.lineWidth = 0.8;
    ctx.stroke();

    // Living Water Wave Shimmer + Shoreline Surf Foam!
    if (tile.t === "water") {
      const glintShift = Math.sin(this.time * 2.1 + gx * 1.1 + gy * 0.9) * 5;
      ctx.strokeStyle = "rgba(186, 230, 253, 0.36)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(wx - 9 + glintShift, wy - 2);
      ctx.lineTo(wx + 6 + glintShift, wy - 2);
      ctx.stroke();

      // White shoreline surf where water touches land
      const isLandAt = (nx, ny) => {
        if (nx < 0 || ny < 0 || nx >= state.size || ny >= state.size) return false;
        const nt = state.tiles[ny][nx];
        return nt && nt.t !== "water" && nt.t !== "void" && nt.t !== "chasm";
      };
      const foamAlpha = (0.35 + 0.2 * Math.sin(this.time * 3.0 + gx + gy)).toFixed(2);
      ctx.strokeStyle = `rgba(240, 249, 255, ${foamAlpha})`;
      ctx.lineWidth = 2.0;
      if (isLandAt(gx, gy - 1)) {
        ctx.beginPath();
        ctx.moveTo(wx, wy - HALF_H + 2);
        ctx.lineTo(wx + HALF_W - 3, wy);
        ctx.stroke();
      }
      if (isLandAt(gx - 1, gy)) {
        ctx.beginPath();
        ctx.moveTo(wx - HALF_W + 3, wy);
        ctx.lineTo(wx, wy - HALF_H + 2);
        ctx.stroke();
      }
    } else if (tile.t === "chasm") {
      // Pulsing magma fissure + rising volcanic embers!
      const glow = 0.62 + 0.34 * Math.sin(this.time * 3.2 + gx + gy);
      ctx.strokeStyle = `rgba(249, 115, 22, ${glow.toFixed(2)})`;
      ctx.lineWidth = 2.3;
      ctx.beginPath();
      ctx.moveTo(wx - 16, wy - 4);
      ctx.lineTo(wx - 2, wy + 2);
      ctx.lineTo(wx + 15, wy - 3);
      ctx.stroke();

      // Rising magma spark
      const emberPhase = (this.time * 18 + gx * 7 + gy * 13) % 24;
      const emberAlpha = Math.max(0, 1 - emberPhase / 24);
      ctx.fillStyle = `rgba(253, 224, 71, ${emberAlpha.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(
        wx + Math.sin(this.time * 2 + gx) * 6,
        wy - emberPhase,
        1.7,
        0,
        Math.PI * 2
      );
      ctx.fill();
    }

    ctx.fillStyle = leftColor;
    ctx.beginPath();
    ctx.moveTo(wx - HALF_W, wy);
    ctx.lineTo(wx, wy + HALF_H);
    ctx.lineTo(wx, wy + HALF_H + depth);
    ctx.lineTo(wx - HALF_W, wy + depth);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = rightColor;
    ctx.beginPath();
    ctx.moveTo(wx + HALF_W, wy);
    ctx.lineTo(wx, wy + HALF_H);
    ctx.lineTo(wx, wy + HALF_H + depth);
    ctx.lineTo(wx + HALF_W, wy + depth);
    ctx.closePath();
    ctx.fill();
  }

  _drawTerritoryBorders(ctx, state, gx, gy, wx, wy, color) {
    const owner = state.tiles[gy][gx].o;
    const checkDiff = (nx, ny) => {
      if (nx < 0 || ny < 0 || nx >= state.size || ny >= state.size) return true;
      const nt = state.tiles[ny][nx];
      return !nt || nt.o !== owner;
    };

    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.6;
    ctx.setLineDash([5, 3]);

    if (checkDiff(gx, gy - 1)) {
      ctx.beginPath();
      ctx.moveTo(wx, wy - HALF_H + 2);
      ctx.lineTo(wx + HALF_W - 3, wy);
      ctx.stroke();
    }
    if (checkDiff(gx + 1, gy)) {
      ctx.beginPath();
      ctx.moveTo(wx + HALF_W - 3, wy);
      ctx.lineTo(wx, wy + HALF_H - 2);
      ctx.stroke();
    }
    if (checkDiff(gx, gy + 1)) {
      ctx.beginPath();
      ctx.moveTo(wx, wy + HALF_H - 2);
      ctx.lineTo(wx - HALF_W + 3, wy);
      ctx.stroke();
    }
    if (checkDiff(gx - 1, gy)) {
      ctx.beginPath();
      ctx.moveTo(wx - HALF_W + 3, wy);
      ctx.lineTo(wx, wy - HALF_H + 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  _strokeDiamond(ctx, wx, wy, color, lineWidth) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.beginPath();
    ctx.moveTo(wx, wy - HALF_H + 1);
    ctx.lineTo(wx + HALF_W - 2, wy);
    ctx.lineTo(wx, wy + HALF_H - 1);
    ctx.lineTo(wx - HALF_W + 2, wy);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }

  _drawMoveIndicator(ctx, wx, wy) {
    const pulse = 0.72 + Math.sin(this.time * 5.2) * 0.22;
    const r = 5.8 + Math.sin(this.time * 5.2) * 1.1;
    ctx.save();
    ctx.globalAlpha = pulse;
    ctx.fillStyle = "#38bdf8";
    ctx.beginPath();
    ctx.arc(wx, wy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.restore();
  }

  _drawCityTile(ctx, wx, wy, city, state) {
    if (!city.owner) {
      const villageImg = this.sprites.getPropSprite("village");
      if (!drawCenteredSprite(ctx, villageImg, wx, wy + 13, 62, 62)) {
        getTribeRenderer(null).drawProceduralCity(ctx, wx, wy, city);
      }
      return;
    }

    const fac = state.factions[city.owner];
    const tribeRenderer = getTribeRenderer(fac ? fac.tribe_id : null);
    tribeRenderer.drawCity(ctx, wx, wy, city, this.sprites);

    // Animated waving Realm Pennant Flag atop owned Cities!
    const flagColor = fac ? fac.color : "#3b82f6";
    const levelScale = 1 + Math.min(3, city.level - 1) * 0.14;
    const poleX = wx + 8;
    const poleTopY = wy - 44 * levelScale;
    const flutter = Math.sin(this.time * 5.2 + city.x + city.y) * 3.0;

    ctx.save();
    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(poleX, poleTopY + 14);
    ctx.lineTo(poleX, poleTopY);
    ctx.stroke();

    ctx.fillStyle = flagColor;
    ctx.beginPath();
    ctx.moveTo(poleX, poleTopY);
    ctx.quadraticCurveTo(poleX + 7, poleTopY + 2 + flutter * 0.5, poleX + 13, poleTopY + 3.5 + flutter);
    ctx.lineTo(poleX, poleTopY + 7.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  _drawSwayingTree(ctx, tribeRenderer, x, y, scale, sway) {
    ctx.save();
    ctx.translate(x, y);
    ctx.transform(1, 0, sway, 1, 0, 0);
    tribeRenderer.drawTree(ctx, 0, 0, scale);
    ctx.restore();
  }

  _drawRoadConnections(ctx, state, gx, gy, wx, wy) {
    const isLinkNode = (nx, ny) => {
      if (nx < 0 || ny < 0 || nx >= state.size || ny >= state.size) return false;
      const nt = state.tiles[ny][nx];
      return Boolean(nt && (nt.rd || nt.c || nt.b === "port"));
    };

    ctx.save();
    ctx.lineCap = "round";

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = gx + dx;
        const ny = gy + dy;
        if (!isLinkNode(nx, ny)) continue;

        // Avoid spiderweb diagonals when an orthogonal neighbor already bridges the corner!
        if (dx !== 0 && dy !== 0) {
          if (isLinkNode(gx + dx, gy) || isLinkNode(gx, gy + dy)) {
            continue;
          }
        }

        const { wx: nwx, wy: nwy } = this.gridToWorld(nx, ny);
        const mx = (wx + nwx) * 0.5;
        const my = (wy + nwy) * 0.5;

        // Soft, subtle cobblestone trail
        ctx.strokeStyle = "rgba(15, 23, 42, 0.20)";
        ctx.lineWidth = 4.2;
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(wx, wy);
        ctx.lineTo(mx, my);
        ctx.stroke();

        ctx.strokeStyle = "rgba(226, 232, 240, 0.30)";
        ctx.lineWidth = 2.1;
        ctx.setLineDash([3.5, 3.5]);
        ctx.beginPath();
        ctx.moveTo(wx, wy);
        ctx.lineTo(mx, my);
        ctx.stroke();
      }
    }

    ctx.setLineDash([]);
    ctx.fillStyle = "rgba(226, 232, 240, 0.26)";
    ctx.beginPath();
    ctx.ellipse(wx, wy, 3.2, 1.8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  _drawTooltipBubble(ctx, wx, tipY, title, subText, borderColor, popCity = null) {
    ctx.save();
    ctx.font = "800 11px -apple-system, BlinkMacSystemFont, sans-serif";
    const titleW = ctx.measureText(title).width;
    let subW = 0;
    if (subText) {
      ctx.font = "700 9.5px -apple-system, BlinkMacSystemFont, sans-serif";
      subW = ctx.measureText(subText).width;
    }

    const padX = 12;
    const boxW = Math.max(64, Math.max(titleW, subW) + padX * 2);
    const hasPop = Boolean(popCity && popCity.owner);
    const boxH = 20 + (subText ? 12 : 0) + (hasPop ? 8 : 0);
    const arrowH = 6;
    const boxX = wx - boxW / 2;
    const boxY = tipY - arrowH - boxH;

    ctx.shadowColor = "rgba(0, 0, 0, 0.65)";
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 3;

    const r = 5;
    ctx.fillStyle = "rgba(11, 19, 36, 0.95)";
    ctx.strokeStyle = borderColor || "#93c5fd";
    ctx.lineWidth = 1.8;

    ctx.beginPath();
    ctx.moveTo(boxX + r, boxY);
    ctx.lineTo(boxX + boxW - r, boxY);
    ctx.quadraticCurveTo(boxX + boxW, boxY, boxX + boxW, boxY + r);
    ctx.lineTo(boxX + boxW, boxY + boxH - r);
    ctx.quadraticCurveTo(boxX + boxW, boxY + boxH, boxX + boxW - r, boxY + boxH);
    ctx.lineTo(wx + 6, boxY + boxH);
    ctx.lineTo(wx, tipY);
    ctx.lineTo(wx - 6, boxY + boxH);
    ctx.lineTo(boxX + r, boxY + boxH);
    ctx.quadraticCurveTo(boxX, boxY + boxH, boxX, boxY + boxH - r);
    ctx.lineTo(boxX, boxY + r);
    ctx.quadraticCurveTo(boxX, boxY, boxX + r, boxY);
    ctx.closePath();
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.stroke();

    ctx.fillStyle = "#f8fafc";
    ctx.font = "800 11px -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(title, wx, boxY + 11);

    if (subText) {
      ctx.fillStyle = "#cbd5e1";
      ctx.font = "700 9.5px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.fillText(subText, wx, boxY + 23);
    }

    if (hasPop) {
      const segs = popCity.pop_needed;
      const barW = Math.min(boxW - 16, Math.max(36, segs * 10));
      const segW = (barW - (segs - 1) * 2) / segs;
      const startX = wx - barW / 2;
      const barY = boxY + boxH - 7;
      for (let i = 0; i < segs; i++) {
        ctx.fillStyle = i < popCity.pop ? "#38bdf8" : "rgba(148, 163, 184, 0.32)";
        ctx.fillRect(startX + i * (segW + 2), barY, segW, 3.2);
      }
    }

    ctx.restore();
  }

  _drawSelectedTooltipOverlay(ctx, state, selection, cityMap) {
    const gx = selection.x;
    const gy = selection.y;
    if (gx < 0 || gy < 0 || gx >= state.size || gy >= state.size) return;

    // 1. Selected Character / Hero Tooltip
    if (selection.mode === "unit" && selection.unitId) {
      const u = state.units.find((item) => item.id === selection.unitId);
      if (u) {
        const vis = this._ensureUnitVis(u.id, u.x, u.y);
        const { wx, wy } = this.gridToWorld(vis.rx, vis.ry);
        const onCity = cityMap.has(`${Math.round(vis.rx)},${Math.round(vis.ry)}`);
        const baseY = wy - (onCity ? 12 : u.embarked ? -4 : 2);
        const charRenderer = getCharacterRenderer(u);
        const fac = state.factions[u.owner];
        const color = fac ? fac.color : "#93c5fd";
        const isHero = Boolean(u.hero_id);
        const heroSpec = isHero ? this.catalogHeroes[u.hero_id] : null;

        const title =
          isHero && heroSpec
            ? `❖ ${heroSpec.name}`
            : `${u.veteran ? "★ " : ""}${charRenderer.name}${u.embarked ? " (Boat)" : ""}`;
        const sub =
          isHero && heroSpec
            ? `${heroSpec.class_name} • ${u.hp}/${u.max_hp} HP`
            : `${u.hp}/${u.max_hp} HP`;

        this._drawTooltipBubble(
          ctx,
          wx,
          baseY - charRenderer.headBarOffset - 4,
          title,
          sub,
          isHero && heroSpec ? heroSpec.aura : color
        );
        return;
      }
    }

    const tile = state.tiles[gy]?.[gx];
    if (!tile || tile.t === "void") return;
    const { wx, wy } = this.gridToWorld(gx, gy);

    // 2. Selected City / Neutral Village Tooltip
    const city = cityMap.get(`${gx},${gy}`);
    if (city && (selection.mode === "city" || !selection.unitId)) {
      const ownerColor =
        city.owner && state.factions[city.owner]
          ? state.factions[city.owner].color
          : "#94a3b8";
      const linkBadge = !city.is_capital && city.connected ? " 🔗" : "";
      const title = (city.is_capital ? `👑 ${city.name}` : `🏰 ${city.name}`) + linkBadge;
      const sub = city.owner
        ? `Lv.${city.level} • Units ${city.unit_count}/${city.unit_cap}`
        : "Neutral Village";
      const levelLift = city.owner ? 42 + Math.min(3, city.level - 1) * 7 : 32;
      this._drawTooltipBubble(ctx, wx, wy - levelLift, title, sub, ownerColor, city);
      return;
    }

    // 3. Selected Building / Ruin Tooltip (Hero Sanctum, Farm, Mine, Lumber Hut, Port, Ruin)
    const ownerColor =
      tile.o && state.factions[tile.o] ? state.factions[tile.o].color : "#c084fc";

    if (tile.b === "hero_sanctum") {
      this._drawTooltipBubble(
        ctx,
        wx,
        wy - 30,
        "🏛️ Hero Sanctum",
        "Summons Unique Realm Heroes",
        ownerColor
      );
    } else if (tile.b === "farm") {
      this._drawTooltipBubble(ctx, wx, wy - 16, "🌾 Farm", "+2 City Pop", ownerColor);
    } else if (tile.b === "lumber_hut") {
      this._drawTooltipBubble(ctx, wx, wy - 16, "🪵 Lumber Hut", "+1 City Pop", ownerColor);
    } else if (tile.b === "mine") {
      this._drawTooltipBubble(ctx, wx, wy - 20, "⚒️ Mine", "+2 City Pop", ownerColor);
    } else if (tile.b === "port") {
      this._drawTooltipBubble(ctx, wx, wy - 14, "⛵ Port", "Naval Embark & Sea Trade", ownerColor);
    } else if (tile.ruin) {
      this._drawTooltipBubble(ctx, wx, wy - 24, "🏛️ Ancient Ruins", "Explore with Unit", "#fde047");
    }
  }

  _drawHeroSanctum(ctx, wx, wy, ownerColor) {
    ctx.save();
    drawIsoBox(ctx, wx, wy + 5, 22, 12, 5, "#475569");
    drawIsoBox(ctx, wx, wy + 1, 16, 9, 5, "#94a3b8");

    const pulse = 0.65 + 0.3 * Math.sin(this.time * 3.8);
    ctx.strokeStyle = ownerColor || "#c084fc";
    ctx.globalAlpha = pulse;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(wx, wy - 4, 11, 5.5, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;

    for (const [ox, oy] of [
      [0, -8],
      [-12, -1],
      [12, -1],
      [0, 6],
    ]) {
      drawIsoBox(ctx, wx + ox, wy + oy, 3.6, 2.2, 13, "#cbd5e1");
      ctx.fillStyle = "#facc15";
      ctx.beginPath();
      ctx.arc(wx + ox, wy + oy - 13.5, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }

    const bob = Math.sin(this.time * 3.2) * 2.8;
    const cy = wy - 18 + bob;
    ctx.fillStyle = ownerColor || "#a855f7";
    ctx.beginPath();
    ctx.moveTo(wx, cy - 8);
    ctx.lineTo(wx + 5.5, cy);
    ctx.lineTo(wx, cy + 8);
    ctx.lineTo(wx - 5.5, cy);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "#fef08a";
    ctx.lineWidth = 1.4;
    ctx.stroke();

    const orbAng = this.time * 2.8;
    ctx.fillStyle = "#fde047";
    ctx.beginPath();
    ctx.arc(wx + Math.cos(orbAng) * 10, cy + Math.sin(orbAng) * 4, 2.0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  _drawTileFeatures(ctx, wx, wy, tile, gx, gy, tribeId, ownerColor = "#c084fc") {
    const tribeRenderer = getTribeRenderer(tribeId);
    const windSway = Math.sin(this.time * 2.0 + gx * 0.65 + gy * 0.45) * 0.11;

    if (tile.t === "forest") {
      this._drawSwayingTree(ctx, tribeRenderer, wx - 11, wy - 3, 0.85, windSway);
      this._drawSwayingTree(ctx, tribeRenderer, wx + 10, wy - 1, 0.92, windSway * 1.15);
      if (!tile.b && !tile.rd) {
        this._drawSwayingTree(ctx, tribeRenderer, wx, wy + 5, 1.0, windSway * 0.9);
      }
    } else if (tile.t === "swamp") {
      ctx.fillStyle = "rgba(14, 165, 233, 0.35)";
      ctx.beginPath();
      ctx.ellipse(wx, wy + 2, 13, 6, 0, 0, Math.PI * 2);
      ctx.fill();

      const bubProg = ((this.time * 0.9 + gx * 0.3 + gy * 0.7) % 1);
      ctx.strokeStyle = `rgba(163, 230, 53, ${(1 - bubProg).toFixed(2)})`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(wx - 2, wy + 2, 1.5 + bubProg * 4.5, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = "#84cc16";
      ctx.lineWidth = 1.8;
      for (const ox of [-9, 7]) {
        ctx.beginPath();
        ctx.moveTo(wx + ox, wy + 3);
        ctx.lineTo(wx + ox + windSway * 14, wy - 7);
        ctx.stroke();
      }
    } else if (tile.t === "mountain") {
      const mtnImg = this.sprites.getPropSprite("mountain");
      if (!drawCenteredSprite(ctx, mtnImg, wx, wy + 13, 66, 62)) {
        this._drawFallbackMountain(ctx, wx, wy);
      }
    }

    if (tile.b === "hero_sanctum") {
      this._drawHeroSanctum(ctx, wx, wy, ownerColor);
    } else if (tile.b === "farm") {
      ctx.fillStyle = "#eab308";
      ctx.beginPath();
      ctx.moveTo(wx, wy - 10);
      ctx.lineTo(wx + 20, wy);
      ctx.lineTo(wx, wy + 10);
      ctx.lineTo(wx - 20, wy);
      ctx.closePath();
      ctx.fill();
      drawIsoBox(ctx, wx - 4, wy - 2, 10, 7, 8, "#ef4444");
    } else if (tile.b === "lumber_hut") {
      drawIsoBox(ctx, wx + 2, wy + 4, 12, 8, 8, "#b45309");
    } else if (tile.b === "mine") {
      drawIsoBox(ctx, wx + 6, wy + 5, 11, 7, 8, "#fbbf24");
      const smokeP = (this.time * 12 + gx * 5 + gy * 9) % 16;
      ctx.fillStyle = `rgba(226, 232, 240, ${(0.55 * (1 - smokeP / 16)).toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(wx + 6 + Math.sin(this.time * 2 + gx) * 2, wy - 5 - smokeP, 2.2 + smokeP * 0.1, 0, Math.PI * 2);
      ctx.fill();
    } else if (tile.b === "port") {
      drawIsoBox(ctx, wx, wy + 2, 16, 9, 4, "#92400e");
    }

    if (tile.r === "fruit") {
      for (const [ox, oy] of [
        [-7, 1],
        [6, 3],
        [0, -3],
      ]) {
        ctx.fillStyle = "#15803d";
        ctx.beginPath();
        ctx.arc(wx + ox, wy + oy, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#ec4899";
        ctx.beginPath();
        ctx.arc(wx + ox + 1, wy + oy - 1.5, 2.3, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (tile.r === "oasis") {
      ctx.fillStyle = "#06b6d4";
      ctx.beginPath();
      ctx.ellipse(wx, wy + 2, 11, 5.5, 0, 0, Math.PI * 2);
      ctx.fill();
      this._drawSwayingTree(ctx, tribeRenderer, wx + 7, wy - 1, 0.72, windSway);
    } else if (tile.r === "crop") {
      ctx.strokeStyle = "#facc15";
      ctx.lineWidth = 2;
      for (let i = -8; i <= 8; i += 4) {
        ctx.beginPath();
        ctx.moveTo(wx + i, wy + 4);
        ctx.lineTo(wx + i + 1 + windSway * 16, wy - 6);
        ctx.stroke();
      }
    } else if (tile.r === "game") {
      const grazeBob = Math.abs(Math.sin(this.time * 2.2 + gx + gy)) * 1.5;
      ctx.fillStyle = "#d97706";
      ctx.fillRect(wx - 5, wy - 2 - grazeBob, 9, 5);
      ctx.fillRect(wx + 2, wy - 7 - grazeBob, 4, 6);
      ctx.strokeStyle = "#fef3c7";
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(wx + 4, wy - 7 - grazeBob);
      ctx.lineTo(wx + 7, wy - 11 - grazeBob);
      ctx.stroke();
    } else if (tile.r === "ore") {
      const glint = 0.65 + 0.35 * Math.sin(this.time * 3.5 + gx * 2 + gy);
      ctx.fillStyle = `rgba(250, 204, 21, ${glint.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(wx - 6, wy - 6, 3.2, 0, Math.PI * 2);
      ctx.arc(wx + 7, wy - 3, 2.8, 0, Math.PI * 2);
      ctx.fill();
    } else if (tile.r === "fish") {
      const hop = Math.sin(this.time * 3.2 + gx + gy) * 2.8;
      ctx.strokeStyle = "#bae6fd";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(wx, wy + 2 + hop, 6, Math.PI * 1.1, Math.PI * 1.9);
      ctx.stroke();
    }

    if (tile.ruin) {
      const ruinImg = this.sprites.getPropSprite("ruin");
      const bob = Math.sin(this.time * 2.5 + gx) * 1.8;
      if (!drawCenteredSprite(ctx, ruinImg, wx, wy + 10 + bob, 52, 52)) {
        drawIsoBox(ctx, wx - 7, wy + 1, 6, 4, 14, "#cbd5e1");
        drawIsoBox(ctx, wx + 7, wy - 1, 6, 4, 11, "#94a3b8");
      }
      // Orbiting mystic dust mote around Ancient Ruins
      const mAng = this.time * 2.1 + gx + gy;
      ctx.fillStyle = "#fde047";
      ctx.beginPath();
      ctx.arc(wx + Math.cos(mAng) * 12, wy - 8 + Math.sin(mAng) * 5, 1.9, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  _drawFallbackMountain(ctx, wx, wy) {
    const peakY = wy - 30;
    ctx.fillStyle = "#9ca3af";
    ctx.beginPath();
    ctx.moveTo(wx, peakY);
    ctx.lineTo(wx - 24, wy + 3);
    ctx.lineTo(wx, wy + 11);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "#4b5563";
    ctx.beginPath();
    ctx.moveTo(wx, peakY);
    ctx.lineTo(wx + 24, wy + 3);
    ctx.lineTo(wx, wy + 11);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "#f8fafc";
    ctx.beginPath();
    ctx.moveTo(wx, peakY);
    ctx.lineTo(wx - 9, peakY + 12);
    ctx.lineTo(wx, peakY + 15);
    ctx.lineTo(wx + 9, peakY + 12);
    ctx.closePath();
    ctx.fill();
  }

  _drawCityBanner(ctx, wx, wy, city, color) {
    ctx.save();
    const linkBadge = !city.is_capital && city.connected ? " 🔗" : "";
    const label = (city.is_capital ? `👑 ${city.name}` : city.name) + linkBadge;
    ctx.font = "800 11px -apple-system, BlinkMacSystemFont, sans-serif";
    const tw = Math.max(54, ctx.measureText(label).width + 14);

    ctx.fillStyle = "rgba(15, 23, 42, 0.9)";
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.roundRect(wx - tw / 2, wy - 8, tw, 17, 4);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#f8fafc";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, wx, wy + 0.5);

    if (city.owner) {
      const segs = city.pop_needed;
      const barW = Math.min(62, Math.max(36, segs * 10));
      const segW = (barW - (segs - 1) * 2) / segs;
      const startX = wx - barW / 2;
      const barY = wy + 11;

      for (let i = 0; i < segs; i++) {
        ctx.fillStyle = i < city.pop ? "#38bdf8" : "rgba(148, 163, 184, 0.32)";
        ctx.fillRect(startX + i * (segW + 2), barY, segW, 3.5);
      }
    }
    ctx.restore();
  }

  // ------------------------------------------------------------------
  // Character / Hero Renderer: Directional Facing, Walk Cycle, Idle & Combat
  // ------------------------------------------------------------------
  _drawUnitWithClass(ctx, wx, wy, u, vis, tribeId, color, isSelected, isTarget, isMine) {
    const charRenderer = getCharacterRenderer(u);
    const isHero = Boolean(u.hero_id);
    const heroSpec = isHero ? this.catalogHeroes[u.hero_id] : null;

    // 1. Compute active animation offsets (Melee Lunge, Hit Shake, Cast Leap, Walk Bounce, Idle Breathing)
    let animOffsetX = 0;
    let animOffsetY = 0;
    let scaleX = 1;
    let scaleY = 1;
    let bodyTilt = 0;
    const isMoving = vis.moveTime > 0;

    if (vis.lunge) {
      const lCurve = Math.sin((vis.lunge.t / vis.lunge.dur) * Math.PI);
      animOffsetX += vis.lunge.dx * lCurve;
      animOffsetY += vis.lunge.dy * lCurve - lCurve * 5;
      bodyTilt += (vis.facingX >= 0 ? 0.16 : -0.16) * lCurve;
    }

    if (vis.hitTimer > 0) {
      animOffsetX += Math.sin(this.time * 55) * 4.5 * (vis.hitTimer / 0.32);
    }

    if (vis.castAnim) {
      const cCurve = Math.sin((vis.castAnim.t / vis.castAnim.dur) * Math.PI);
      animOffsetY -= cCurve * 13;
      scaleX = 1 + cCurve * 0.08;
      scaleY = 1 + cCurve * 0.08;
    } else if (isMoving) {
      // Rhythmic walk/gallop bounce + directional up/down perspective posture!
      const stride = Math.sin(vis.moveTime * 19);
      animOffsetY -= Math.abs(stride) * 6.5;
      bodyTilt += stride * 0.10;

      if (vis.dir === "up") {
        // Moving Up (away up-screen): slight compact upward climb lean
        scaleY = 0.95 + Math.abs(stride) * 0.05;
      } else if (vis.dir === "down") {
        // Moving Down (toward camera): forward charge expansion
        scaleY = 1.05 - Math.abs(stride) * 0.04;
      } else {
        scaleX = 1 + Math.abs(stride) * 0.03;
        scaleY = 1 - Math.abs(stride) * 0.03;
      }
    } else {
      // Living Idle Breathing & Gentle Stance Sway
      const breath = Math.sin(this.time * 3.1 + vis.phase);
      scaleX = 1 - breath * 0.024;
      scaleY = 1 + breath * 0.036;
      bodyTilt = Math.sin(this.time * 1.6 + vis.phase) * 0.022;
    }

    const drawX = wx + animOffsetX;
    const drawY = wy + animOffsetY;

    ctx.save();

    // Selection & Target Rings (stay anchored at ground plane)
    if (isSelected) {
      const selPulse = 1 + Math.sin(this.time * 5) * 0.06;
      ctx.strokeStyle = "#facc15";
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.ellipse(wx + animOffsetX, wy + 3, 20 * selPulse, 11 * selPulse, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (isTarget) {
      const pulse = 1 + Math.sin(this.time * 8) * 0.15;
      ctx.strokeStyle = "#ef4444";
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.ellipse(wx, wy + 3, 20 * pulse, 11 * pulse, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (isMine && u.cd_rem <= 0.05) {
      // Subtle ready-unit idle ground pulse
      const rPulse = 0.25 + 0.18 * Math.sin(this.time * 3.6 + vis.phase);
      ctx.strokeStyle = `rgba(52, 211, 153, ${rPulse.toFixed(2)})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.ellipse(wx + animOffsetX, wy + 4, 15.5, 8, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Ground drop shadow (shrinks slightly when jumping/flying!)
    const shadowScale = Math.max(0.68, 1 + animOffsetY * 0.02);
    ctx.fillStyle = "rgba(0,0,0,0.36)";
    ctx.beginPath();
    ctx.ellipse(wx + animOffsetX, wy + 4, 13 * shadowScale, 6.5 * shadowScale, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.78;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.ellipse(wx + animOffsetX, wy + 4, 13, 6.5, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;

    // Directional Stride Indicator Chevron when actively moving Left / Right / Up / Down!
    if (isMoving) {
      this._drawDirectionalChevron(ctx, wx + animOffsetX, wy + 4, vis.dir, color);
    }

    // Hero rotating ground sigil (drawn flat on ground before sprite mirror/tilt)
    if (isHero && !u.embarked) {
      HERO_RENDERER.drawGroundAura(ctx, wx + animOffsetX, wy, heroSpec, this.time);
    }

    // Apply Directional Facing (`facingX` left/right mirror) + Idle/Walk/Lunge Body Transform!
    ctx.save();
    ctx.translate(drawX, drawY + 4);
    ctx.rotate(bodyTilt);
    ctx.scale(vis.facingX * scaleX, scaleY);
    if (vis.hitTimer > 0) {
      ctx.filter = "brightness(1.85) saturate(1.4)";
    }

    if (isHero && !u.embarked) {
      HERO_RENDERER.drawHeroBody(
        ctx,
        0,
        -4,
        u,
        color,
        heroSpec,
        this.sprites,
        this.time,
        vis.phase
      );
    } else {
      charRenderer.draw(ctx, 0, -4, u, tribeId, color, this.sprites);
    }
    ctx.restore();

    // Overhead HP Bar & Cooldown Ring (never flipped horizontally!)
    const headTop = drawY - charRenderer.headBarOffset;
    const hpRatio = Math.max(0, Math.min(1, u.hp / Math.max(1, u.max_hp)));

    ctx.fillStyle = "rgba(15, 23, 42, 0.9)";
    ctx.fillRect(drawX - 15, headTop, 30, 5.5);
    ctx.fillStyle =
      u.hp > u.max_hp
        ? "#38bdf8"
        : hpRatio > 0.5
          ? "#4ade80"
          : hpRatio > 0.25
            ? "#facc15"
            : "#ef4444";
    ctx.fillRect(drawX - 14, headTop + 1, 28 * hpRatio, 3.5);

    if (u.cd_rem > 0.05 && u.cd_total > 0) {
      const frac = Math.min(1, u.cd_rem / u.cd_total);
      ctx.strokeStyle = "rgba(255,255,255,0.28)";
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(drawX + 21, headTop + 2.5, 4.6, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = "#facc15";
      ctx.beginPath();
      ctx.arc(
        drawX + 21,
        headTop + 2.5,
        4.6,
        -Math.PI / 2,
        -Math.PI / 2 + Math.PI * 2 * (1 - frac)
      );
      ctx.stroke();
    } else if (isMine) {
      ctx.fillStyle = "#34d399";
      ctx.beginPath();
      ctx.arc(drawX + 21, headTop + 2.5, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    if (isHero) {
      ctx.fillStyle = (heroSpec && heroSpec.aura) || "#facc15";
      ctx.font = "900 11px sans-serif";
      ctx.fillText("❖", drawX - 25, headTop + 6);
    } else if (u.veteran) {
      ctx.fillStyle = "#facc15";
      ctx.font = "900 10px sans-serif";
      ctx.fillText("★", drawX - 22, headTop + 6);
    }

    ctx.restore();
  }

  _drawDirectionalChevron(ctx, cx, cy, dir, color) {
    ctx.save();
    ctx.strokeStyle = "#fef08a";
    ctx.fillStyle = color;
    ctx.lineWidth = 2;
    ctx.globalAlpha = 0.85;

    let ox = 0;
    let oy = 0;
    if (dir === "left") ox = -17;
    else if (dir === "right") ox = 17;
    else if (dir === "up") oy = -10;
    else if (dir === "down") oy = 10;

    ctx.translate(cx + ox, cy + oy);
    if (dir === "left") ctx.rotate(Math.PI);
    else if (dir === "up") ctx.rotate(-Math.PI / 2);
    else if (dir === "down") ctx.rotate(Math.PI / 2);

    ctx.beginPath();
    ctx.moveTo(5, 0);
    ctx.lineTo(-3, -3.5);
    ctx.lineTo(-1, 0);
    ctx.lineTo(-3, 3.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}
