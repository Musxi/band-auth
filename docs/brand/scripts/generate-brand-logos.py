#!/usr/bin/env python3
"""
Official pure-vector logo generator for the api.band product family.

Generates production SVG assets (light, dark, black, white, mono, horizontal lockups)
with pure outlined <path> geometry (zero <text>, true fill-rule="evenodd" knockouts
for monochrome marks, no unexpanded strokes) and optional 2x brand showcase rendering.

Usage:
  python3 docs/brand/scripts/generate-brand-logos.py
  python3 docs/brand/scripts/generate-brand-logos.py --subs api auth feed --showcase
  python3 docs/brand/scripts/generate-brand-logos.py --sub ai --light "#6D28D9" --dark "#8B5CF6" --dark-top-fg "#C4B5FD"
"""

from __future__ import annotations

import argparse
import base64
import html
import json
import math
import re
import shutil
import struct
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path

DEFAULT_OUT_ROOT = Path(__file__).resolve().parent.parent / "logos"
CHROME_BIN = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"


@dataclass(frozen=True)
class BrandPalette:
    """Scheme-4 dual-theme color definition for an api.band sub-product."""

    sub: str
    domain: str
    light_base: str
    light_top_bg: str
    light_top_fg: str
    light_bot_fg: str
    dark_base: str
    dark_top_bg: str
    dark_top_fg: str
    dark_bot_fg: str
    light_domain_fg: str = "#0F172A"
    dark_domain_fg: str = "#FFFFFF"
    display_name: str = ""

    @property
    def app_name(self) -> str:
        return self.display_name or f"Band {self.sub.capitalize()}"


BUILTIN_PALETTES: dict[str, BrandPalette] = {
    "api": BrandPalette(
        sub="api",
        domain="api.band",
        light_base="#1D4ED8",
        light_top_bg="#FFFFFF",
        light_top_fg="#1D4ED8",
        light_bot_fg="#FFFFFF",
        dark_base="#3B82F6",
        dark_top_bg="#0B1120",
        dark_top_fg="#93C5FD",
        dark_bot_fg="#FFFFFF",
        display_name="Band API",
    ),
    "auth": BrandPalette(
        sub="auth",
        domain="auth.api.band",
        light_base="#0F766E",
        light_top_bg="#FFFFFF",
        light_top_fg="#0F766E",
        light_bot_fg="#FFFFFF",
        dark_base="#14B8A6",
        dark_top_bg="#0B1120",
        dark_top_fg="#5EEAD4",
        dark_bot_fg="#FFFFFF",
        display_name="Band Auth",
    ),
    "feed": BrandPalette(
        sub="feed",
        domain="feed.api.band",
        light_base="#C2410C",
        light_top_bg="#FFFFFF",
        light_top_fg="#C2410C",
        light_bot_fg="#FFFFFF",
        dark_base="#F97316",
        dark_top_bg="#0B1120",
        dark_top_fg="#FDBA74",
        dark_bot_fg="#FFFFFF",
        display_name="Band Feed",
    ),
}

# Reserved future family slots (usable directly via --subs ai mail pay)
RESERVED_PALETTES: dict[str, BrandPalette] = {
    "ai": BrandPalette(
        sub="ai",
        domain="ai.api.band",
        light_base="#6D28D9",
        light_top_bg="#FFFFFF",
        light_top_fg="#6D28D9",
        light_bot_fg="#FFFFFF",
        dark_base="#8B5CF6",
        dark_top_bg="#0B1120",
        dark_top_fg="#C4B5FD",
        dark_bot_fg="#FFFFFF",
        display_name="Band AI",
    ),
    "mail": BrandPalette(
        sub="mail",
        domain="mail.api.band",
        light_base="#0369A1",
        light_top_bg="#FFFFFF",
        light_top_fg="#0369A1",
        light_bot_fg="#FFFFFF",
        dark_base="#0EA5E9",
        dark_top_bg="#0B1120",
        dark_top_fg="#7DD3FC",
        dark_bot_fg="#FFFFFF",
        display_name="Band Mail",
    ),
    "pay": BrandPalette(
        sub="pay",
        domain="pay.api.band",
        light_base="#047857",
        light_top_bg="#FFFFFF",
        light_top_fg="#047857",
        light_bot_fg="#FFFFFF",
        dark_base="#10B981",
        dark_top_bg="#0B1120",
        dark_top_fg="#6EE7B7",
        dark_bot_fg="#FFFFFF",
        display_name="Band Pay",
    ),
}


def fmt(v: float) -> str:
    """Format coordinate to at most 2 decimal places without trailing zeros."""
    s = f"{v:.2f}".rstrip("0").rstrip(".")
    return "0" if s == "-0" else s


def rect_path(x: float, y: float, w: float, h: float, rx: float = 0.0) -> str:
    """Generate a clockwise closed rectangle SVG path (with optional corner radius)."""
    if rx <= 0:
        return f"M{fmt(x)} {fmt(y)} H{fmt(x + w)} V{fmt(y + h)} H{fmt(x)} Z"
    r = min(rx, w / 2, h / 2)
    return (
        f"M{fmt(x + r)} {fmt(y)} "
        f"H{fmt(x + w - r)} "
        f"A{fmt(r)} {fmt(r)} 0 0 1 {fmt(x + w)} {fmt(y + r)} "
        f"V{fmt(y + h - r)} "
        f"A{fmt(r)} {fmt(r)} 0 0 1 {fmt(x + w - r)} {fmt(y + h)} "
        f"H{fmt(x + r)} "
        f"A{fmt(r)} {fmt(r)} 0 0 1 {fmt(x)} {fmt(y + h - r)} "
        f"V{fmt(y + r)} "
        f"A{fmt(r)} {fmt(r)} 0 0 1 {fmt(x + r)} {fmt(y)} Z"
    )


def circle_cw(cx: float, cy: float, r: float) -> str:
    """Generate a clockwise circle subpath."""
    return (
        f"M{fmt(cx)} {fmt(cy - r)} "
        f"A{fmt(r)} {fmt(r)} 0 1 1 {fmt(cx)} {fmt(cy + r)} "
        f"A{fmt(r)} {fmt(r)} 0 1 1 {fmt(cx)} {fmt(cy - r)} Z"
    )


def circle_ccw(cx: float, cy: float, r: float) -> str:
    """Generate a counter-clockwise circle subpath (inner counter hole)."""
    return (
        f"M{fmt(cx)} {fmt(cy - r)} "
        f"A{fmt(r)} {fmt(r)} 0 1 0 {fmt(cx)} {fmt(cy + r)} "
        f"A{fmt(r)} {fmt(r)} 0 1 0 {fmt(cx)} {fmt(cy - r)} Z"
    )


def translate_path(d: str, dx: float, dy: float, scale: float = 1.0) -> str:
    """Transform absolute SVG path commands (M, L, H, V, Q, A, Z) by scale then (dx, dy)."""
    tokens = re.findall(r"[MLHVQAZ]|-?\d+(?:\.\d+)?", d)
    out: list[str] = []
    i = 0
    cmd = ""
    while i < len(tokens):
        t = tokens[i]
        if t in ("M", "L", "H", "V", "Q", "A", "Z"):
            cmd = t
            out.append(cmd)
            i += 1
            continue
        if cmd in ("M", "L"):
            x = float(t) * scale + dx
            y = float(tokens[i + 1]) * scale + dy
            out.append(f"{fmt(x)} {fmt(y)}")
            i += 2
        elif cmd == "Q":
            x1 = float(t) * scale + dx
            y1 = float(tokens[i + 1]) * scale + dy
            x = float(tokens[i + 2]) * scale + dx
            y = float(tokens[i + 3]) * scale + dy
            out.append(f"{fmt(x1)} {fmt(y1)} {fmt(x)} {fmt(y)}")
            i += 4
        elif cmd == "H":
            x = float(t) * scale + dx
            out.append(fmt(x))
            i += 1
        elif cmd == "V":
            y = float(t) * scale + dy
            out.append(fmt(y))
            i += 1
        elif cmd == "A":
            rx = float(t) * scale
            ry = float(tokens[i + 1]) * scale
            rot = tokens[i + 2]
            laf = tokens[i + 3]
            sf = tokens[i + 4]
            x = float(tokens[i + 5]) * scale + dx
            y = float(tokens[i + 6]) * scale + dy
            out.append(f"{fmt(rx)} {fmt(ry)} {rot} {laf} {sf} {fmt(x)} {fmt(y)}")
            i += 7
        else:
            raise ValueError(f"Unexpected token {t} under cmd {cmd}")
    return " ".join(out)


