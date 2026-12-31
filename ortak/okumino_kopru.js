/* Okumino içerik köprüsü · başvuru uygulaması (iframe içindeki adım sayfası ↔ /api/okuminos/ ↔ Okumino uygulaması)

   Bilgin içerik şablonundaki köprünün (bilgin-icerik araclar/sablon/icerik.html) Okumino için ayrı, bağımsız sürümü.
   Sözleşmeler:
   - İçerik → backend: Bilgin iframe entegrasyon rehberi bölüm 3–6 (yol /api/okuminos/, gövdeler ve hata kodları aynı)
     + Okumino ekleri: olay türleri reading | production | behavior ("Okumino içerik altyapısı: backend gereksinimleri").
   - İçerik → uygulama: iframe protokolü v2.1 (finished, session_ended; Okumino eki: next_step); kanal adı 'okumino'.

   Açılış: Okumino uygulaması launch/ ile {code, entry_url} alır, iframe'i  <entry_url>#k=<code>&api=<API kökeni>  ile açar.
   Kod adresten hemen silinir. Kod yoksa sayfa bağlı değildir (yerel mod): köprü hiçbir istek göndermez.
   Tek istisna "Tekrar dene": devret() token'ı sekmeye bir kez bırakır, yeniden yüklenen sayfa onunla bağlı açılır.

   Kullanım (sayfada):
     const k = OkuminoKopru.olustur({contentId: 'OKU.SARMASIK.A05', version: 1});
     const durum = await k.baslat();                    // session/ + attempts/start/  → {mod:'normal'|'inceleme', ...}
     await k.cevap(itemId, {choice: optionId}, 5400);    // answers/
     k.sure('hazirlik', 42000);                          // timing olayı (kuyruğa)
     k.davranis({behavior_id, mechanic: 'tahmin', value: 'OKU.SARMASIK.A05-D-HAZIRLIK-T1'});
     const sonuc = await k.bitir();                      // kuyruğu boşaltır, finish/, üst pencereye 'finished'
*/
(function (kok) {
  'use strict';

  const PROTOKOL_SURUM = '2.1';
  const KANAL = 'okumino';
  const API_YOLU = '/api/okuminos/';
  // #api= yalnız bu listeden kabul edilir; ilki varsayılan. Okumino API kökenleri backend'den gelince güncellenir (K7).
  const API_ADRESLERI = ['https://app.talent14.com', 'https://app-dev.talent14.com'];
  const ZAMAN_ASIMI_MS = 10000;
  const BEKLEMELER_MS = [1000, 3000, 6000];      // ağ hatası, zaman aşımı, 429 ve 5xx'te aynı istek yeniden denenir
  const KUYRUK_ARALIK_MS = 15000;

  const yeniId = () => (kok.crypto && kok.crypto.randomUUID) ? kok.crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); });

  class OturumHatasi extends Error { constructor(neden) { super(neden); this.neden = neden; } }   // yeniden açılış gerekir
  class IstekHatasi extends Error { constructor(kod, durum) { super(kod); this.kod = kod; this.durum = durum; } }
  class BaglantiHatasi extends Error {}

  /* Açılış parametreleri: #k=<kod>&api=<köken>. Kod okunur okunmaz adresten silinir (parça sunucuya ve Referer'a gitmez). */
  function acilisOku(loc, hist) {
    const p = new URLSearchParams((loc.hash || '').slice(1));
    const kod = p.get('k'), api = p.get('api');
    if (kod && hist) try { hist.replaceState(null, '', loc.pathname + loc.search); } catch (e) {}
    return { kod, api: API_ADRESLERI.includes(api) ? api : API_ADRESLERI[0] };
  }

  /* Mesajın gideceği üst köken: ancestorOrigins (Chrome, Safari), yoksa Referer. Bilinmiyorsa mesaj gönderilmez. */
  function ustKoken(w) {
    try {
      const a = w.location.ancestorOrigins;
      if (a && a.length && a[0] !== 'null') return a[0];
      if (w.document.referrer) return new URL(w.document.referrer).origin;
    } catch (e) {}
    return null;
  }

  /* HTTP durumu → hata türü. Gövdedeki İngilizce detail ayrıştırılmaz (rehber 1.5). */
  function hataCevir(uc, durum) {
    if (durum === 401) return new OturumHatasi('session_expired');
    if (durum === 403) return new OturumHatasi('access_denied');
    if (uc === 'start' && durum === 409) return new OturumHatasi('version_outdated');
    if (uc === 'start' && durum === 404) return new OturumHatasi('version_not_registered');
    if (durum === 409 || durum === 404) return new IstekHatasi('senkron', durum);   // attempt kapanmış: start/ ile yeniden oku
    return new IstekHatasi('hata_' + durum, durum);
  }

  /* Tekrar deneme devri: launch kodu tek kullanımlık olduğu için "Tekrar dene"de sayfa yeniden yüklenmeden önce
     oturum token'ı bu sekmenin sessionStorage'ına bir kez bırakılır; yeni yüklenen sayfa okur ve hemen siler.
     Yalnız aynı içerik ve süresi dolmamış token kabul edilir. */
  const DEVIR_ANAHTAR = cid => 'okm_devir_' + cid;
  function devirOku(w, contentId) {
    try {
      const s = w.sessionStorage, ham = s && s.getItem(DEVIR_ANAHTAR(contentId));
      if (!ham) return null;
      s.removeItem(DEVIR_ANAHTAR(contentId));
      const d = JSON.parse(ham);
      if (!d || !d.token || !API_ADRESLERI.includes(d.api) || !(Date.parse(d.expires_at) > Date.now() + 60000)) return null;
      return d;
    } catch (e) { return null; }
  }

  function olustur({ contentId, version, pencere = kok, fetchFn = kok.fetch && kok.fetch.bind(kok), beaconFn } = {}) {
    if (!contentId || !Number.isInteger(version)) throw new Error('contentId ve version gerekli');
    const w = pencere;
    const ACILIS = acilisOku(w.location || {}, w.history);
    const DEVIR = ACILIS.kod ? null : devirOku(w, contentId);
    if (DEVIR) ACILIS.api = DEVIR.api;
    const BAGLI = !!ACILIS.kod || !!DEVIR;
    const UST = w.parent && w.parent !== w ? ustKoken(w) : null;
    const gonderBeacon = beaconFn || (w.navigator && w.navigator.sendBeacon && w.navigator.sendBeacon.bind(w.navigator));
    let token = null, bitis = 0, yenileZaman = null, attemptId = null, kapandi = false;
    const kuyruk = [];          // {event_id, attempt_id, type, occurred_at, data}; gönderilene kadar aynı event_id ile kalır
    let kuyrukZaman = null;

    /* ── Uygulamaya bildirim (protokol v2.1). Yalnız işarettir; uygulama durumu backend'den yeniden okur. ── */
    function bildir(type, data) {
      if (!BAGLI || !UST) return;
      try { w.parent.postMessage({ channel: KANAL, version: PROTOKOL_SURUM, type, data: { content_id: contentId, ...data } }, UST); } catch (e) {}
    }

    /* ── Taşıma ── */
    async function birKez(uc, yol, govde) {
      const kes = new AbortController(), zaman = setTimeout(() => kes.abort(), ZAMAN_ASIMI_MS);
      try {
        const r = await fetchFn(ACILIS.api + API_YOLU + yol, {
          method: 'POST', signal: kes.signal,
          headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
          body: JSON.stringify(govde),
        });
        const veri = await r.json().catch(() => null);
        return { durum: r.status, veri, bekle: Number(r.headers && r.headers.get && r.headers.get('Retry-After')) || 0 };
      } catch (e) {
        return { durum: 0 };
      } finally { clearTimeout(zaman); }
    }

    async function istek(uc, yol, govde, { tekrar = true } = {}) {
      if (!BAGLI) throw new Error('Sayfa bağlı değil (adreste #k= yok)');
      if (kapandi) throw new OturumHatasi('session_expired');
      for (let deneme = 0; ; deneme++) {
        const r = await birKez(uc, yol, govde);
        if (r.durum >= 200 && r.durum < 300) return r.veri;
        const gecici = r.durum === 0 || r.durum === 429 || r.durum >= 500;
        if (!gecici) {
          const h = hataCevir(uc, r.durum);
          if (h instanceof OturumHatasi) { kapandi = true; bildir('session_ended', { reason: h.neden }); }
          throw h;
        }
        if (!tekrar || deneme >= BEKLEMELER_MS.length) throw new BaglantiHatasi(yol);
        await new Promise(c => setTimeout(c, Math.max(BEKLEMELER_MS[deneme], r.bekle * 1000)));
      }
    }

    /* Token: süresi dolmuşsa yenilenemez (rehber 3.2). Bitişten 10 dk önce ve sekme görünür olunca yenilenir. */
    function tokenAyarla(r) {
      token = r.token; bitis = Date.parse(r.expires_at) || 0;
      clearTimeout(yenileZaman);
      const kalan = bitis - Date.now() - 10 * 60 * 1000;
      if (kalan > 0) yenileZaman = setTimeout(yenile, Math.min(kalan, 2 ** 31 - 1));
      if (yenileZaman && yenileZaman.unref) yenileZaman.unref();   // Node'da (deneme) süreci açık tutmasın
    }
    async function yenile() { try { tokenAyarla(await istek('refresh', 'session/refresh/', {})); } catch (e) {} }

    /* ── Olay kuyruğu (rehber 4): 15 sn'de bir, bölüm değişince, finish'ten önce (beklenerek) ve pagehide'da (beacon) ── */
    function kuyrugaEkle(type, data) {
      if (!BAGLI || attemptId == null) return null;
      const o = { event_id: yeniId(), attempt_id: attemptId, type, occurred_at: new Date().toISOString(), data };
      kuyruk.push(o);
      if (!kuyrukZaman && w.setInterval) kuyrukZaman = w.setInterval(() => { bosalt().catch(() => {}); }, KUYRUK_ARALIK_MS);
      return o.event_id;
    }
    async function bosalt() {
      if (!kuyruk.length) return { accepted: 0, duplicates: 0, rejected: [] };
      const paket = kuyruk.slice(0, 200);
      const r = await istek('events', 'events/', { events: paket });
      // Kabul, tekrar ve red: hepsi kuyruktan çıkar. Reddedilen olay aynı veriyle yeniden gönderilmez (rehber 4.3).
      const gidenler = new Set(paket.map(o => o.event_id));
      for (let i = kuyruk.length - 1; i >= 0; i--) if (gidenler.has(kuyruk[i].event_id)) kuyruk.splice(i, 1);
      (r.rejected || []).forEach(x => console.warn('[okumino] olay reddedildi', x.event_id, x.detail));
      return r;
    }
    function beaconBosalt() {
      if (!kuyruk.length || !token || !gonderBeacon) return;
      // Beacon başlık gönderemez: token text/plain gövdede (rehber 4.2). Gönderilemezse kuyruk korunur.
      const ok = gonderBeacon(ACILIS.api + API_YOLU + 'events/',
        new Blob([JSON.stringify({ token, events: kuyruk.slice(0, 200) })], { type: 'text/plain' }));
      if (ok) kuyruk.splice(0, Math.min(200, kuyruk.length));
    }
    if (w.addEventListener) {
      w.addEventListener('pagehide', beaconBosalt);
      w.addEventListener('visibilitychange', () => {
        if (w.document.visibilityState === 'hidden') beaconBosalt();
        else if (token && bitis - Date.now() < 10 * 60 * 1000) yenile();
      });
    }

    /* ── İçerik API'si ── */
    async function baslat() {
      if (!BAGLI) return { mod: 'yerel' };
      if (DEVIR) tokenAyarla(DEVIR);    // tekrar deneme: oturum zaten açık; start/ sıradaki attempt'i açar
      else tokenAyarla(await istek('session', 'session/', { code: ACILIS.kod }, { tekrar: false }));   // kod tek kullanımlık
      return attemptBaslat();
    }
    /* Sayfayı yeniden yükleyip aynı oturumla devam etmek için token'ı bir kez devreder. */
    function devret() {
      if (!token || kapandi) return false;
      try {
        w.sessionStorage.setItem(DEVIR_ANAHTAR(contentId),
          JSON.stringify({ token, expires_at: new Date(bitis).toISOString(), api: ACILIS.api }));
        return true;
      } catch (e) { return false; }
    }
    async function attemptBaslat() {
      const r = await istek('start', 'attempts/start/', { content_id: contentId, version });
      if (r.mode === 'review') { attemptId = null; return { mod: 'inceleme', ...r }; }
      attemptId = r.attempt_id;
      return { mod: 'normal', ...r };
    }
    // response: single → {choice: <option id>}, match → {pairs: {<source id>: <target id>}}
    function cevap(itemId, response, durationMs) {
      return istek('answers', `attempts/${attemptId}/answers/`,
        { item_id: itemId, response, duration_ms: Math.round(durationMs || 0), request_id: yeniId() });
    }
    async function bitir() {
      await bosalt();                     // finish'ten sonra gelen olaylar raporlardan düşer (rehber 4.7)
      const r = await istek('finish', `attempts/${attemptId}/finish/`, { request_id: yeniId() });
      bildir('finished', { passed: !!r.passed, step_solved: !!r.step_solved, points: r.points, max_points: r.max_points });
      return r;
    }
    async function yanlislaraDon() {
      const r = await istek('retry', `attempts/${attemptId}/retry/`, { request_id: yeniId() });
      if (r.mode === 'review') { attemptId = null; return { mod: 'inceleme', ...r }; }
      attemptId = r.attempt_id;
      return { mod: 'normal', ...r };
    }
    const cozumler = () => istek('solutions', `attempts/${attemptId}/solutions/`, {});
    const incelemeCevap = (itemId, response) => istek('review', 'review/answers/', { item_id: itemId, response });

    /* Olay yardımcıları (alanlar: backend gereksinimleri belgesi, "Olaylar") */
    const sure = (timerId, durationMs) => kuyrugaEkle('timing', { timer_id: timerId, duration_ms: Math.round(durationMs) });
    const video = record => kuyrugaEkle('record', { kind: 'video', record });
    const oyun = record => kuyrugaEkle('record', { kind: 'game', record });
    const okuma = record => kuyrugaEkle('record', { kind: 'reading', record });
    const uretim = record => kuyrugaEkle('record', { kind: 'production', record });
    const davranis = record => kuyrugaEkle('record', { kind: 'behavior', record });
    /* Geçilen adımın sonuç ekranındaki "Sonraki adım": iframe ana pencereyi yönlendiremez (sandbox), sonraki adımın
       açılış kodunu da yalnız uygulama alır; uygulamadan sonraki adıma (son adımda patikaya) geçmesi istenir.
       Gönderildiyse true. */
    function sonrakiAdim() { if (!BAGLI || !UST) return false; bildir('next_step', {}); return true; }

    return {
      bagli: BAGLI, get attemptId() { return attemptId; }, get kuyruk() { return kuyruk.slice(); },
      baslat, attemptBaslat, cevap, bitir, yanlislaraDon, cozumler, incelemeCevap, devret, sonrakiAdim,
      sure, video, oyun, okuma, uretim, davranis, bosalt,
    };
  }

  const api = { olustur, OturumHatasi, IstekHatasi, BaglantiHatasi, PROTOKOL_SURUM, KANAL, API_YOLU, API_ADRESLERI };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else kok.OkuminoKopru = api;
})(typeof window !== 'undefined' ? window : globalThis);
