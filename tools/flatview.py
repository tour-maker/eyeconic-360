"""Straight-line 90-degree view from an equirectangular 360 photo (same maths as studio2d/make_flat_samples.swift)."""
import numpy as np

W, H = 1600, 1200


def flat_coords(src_w, src_h, yaw, pitch, width=W, height=H):
    f = width / 2
    ox, oy = np.meshgrid(np.arange(width) + .5, np.arange(height) + .5)
    dx = (ox - width / 2) / f
    dy = (height / 2 - oy) / f
    lon = np.radians(yaw) + np.arctan(dx)
    lat = np.radians(pitch) + np.arctan(dy / np.sqrt(1 + dx * dx))
    sx = ((lon / (2 * np.pi) + .5) * src_w) % src_w
    sy = np.clip((.5 - lat / np.pi) * src_h, 0, src_h - 1)
    return sx, sy


def sample_photo(photo, sx, sy):
    """Bilinear sample of an RGB array."""
    h, w = photo.shape[:2]
    x0 = np.floor(sx).astype(int); y0 = np.floor(sy).astype(int)
    x1 = (x0 + 1) % w; y1 = np.minimum(y0 + 1, h - 1); x0 %= w
    fx = (sx - np.floor(sx))[..., None]; fy = (sy - np.floor(sy))[..., None]
    p = photo.astype(np.float32)
    top = p[y0, x0] * (1 - fx) + p[y0, x1] * fx
    bot = p[y1, x0] * (1 - fx) + p[y1, x1] * fx
    return np.clip(top * (1 - fy) + bot * fy + .5, 0, 255).astype(np.uint8)


def sample_labels(labels, sx, sy):
    """Label map lookup at pixel centres (labels are pixel-centred, so shift by half a pixel)."""
    h, w = labels.shape
    x = np.floor(sx).astype(int) % w
    y = np.clip(np.floor(sy).astype(int), 0, h - 1)
    return labels[y, x]