class FontMetrics:
    """Geometric sans-serif glyph builder on baseline y=0 (upwards negative y)."""

    def __init__(
        self,
        H: float = 100.0,
        S: float = 20.0,
        bowl_w: float = 92.0,
        asc_h: float = 54.0,
        desc_h: float = 36.0,
        overshoot: float = 2.0,
    ):
        self.H = H
        self.S = S
        self.W = bowl_w
        self.R = H / 2.0 + overshoot
        self.cy = -H / 2.0
        self.r = self.R - S
        self.asc_h = asc_h
        self.desc_h = desc_h
        self.overshoot = overshoot

    def glyph(
        self,
        ch: str,
        x: float = 0.0,
        asc_override: float | None = None,
        desc_override: float | None = None,
    ) -> tuple[list[str], float]:
        """Return (subpaths_list, advance_width)."""
        H = self.H
        S = self.S
        R = self.R
        r = self.r
        cy = self.cy
        asc = self.asc_h if asc_override is None else asc_override
        desc = self.desc_h if desc_override is None else desc_override
        ov = self.overshoot

        if ch == ".":
            dot_r = S * 0.56
            w = 2 * dot_r
            dot = circle_cw(x + dot_r, -dot_r + ov * 0.4, dot_r)
            return [dot], w

        if ch == "a":
            cx = x + R
            w = 2 * R
            stem_x = x + w - S
            dy_stem = math.sqrt(max(0.0, R * R - r * r))
            y_top_j = cy - dy_stem
            y_bot_j = cy + dy_stem
            outer = (
                f"M{fmt(x + w)} {fmt(-H)} "
                f"V0 "
                f"H{fmt(stem_x)} "
                f"V{fmt(y_bot_j)} "
                f"A{fmt(R)} {fmt(R)} 0 1 1 {fmt(stem_x)} {fmt(y_top_j)} "
                f"V{fmt(-H)} Z"
            )
            hole = circle_ccw(cx, cy, r)
            return [outer, hole], w

        if ch == "b":
            cx = x + R
            w = 2 * R
            stem_r = x + S
            dy_stem = math.sqrt(max(0.0, R * R - r * r))
            y_top_j = cy - dy_stem
            y_bot_j = cy + dy_stem
            outer = (
                f"M{fmt(x)} {fmt(-H - asc)} "
                f"H{fmt(stem_r)} "
                f"V{fmt(y_top_j)} "
                f"A{fmt(R)} {fmt(R)} 0 1 1 {fmt(stem_r)} {fmt(y_bot_j)} "
                f"V0 "
                f"H{fmt(x)} Z"
            )
            hole = circle_ccw(cx, cy, r)
            return [outer, hole], w

        if ch == "d":
            cx = x + R
            w = 2 * R
            stem_l = x + w - S
            dy_stem = math.sqrt(max(0.0, R * R - r * r))
            y_top_j = cy - dy_stem
            y_bot_j = cy + dy_stem
            outer = (
                f"M{fmt(x + w)} {fmt(-H - asc)} "
                f"V0 "
                f"H{fmt(stem_l)} "
                f"V{fmt(y_bot_j)} "
                f"A{fmt(R)} {fmt(R)} 0 1 1 {fmt(stem_l)} {fmt(y_top_j)} "
                f"V{fmt(-H - asc)} Z"
            )
            hole = circle_ccw(cx, cy, r)
            return [outer, hole], w

        if ch == "p":
            cx = x + R
            w = 2 * R
            stem_r = x + S
            dy_stem = math.sqrt(max(0.0, R * R - r * r))
            y_top_j = cy - dy_stem
            y_bot_j = cy + dy_stem
            outer = (
                f"M{fmt(x)} {fmt(-H)} "
                f"H{fmt(stem_r)} "
                f"V{fmt(y_top_j)} "
                f"A{fmt(R)} {fmt(R)} 0 1 1 {fmt(stem_r)} {fmt(y_bot_j)} "
                f"V{fmt(desc)} "
                f"H{fmt(x)} Z"
            )
            hole = circle_ccw(cx, cy, r)
            return [outer, hole], w

        if ch == "i":
            w = S
            stem = rect_path(x, -H, S, H)
            dot_r = S * 0.56
            dot_gap = max(S * 0.42, 6.0)
            dot_cy = -H - dot_gap - dot_r
            dot = circle_cw(x + S / 2.0, dot_cy, dot_r)
            return [stem, dot], w

        if ch == "l":
            w = S
            stem = rect_path(x, -H - asc, S, H + asc)
            return [stem], w

        if ch == "n":
            w = round(2 * R * 0.88, 2)
            R_n = w / 2.0
            r_n = R_n - S
            cy_n = -H - ov + R_n
            dy_j = math.sqrt(max(0.0, R_n * R_n - r_n * r_n))
            y_j = cy_n - dy_j
            path = (
                f"M{fmt(x)} {fmt(-H)} "
                f"H{fmt(x + S)} "
                f"V{fmt(y_j)} "
                f"A{fmt(R_n)} {fmt(R_n)} 0 0 1 {fmt(x + w)} {fmt(cy_n)} "
                f"V0 "
                f"H{fmt(x + w - S)} "
                f"V{fmt(cy_n)} "
                f"A{fmt(r_n)} {fmt(r_n)} 0 0 0 {fmt(x + S)} {fmt(cy_n)} "
                f"V0 "
                f"H{fmt(x)} Z"
            )
            return [path], w

        if ch == "u":
            w = round(2 * R * 0.88, 2)
            R_u = w / 2.0
            r_u = R_u - S
            cy_u = ov - R_u
            dy_j = math.sqrt(max(0.0, R_u * R_u - r_u * r_u))
            y_j = cy_u + dy_j
            path = (
                f"M{fmt(x)} {fmt(-H)} "
                f"H{fmt(x + S)} "
                f"V{fmt(cy_u)} "
                f"A{fmt(r_u)} {fmt(r_u)} 0 0 0 {fmt(x + w - S)} {fmt(cy_u)} "
                f"V{fmt(-H)} "
                f"H{fmt(x + w)} "
                f"V0 "
                f"H{fmt(x + w - S)} "
                f"V{fmt(y_j)} "
                f"A{fmt(R_u)} {fmt(R_u)} 0 0 1 {fmt(x)} {fmt(cy_u)} Z"
            )
            return [path], w

        if ch == "h":
            w = round(2 * R * 0.88, 2)
            R_n = w / 2.0
            r_n = R_n - S
            cy_n = -H - ov + R_n
            dy_j = math.sqrt(max(0.0, R_n * R_n - r_n * r_n))
            y_j = cy_n - dy_j
            path = (
                f"M{fmt(x)} {fmt(-H - asc)} "
                f"H{fmt(x + S)} "
                f"V{fmt(y_j)} "
                f"A{fmt(R_n)} {fmt(R_n)} 0 0 1 {fmt(x + w)} {fmt(cy_n)} "
                f"V0 "
                f"H{fmt(x + w - S)} "
                f"V{fmt(cy_n)} "
                f"A{fmt(r_n)} {fmt(r_n)} 0 0 0 {fmt(x + S)} {fmt(cy_n)} "
                f"V0 "
                f"H{fmt(x)} Z"
            )
            return [path], w

        if ch == "m":
            # Double-arch geometric 'm' matching 'n' proportions
            arch_w = round(2 * R * 0.80, 2)
            R_m = arch_w / 2.0
            r_m = R_m - S
            cy_m = -H - ov + R_m
            dy_j = math.sqrt(max(0.0, R_m * R_m - r_m * r_m))
            y_j = cy_m - dy_j
            mid_x = x + arch_w - S
            w = arch_w * 2 - S
            path = (
                f"M{fmt(x)} {fmt(-H)} "
                f"H{fmt(x + S)} "
                f"V{fmt(y_j)} "
                f"A{fmt(R_m)} {fmt(R_m)} 0 0 1 {fmt(mid_x + S)} {fmt(y_j)} "
                f"A{fmt(R_m)} {fmt(R_m)} 0 0 1 {fmt(x + w)} {fmt(cy_m)} "
                f"V0 "
                f"H{fmt(x + w - S)} "
                f"V{fmt(cy_m)} "
                f"A{fmt(r_m)} {fmt(r_m)} 0 0 0 {fmt(mid_x + S)} {fmt(cy_m)} "
                f"V0 "
                f"H{fmt(mid_x)} "
                f"V{fmt(cy_m)} "
                f"A{fmt(r_m)} {fmt(r_m)} 0 0 0 {fmt(x + S)} {fmt(cy_m)} "
                f"V0 "
                f"H{fmt(x)} Z"
            )
            return [path], w

        if ch == "t":
            t_top = -H - round(asc * 0.62, 2)
            bar_y = -H
            bar_h = round(S * 0.88, 2)
            left_arm = round(S * 0.72, 2)
            right_arm = round(S * 1.15, 2)
            stem_x = x + left_arm
            r_in = round(right_arm * 0.85, 2)
            R_out = S + r_in
            w = left_arm + S + r_in
            cx_t = x + w
            cy_t = ov - R_out
            path = (
                f"M{fmt(stem_x)} {fmt(t_top)} "
                f"H{fmt(stem_x + S)} "
                f"V{fmt(bar_y)} "
                f"H{fmt(x + w)} "
                f"V{fmt(bar_y + bar_h)} "
                f"H{fmt(stem_x + S)} "
                f"V{fmt(cy_t)} "
                f"A{fmt(r_in)} {fmt(r_in)} 0 0 0 {fmt(cx_t)} {fmt(-S + ov)} "
                f"V{fmt(ov)} "
                f"A{fmt(R_out)} {fmt(R_out)} 0 0 1 {fmt(stem_x)} {fmt(cy_t)} "
                f"V{fmt(bar_y + bar_h)} "
                f"H{fmt(x)} "
                f"V{fmt(bar_y)} "
                f"H{fmt(stem_x)} Z"
            )
            return [path], w

        if ch == "f":
            f_top = -H - asc - ov
            bar_y = -H
            bar_h = round(S * 0.88, 2)
            left_arm = round(S * 0.68, 2)
            r_in = round(S * 0.95, 2)
            R_out = S + r_in
            stem_x = x + left_arm
            w = left_arm + S + r_in
            cx_f = x + w
            cy_f = f_top + R_out
            path = (
                f"M{fmt(cx_f)} {fmt(f_top)} "
                f"V{fmt(f_top + S)} "
                f"A{fmt(r_in)} {fmt(r_in)} 0 0 0 {fmt(stem_x + S)} {fmt(cy_f)} "
                f"V{fmt(bar_y)} "
                f"H{fmt(x + w)} "
                f"V{fmt(bar_y + bar_h)} "
                f"H{fmt(stem_x + S)} "
                f"V0 "
                f"H{fmt(stem_x)} "
                f"V{fmt(bar_y + bar_h)} "
                f"H{fmt(x)} "
                f"V{fmt(bar_y)} "
                f"H{fmt(stem_x)} "
                f"V{fmt(cy_f)} "
                f"A{fmt(R_out)} {fmt(R_out)} 0 0 1 {fmt(cx_f)} {fmt(f_top)} Z"
            )
            return [path], w

        if ch == "e":
            cx = x + R
            w = 2 * R
            bar_h = round(S * 0.86, 2)
            bar_top = cy - bar_h / 2.0
            bar_bot = cy + bar_h / 2.0
            ang = math.radians(38.0)
            ox_cut = cx + R * math.cos(ang)
            oy_cut = cy + R * math.sin(ang)
            ix_cut = cx + r * math.cos(ang)
            iy_cut = cy + r * math.sin(ang)
            dx_bar_out = math.sqrt(max(0.0, R * R - (bar_bot - cy) ** 2))
            dx_bar_in = math.sqrt(max(0.0, r * r - (bar_top - cy) ** 2))
            outer = (
                f"M{fmt(cx + dx_bar_out)} {fmt(bar_bot)} "
                f"H{fmt(cx - dx_bar_in)} "
                f"A{fmt(r)} {fmt(r)} 0 0 0 {fmt(ix_cut)} {fmt(iy_cut)} "
                f"L{fmt(ox_cut)} {fmt(oy_cut)} "
                f"A{fmt(R)} {fmt(R)} 0 1 1 {fmt(cx + dx_bar_out)} {fmt(bar_bot)} Z"
            )
            hole = (
                f"M{fmt(cx + dx_bar_in)} {fmt(bar_top)} "
                f"A{fmt(r)} {fmt(r)} 0 0 0 {fmt(cx - dx_bar_in)} {fmt(bar_top)} Z"
            )
            return [outer, hole], w

        if ch == "y":
            # Geometric straight-stroke 'y' (descends to y=desc)
            w = round(2 * R * 0.90, 2)
            half_w = w / 2.0
            dy_diag = H
            diag_len = math.hypot(half_w, dy_diag)
            # Stroke thickness along x
            sx = S * diag_len / dy_diag
            top_in = sx
            bot_x = half_w
            # Clean symmetric V top + descending right diagonal leg
            # Simplified crisp geometric 'y': left diagonal meets right diagonal at y=0, extends to y=desc
            leg_dx = (half_w) * (desc / H)
            left_bot_x = half_w - sx * 0.5 - leg_dx
            right_bot_x = left_bot_x + sx
            path = (
                f"M{fmt(x)} {fmt(-H)} "
                f"H{fmt(x + sx)} "
                f"L{fmt(x + half_w)} {fmt(-S * 0.65)} "
                f"L{fmt(x + w - sx)} {fmt(-H)} "
                f"H{fmt(x + w)} "
                f"L{fmt(x + right_bot_x)} {fmt(desc)} "
                f"H{fmt(x + left_bot_x)} "
                f"L{fmt(x + half_w - sx * 0.45)} {fmt(0.0)} Z"
            )
            return [path], w

        raise ValueError(f"Unsupported char: {ch!r}")


