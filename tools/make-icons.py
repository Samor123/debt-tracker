#!/usr/bin/env python3
"""Generate the Debt Tracker PWA icons.

Navy rounded square with a bold white pound sign and a ledger underline.
The same artwork is used for both the `any` and `maskable` purposes, so
the mark is kept well inside the centre (maskable icons are cropped ~20%
at the edges by the OS).
"""
from PIL import Image, ImageDraw, ImageFont

NAVY = (15, 42, 68, 255)        # #0F2A44
WHITE = (255, 255, 255, 255)
FONT_PATH = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"


def make_icon(size: int, out_path: str) -> None:
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # Navy rounded square, full-bleed (the OS crops it for maskable).
    radius = int(size * 0.22)
    draw.rounded_rectangle([0, 0, size - 1, size - 1], radius=radius, fill=NAVY)

    # Bold white pound sign, centred slightly above the middle.
    font_size = int(size * 0.58)
    font = ImageFont.truetype(FONT_PATH, font_size)
    text = "\u00a3"  # £
    bbox = draw.textbbox((0, 0), text, font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    x = (size - tw) / 2 - bbox[0]
    y = (size - th) / 2 - bbox[1] - size * 0.06
    draw.text((x, y), text, font=font, fill=WHITE)

    # Ledger underline: a short rounded white rule below the mark.
    rule_w = int(size * 0.42)
    rule_h = max(4, int(size * 0.028))
    rule_x0 = (size - rule_w) / 2
    rule_y0 = size * 0.74
    draw.rounded_rectangle(
        [rule_x0, rule_y0, rule_x0 + rule_w, rule_y0 + rule_h],
        radius=rule_h // 2,
        fill=WHITE,
    )

    img.save(out_path, "PNG")
    print(f"wrote {out_path} ({size}x{size})")


if __name__ == "__main__":
    make_icon(192, "/home/hatch/workspace/debt-tracker-pwa/icons/icon-192.png")
    make_icon(512, "/home/hatch/workspace/debt-tracker-pwa/icons/icon-512.png")
