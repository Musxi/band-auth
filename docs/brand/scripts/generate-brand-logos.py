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
        if self.display_name:
            return self.display_name
        acronyms = {"api", "ai", "kv", "sms", "cdn", "dns", "sdk", "db", "id", "sso"}
        suffix = self.sub.upper() if self.sub.lower() in acronyms else self.sub.capitalize()
        return f"Band {suffix}"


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

        if ch == " ":
            return [], round(H * 0.50, 2)

        if ch == ".":
            dot_r = S * 0.56
            w = 2 * dot_r
            dot = circle_cw(x + dot_r, -dot_r + ov * 0.4, dot_r)
            return [dot], w

        # Uppercase cap metrics (Cap Height = 1.40 * x-height, slightly below lowercase ascender 1.50 * x-height)
        C = round(H * 1.40, 2)
        S_v = round(S * 1.04, 2)
        S_h = round(S * 0.90, 2)

        if ch == "B":
            y_w = -round(C * 0.52, 2)
            y_top_bot = y_w + S_h * 0.46
            R_top = (y_top_bot + C) / 2.0
            cy_top = -C + R_top
            y_bot_top = y_w - S_h * 0.46
            R_bot = -y_bot_top / 2.0
            cy_bot = -R_bot
            cx_top = x + S_v + round(C * 0.22, 2)
            cx_bot = x + S_v + round(C * 0.25, 2)

            dx_c = cx_bot - cx_top
            dy_c = cy_bot - cy_top
            d_c = math.hypot(dx_c, dy_c)
            a_c = (R_top * R_top - R_bot * R_bot + d_c * d_c) / (2.0 * d_c)
            h_c = math.sqrt(max(0.0, R_top * R_top - a_c * a_c))
            px = cx_top + a_c * dx_c / d_c
            py = cy_top + a_c * dy_c / d_c
            jx = px + h_c * dy_c / d_c
            jy = py - h_c * dx_c / d_c

            outer = (
                f"M{fmt(x)} {fmt(-C)} "
                f"H{fmt(cx_top)} "
                f"A{fmt(R_top)} {fmt(R_top)} 0 0 1 {fmt(jx)} {fmt(jy)} "
                f"A{fmt(R_bot)} {fmt(R_bot)} 0 0 1 {fmt(cx_bot)} 0 "
                f"H{fmt(x)} Z"
            )
            x_in = x + S_v
            y1_t = -C + S_h
            y1_b = y_w - S_h * 0.46
            r_top = (y1_b - y1_t) / 2.0
            hole_top = (
                f"M{fmt(x_in)} {fmt(y1_t)} "
                f"V{fmt(y1_b)} "
                f"H{fmt(cx_top)} "
                f"A{fmt(r_top)} {fmt(r_top)} 0 0 0 {fmt(cx_top)} {fmt(y1_t)} Z"
            )
            y2_t = y_w + S_h * 0.46
            y2_b = -S_h
            r_bot = (y2_b - y2_t) / 2.0
            hole_bot = (
                f"M{fmt(x_in)} {fmt(y2_t)} "
                f"V{fmt(y2_b)} "
                f"H{fmt(cx_bot)} "
                f"A{fmt(r_bot)} {fmt(r_bot)} 0 0 0 {fmt(cx_bot)} {fmt(y2_t)} Z"
            )
            w = (cx_bot - x) + R_bot
            return [outer, hole_top, hole_bot], w

        if ch == "A":
            apex_w = round(S_v * 1.12, 2)
            dx_leg = round(C * math.tan(math.radians(15.0)), 2)
            w = round(apex_w + 2.0 * dx_leg, 2)
            leg_len = math.hypot(dx_leg, C)
            sx = round((S_v * 0.96) * leg_len / C, 2)
            y_bar_bot = -round(C * 0.23, 2)
            S_bar = round(S_h * 0.92, 2)
            y_bar_top = y_bar_bot - S_bar

            def x_in_l(yv: float) -> float:
                return x + sx + (-yv) * dx_leg / C

            def x_in_r(yv: float) -> float:
                return x + w - sx - (-yv) * dx_leg / C

            y_in_apex = -(w / 2.0 - sx) * C / dx_leg
            outer = (
                f"M{fmt(x + dx_leg)} {fmt(-C)} "
                f"H{fmt(x + w - dx_leg)} "
                f"L{fmt(x + w)} 0 "
                f"H{fmt(x + w - sx)} "
                f"L{fmt(x_in_r(y_bar_bot))} {fmt(y_bar_bot)} "
                f"H{fmt(x_in_l(y_bar_bot))} "
                f"L{fmt(x + sx)} 0 "
                f"H{fmt(x)} Z"
            )
            hole = (
                f"M{fmt(x + w / 2.0)} {fmt(y_in_apex)} "
                f"L{fmt(x_in_l(y_bar_top))} {fmt(y_bar_top)} "
                f"H{fmt(x_in_r(y_bar_top))} Z"
            )
            return [outer, hole], w

        if ch == "P":
            y_b = -round(C * 0.41, 2)
            R_p = (y_b + C) / 2.0
            flat_p = S_v + round(C * 0.22, 2)
            cx_p = x + flat_p
            w = flat_p + R_p
            outer = (
                f"M{fmt(x)} {fmt(-C)} "
                f"H{fmt(cx_p)} "
                f"A{fmt(R_p)} {fmt(R_p)} 0 0 1 {fmt(cx_p)} {fmt(y_b)} "
                f"H{fmt(x + S_v)} "
                f"V0 "
                f"H{fmt(x)} Z"
            )
            y_it = -C + S_h
            y_ib = y_b - S_h
            r_p = (y_ib - y_it) / 2.0
            hole = (
                f"M{fmt(x + S_v)} {fmt(y_it)} "
                f"V{fmt(y_ib)} "
                f"H{fmt(cx_p)} "
                f"A{fmt(r_p)} {fmt(r_p)} 0 0 0 {fmt(cx_p)} {fmt(y_it)} Z"
            )
            return [outer, hole], w

        if ch == "I":
            return [rect_path(x, -C, S_v, C)], S_v

        if ch == "F":
            w = round(C * 0.61, 2)
            w_mid = round(w * 0.88, 2)
            y_mid_t = -round(C * 0.55, 2)
            y_mid_b = y_mid_t + round(S_h * 0.94, 2)
            path = (
                f"M{fmt(x)} {fmt(-C)} "
                f"H{fmt(x + w)} "
                f"V{fmt(-C + S_h)} "
                f"H{fmt(x + S_v)} "
                f"V{fmt(y_mid_t)} "
                f"H{fmt(x + w_mid)} "
                f"V{fmt(y_mid_b)} "
                f"H{fmt(x + S_v)} "
                f"V0 "
                f"H{fmt(x)} Z"
            )
            return [path], w

        if ch == "M":
            w = round(C * 0.88, 2)
            S_m = round(S_v * 0.94, 2)
            shoulder = round(S_v * 1.32, 2)
            tip_w = round(S_v * 0.82, 2)
            y_tip_b = -round(C * 0.14, 2)
            y_tip_t = y_tip_b - round(S_v * 1.35, 2)
            y_arm = -C + round(S_v * 1.65, 2)
            path = (
                f"M{fmt(x)} {fmt(-C)} "
                f"H{fmt(x + shoulder)} "
                f"L{fmt(x + w / 2.0)} {fmt(y_tip_t)} "
                f"L{fmt(x + w - shoulder)} {fmt(-C)} "
                f"H{fmt(x + w)} "
                f"V0 "
                f"H{fmt(x + w - S_m)} "
                f"V{fmt(y_arm)} "
                f"L{fmt(x + w / 2.0 + tip_w / 2.0)} {fmt(y_tip_b)} "
                f"H{fmt(x + w / 2.0 - tip_w / 2.0)} "
                f"L{fmt(x + S_m)} {fmt(y_arm)} "
                f"V0 "
                f"H{fmt(x)} Z"
            )
            return [path], w

        if ch == "o":
            cx = x + R
            return [circle_cw(cx, cy, R), circle_ccw(cx, cy, r)], 2 * R

        if ch == "c":
            cx = x + R
            ang = math.radians(38.0)
            ox_t, oy_t = cx + R * math.cos(-ang), cy + R * math.sin(-ang)
            ix_t, iy_t = cx + r * math.cos(-ang), cy + r * math.sin(-ang)
            ox_b, oy_b = cx + R * math.cos(ang), cy + R * math.sin(ang)
            ix_b, iy_b = cx + r * math.cos(ang), cy + r * math.sin(ang)
            path = (
                f"M{fmt(ox_t)} {fmt(oy_t)} "
                f"L{fmt(ix_t)} {fmt(iy_t)} "
                f"A{fmt(r)} {fmt(r)} 0 1 0 {fmt(ix_b)} {fmt(iy_b)} "
                f"L{fmt(ox_b)} {fmt(oy_b)} "
                f"A{fmt(R)} {fmt(R)} 0 1 1 {fmt(ox_t)} {fmt(oy_t)} Z"
            )
            return [path], round(R + R * math.cos(ang), 2)

        if ch == "r":
            w = round(R * 1.18, 2)
            R_r = w
            r_r = R_r - S
            cy_r = -H - ov + R_r
            dy_j = math.sqrt(max(0.0, R_r * R_r - r_r * r_r))
            y_j = cy_r - dy_j
            path = (
                f"M{fmt(x)} {fmt(-H)} "
                f"H{fmt(x + S)} "
                f"V{fmt(y_j)} "
                f"A{fmt(R_r)} {fmt(R_r)} 0 0 1 {fmt(x + w)} {fmt(-H - ov)} "
                f"V{fmt(-H - ov + S)} "
                f"A{fmt(r_r)} {fmt(r_r)} 0 0 0 {fmt(x + S)} {fmt(cy_r)} "
                f"V0 "
                f"H{fmt(x)} Z"
            )
            return [path], w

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
            if prev == " " or ch == " ":
                extra = extra_gaps.get(idx, 0.0) if extra_gaps else 0.0
                cur_x += extra
            else:
                pair_adj = 0.0
                if prev in ROUND_CHARS and ch in ROUND_CHARS:
                    pair_adj = -tracking * 0.25
                elif (prev in ROUND_CHARS and ch == "n") or (prev == "n" and ch in ROUND_CHARS):
                    pair_adj = -tracking * 0.12
                elif prev == "B" and ch == "a":
                    pair_adj = -tracking * 0.16
                elif prev == "A" and ch in ("u", "t"):
                    pair_adj = -tracking * 0.30
                elif prev == "A" and ch == "P":
                    pair_adj = -tracking * 0.18
                elif prev == "P" and ch == "I":
                    pair_adj = tracking * 0.04
                elif prev == "A" and ch == "I":
                    pair_adj = -tracking * 0.10
                elif prev == "F" and ch == "e":
                    pair_adj = -tracking * 0.30
                elif prev == "M" and ch == "a":
                    pair_adj = -tracking * 0.10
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