ROUND_CHARS = set("abdeop")


def layout_word(
    word: str,
    metrics: FontMetrics,
    tracking: float,
    asc_overrides: dict[int, float] | None = None,
    desc_overrides: dict[int, float] | None = None,
    extra_gaps: dict[int, float] | None = None,
) -> tuple[list[str], float]:
    """Layout a word starting at x=0, baseline y=0. Returns (subpaths, total_width)."""
    paths, _, total_w = layout_word_per_char(
        word, metrics, tracking, asc_overrides, desc_overrides, extra_gaps
    )
    return paths, total_w


def layout_word_per_char(
    word: str,
    metrics: FontMetrics,
    tracking: float,
    asc_overrides: dict[int, float] | None = None,
    desc_overrides: dict[int, float] | None = None,
    extra_gaps: dict[int, float] | None = None,
) -> tuple[list[str], list[list[str]], float]:
    """Layout a word and return (all_subpaths, per_char_subpaths, total_width)."""
    all_paths: list[str] = []
    per_char: list[list[str]] = []
    cur_x = 0.0
    for idx, ch in enumerate(word):
        if idx > 0:
            prev = word[idx - 1]
            pair_adj = 0.0
            if prev in ROUND_CHARS and ch in ROUND_CHARS:
                pair_adj = -tracking * 0.25
            elif (prev in ROUND_CHARS and ch == "n") or (prev == "n" and ch in ROUND_CHARS):
                pair_adj = -tracking * 0.12
            elif prev == "t" and ch == "h":
                pair_adj = -tracking * 0.15
            elif prev == "f" and ch == "e":
                pair_adj = -tracking * 0.35
            elif prev == "e" and ch == "e":
                pair_adj = -tracking * 0.22
            elif prev == "e" and ch == "d":
                pair_adj = -tracking * 0.20
            elif prev == "a" and ch == "p":
                pair_adj = -tracking * 0.12
            elif prev == "p" and ch == "i":
                pair_adj = tracking * 0.08
            elif prev == "u" and ch == "t":
                pair_adj = -tracking * 0.08
            elif prev == "." or ch == ".":
                pair_adj = -tracking * 0.12
            extra = extra_gaps.get(idx, 0.0) if extra_gaps else 0.0
            cur_x += tracking + pair_adj + extra

        asc_ov = asc_overrides.get(idx) if asc_overrides else None
        desc_ov = desc_overrides.get(idx) if desc_overrides else None
        g_paths, w = metrics.glyph(ch, cur_x, asc_override=asc_ov, desc_override=desc_ov)
        all_paths.extend(g_paths)
        per_char.append(g_paths)
        cur_x += w
    return all_paths, per_char, cur_x


