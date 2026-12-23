"""Joins the frames that scripts/readme-shots.mjs left in artifacts/readme into docs/images/demo-<language>.gif."""
from pathlib import Path
from PIL import Image

root = Path(__file__).resolve().parent.parent
for language in ("ko", "en"):
    frames = sorted((root / "artifacts/readme").glob(f"{language}-*.png"))
    # Half the captured size, one shared palette: sharp text in a small file.
    small = [Image.open(frame).convert("RGB").resize((1180, 900), Image.LANCZOS) for frame in frames]
    strip = Image.new("RGB", (1180, 900 * len(small)))
    for index, image in enumerate(small):
        strip.paste(image, (0, 900 * index))
    palette = strip.quantize(colors=128, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    images = [image.quantize(palette=palette, dither=Image.Dither.NONE) for image in small]
    target = root / f"docs/images/demo-{language}.gif"
    images[0].save(target, save_all=True, append_images=images[1:], duration=2600, loop=0, optimize=True)
    print(target.relative_to(root), target.stat().st_size // 1024, "KiB", len(images), "frames")
