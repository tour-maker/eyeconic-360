"""Shading-preserving recolour, the Python twin of web/src/render/recolour.ts.

new colour x smooth shading (blurred brightness inside the mask) x a little fine detail.
Patterned originals use smooth shading only, so the old pattern does not show through.
"""
import cv2
import numpy as np


def to_linear(c):
    c = c / 255.0
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def to_srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055) * 255


def hex_rgb(h):
    h = h.lstrip("#")
    return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], np.float32)


def recolour(rgb, mask, hex_colour, sigma=10.0):
    lin = to_linear(rgb.astype(np.float32))
    lum = lin @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    m = mask.astype(np.float32)
    num = cv2.GaussianBlur(lum * m, (0, 0), sigma)
    den = cv2.GaussianBlur(m, (0, 0), sigma)
    smooth = num / np.maximum(den, 1e-4)
    smooth = np.where(mask, smooth, lum)
    inside = smooth[mask]
    ref = float(np.percentile(inside, 80)) if inside.size else 1.0
    shade = np.clip(smooth / max(ref, 1e-4), 0.05, 1.35)
    detail = np.clip((lum + 0.004) / (smooth + 0.004), 0.5, 1.6)
    spread = float(np.std(np.log(detail[mask]))) if inside.size else 0
    k = 0.15 if spread > 0.18 else 0.7  # patterned → smooth shading only
    colour = to_linear(hex_rgb(hex_colour))
    out = colour[None, None, :] * (shade * detail ** k)[..., None]
    out = to_srgb(out)
    res = rgb.astype(np.float32).copy()
    res[mask] = out[mask]
    return np.clip(res + 0.5, 0, 255).astype(np.uint8)


def soft_alpha(mask, feather=4.0):
    """Alpha that is 0 outside the mask and ramps up over `feather` px inside it (soft edge never leaks out)."""
    d = cv2.distanceTransform(mask.astype(np.uint8), cv2.DIST_L2, 3)
    a = np.clip(0.35 + 0.65 * d / feather, 0, 1)
    a[~mask] = 0
    return (a * 255 + 0.5).astype(np.uint8)