def compute_badge_geometry(sub: str) -> tuple[str, str, list[str], list[str]]:
    """
    Build locked soft-V Split Badge geometry on a 256x256 canvas.
    Returns (outer_d, top_chamber_d, top_text_subpaths, bot_text_subpaths).
    """
    bx_box, by_box, bw_box, bh_box, rx = 24.0, 24.0, 208.0, 208.0, 28.0
    border = 7.5
    cx = bx_box + bw_box / 2.0  # 128.0
    ix = bx_box + border
    iw = bw_box - 2 * border
    iy = by_box + border
    irx = max(0.0, rx - border)

    y_side = 124.0
    y_tip = 149.0
    tip_smooth = 18.0
    half_w = iw / 2.0
    dy = y_tip - y_side
    leg_len = math.hypot(half_w, dy)
    ux = half_w / leg_len
    uy = dy / leg_len
    d = min(tip_smooth, leg_len * 0.45)
    p1x, p1y = cx + ux * d, y_tip - uy * d
    p2x, p2y = cx - ux * d, y_tip - uy * d

    outer = rect_path(bx_box, by_box, bw_box, bh_box, rx)
    top_chamber = (
        f"M{fmt(ix + irx)} {fmt(iy)} "
        f"H{fmt(ix + iw - irx)} "
        f"A{fmt(irx)} {fmt(irx)} 0 0 1 {fmt(ix + iw)} {fmt(iy + irx)} "
        f"V{fmt(y_side)} "
        f"L{fmt(p1x)} {fmt(p1y)} "
        f"Q{fmt(cx)} {fmt(y_tip)} {fmt(p2x)} {fmt(p2y)} "
        f"L{fmt(ix)} {fmt(y_side)} "
        f"V{fmt(iy + irx)} "
        f"A{fmt(irx)} {fmt(irx)} 0 0 1 {fmt(ix + irx)} {fmt(iy)} Z"
    )

    m_top = FontMetrics(H=36.0, S=8.2, asc_h=18.0, desc_h=11.0, overshoot=0.9)
    t_tracking = 5.2 if len(sub) >= 4 else 7.8
    t_paths, t_w = layout_word(sub, m_top, tracking=t_tracking)
    tx_x = bx_box + (bw_box - t_w) / 2.0
    tx_y = 98.0
    t_subpaths = [translate_path(p, tx_x, tx_y, 1.0) for p in t_paths]

    m_bot = FontMetrics(H=36.0, S=9.2, asc_h=17.5, desc_h=11.0, overshoot=0.9)
    b_paths, b_w = layout_word("band", m_bot, tracking=7.4)
    bx = bx_box + (bw_box - b_w) / 2.0
    by = 209.0
    b_subpaths = [translate_path(p, bx, by, 1.0) for p in b_paths]

    return outer, top_chamber, t_subpaths, b_subpaths


def wrap_svg(width: int, height: int, title: str, body: str) -> str:
    """Wrap SVG body into a clean standalone root document."""
    esc_title = html.escape(title)
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" '
        f'width="{width}" height="{height}" role="img" aria-labelledby="title">\n'
        f'  <title id="title">{esc_title}</title>\n'
        f"{body}\n"
        f"</svg>\n"
    )


def render_symbol_color(
    sub: str,
    title: str,
    base_color: str,
    top_bg: str,
    top_fg: str,
    bot_fg: str,
) -> str:
    """Render dual-tone soft-V Split Badge SVG (light or dark)."""
    outer, top_chamber, t_subpaths, b_subpaths = compute_badge_geometry(sub)
    t_d = " ".join(t_subpaths)
    b_d = " ".join(b_subpaths)
    body = (
        f'  <path fill="{base_color}" d="{outer}"/>\n'
        f'  <path fill="{top_bg}" d="{top_chamber}"/>\n'
        f'  <path fill="{top_fg}" fill-rule="evenodd" d="{t_d}"/>\n'
        f'  <path fill="{bot_fg}" fill-rule="evenodd" d="{b_d}"/>'
    )
    return wrap_svg(256, 256, title, body)


def render_symbol_mono(sub: str, title: str, fill_color: str) -> str:
    """
    Render true-transparent monochrome soft-V Split Badge.
    All subpaths (outer, top_chamber, top_text, bot_text) are unified into a SINGLE
    <path fill="..." fill-rule="evenodd"> so negative space is genuinely transparent.
    """
    outer, top_chamber, t_subpaths, b_subpaths = compute_badge_geometry(sub)
    combined = " ".join([outer, top_chamber] + t_subpaths + b_subpaths)
    body = f'  <path fill="{fill_color}" fill-rule="evenodd" d="{combined}"/>'
    return wrap_svg(256, 256, title, body)


def render_horizontal_lockup(
    palette: BrandPalette,
    theme: str,
    title: str,
) -> tuple[str, int, int]:
    """
    Render adaptive-width x 256 horizontal lockup:
    Left: 256x256 colored badge.
    Right: pure geometric <path> lowercase domain ('api.band', 'auth.api.band', etc.).
    """
    outer, top_chamber, t_subpaths, b_subpaths = compute_badge_geometry(palette.sub)
    t_d = " ".join(t_subpaths)
    b_d = " ".join(b_subpaths)

    if theme == "light":
        base_c = palette.light_base
        top_bg = palette.light_top_bg
        top_fg = palette.light_top_fg
        bot_fg = palette.light_bot_fg
        sub_fg = palette.light_base
        dom_fg = palette.light_domain_fg
    elif theme == "dark":
        base_c = palette.dark_base
        top_bg = palette.dark_top_bg
        top_fg = palette.dark_top_fg
        bot_fg = palette.dark_bot_fg
        sub_fg = palette.dark_top_fg
        dom_fg = palette.dark_domain_fg
    else:
        raise ValueError(f"Unsupported theme: {theme}")

    # Right wordmark typography matched to badge visual center (y=128)
    m_word = FontMetrics(H=64.0, S=13.6, asc_h=32.0, desc_h=20.0, overshoot=1.4)
    _, per_char, word_w = layout_word_per_char(palette.domain, m_word, tracking=11.0)

    start_x = 270.0  # 232 (badge right) + 38 gap
    baseline_y = 162.0  # optically centered against [24..232] badge box
    right_margin = 24.0  # mirrors left margin 24.0 of badge
    width = int(round(start_x + word_w + right_margin))
    height = 256

    split_idx = len(palette.sub)
    sub_paths = [
        translate_path(p, start_x, baseline_y, 1.0)
        for ch_paths in per_char[:split_idx]
        for p in ch_paths
    ]
    dom_paths = [
        translate_path(p, start_x, baseline_y, 1.0)
        for ch_paths in per_char[split_idx:]
        for p in ch_paths
    ]

    sub_d = " ".join(sub_paths)
    dom_d = " ".join(dom_paths)

    body = (
        f'  <path fill="{base_c}" d="{outer}"/>\n'
        f'  <path fill="{top_bg}" d="{top_chamber}"/>\n'
        f'  <path fill="{top_fg}" fill-rule="evenodd" d="{t_d}"/>\n'
        f'  <path fill="{bot_fg}" fill-rule="evenodd" d="{b_d}"/>\n'
        f'  <path fill="{sub_fg}" fill-rule="evenodd" d="{sub_d}"/>\n'
        f'  <path fill="{dom_fg}" fill-rule="evenodd" d="{dom_d}"/>'
    )
    return wrap_svg(width, height, title, body), width, height


