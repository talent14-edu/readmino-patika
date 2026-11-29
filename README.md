# Readmino book trails

Interactive reading trails for Readmino (English sister of Okumino), served at **https://content.readmino.app** (and on GitHub Pages) and opened inside Talent14 CTF steps.

- `/` : book list (`index.html`)
- `/<book>/` : the book's step list (`<book>/index.html`)
- `/<book>/step_NN.html` : one step per page

Books:
- `bird_or_ball/step_01.html` … `step_18.html`: "Bird or Ball?" (Grade 2, CEFR A1).

Step files are built from `aila_ekosistemi/readmino/patika_readmino/<book>/` (generators in `_uretim/`); do not edit them here by hand.

## Katalog (kitaplar ve step listeleri)

`index.html` ve `<kitap>/index.html` üretilir, elle düzenlenmez:

```bash
python3 araclar/katalog.py
```

- Kitap bilgileri `kitaplar.json` içindedir (klasör, başlık, sınıf, seviye, kapak, özet).
- Step başlıkları step dosyalarının `<title>` etiketinden okunur; step görseli `<kitap>/img/sNN.webp` (yoksa kapak).
- **Yeni kitap:** klasörünü kopyala, `kitaplar.json`'a bir kayıt ekle, `python3 araclar/katalog.py` çalıştır, commit + push.

## Yayın · Coolify (content.readmino.app)

Coolify `Dockerfile` ile derler: `araclar/katalog.py` çalışır, araç ve kaynak dosyalar silinir, site nginx ile sunulur.

| Ayar | Değer |
|---|---|
| Kaynak | Public Repository · `https://github.com/talent14-edu/readmino-patika` · `main` |
| Build Pack | **Dockerfile** (Nixpacks değil) · Dockerfile: `/Dockerfile` · Base Directory: `/` |
| Ports Exposes | `80` |
| Domain | `https://content.readmino.app` (DNS'te `content` için A kaydı → Coolify sunucusunun IP'si) |

Yerelde deneme:

```bash
docker build -t readmino-patika . && docker run --rm -p 8080:80 readmino-patika   # http://127.0.0.1:8080/
```

Arama motorlarına kapalıdır (`robots.txt` + `noindex`): step sayfalarında CTF kodları bulunur.