DESCENDER_CHARS = set("gjpqy")
_SYNE_GLYPHS_CACHE: dict | None = None


def _load_syne_glyphs() -> dict:
    """Load pre-extracted Syne Bold 700 normalized glyph paths (cap_height = 1.0)."""
    global _SYNE_GLYPHS_CACHE
    if _SYNE_GLYPHS_CACHE is None:
        glyph_file = Path(__file__).resolve().parent / "syne-bold-glyphs.json"
        _SYNE_GLYPHS_CACHE = json.loads(glyph_file.read_text(encoding="utf-8"))
    return _SYNE_GLYPHS_CACHE


def _path_bounds(d: str) -> tuple[float, float, float, float]:
    """Compute exact coordinate bounding box (min_x, min_y, max_x, max_y) of an SVG path."""
    tokens = re.findall(r"[MLHVQAZ]|-?\d+(?:\.\d+)?", d)
    xs: list[float] = []
    ys: list[float] = []
    i = 0
    cmd = ""
    cur_x = 0.0
    cur_y = 0.0
    while i < len(tokens):
        t = tokens[i]
        if t in ("M", "L", "H", "V", "Q", "A", "Z"):
            cmd = t
            i += 1
            continue
        if cmd in ("M", "L"):
            cur_x, cur_y = float(t), float(tokens[i + 1])
            xs.append(cur_x)
            ys.append(cur_y)
            i += 2
        elif cmd == "Q":
            x1, y1 = float(t), float(tokens[i + 1])
            cur_x, cur_y = float(tokens[i + 2]), float(tokens[i + 3])
            xs.extend((x1, cur_x))
            ys.extend((y1, cur_y))
            i += 4
        elif cmd == "H":
            cur_x = float(t)
            xs.append(cur_x)
            i += 1
        elif cmd == "V":
            cur_y = float(t)
            ys.append(cur_y)
            i += 1
        elif cmd == "A":
            cur_x, cur_y = float(tokens[i + 5]), float(tokens[i + 6])
            xs.append(cur_x)
            ys.append(cur_y)
            i += 7
        else:
            i += 1
    if not xs:
        return (0.0, 0.0, 0.0, 0.0)
    return (min(xs), min(ys), max(xs), max(ys))