def _small_quarter_arc(ox: float, oy: float, r_in: float, r_out: float) -> str:
    """Build a closed 90-degree top-right broadcast arc path with rounded caps (no strokes)."""
    cap_r = (r_out - r_in) / 2.0
    return (
        f"M{fmt(ox)} {fmt(oy - r_in)} "
        f"A{fmt(cap_r)} {fmt(cap_r)} 0 0 1 {fmt(ox)} {fmt(oy - r_out)} "
        f"A{fmt(r_out)} {fmt(r_out)} 0 0 1 {fmt(ox + r_out)} {fmt(oy)} "
        f"A{fmt(cap_r)} {fmt(cap_r)} 0 0 1 {fmt(ox + r_in)} {fmt(oy)} "
        f"A{fmt(r_in)} {fmt(r_in)} 0 0 0 {fmt(ox)} {fmt(oy - r_in)} Z"
    )


def _small_micro_icon(sub: str) -> tuple[str, str | None]:
    """
    Build a bold pure-geometry micro-icon (stroke/cell >= 18-22 units on 256x256)
    centered in the enlarged white upper chamber (center ~ (128, 98)).
    Returns (combined_d, fill_rule_or_None).
    """
    if sub == "api":
        # Precision 2x2 rounded-square modular matrix (36x36 cells, 16-unit cross gap)
        tile = 36.0
        gap = 16.0
        rx = 8.0
        x0 = 128.0 - tile - gap / 2.0  # 84
        y0 = 98.0 - tile - gap / 2.0   # 54
        cells = [
            rect_path(x0, y0, tile, tile, rx),
            rect_path(x0 + tile + gap, y0, tile, tile, rx),
            rect_path(x0, y0 + tile + gap, tile, tile, rx),
            rect_path(x0 + tile + gap, y0 + tile + gap, tile, tile, rx),
        ]
        return " ".join(cells), None

    if sub == "auth":
        # Bold padlock silhouette with true evenodd shackle opening and keyhole cutouts
        cx = 128.0
        cy_arch = 78.0
        r_out = 30.0
        r_in = 12.0  # 18-unit bold shackle thickness
        bx, by, bw, bh, brx = 84.0, 92.0, 88.0, 56.0, 12.0
        outer = (
            f"M{fmt(bx + brx)} {fmt(by)} "
            f"H{fmt(cx - r_out)} "
            f"V{fmt(cy_arch)} "
            f"A{fmt(r_out)} {fmt(r_out)} 0 0 1 {fmt(cx + r_out)} {fmt(cy_arch)} "
            f"V{fmt(by)} "
            f"H{fmt(bx + bw - brx)} "
            f"A{fmt(brx)} {fmt(brx)} 0 0 1 {fmt(bx + bw)} {fmt(by + brx)} "
            f"V{fmt(by + bh - brx)} "
            f"A{fmt(brx)} {fmt(brx)} 0 0 1 {fmt(bx + bw - brx)} {fmt(by + bh)} "
            f"H{fmt(bx + brx)} "
            f"A{fmt(brx)} {fmt(brx)} 0 0 1 {fmt(bx)} {fmt(by + bh - brx)} "
            f"V{fmt(by + brx)} "
            f"A{fmt(brx)} {fmt(brx)} 0 0 1 {fmt(bx + brx)} {fmt(by)} Z"
        )
        shackle_hole = (
            f"M{fmt(cx - r_in)} {fmt(by)} "
            f"V{fmt(cy_arch)} "
            f"A{fmt(r_in)} {fmt(r_in)} 0 0 1 {fmt(cx + r_in)} {fmt(cy_arch)} "
            f"V{fmt(by)} Z"
        )
        # Bold keyhole (r=9 circle merged with 10-unit stem)
        ky = 114.0
        kr = 9.0
        stem_half = 5.0
        kdy = math.sqrt(kr * kr - stem_half * stem_half)
        keyhole = (
            f"M{fmt(cx - stem_half)} {fmt(ky + kdy)} "
            f"A{fmt(kr)} {fmt(kr)} 0 1 1 {fmt(cx + stem_half)} {fmt(ky + kdy)} "
            f"V136 "
            f"H{fmt(cx - stem_half)} Z"
        )
        return " ".join([outer, shackle_hole, keyhole]), "evenodd"

    if sub == "feed":
        # Bottom-left origin dot + 2 concentric 90-degree broadcast arcs (pure closed paths)
        ox, oy = 95.0, 131.0
        dot = circle_cw(ox, oy, 11.0)
        arc1 = _small_quarter_arc(ox, oy, 26.0, 44.0)
        arc2 = _small_quarter_arc(ox, oy, 59.0, 77.0)
        return " ".join([dot, arc1, arc2]), None

    if sub == "ai":
        # Bold 4-pointed geometric spark with central diamond cutout
        cx, cy = 128.0, 98.0
        r_outer, r_mid = 44.0, 16.0
        outer = (
            f"M{fmt(cx)} {fmt(cy - r_outer)} "
            f"Q{fmt(cx + 4)} {fmt(cy - 4)} {fmt(cx + r_outer)} {fmt(cy)} "
            f"Q{fmt(cx + 4)} {fmt(cy + 4)} {fmt(cx)} {fmt(cy + r_outer)} "
            f"Q{fmt(cx - 4)} {fmt(cy + 4)} {fmt(cx - r_outer)} {fmt(cy)} "
            f"Q{fmt(cx - 4)} {fmt(cy - 4)} {fmt(cx)} {fmt(cy - r_outer)} Z"
        )
        inner = (
            f"M{fmt(cx)} {fmt(cy - r_mid)} "
            f"L{fmt(cx + r_mid)} {fmt(cy)} "
            f"L{fmt(cx)} {fmt(cy + r_mid)} "
            f"L{fmt(cx - r_mid)} {fmt(cy)} Z"
        )
        return f"{outer} {inner}", "evenodd"

    if sub == "mail":
        # Bold rounded envelope with thick V-flap cutout
        outer = rect_path(84.0, 64.0, 88.0, 68.0, 10.0)
        flap = "M96 76 H160 L128 102 Z"
        return f"{outer} {flap}", "evenodd"

    if sub == "pay":
        # Bold payment card with horizontal magnetic-band cutout
        outer = rect_path(84.0, 66.0, 88.0, 64.0, 10.0)
        slot = rect_path(84.0, 82.0, 88.0, 18.0, 0.0)
        return f"{outer} {slot}", "evenodd"

    # Generic fallback: bold concentric ring (stroke = 22 units)
    outer = circle_cw(128.0, 98.0, 42.0)
    inner = circle_ccw(128.0, 98.0, 20.0)
    return f"{outer} {inner}", "evenodd"


def compute_small_badge_geometry(sub: str) -> tuple[str, str, str, str, str | None]:
    """
    Build simplified small-size Favicon master geometry on a 256x256 canvas:
    - Rounded outer box (208x208, rx=34) with thicker border=12
    - Enlarged soft-V split top chamber (y_side=146, y_tip=174, tip_smooth=18)
    - Pure solid bottom chamber (no tiny 'band' text)
    - Bold geometric micro-icon centered in upper white chamber
    Returns (white_backing_d, outer_d, top_chamber_d, icon_d, icon_fill_rule).
    """
    bx_box, by_box, bw_box, bh_box, rx = 24.0, 24.0, 208.0, 208.0, 34.0
    border = 12.0
    cx = bx_box + bw_box / 2.0  # 128.0
    ix = bx_box + border
    iw = bw_box - 2 * border
    iy = by_box + border
    irx = max(0.0, rx - border)

    y_side = 146.0
    y_tip = 174.0
    tip_smooth = 18.0
    half_w = iw / 2.0
    dy = y_tip - y_side
    leg_len = math.hypot(half_w, dy)
    ux = half_w / leg_len
    uy = dy / leg_len
    d = min(tip_smooth, leg_len * 0.45)
    p1x, p1y = cx + ux * d, y_tip - uy * d
    p2x, p2y = cx - ux * d, y_tip - uy * d

    outer = rect_path(bx_box, by_box, bw_box, bh_box, rx)
    top_chamber = (
        f"M{fmt(ix + irx)} {fmt(iy)} "
        f"H{fmt(ix + iw - irx)} "
        f"A{fmt(irx)} {fmt(irx)} 0 0 1 {fmt(ix + iw)} {fmt(iy + irx)} "
        f"V{fmt(y_side)} "
        f"L{fmt(p1x)} {fmt(p1y)} "
        f"Q{fmt(cx)} {fmt(y_tip)} {fmt(p2x)} {fmt(p2y)} "
        f"L{fmt(ix)} {fmt(y_side)} "
        f"V{fmt(iy + irx)} "
        f"A{fmt(irx)} {fmt(irx)} 0 0 1 {fmt(ix + irx)} {fmt(iy)} Z"
    )
    # White backing sits behind the colored frame+cutout so there is zero edge fringing and zero white-knockout
    white_backing = rect_path(28.0, 28.0, 200.0, 152.0, 30.0)
    icon_d, icon_rule = _small_micro_icon(sub)
    return white_backing, outer, top_chamber, icon_d, icon_rule


