#!/usr/bin/env python3
"""Readmino patika kataloğu (content.readmino.app).

kitaplar.json'daki her kitap için klasördeki step_NN.html dosyalarını tarar ve üretir:
  index.html            ana sayfa · kitaplar
  <klasor>/index.html   kitabın step listesi

Step başlığı step sayfasının <title> etiketinden okunur ("Step 2 · The Fox from the Page · Bird or Ball?").
Step görseli <klasor>/img/sNN.webp varsa o, yoksa kitabın kapağıdır.

Kullanım:  python3 araclar/katalog.py
"""
import html
import json
import re
from pathlib import Path

KOK = Path(__file__).resolve().parent.parent
BASLIK_RE = re.compile(r"<title>\s*Step\s*(\d+)\s*[:·]\s*(.+?)\s*·", re.S)

STIL = """
:root{--krem:#fff5ea;--kagit:#fffcf6;--cizgi:#efdcc4;--yazi:#3b2a1a;--soluk:#7a6450;
--mavi:#2f6fd8;--mavi-k:#1f4fa6;--turuncu:#e4650c;--sari:#ffc233;--yesil:#3fa45b}
*{box-sizing:border-box}
body{margin:0;background:var(--krem);color:var(--yazi);font-family:Nunito,system-ui,sans-serif;font-weight:600;line-height:1.45}
a{color:inherit;text-decoration:none}
.sarmal{max-width:1080px;margin:0 auto;padding:20px 16px 48px}
header{display:flex;align-items:center;gap:12px;margin-bottom:24px}
header img{width:44px;height:44px;border-radius:12px}
header .marka{font-family:'Baloo 2',sans-serif;font-weight:800;font-size:1.6rem;color:var(--turuncu)}
h1,h2,h3{font-family:'Baloo 2',sans-serif;font-weight:800;line-height:1.15;margin:0}
h1{font-size:clamp(1.6rem,4vw,2.3rem);margin-bottom:6px}
.alt{color:var(--soluk);margin:0 0 22px}
.izgara{display:grid;gap:18px;grid-template-columns:repeat(auto-fill,minmax(min(250px,100%),1fr))}
.kart{display:flex;flex-direction:column;background:var(--kagit);border:2px solid var(--cizgi);border-radius:20px;overflow:hidden;
 box-shadow:0 4px 0 var(--cizgi);transition:transform .15s,box-shadow .15s}
.kart:hover,.kart:focus-visible{transform:translateY(-3px);box-shadow:0 7px 0 var(--cizgi);outline:none}
.kart img{width:100%;aspect-ratio:3/2;object-fit:cover;display:block;background:var(--cizgi)}
.kart .govde{padding:14px 16px 16px;display:flex;flex-direction:column;gap:8px;flex:1}
.etiketler{display:flex;flex-wrap:wrap;gap:6px}
.etiket{font-size:.8rem;padding:2px 10px;border-radius:999px;background:#e6efff;color:var(--mavi-k)}
.etiket.t{background:#ffe9d6;color:#b04a06}
.etiket.y{background:#e5f6e8;color:#2b7a41}
.kart p{margin:0;color:var(--soluk);font-size:.95rem}
.dugme{margin-top:auto;align-self:flex-start;background:var(--mavi);color:#fff;padding:8px 16px;border-radius:12px;font-weight:800;box-shadow:0 3px 0 var(--mavi-k)}
.geri{display:inline-block;margin-bottom:16px;color:var(--mavi-k);font-weight:800}
.kitap-ust{display:grid;gap:20px;grid-template-columns:minmax(0,320px) 1fr;align-items:center;margin-bottom:28px}
.kitap-ust img{width:100%;border-radius:20px;border:2px solid var(--cizgi)}
.no{display:inline-grid;place-items:center;min-width:34px;height:34px;border-radius:50%;background:var(--sari);font-family:'Baloo 2',sans-serif;font-weight:800}
.step .govde{flex-direction:row;align-items:center;gap:12px}
.step h3{font-size:1.1rem}
footer{margin-top:40px;color:var(--soluk);font-size:.85rem;text-align:center}
@media (max-width:640px){.kitap-ust{grid-template-columns:1fr}}
"""


