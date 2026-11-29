# Readmino patika içerik sitesi (content.readmino.app)
# 1. aşama: kitaplar.json + step dosyalarından kataloğu üretir (araclar/katalog.py)
# 2. aşama: yalnızca yayın dosyalarını (index.html, ortak/, kitap klasörleri) nginx ile sunar.

FROM python:3.12-alpine AS derleme
WORKDIR /proje
COPY . .
RUN python3 araclar/katalog.py \
 && rm -rf araclar kitaplar.json README.md Dockerfile nginx.conf .dockerignore .gitignore

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=derleme /proje/ /usr/share/nginx/html/
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s --retries=3 CMD wget -qO /dev/null http://127.0.0.1/ || exit 1