def render_symbol_small(palette: BrandPalette, title: str | None = None) -> str:
    """Render simplified small-size Favicon master SVG (zero <text>, zero strokes, single <title>)."""
    white_back, outer, top_chamber, icon_d, icon_rule = compute_small_badge_geometry(palette.sub)
    rule_attr = f' fill-rule="{icon_rule}"' if icon_rule else ""
    body = (
        f'  <path fill="{palette.light_top_bg}" d="{white_back}"/>\n'
        f'  <path fill="{palette.light_base}" fill-rule="evenodd" d="{outer} {top_chamber}"/>\n'
        f'  <path fill="{palette.light_base}"{rule_attr} d="{icon_d}"/>'
    )
    return wrap_svg(256, 256, title or f"{palette.domain} symbol (small)", body)


def render_favicon_svg(palette: BrandPalette) -> str:
    """Render tight 256x256 web/favicon.svg (~2% margin) from symbol-small geometry with single <title>."""
    white_back, outer, top_chamber, icon_d, icon_rule = compute_small_badge_geometry(palette.sub)
    scale = (256.0 * (1.0 - 2.0 * 0.02)) / 208.0  # 245.76 / 208.0
    dx = 128.0 - 128.0 * scale
    dy = 128.0 - 128.0 * scale

    wb_t = translate_path(white_back, dx, dy, scale)
    outer_t = translate_path(outer, dx, dy, scale)
    tc_t = translate_path(top_chamber, dx, dy, scale)
    icon_t = translate_path(icon_d, dx, dy, scale)
    rule_attr = f' fill-rule="{icon_rule}"' if icon_rule else ""
    body = (
        f'  <path fill="{palette.light_top_bg}" d="{wb_t}"/>\n'
        f'  <path fill="{palette.light_base}" fill-rule="evenodd" d="{outer_t} {tc_t}"/>\n'
        f'  <path fill="{palette.light_base}"{rule_attr} d="{icon_t}"/>'
    )
    return wrap_svg(256, 256, f"{palette.domain} favicon", body)


def _render_svg_to_png(svg_markup: str, png_path: Path, size: int) -> None:
    """Render a square SVG string to an exact size x size PNG via headless Chrome (preserving alpha)."""
    data = base64.b64encode(svg_markup.encode("utf-8")).decode("ascii")
    html_page = (
        "<!doctype html><html><head><style>"
        f"html,body{{margin:0;padding:0;background:transparent;width:{size}px;height:{size}px;overflow:hidden}}"
        f"img{{display:block;width:{size}px;height:{size}px}}"
        f"</style></head><body><img src='data:image/svg+xml;base64,{data}'></body></html>"
    )
    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        html_path = tmp_dir / "render.html"
        shot_path = tmp_dir / "shot.png"
        html_path.write_text(html_page, encoding="utf-8")
        cmd = [
            CHROME_BIN,
            "--headless=new",
            "--disable-gpu",
            "--no-sandbox",
            "--hide-scrollbars",
            "--no-first-run",
            "--no-default-browser-check",
            "--use-mock-keychain",
            "--password-store=basic",
            "--disable-extensions",
            "--default-background-color=00000000",
            "--force-device-scale-factor=1",
            f"--window-size={size},{size}",
            f"--screenshot={shot_path}",
            f"file://{html_path}",
        ]
        subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        shutil.copyfile(shot_path, png_path)


def _write_ico(png_paths: list[Path], ico_path: Path) -> None:
    """Pack PNG images into a multi-size .ico file."""
    entries: list[tuple[int, int]] = []
    blobs: list[bytes] = []
    for p in png_paths:
        blob = p.read_bytes()
        if blob[:8] != b"\x89PNG\r\n\x1a\n":
            raise ValueError(f"Not a PNG file: {p}")
        w, h = struct.unpack(">II", blob[16:24])
        entries.append((w, h))
        blobs.append(blob)
    offset = 6 + 16 * len(blobs)
    header = struct.pack("<HHH", 0, 1, len(blobs))
    dirs = b""
    for (w, h), blob in zip(entries, blobs):
        dirs += struct.pack(
            "<BBBBHHII",
            w if w < 256 else 0,
            h if h < 256 else 0,
            0,
            0,
            1,
            32,
            len(blob),
            offset,
        )
        offset += len(blob)
    ico_path.write_bytes(header + dirs + b"".join(blobs))


def _render_symbol_light_on_tile(palette: BrandPalette, target_fraction: float, bg: str = "#F3F5F9") -> str:
    """Wrap standard symbol-light geometry centered on a 256x256 opaque tile for large PWA/touch icons."""
    outer, top_chamber, t_subpaths, b_subpaths = compute_badge_geometry(palette.sub)
    t_d = " ".join(t_subpaths)
    b_d = " ".join(b_subpaths)
    scale = (256.0 * target_fraction) / 208.0
    dx = 128.0 - 128.0 * scale
    dy = 128.0 - 128.0 * scale
    body = (
        f'  <rect width="256" height="256" fill="{bg}"/>\n'
        f'  <path fill="{palette.light_base}" d="{translate_path(outer, dx, dy, scale)}"/>\n'
        f'  <path fill="{palette.light_top_bg}" d="{translate_path(top_chamber, dx, dy, scale)}"/>\n'
        f'  <path fill="{palette.light_top_fg}" fill-rule="evenodd" d="{translate_path(t_d, dx, dy, scale)}"/>\n'
        f'  <path fill="{palette.light_bot_fg}" fill-rule="evenodd" d="{translate_path(b_d, dx, dy, scale)}"/>'
    )
    return wrap_svg(256, 256, f"{palette.domain} app icon", body)


def generate_web_icons_for_palette(palette: BrandPalette, out_root: Path) -> list[Path]:
    """Generate the complete web/favicon/PWA icon suite for one sub-product."""
    web_dir = out_root / palette.sub / "web"
    web_dir.mkdir(parents=True, exist_ok=True)

    # Remove stale legacy export_variants artifacts if present
    for legacy_suffix in ("app-icon", "black", "favicon", "square", "white"):
        for ext in (".svg", "-512.png"):
            (web_dir / f"{palette.sub}-{legacy_suffix}{ext}").unlink(missing_ok=True)

    written: list[Path] = []

    fav_svg_str = render_favicon_svg(palette)
    fav_svg_path = web_dir / "favicon.svg"
    fav_svg_path.write_text(fav_svg_str, encoding="utf-8")
    written.append(fav_svg_path)

    ico_inputs: list[Path] = []
    for sz in (16, 32, 48):
        p = web_dir / f"favicon-{sz}.png"
        _render_svg_to_png(fav_svg_str, p, sz)
        ico_inputs.append(p)
        written.append(p)

    ico_path = web_dir / "favicon.ico"
    _write_ico(ico_inputs, ico_path)
    written.append(ico_path)

    # Large app/PWA icons use the full symbol-light badge
    tile_svg = _render_symbol_light_on_tile(palette, target_fraction=0.8125, bg="#F3F5F9")
    for fname, sz in (("apple-touch-icon.png", 180), ("icon-192.png", 192), ("icon-512.png", 512)):
        p = web_dir / fname
        _render_svg_to_png(tile_svg, p, sz)
        written.append(p)

    # Maskable icon: scale artwork to 54% width so 100% of badge corners stay inside 40% radius safe circle
    mask_svg = _render_symbol_light_on_tile(palette, target_fraction=0.54, bg="#F3F5F9")
    mask_path = web_dir / "maskable-512.png"
    _render_svg_to_png(mask_svg, mask_path, 512)
    written.append(mask_path)

    manifest = {
        "name": palette.app_name,
        "short_name": palette.app_name,
        "icons": [
            {"src": "/icon-192.png", "sizes": "192x192", "type": "image/png"},
            {"src": "/icon-512.png", "sizes": "512x512", "type": "image/png"},
            {"src": "/maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable"},
        ],
        "theme_color": palette.light_base,
        "background_color": "#F3F5F9",
        "display": "standalone",
    }
    manifest_path = web_dir / "site.webmanifest"
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    written.append(manifest_path)

    snippet = (
        "<!-- Sub-path deployments (e.g. withPortalPrefix) must prepend the mount prefix to root-relative href paths below. -->\n"
        '<link rel="icon" href="/favicon.ico" sizes="48x48">\n'
        '<link rel="icon" href="/favicon.svg" type="image/svg+xml">\n'
        '<link rel="apple-touch-icon" href="/apple-touch-icon.png">\n'
        '<link rel="manifest" href="/site.webmanifest">\n'
        f'<meta name="theme-color" media="(prefers-color-scheme: light)" content="{palette.light_base}">\n'
        '<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#070C17">\n'
    )
    snippet_path = web_dir / "head-snippet.html"
    snippet_path.write_text(snippet, encoding="utf-8")
    written.append(snippet_path)

    return written


