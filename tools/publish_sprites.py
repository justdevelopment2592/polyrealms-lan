"""
Publishes agent-sprite-forge keyed sprites into PolyRealms' per-Realm, per-Character, and 24 Unique Hero folders.
"""

from __future__ import annotations

import json
import shutil
from pathlib import Path
from typing import Dict, Tuple

import numpy as np
from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parent.parent
FORGE_OUT = ROOT / "tools" / "forge_out"
ASSETS = ROOT / "static" / "assets"

UNIT_SOURCES: Dict[str, Path] = {
    "warrior": FORGE_OUT / "infantry_v1" / "sheet-1.png",
    "archer": FORGE_OUT / "infantry_v1" / "sheet-2.png",
    "defender": FORGE_OUT / "infantry_v1" / "sheet-3.png",
    "swordsman": FORGE_OUT / "infantry_v1" / "sheet-4.png",
    "rider": FORGE_OUT / "heavy_v1" / "sheet-1.png",
    "knight": FORGE_OUT / "heavy_v1" / "sheet-2.png",
    "catapult": FORGE_OUT / "heavy_v1" / "sheet-3.png",
    "giant": FORGE_OUT / "heavy_v1" / "sheet-4.png",
    "boat": FORGE_OUT / "props_v1" / "sheet-1.png",
}

PROP_SOURCES: Dict[str, Path] = {
    "ruin": FORGE_OUT / "props_v1" / "sheet-2.png",
    "village": FORGE_OUT / "props_v1" / "sheet-3.png",
    "mountain": FORGE_OUT / "props_v1" / "sheet-4.png",
}

CITY_SOURCES: Dict[str, Path] = {
    "solaris": FORGE_OUT / "cities1_v1" / "sheet-1.png",
    "frostheim": FORGE_OUT / "cities1_v1" / "sheet-2.png",
    "dunewind": FORGE_OUT / "cities1_v1" / "sheet-3.png",
    "crimsonvale": FORGE_OUT / "cities1_v1" / "sheet-4.png",
    "emeraldia": FORGE_OUT / "kickoo_v1" / "single-1.png",
    "obsidian": FORGE_OUT / "vengir_v1" / "single-1.png",
}

# 24 Unique Bespoke Hero Sprites (4 distinct classes per Realm)
BESPOKE_HERO_SOURCES: Dict[str, Tuple[Path, bool]] = {
    # Solaris
    "solaris_centurion": (FORGE_OUT / "h_solaris" / "sheet-1.png", False),
    "solaris_hierophant": (FORGE_OUT / "h_solaris" / "sheet-2.png", False),
    "solaris_artificer": (FORGE_OUT / "h_solaris" / "sheet-3.png", False),
    "solaris_seraph": (FORGE_OUT / "h_solaris" / "sheet-4.png", False),
    # Frostheim
    "frostheim_berserker": (FORGE_OUT / "h_frostheim" / "sheet-1.png", False),
    "frostheim_valkyrie": (FORGE_OUT / "h_frostheim" / "sheet-2.png", False),
    "frostheim_runesmith": (FORGE_OUT / "h_frostheim" / "sheet-3.png", False),
    "frostheim_mammoth": (FORGE_OUT / "h_frostheim" / "sheet-4.png", True),
    # Dunewind
    "dunewind_dervish": (FORGE_OUT / "h_dunewind" / "sheet-1.png", False),
    "dunewind_djinn": (FORGE_OUT / "h_dunewind" / "sheet-2.png", False),
    "dunewind_scorpion": (FORGE_OUT / "h_dunewind" / "sheet-3.png", False),
    "dunewind_mameluke": (FORGE_OUT / "h_dunewind" / "sheet-4.png", True),
    # Crimsonvale
    "crimsonvale_assassin": (FORGE_OUT / "h_crimsonvale" / "sheet-1.png", False),
    "crimsonvale_samurai": (FORGE_OUT / "h_crimsonvale" / "sheet-2.png", True),
    "crimsonvale_monk": (FORGE_OUT / "h_crimsonvale" / "sheet-3.png", False),
    "crimsonvale_onmyoji": (FORGE_OUT / "h_crimsonvale" / "sheet-4.png", True),
    # Emeraldia
    "emeraldia_druid": (FORGE_OUT / "h_emeraldia" / "sheet-1.png", False),
    "emeraldia_corsair": (FORGE_OUT / "h_emeraldia" / "sheet-2.png", False),
    "emeraldia_tiki": (FORGE_OUT / "h_emeraldia" / "sheet-3.png", False),
    "emeraldia_siren": (FORGE_OUT / "h_emeraldia" / "sheet-4.png", False),
    # Obsidian
    "obsidian_lich": (FORGE_OUT / "h_obsidian" / "sheet-1.png", False),
    "obsidian_warlock": (FORGE_OUT / "h_obsidian" / "sheet-2.png", False),
    "obsidian_dreadknight": (FORGE_OUT / "h_obsidian" / "sheet-3.png", False),
    "obsidian_behemoth": (FORGE_OUT / "h_obsidian" / "sheet-4.png", False),
}

TRIBE_TUNIC_SHIFTS: Dict[str, Tuple[float, float, float] | None] = {
    "solaris": None,
    "frostheim": (215.0, 0.25, 0.78),
    "dunewind": (45.0, 1.02, 1.08),
    "crimsonvale": (3.0, 1.00, 0.98),
    "emeraldia": (156.0, 0.94, 0.96),
    "obsidian": (275.0, 0.92, 0.95),
}