def syne_layout_word(
    word: str,
    target_cap_height: float,
    tracking_em: float = -0.015,
) -> tuple[list[str], list[list[str]], tuple[float, float, float, float]]:
    """
    Layout a word using Syne Bold 700 pure vector paths at baseline y=0.
    Returns (all_subpaths, per_char_subpaths, (min_x, min_y, max_x, max_y)).
    """
    data = _load_syne_glyphs()
    glyphs = data["glyphs"]
    upem = float(data["upem"])
    cap_h = float(data["cap_h"])
    tracking_scaled = tracking_em * (upem / cap_h) * target_cap_height

    cursor_x = 0.0
    all_paths: list[str] = []
    per_char: list[list[str]] = []
    min_x, min_y, max_x, max_y = 1e9, 1e9, -1e9, -1e9

    for idx, ch in enumerate(word):
        g = glyphs.get(ch)
        if not g:
            per_char.append([])
            continue
        adv = float(g["adv"]) * target_cap_height
        raw_d = g["d"]
        if ch == " " or not raw_d:
            per_char.append([])
            cursor_x += adv
            continue

        transformed = translate_path(raw_d, cursor_x, 0.0, target_cap_height)
        x0, y0, x1, y1 = _path_bounds(transformed)
        min_x = min(min_x, x0)
        min_y = min(min_y, y0)
        max_x = max(max_x, x1)
        max_y = max(max_y, y1)

        all_paths.append(transformed)
        per_char.append([transformed])
        cursor_x += adv
        if idx < len(word) - 1:
            cursor_x += tracking_scaled

    if min_x > max_x:
        min_x = min_y = max_x = max_y = 0.0
    return all_paths, per_char, (min_x, min_y, max_x, max_y)


