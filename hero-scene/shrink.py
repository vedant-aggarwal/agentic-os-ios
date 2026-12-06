"""Makes the small copies of the Poly Haven scans (CC0) that build.mjs packs into the scene, in hero-scene/assets/.

  python shrink.py            (needs Pillow and ffmpeg on PATH; downloads the 1k originals once into .cache/)

The scene used to stream the 1k files from Poly Haven's CDN on every open: 11 MB of rock maps and a 1.8 MB HDR,
and nothing showed until they arrived. Here they become 512 px JPGs and a 256x128 HDR (about 0.8 MB together),
which ship inside the app. The rock is seen at phone size, so 512 px holds; the HDR only lights the cave dimly.
"""
import os, subprocess, urllib.request
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE, OUT = os.path.join(HERE, '.cache'), os.path.join(HERE, 'assets')
ROCKS = ['dark_rock_02', 'gray_rocks', 'lichen_rock', 'mossy_rock']
TEX = 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/{id}/{id}_{m}_1k.jpg'
HDR = 'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/hikers_cave_1k.hdr'
# JPEG quality and chroma subsampling per map: normal maps keep more colour detail, since red and green are the slope
QUALITY = {'diff': (80, 2), 'arm': (78, 2), 'nor_gl': (80, 1)}


def fetch(url):
    os.makedirs(CACHE, exist_ok=True)
    path = os.path.join(CACHE, url.rsplit('/', 1)[1])
    if not os.path.exists(path):
        urllib.request.urlretrieve(url, path)
    return path


def main():
    os.makedirs(OUT, exist_ok=True)
    for rid in ROCKS:
        for m, (q, sub) in QUALITY.items():
            im = Image.open(fetch(TEX.format(id=rid, m=m))).convert('RGB').resize((512, 512), Image.LANCZOS)
            im.save(os.path.join(OUT, f'{rid}_{m}.jpg'), quality=q, optimize=True, subsampling=sub)
    subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-i', fetch(HDR),
                    '-vf', 'scale=256:128:flags=area', os.path.join(OUT, 'hikers_cave.hdr')], check=True)
    total = sum(os.path.getsize(os.path.join(OUT, f)) for f in os.listdir(OUT))
    print(f'assets: {total // 1024} KB')


if __name__ == '__main__':
    main()