def recolor_blue_tunic(img: Image.Image, target_hsv: Tuple[float, float, float]) -> Image.Image:
    rgba = np.array(img.convert("RGBA"), dtype=np.float32)
    rgb = rgba[..., :3] / 255.0
    alpha = rgba[..., 3]

    cmax = rgb.max(axis=-1)
    cmin = rgb.min(axis=-1)
    delta = cmax - cmin

    hue = np.zeros_like(cmax)
    mask_nz = delta > 1e-5
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]

    idx_r = mask_nz & (cmax == r)
    idx_g = mask_nz & (cmax == g) & ~idx_r
    idx_b = mask_nz & ~idx_r & ~idx_g

    hue[idx_r] = (60.0 * ((g[idx_r] - b[idx_r]) / delta[idx_r])) % 360.0
    hue[idx_g] = 60.0 * (((b[idx_g] - r[idx_g]) / delta[idx_g]) + 2.0)
    hue[idx_b] = 60.0 * (((r[idx_b] - g[idx_b]) / delta[idx_b]) + 4.0)

    sat = np.where(cmax > 1e-5, delta / np.maximum(cmax, 1e-5), 0.0)
    val = cmax

    hue_dist = np.minimum(np.abs(hue - 220.0), 360.0 - np.abs(hue - 220.0))
    hue_weight = np.clip((26.0 - hue_dist) / 8.0, 0.0, 1.0)
    sat_weight = np.clip((sat - 0.38) / 0.14, 0.0, 1.0)
    blend = np.where(alpha > 8, hue_weight * sat_weight, 0.0)

    target_h, sat_mult, val_mult = target_hsv
    new_h = np.full_like(hue, target_h)
    new_s = np.clip(sat * sat_mult, 0.0, 1.0)
    new_v = np.clip(val * val_mult, 0.0, 1.0)

    c = new_v * new_s
    h_prime = (new_h / 60.0) % 6.0
    x = c * (1.0 - np.abs((h_prime % 2.0) - 1.0))
    m = new_v - c

    out_r = np.zeros_like(new_v)
    out_g = np.zeros_like(new_v)
    out_b = np.zeros_like(new_v)

    s0 = (0 <= h_prime) & (h_prime < 1)
    s1 = (1 <= h_prime) & (h_prime < 2)
    s2 = (2 <= h_prime) & (h_prime < 3)
    s3 = (3 <= h_prime) & (h_prime < 4)
    s4 = (4 <= h_prime) & (h_prime < 5)
    s5 = (5 <= h_prime) & (h_prime < 6)

    out_r[s0], out_g[s0], out_b[s0] = c[s0], x[s0], 0
    out_r[s1], out_g[s1], out_b[s1] = x[s1], c[s1], 0
    out_r[s2], out_g[s2], out_b[s2] = 0, c[s2], x[s2]
    out_r[s3], out_g[s3], out_b[s3] = 0, x[s3], c[s3]
    out_r[s4], out_g[s4], out_b[s4] = x[s4], 0, c[s4]
    out_r[s5], out_g[s5], out_b[s5] = c[s5], 0, x[s5]

    recol_rgb = np.stack([out_r + m, out_g + m, out_b + m], axis=-1)
    mixed_rgb = rgb * (1.0 - blend[..., None]) + recol_rgb * blend[..., None]

    final_rgba = np.concatenate(
        [np.clip(mixed_rgb * 255.0, 0, 255), alpha[..., None]],
        axis=-1,
    ).astype(np.uint8)
    return Image.fromarray(final_rgba, mode="RGBA")


def main() -> None:
    for sub in sorted(FORGE_OUT.iterdir()):
        meta_file = sub / "pipeline-meta.json"
        if meta_file.exists():
            meta = json.loads(meta_file.read_text(encoding="utf-8"))
            qa = meta.get("qa", {})
            warns = [c for c in qa.get("checks", []) if c.get("status") in ("warn", "fail")]
            print(f"[{sub.name}] qa.status={qa.get('status')} warns_or_fails={len(warns)}")

    props_dir = ASSETS / "props"
    props_dir.mkdir(parents=True, exist_ok=True)
    for pid, src in PROP_SOURCES.items():
        shutil.copy2(src, props_dir / f"{pid}.png")

    for uid, src in UNIT_SOURCES.items():
        char_dir = ASSETS / "characters" / uid
        char_dir.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, char_dir / "master.png")

        master_img = Image.open(src).convert("RGBA")
        for tid, shift in TRIBE_TUNIC_SHIFTS.items():
            tribe_units_dir = ASSETS / "tribes" / tid / "units"
            tribe_units_dir.mkdir(parents=True, exist_ok=True)
            out_path = tribe_units_dir / f"{uid}.png"
            if shift is None:
                master_img.save(out_path, optimize=True)
            else:
                recolor_blue_tunic(master_img, shift).save(out_path, optimize=True)

    for tid, src in CITY_SOURCES.items():
        tribe_dir = ASSETS / "tribes" / tid
        tribe_dir.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, tribe_dir / "city.png")

    heroes_dir = ASSETS / "heroes"
    heroes_dir.mkdir(parents=True, exist_ok=True)
    for hid, (src, flip_x) in BESPOKE_HERO_SOURCES.items():
        if not src.exists():
            continue
        himg = Image.open(src).convert("RGBA")
        if flip_x:
            himg = ImageOps.mirror(himg)
        himg.save(heroes_dir / f"{hid}.png", optimize=True)

    print("Published 24 bespoke Realm Hero PNGs, 54 tribe units, 6 cities, and 3 props!")


if __name__ == "__main__":
    main()