def syne_fit_in_chamber(
    word: str,
    target_cap: float,
    max_width: float,
    tracking_em: float,
    cx: float,
    cy: float,
) -> list[str]:
    """Layout word in Syne Bold 700, shrink proportionally if wider than max_width, and center at (cx, cy)."""
    paths, _, (x0, y0, x1, y1) = syne_layout_word(word, target_cap, tracking_em)
    w = x1 - x0
    if w > max_width and w > 0:
        scaled_cap = target_cap * (max_width / w)
        paths, _, (x0, y0, x1, y1) = syne_layout_word(word, scaled_cap, tracking_em)
    dx = cx - (x0 + x1) / 2.0
    dy = cy - (y0 + y1) / 2.0
    return [translate_path(p, dx, dy, 1.0) for p in paths]


def compute_badge_geometry(sub: str) -> tuple[str, str, list[str], list[str]]:
    """
    Build locked upward-concave soft-V Split Badge geometry on a 256x256 canvas:
    - Top solid colored canopy whose bottom edge indents upward by exact 15 deg (y_side=132, y_tip=106.14, tip_smooth=18)
    - Reversed 'band' wordmark in top canopy (baseline y=93)
    - Bottom framed chamber (7.5-unit outer border) rising into the concave arch, bearing sub-product wordmark
    Returns (outer_d, bottom_chamber_d, top_band_subpaths, bot_sub_subpaths).
    """
    bx_box, by_box, bw_box, bh_box, rx = 24.0, 24.0, 208.0, 208.0, 28.0
    border = 7.5
    cx = bx_box + bw_box / 2.0  # 128.0
    ix = bx_box + border
    iw = bw_box - 2 * border
    by_in = by_box + bh_box - border  # 224.5
    irx = max(0.0, rx - border)

    half_w = iw / 2.0
    y_side = 132.0
    dy = round(half_w * math.tan(math.radians(15.0)), 2)  # 25.86 (exact 15 deg)
    y_tip = round(y_side - dy, 2)  # 106.14
    tip_smooth = 18.0
    leg_len = math.hypot(half_w, dy)
    ux = half_w / leg_len
    uy = dy / leg_len
    d = min(tip_smooth, leg_len * 0.45)
    p1x, p1y = cx + ux * d, y_tip + uy * d
    p2x, p2y = cx - ux * d, y_tip + uy * d

    outer = rect_path(bx_box, by_box, bw_box, bh_box, rx)
    bottom_chamber = (
        f"M{fmt(ix)} {fmt(y_side)} "
        f"L{fmt(p2x)} {fmt(p2y)} "
        f"Q{fmt(cx)} {fmt(y_tip)} {fmt(p1x)} {fmt(p1y)} "
        f"L{fmt(ix + iw)} {fmt(y_side)} "
        f"V{fmt(by_in - irx)} "
        f"A{fmt(irx)} {fmt(irx)} 0 0 1 {fmt(ix + iw - irx)} {fmt(by_in)} "
        f"H{fmt(ix + irx)} "
        f"A{fmt(irx)} {fmt(irx)} 0 0 1 {fmt(ix)} {fmt(by_in - irx)} Z"
    )

    # Top solid canopy: reversed 'band' in Syne Bold 700 (lowercase, centered at (128, 69))
    top_band_subpaths = syne_fit_in_chamber(
        "band", target_cap=48.0, max_width=140.0, tracking_em=-0.01, cx=128.0, cy=69.0
    )

    # Bottom framed chamber: sub-product module ('API', 'AUTH', 'FEED', ... uppercase, centered at (128, 174))
    sub_upper = sub.upper()
    sub_cap = 44.0 if len(sub_upper) <= 4 else 38.0
    bot_sub_subpaths = syne_fit_in_chamber(
        sub_upper, target_cap=sub_cap, max_width=136.0, tracking_em=-0.01, cx=128.0, cy=174.0
    )

    return outer, bottom_chamber, top_band_subpaths, bot_sub_subpaths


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
    chamber_bg: str,
    sub_fg: str,
    band_fg: str,
) -> str:
    """Render dual-tone soft-V Split Badge SVG (top colored 'band' canopy + bottom framed sub-module)."""
    outer, bottom_chamber, top_band_subpaths, bot_sub_subpaths = compute_badge_geometry(sub)
    band_d = " ".join(top_band_subpaths)
    sub_d = " ".join(bot_sub_subpaths)
    body = (
        f'  <path fill="{base_color}" d="{outer}"/>\n'
        f'  <path fill="{chamber_bg}" d="{bottom_chamber}"/>\n'
        f'  <path fill="{band_fg}" d="{band_d}"/>\n'
        f'  <path fill="{sub_fg}" d="{sub_d}"/>'
    )
    return wrap_svg(256, 256, title, body)