def generate_for_palette(palette: BrandPalette, out_root: Path) -> list[Path]:
    """Write all 8 formal SVG variants (7 standard + symbol-small) for one sub-product."""
    sub_dir = out_root / palette.sub
    sub_dir.mkdir(parents=True, exist_ok=True)
    written: list[Path] = []

    files: dict[str, str] = {
        "symbol-light.svg": render_symbol_color(
            palette.sub,
            f"{palette.domain} symbol (light)",
            palette.light_base,
            palette.light_top_bg,
            palette.light_top_fg,
            palette.light_bot_fg,
        ),
        "symbol-dark.svg": render_symbol_color(
            palette.sub,
            f"{palette.domain} symbol (dark)",
            palette.dark_base,
            palette.dark_top_bg,
            palette.dark_top_fg,
            palette.dark_bot_fg,
        ),
        "symbol-black.svg": render_symbol_mono(
            palette.sub,
            f"{palette.domain} symbol (monochrome black)",
            "#000000",
        ),
        "symbol-white.svg": render_symbol_mono(
            palette.sub,
            f"{palette.domain} symbol (monochrome white)",
            "#FFFFFF",
        ),
        "symbol-mono.svg": render_symbol_mono(
            palette.sub,
            f"{palette.domain} symbol (monochrome brand)",
            palette.light_base,
        ),
        "symbol-small.svg": render_symbol_small(palette),
        "horizontal-light.svg": render_horizontal_lockup(
            palette, "light", f"{palette.domain} horizontal logo (light)"
        )[0],
        "horizontal-dark.svg": render_horizontal_lockup(
            palette, "dark", f"{palette.domain} horizontal logo (dark)"
        )[0],
    }

    for fname, content in files.items():
        p = sub_dir / fname
        p.write_text(content, encoding="utf-8")
        written.append(p)
    return written


def build_showcase_html(palettes: list[BrandPalette], out_root: Path) -> str:
    """Build a crisp 2x showcase board displaying all variants and 16/32/48px size tests."""
    cards: list[str] = []
    for pal in palettes:
        sub = pal.sub
        d = out_root / sub
        sym_light = (d / "symbol-light.svg").read_text(encoding="utf-8")
        sym_dark = (d / "symbol-dark.svg").read_text(encoding="utf-8")
        sym_small = (d / "symbol-small.svg").read_text(encoding="utf-8")
        sym_black = (d / "symbol-black.svg").read_text(encoding="utf-8")
        sym_white = (d / "symbol-white.svg").read_text(encoding="utf-8")
        sym_mono = (d / "symbol-mono.svg").read_text(encoding="utf-8")
        h_light = (d / "horizontal-light.svg").read_text(encoding="utf-8")
        h_dark = (d / "horizontal-dark.svg").read_text(encoding="utf-8")

        cards.append(
            f"""
            <section class="product">
              <div class="phead">
                <div class="ptitle">
                  <span class="dot" style="background:{pal.light_base}"></span>
                  <strong>{pal.domain}</strong>
                  <code>/{sub}/</code>
                </div>
                <div class="tokens">
                  <span>Light {pal.light_base}</span>
                  <span>Dark {pal.dark_base} / {pal.dark_top_fg}</span>
                </div>
              </div>

              <div class="grid-symbols">
                <div class="tile light-bg">
                  <div class="svg-108">{sym_light}</div>
                  <span>symbol-light</span>
                </div>
                <div class="tile dark-bg">
                  <div class="svg-108">{sym_dark}</div>
                  <span>symbol-dark</span>
                </div>
                <div class="tile light-bg">
                  <div class="svg-108">{sym_small}</div>
                  <span>symbol-small (favicon)</span>
                </div>
                <div class="tile checker-light">
                  <div class="svg-108">{sym_black}</div>
                  <span>symbol-black (evenodd)</span>
                </div>
                <div class="tile dark-checker">
                  <div class="svg-108">{sym_white}</div>
                  <span>symbol-white (evenodd)</span>
                </div>
                <div class="tile checker-light">
                  <div class="svg-108">{sym_mono}</div>
                  <span>symbol-mono ({pal.light_base})</span>
                </div>
                <div class="tile light-bg sizes-tile">
                  <div class="sizes-row">
                    <div class="sz"><div style="width:48px;height:48px">{sym_light}</div><em>48 light</em></div>
                    <div class="sz"><div style="width:32px;height:32px">{sym_small}</div><em>32 small</em></div>
                    <div class="sz"><div style="width:16px;height:16px">{sym_small}</div><em>16 small</em></div>
                  </div>
                  <div class="sizes-row dark-mini">
                    <div class="sz"><div style="width:48px;height:48px">{sym_light}</div><em>48 light</em></div>
                    <div class="sz"><div style="width:32px;height:32px">{sym_small}</div><em>32 small</em></div>
                    <div class="sz"><div style="width:16px;height:16px">{sym_small}</div><em>16 small</em></div>
                  </div>
                  <span>16/32 (small) · 48 (light)</span>
                </div>
              </div>

              <div class="grid-lockups">
                <div class="lockup light-bg">
                  <div class="hwrap">{h_light}</div>
                  <span>horizontal-light</span>
                </div>
                <div class="lockup dark-bg">
                  <div class="hwrap">{h_dark}</div>
                  <span>horizontal-dark</span>
                </div>
              </div>
            </section>
            """
        )

    return f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"/>