def sayfa(baslik, govde, kok_yolu):
    return f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow">
<title>{html.escape(baslik)}</title>
<link rel="icon" href="{kok_yolu}ortak/readmino_ikon.png">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Baloo+2:wght@700;800&family=Nunito:wght@600;800&display=swap" rel="stylesheet">
<style>{STIL}</style></head>
<body><div class="sarmal">
<header><a href="{kok_yolu}"><img src="{kok_yolu}ortak/readmino_ikon.png" alt=""></a><a class="marka" href="{kok_yolu}">Readmino</a></header>
{govde}
<footer>Readmino · reading trails</footer>
</div></body></html>
"""


def steps_oku(klasor: Path, kapak: str):
    steps = []
    for dosya in sorted(klasor.glob("step_*.html")):
        m = BASLIK_RE.search(dosya.read_text(encoding="utf-8")[:4000])
        if not m:
            raise SystemExit(f"Başlık okunamadı: {dosya}")
        no = int(m.group(1))
        gorsel = f"img/s{no:02d}.webp"
        steps.append({
            "no": no,
            "baslik": html.unescape(m.group(2)),
            "dosya": dosya.name,
            "gorsel": gorsel if (klasor / gorsel).exists() else kapak,
        })
    return sorted(steps, key=lambda s: s["no"])


def main():
    kitaplar = json.loads((KOK / "kitaplar.json").read_text(encoding="utf-8"))
    kartlar = []
    for k in kitaplar:
        klasor = KOK / k["klasor"]
        steps = steps_oku(klasor, k["kapak"])
        if not steps:
            raise SystemExit(f"Step bulunamadı: {klasor}")
        e = html.escape
        etiketler = (f'<span class="etiket">{e(k["sinif"])}</span>'
                     f'<span class="etiket t">{e(k["seviye"])}</span>'
                     f'<span class="etiket y">{len(steps)} steps</span>')

        step_kartlari = "\n".join(
            f'<a class="kart step" href="{e(s["dosya"])}">'
            f'<img src="{e(s["gorsel"])}" alt="" loading="lazy">'
            f'<div class="govde"><span class="no">{s["no"]}</span><h3>{e(s["baslik"])}</h3></div></a>'
            for s in steps)
        kitap_govde = f"""<a class="geri" href="../">← All books</a>
<section class="kitap-ust"><img src="{e(k['kapak'])}" alt="">
<div><h1>{e(k['baslik'])}</h1><div class="etiketler">{etiketler}</div>
<p class="alt" style="margin-top:12px">{e(k['ozet'])}</p>
<a class="dugme" href="{e(steps[0]['dosya'])}">Start reading →</a></div></section>
<h2 style="margin-bottom:14px">Steps</h2>
<div class="izgara">
{step_kartlari}
</div>"""
        (klasor / "index.html").write_text(
            sayfa(f"{k['baslik']} · Readmino", kitap_govde, "../"), encoding="utf-8")

        kartlar.append(
            f'<a class="kart" href="{e(k["klasor"])}/">'
            f'<img src="{e(k["klasor"])}/{e(k["kapak"])}" alt="" loading="lazy">'
            f'<div class="govde"><h2>{e(k["baslik"])}</h2><div class="etiketler">{etiketler}</div>'
            f'<p>{e(k["ozet"])}</p><span class="dugme">Open book →</span></div></a>')
        print(f"{k['klasor']}: {len(steps)} step")

    ana = f"""<h1>Books</h1><p class="alt">Choose a book and read it step by step.</p>
<div class="izgara">
{chr(10).join(kartlar)}
</div>"""
    (KOK / "index.html").write_text(sayfa("Readmino · Books", ana, ""), encoding="utf-8")
    print("index.html üretildi")


if __name__ == "__main__":
    main()