def render_symbol_mono(sub: str, title: str, fill_color: str) -> str:
    """
    Render true-transparent monochrome soft-V Split Badge.
    Top canopy + 'band' + bottom_chamber use fill-rule="evenodd" for true knockout;
    lower-chamber uppercase sub-module uses nonzero to preserve font stroke overlaps cleanly.
    """
    outer, bottom_chamber, top_band_subpaths, bot_sub_subpaths = compute_badge_geometry(sub)
    frame_combined = " ".join([outer, bottom_chamber] + top_band_subpaths)
    sub_combined = " ".join(bot_sub_subpaths)
    body = (
        f'  <path fill="{fill_color}" fill-rule="evenodd" d="{frame_combined}"/>\n'
        f'  <path fill="{fill_color}" d="{sub_combined}"/>'
    )
    return wrap_svg(256, 256, title, body)


def render_horizontal_lockup(
    palette: BrandPalette,
    theme: str,
    title: str,
) -> tuple[str, int, int]:
    """
    Render adaptive-width x 256 horizontal combination lockup:
    Left: 256x256 standard dual-chamber badge (top colored 'band' canopy + bottom framed uppercase sub-module).
    Right: pure Syne Bold 700 <path> lockup ('band API', 'band AUTH', 'band FEED', ...).
    """
    outer, bottom_chamber, top_band_subpaths, bot_sub_subpaths = compute_badge_geometry(palette.sub)
    band_d = " ".join(top_band_subpaths)
    sub_d = " ".join(bot_sub_subpaths)

    if theme == "light":
        base_c = palette.light_base
        cabin_bg = palette.light_top_bg
        band_fg = palette.light_bot_fg
        sub_fg = palette.light_top_fg
        band_word_fg = palette.light_base
        sub_word_fg = palette.light_domain_fg
    elif theme == "dark":
        base_c = palette.dark_base
        cabin_bg = palette.dark_top_bg
        band_fg = palette.dark_bot_fg
        sub_fg = palette.dark_top_fg
        band_word_fg = palette.dark_top_fg
        sub_word_fg = palette.dark_domain_fg
    else:
        raise ValueError(f"Unsupported theme: {theme}")

    # Right wordmark typography: lowercase 'band' + uppercase sub ('band API', 'band AUTH', 'band FEED') in Syne Bold 700
    display_label = f"band {palette.sub.upper()}"
    _, per_char, (bx0, by0, bx1, by1) = syne_layout_word(
        display_label, target_cap_height=88.0, tracking_em=-0.02
    )

    start_x = 284.0  # 232 (badge right) + 52 clear gap (25% of badge width)
    dx = start_x - bx0
    dy = 128.0 - (by0 + by1) / 2.0  # optically centered against [24..232] badge box
    right_margin = 28.0
    width = int(round(start_x + (bx1 - bx0) + right_margin))
    height = 256

    if " " in display_label:
        space_idx = display_label.index(" ")
        prefix_chars = per_char[:space_idx]
        suffix_chars = per_char[space_idx + 1 :]
    else:
        prefix_chars = []
        suffix_chars = per_char

    prefix_paths = [
        translate_path(p, dx, dy, 1.0)
        for ch_paths in prefix_chars
        for p in ch_paths
    ]
    suffix_paths = [
        translate_path(p, dx, dy, 1.0)
        for ch_paths in suffix_chars
        for p in ch_paths
    ]

    prefix_d = " ".join(prefix_paths)
    suffix_d = " ".join(suffix_paths)

    word_lines = []
    if prefix_d:
        word_lines.append(f'  <path fill="{band_word_fg}" d="{prefix_d}"/>')
    if suffix_d:
        word_lines.append(f'  <path fill="{sub_word_fg}" d="{suffix_d}"/>')

    body = "\n".join(
        [
            f'  <path fill="{base_c}" d="{outer}"/>',
            f'  <path fill="{cabin_bg}" d="{bottom_chamber}"/>',
            f'  <path fill="{band_fg}" d="{band_d}"/>',
            f'  <path fill="{sub_fg}" d="{sub_d}"/>',
            *word_lines,
        ]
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
    centered in the enlarged lower chamber (optical center ~ (128, 155)).
    Returns (combined_d, fill_rule_or_None).
    """
    if sub == "api":
        # Precision 2x2 rounded-square modular matrix (36x36 cells, 16-unit cross gap)
        tile = 36.0
        gap = 16.0
        rx = 8.0
        x0 = 128.0 - tile - gap / 2.0  # 84
        y0 = 154.0 - tile - gap / 2.0  # 110 (y: 110..198)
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
        cy_arch = 136.0  # shackle top at y=106, clear of V-tip y~96
        r_out = 30.0
        r_in = 12.0  # 18-unit bold shackle thickness
        bx, by, bw, bh, brx = 84.0, 150.0, 88.0, 54.0, 12.0  # body y: 150..204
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
        ky = 171.0
        kr = 9.0
        stem_half = 5.0
        kdy = math.sqrt(kr * kr - stem_half * stem_half)
        keyhole = (
            f"M{fmt(cx - stem_half)} {fmt(ky + kdy)} "
            f"A{fmt(kr)} {fmt(kr)} 0 1 1 {fmt(cx + stem_half)} {fmt(ky + kdy)} "
            f"V192 "
            f"H{fmt(cx - stem_half)} Z"
        )
        return " ".join([outer, shackle_hole, keyhole]), "evenodd"

    if sub == "feed":
        # Bottom-left origin dot + 2 concentric 90-degree broadcast arcs (pure closed paths)
        ox, oy = 95.0, 188.0  # dot bottom at y=199, outer arc top at y=111
        dot = circle_cw(ox, oy, 11.0)
        arc1 = _small_quarter_arc(ox, oy, 26.0, 44.0)
        arc2 = _small_quarter_arc(ox, oy, 59.0, 77.0)
        return " ".join([dot, arc1, arc2]), None

    if sub == "ai":
        # Bold 4-pointed geometric spark with central diamond cutout
        cx, cy = 128.0, 155.0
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
        outer = rect_path(84.0, 121.0, 88.0, 68.0, 10.0)
        flap = "M96 133 H160 L128 159 Z"
        return f"{outer} {flap}", "evenodd"

    if sub == "pay":
        # Bold payment card with horizontal magnetic-band cutout
        outer = rect_path(84.0, 123.0, 88.0, 64.0, 10.0)
        slot = rect_path(84.0, 139.0, 88.0, 18.0, 0.0)
        return f"{outer} {slot}", "evenodd"

    # Generic fallback: bold concentric ring (stroke = 22 units)
    outer = circle_cw(128.0, 155.0, 42.0)
    inner = circle_ccw(128.0, 155.0, 20.0)
    return f"{outer} {inner}", "evenodd"


def compute_small_badge_geometry(sub: str) -> tuple[str, str, str, str, str | None]:
    """
    Build simplified small-size Favicon / Glyph master geometry on a 256x256 canvas:
    - Rounded outer box (208x208, rx=34) with thicker border=12
    - Compact solid colored upward-concave soft-V canopy (y_side=94, y_tip=69.35, exact 15 deg, no tiny 'band' text)
    - Enlarged framed bottom chamber rising into the concave arch, housing bold geometric micro-icon
    Returns (lower_backing_d, outer_d, bottom_chamber_d, icon_d, icon_fill_rule).
    """
    bx_box, by_box, bw_box, bh_box, rx = 24.0, 24.0, 208.0, 208.0, 34.0
    border = 12.0
    cx = bx_box + bw_box / 2.0  # 128.0
    ix = bx_box + border
    iw = bw_box - 2 * border
    by_in = by_box + bh_box - border  # 220.0
    irx = max(0.0, rx - border)

    half_w = iw / 2.0
    y_side = 94.0
    dy = round(half_w * math.tan(math.radians(15.0)), 2)  # 24.65 (exact 15 deg)
    y_tip = round(y_side - dy, 2)  # 69.35
    tip_smooth = 18.0
    leg_len = math.hypot(half_w, dy)
    ux = half_w / leg_len
    uy = dy / leg_len
    d = min(tip_smooth, leg_len * 0.45)
    p1x, p1y = cx + ux * d, y_tip + uy * d
    p2x, p2y = cx - ux * d, y_tip + uy * d

    outer = rect_path(bx_box, by_box, bw_box, bh_box, rx)
    bottom_chamber = (
        f"M{fmt(ix)} {fmt(y_side)} "
        f"L{fmt(p2x)} {fmt(p2y)} "
        f"Q{fmt(cx)} {fmt(y_tip)} {fmt(p1x)} {fmt(p1y)} "
        f"L{fmt(ix + iw)} {fmt(y_side)} "
        f"V{fmt(by_in - irx)} "
        f"A{fmt(irx)} {fmt(irx)} 0 0 1 {fmt(ix + iw - irx)} {fmt(by_in)} "
        f"H{fmt(ix + irx)} "
        f"A{fmt(irx)} {fmt(irx)} 0 0 1 {fmt(ix)} {fmt(by_in - irx)} Z"
    )
    # Lower chamber backing sits strictly inside the 12-unit outer frame and covers concave y_tip=69.35
    lower_backing = rect_path(28.0, 56.0, 200.0, 172.0, 30.0)
    icon_d, icon_rule = _small_micro_icon(sub)
    return lower_backing, outer, bottom_chamber, icon_d, icon_rule


def render_symbol_small(palette: BrandPalette, title: str | None = None) -> str:
    """Render simplified small-size Favicon / Glyph master SVG (zero <text>, zero strokes, single <title>)."""
    lower_back, outer, bottom_chamber, icon_d, icon_rule = compute_small_badge_geometry(palette.sub)
    rule_attr = f' fill-rule="{icon_rule}"' if icon_rule else ""
    body = (
        f'  <path fill="{palette.light_top_bg}" d="{lower_back}"/>\n'
        f'  <path fill="{palette.light_base}" fill-rule="evenodd" d="{outer} {bottom_chamber}"/>\n'
        f'  <path fill="{palette.light_base}"{rule_attr} d="{icon_d}"/>'
    )
    return wrap_svg(256, 256, title or f"{palette.app_name} symbol (small)", body)


def render_favicon_svg(palette: BrandPalette) -> str:
    """Render tight 256x256 web/favicon.svg (~2% margin) from symbol-small geometry with single <title>."""
    lower_back, outer, bottom_chamber, icon_d, icon_rule = compute_small_badge_geometry(palette.sub)
    scale = (256.0 * (1.0 - 2.0 * 0.02)) / 208.0  # 245.76 / 208.0
    dx = 128.0 - 128.0 * scale
    dy = 128.0 - 128.0 * scale

    lb_t = translate_path(lower_back, dx, dy, scale)
    outer_t = translate_path(outer, dx, dy, scale)
    bc_t = translate_path(bottom_chamber, dx, dy, scale)
    icon_t = translate_path(icon_d, dx, dy, scale)
    rule_attr = f' fill-rule="{icon_rule}"' if icon_rule else ""
    body = (
        f'  <path fill="{palette.light_top_bg}" d="{lb_t}"/>\n'
        f'  <path fill="{palette.light_base}" fill-rule="evenodd" d="{outer_t} {bc_t}"/>\n'
        f'  <path fill="{palette.light_base}"{rule_attr} d="{icon_t}"/>'
    )
    return wrap_svg(256, 256, f"{palette.app_name} favicon", body)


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
    outer, bottom_chamber, top_band_subpaths, bot_sub_subpaths = compute_badge_geometry(palette.sub)
    band_d = " ".join(top_band_subpaths)
    sub_d = " ".join(bot_sub_subpaths)
    scale = (256.0 * target_fraction) / 208.0
    dx = 128.0 - 128.0 * scale
    dy = 128.0 - 128.0 * scale
    body = (
        f'  <rect width="256" height="256" fill="{bg}"/>\n'
        f'  <path fill="{palette.light_base}" d="{translate_path(outer, dx, dy, scale)}"/>\n'
        f'  <path fill="{palette.light_top_bg}" d="{translate_path(bottom_chamber, dx, dy, scale)}"/>\n'
        f'  <path fill="{palette.light_bot_fg}" fill-rule="evenodd" d="{translate_path(band_d, dx, dy, scale)}"/>\n'
        f'  <path fill="{palette.light_top_fg}" fill-rule="evenodd" d="{translate_path(sub_d, dx, dy, scale)}"/>'
    )
    return wrap_svg(256, 256, f"{palette.app_name} app icon", body)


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
            f"{palette.app_name} symbol (light)",
            palette.light_base,
            palette.light_top_bg,
            palette.light_top_fg,
            palette.light_bot_fg,
        ),
        "symbol-dark.svg": render_symbol_color(
            palette.sub,
            f"{palette.app_name} symbol (dark)",
            palette.dark_base,
            palette.dark_top_bg,
            palette.dark_top_fg,
            palette.dark_bot_fg,
        ),
        "symbol-black.svg": render_symbol_mono(
            palette.sub,
            f"{palette.app_name} symbol (monochrome black)",
            "#000000",
        ),
        "symbol-white.svg": render_symbol_mono(
            palette.sub,
            f"{palette.app_name} symbol (monochrome white)",
            "#FFFFFF",
        ),
        "symbol-mono.svg": render_symbol_mono(
            palette.sub,
            f"{palette.app_name} symbol (monochrome brand)",
            palette.light_base,
        ),
        "symbol-small.svg": render_symbol_small(palette),
        "horizontal-light.svg": render_horizontal_lockup(
            palette, "light", f"{palette.app_name} horizontal logo (light)"
        )[0],
        "horizontal-dark.svg": render_horizontal_lockup(
            palette, "dark", f"{palette.app_name} horizontal logo (dark)"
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
                  <strong>{pal.app_name}</strong>
                  <code>{pal.domain}</code>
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
      <h1>Band 产品家族 — 正式纯矢量 Logo 资产总览（Scheme 4 · V2）</h1>
      <p>上彩底反白 band 向上凹入顶盖 + 下舱子项目双色徽章 · 横版锁标 Band 跟随主色（零重复字） · 零 &lt;text&gt; · 单色真透明 evenodd 镂空</p>
    </div>
    <div class="meta-pill">Band API / Band Auth / Band Feed · 2x Showcase</div>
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