<style>
  * {{ box-sizing: border-box; }}
  body {{
    margin: 0;
    padding: 36px 40px 40px;
    width: 1440px;
    background: #F3F5F9;
    color: #0F172A;
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Helvetica Neue", sans-serif;
  }}
  .hdr {{
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    border-bottom: 1px solid #E2E7F0;
    padding-bottom: 14px;
    margin-bottom: 20px;
  }}
  .hdr h1 {{ margin: 0 0 4px; font-size: 24px; letter-spacing: -0.02em; }}
  .hdr p {{ margin: 0; font-size: 13px; color: #475569; }}
  .meta-pill {{
    font-family: ui-monospace, monospace;
    font-size: 11.5px;
    color: #475569;
    background: #FFFFFF;
    border: 1px solid #E2E7F0;
    border-radius: 6px;
    padding: 6px 10px;
  }}
  .product {{
    background: #FFFFFF;
    border: 1px solid #E2E7F0;
    border-radius: 10px;
    padding: 16px 18px;
    margin-bottom: 16px;
  }}
  .phead {{
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 12px;
    padding-bottom: 8px;
    border-bottom: 1px solid #F1F5F9;
  }}
  .ptitle {{ display: flex; align-items: center; gap: 8px; font-size: 15px; }}
  .ptitle code {{
    font-family: ui-monospace, monospace;
    font-size: 12px;
    color: #5B677A;
    background: #F8FAFC;
    border: 1px solid #E2E7F0;
    padding: 2px 6px;
    border-radius: 4px;
  }}
  .dot {{ width: 10px; height: 10px; border-radius: 3px; display: inline-block; }}
  .tokens {{
    display: flex;
    gap: 12px;
    font-family: ui-monospace, monospace;
    font-size: 11.5px;
    color: #475569;
  }}
  .grid-symbols {{
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    gap: 10px;
    margin-bottom: 10px;
  }}
  .tile {{
    border-radius: 8px;
    padding: 12px 10px 8px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: space-between;
    min-height: 150px;
  }}
  .tile > span, .lockup > span {{
    font-family: ui-monospace, monospace;
    font-size: 10.5px;
    opacity: 0.78;
    margin-top: 6px;
  }}
  .svg-108 svg {{ width: 98px; height: 98px; display: block; }}
  .light-bg {{ background: #FCFDFF; border: 1px solid #E2E7F0; color: #475569; }}
  .dark-bg {{ background: #070C17; border: 1px solid #1E293B; color: #94A3B8; }}
  .checker-light {{
    background-color: #F8FAFC;
    background-image:
      linear-gradient(45deg, #E2E8F0 25%, transparent 25%),
      linear-gradient(-45deg, #E2E8F0 25%, transparent 25%),
      linear-gradient(45deg, transparent 75%, #E2E8F0 75%),
      linear-gradient(-45deg, transparent 75%, #E2E8F0 75%);
    background-size: 16px 16px;
    background-position: 0 0, 0 8px, 8px -8px, -8px 0;
    border: 1px solid #CBD5E1;
    color: #334155;
  }}
  .dark-checker {{
    background-color: #0F172A;
    background-image:
      linear-gradient(45deg, #1E293B 25%, transparent 25%),
      linear-gradient(-45deg, #1E293B 25%, transparent 25%),
      linear-gradient(45deg, transparent 75%, #1E293B 75%),
      linear-gradient(-45deg, transparent 75%, #1E293B 75%);
    background-size: 16px 16px;
    background-position: 0 0, 0 8px, 8px -8px, -8px 0;
    border: 1px solid #334155;
    color: #CBD5E1;
  }}
  .sizes-tile {{ padding: 10px 8px 8px; }}
  .sizes-row {{
    display: flex;
    align-items: flex-end;
    justify-content: center;
    gap: 12px;
    padding: 6px 10px;
    border-radius: 6px;
    width: 100%;
  }}
  .dark-mini {{ background: #070C17; color: #94A3B8; margin-top: 4px; }}
  .sz {{ display: flex; flex-direction: column; align-items: center; gap: 2px; }}
  .sz svg {{ width: 100%; height: 100%; display: block; }}
  .sz em {{ font-style: normal; font-family: ui-monospace, monospace; font-size: 9.5px; opacity: 0.7; }}
  .grid-lockups {{
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
  }}
  .lockup {{
    border-radius: 8px;
    padding: 12px 14px 8px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: space-between;
  }}
  .hwrap {{
    height: 68px;
    display: flex;
    align-items: center;
    justify-content: center;
  }}
  .hwrap svg {{ height: 64px; width: auto; display: block; }}
</style>
</head>
<body>
  <header class="hdr">
    <div>
      <h1>api.band — 正式纯矢量 Logo 资产总览（Scheme 4）</h1>
      <p>定制柔角 V 折线双色徽章 · 零 &lt;text&gt; · 单色真透明 fill-rule=&quot;evenodd&quot; 镂空 · 横版自适应锁标</p>
    </div>
    <div class="meta-pill">api / auth / feed · 2x Showcase</div>
  </header>
  {"".join(cards)}
</body>
</html>
"""


def render_showcase_png(palettes: list[BrandPalette], out_root: Path) -> Path:
    """Render 2x PNG showcase board via headless Chrome with exact scrollHeight."""
    html_str = build_showcase_html(palettes, out_root)
    html_path = out_root / "_showcase.html"
    png_path = out_root / "brand-showcase.png"
    probe_script = (
        "<script>document.documentElement.dataset.h = "
        "Math.ceil(document.body.getBoundingClientRect().height);</script>"
    )
    html_path.write_text(html_str.replace("</body>", f"{probe_script}</body>"), encoding="utf-8")

    height_px = 160 + len(palettes) * 380
    try:
        dom = subprocess.check_output(
            [
                CHROME_BIN,
                "--headless=new",
                "--disable-gpu",
                "--no-sandbox",
                "--dump-dom",
                "--window-size=1440,800",
                f"file://{html_path}",
            ],
            stderr=subprocess.DEVNULL,
            text=True,
        )
        m = re.search(r'data-h="(\d+)"', dom)
        if m:
            height_px = int(m.group(1))
    except Exception:
        pass

    cmd = [
        CHROME_BIN,
        "--headless=new",
        "--disable-gpu",
        "--no-sandbox",
        "--hide-scrollbars",
        "--force-device-scale-factor=2",
        f"--window-size=1440,{height_px}",
        f"--screenshot={png_path}",
        f"file://{html_path}",
    ]
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    html_path.unlink(missing_ok=True)
    return png_path


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    ap = argparse.ArgumentParser(
        description="Generate pure-vector api.band family logos (symbol + horizontal lockups).",
    )
    ap.add_argument(
        "--out-dir",
        type=Path,
        default=DEFAULT_OUT_ROOT,
        help=f"Output root directory (default: {DEFAULT_OUT_ROOT})",
    )
    ap.add_argument(
        "--subs",
        nargs="+",
        default=["api", "auth", "feed"],
        help="Built-in or reserved sub-brands to generate (default: api auth feed)",
    )
    ap.add_argument(
        "--sub",
        help="Custom sub-brand name (e.g. 'pay' or 'hub') paired with --light / --dark",
    )
    ap.add_argument("--domain", help="Override full domain for --sub (default: <sub>.api.band)")
    ap.add_argument("--light", help="Light theme brand color HEX for --sub (e.g. #6D28D9)")
    ap.add_argument("--dark", help="Dark theme base color HEX for --sub (e.g. #8B5CF6)")
    ap.add_argument("--dark-top-fg", help="Dark theme top text HEX for --sub (defaults to --dark)")
    ap.add_argument(
        "--web-icons",
        action="store_true",
        help="Also generate web/ favicon, PWA PNG icons, site.webmanifest, and head-snippet.html",
    )
    ap.add_argument(
        "--showcase",
        action="store_true",
        help="Also render 2x PNG brand-showcase.png in --out-dir",
    )
    return ap.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    out_root: Path = args.out_dir.resolve()
    out_root.mkdir(parents=True, exist_ok=True)

    palettes: list[BrandPalette] = []
    if args.sub:
        if args.sub in BUILTIN_PALETTES and not args.light:
            palettes.append(BUILTIN_PALETTES[args.sub])
        elif args.sub in RESERVED_PALETTES and not args.light:
            palettes.append(RESERVED_PALETTES[args.sub])
        else:
            if not args.light or not args.dark:
                print("Error: custom --sub requires --light and --dark HEX colors.", file=sys.stderr)
                return 2
            palettes.append(
                BrandPalette(
                    sub=args.sub,
                    domain=args.domain or f"{args.sub}.api.band",
                    light_base=args.light,
                    light_top_bg="#FFFFFF",
                    light_top_fg=args.light,
                    light_bot_fg="#FFFFFF",
                    dark_base=args.dark,
                    dark_top_bg="#0B1120",
                    dark_top_fg=args.dark_top_fg or args.dark,
                    dark_bot_fg="#FFFFFF",
                )
            )
    else:
        for s in args.subs:
            if s in BUILTIN_PALETTES:
                palettes.append(BUILTIN_PALETTES[s])
            elif s in RESERVED_PALETTES:
                palettes.append(RESERVED_PALETTES[s])
            else:
                print(
                    f"Error: unknown sub-brand {s!r}. Use --sub with --light/--dark.",
                    file=sys.stderr,
                )
                return 2

    all_written: list[Path] = []
    for pal in palettes:
        written = generate_for_palette(pal, out_root)
        all_written.extend(written)
        print(f"[{pal.sub}] wrote {len(written)} SVGs -> {out_root / pal.sub}")
        if args.web_icons:
            web_written = generate_web_icons_for_palette(pal, out_root)
            all_written.extend(web_written)
            print(f"[{pal.sub}] wrote {len(web_written)} web assets -> {out_root / pal.sub / 'web'}")

    if args.showcase:
        png = render_showcase_png(palettes, out_root)
        print(f"[showcase] rendered {png}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
