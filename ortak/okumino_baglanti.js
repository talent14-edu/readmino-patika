/* Okumino sayfa bağlantısı: adım sayfasının etkinlik motoru ↔ köprü (ortak/okumino_kopru.js)

   Sayfa, Okumino uygulamasında iframe'de  #k=<kod>&api=<köken>  ile açılınca köprü oturumu başlatır;
   bu dosya da motorun bildirdiği seçimleri manifest kimliklerine çevirip backend'e yollar.
   Adreste kod yoksa (doğrudan açılış, yerel deneme) hiçbir istek gönderilmez; sayfa eskisi gibi çalışır.

   Kimlikler araclar/manifest.py ile aynı kuralla üretilir (değişirse ikisi birlikte değişmeli):
     secim   <cid>-<E>-S<soru sırası>      seçenek  -O<CONFIG'deki kart sırası>
     ikili   <cid>-<E>-S<satır sırası>     seçenek  -O<etiket sırası>
     sira    <cid>-<E>  (match)            kart -K<n> → yuva -P<n>
     kelime  <cid>-<E>  (üretim kaydı)     kart -C<n>
     tasarla <cid>-<E>  (üretim kaydı)     alan -F<n> → seçenek -F<n>-O<m>
     hatabul <cid>-<E>  (match)            sözcük -K<n> → P1 yanlış (dokunuldu) | P2 doğru
     tahmin  <cid>-D-HAZIRLIK-T<n>, <cid>-D-DURAK-T<n>
   Bir item'a yalnız ilk seçim gönderilir; backend aynı denemede sonrakileri zaten saymaz.

   Motor çağrıları (araclar/kopru_bagla.py ekler):
     OkuminoBag.kur(CONFIG)
     OkuminoBag.secim(e, soruSirasi, kartIndeksi, t0)
     OkuminoBag.ikili(e, satirIndeksi, etiketIndeksi, t0)
     OkuminoBag.sira(e, yuva, t0)                 yuva[i] = i. kutuya konan kartın indeksi
     OkuminoBag.kelime(e, cumle, deneme, t0)      doğru cümle (kart indeksleri)
     OkuminoBag.tasarla(e, sec, t0)               sec[grup] = seçenek indeksi
     OkuminoBag.hatabulDokun(e, sozcukSirasi)     her dokunuş
     OkuminoBag.hatabulBitti(e, t0)               her doğru dokunuşta; hepsi bulununca cevap gider
   Bitiş: sayfanın 'readmino:adim-bitti' olayı → kayıtlar + finish.
*/
(function () {
  'use strict';
  const betik = document.currentScript;
  const CID = betik && betik.dataset.icerik;
  const SURUM = Number(betik && betik.dataset.surum);
  const bos = () => {};
  const yerel = { kur: bos, secim: bos, ikili: bos, sira: bos, kelime: bos, tasarla: bos, hatabulDokun: bos, hatabulBitti: bos, bagli: false };
  if (!CID || !Number.isInteger(SURUM) || !window.OkuminoKopru) { window.OkuminoBag = yerel; return; }

  const K = window.OkuminoKopru.olustur({ contentId: CID, version: SURUM });
  if (!K.bagli) { window.OkuminoBag = yerel; return; }

  let CFG = null;
  let mod = null;               // 'normal' | 'inceleme' | null (başlamadı / hata)
  let gecerli = null;           // bu denemede cevaplanabilecek item kimlikleri (start cevabı)
  const kapali = new Map();     // item → önceki denemelerde yanlış verilip kapanan seçenekler (start: disabled_choices)
  let bitti = false;
  let sonuc = null;             // finish cevabı; null = henüz yok, false = finish yapılamadı
  let incelemeSonuc = null;     // inceleme modunda start'ın döndürdüğü kayıtlı sonuç
  const gonderilen = new Set();
  const uyar = e => console.warn('[okumino]', e && (e.kod || e.neden || e.message) || e);
  // Bütün istekler sırayla: önce oturum, sonra cevaplar, en son finish.
  let zincir = K.baslat().then(d => {
    mod = d.mod;
    if (mod === 'normal' && d.score) sayacKur(d.score.points, d.score.max_points);
    // Tamamlanmış adım yeniden açılınca (inceleme) kayıtlı sonuç gösterilir; bu modda cevap gönderilmez, sayaç sabit kalır.
    if (mod === 'inceleme' && d.result) { incelemeSonuc = d.result; sayacKur(d.result.points, d.result.max_points); }
    if (Array.isArray(d.items)) {
      gecerli = new Set(d.items.map(i => i.item_id));
      d.items.forEach(i => { if (Array.isArray(i.disabled_choices) && i.disabled_choices.length) kapali.set(i.item_id, new Set(i.disabled_choices)); });
    }
  }).catch(e => { mod = null; uyar(e); });
  const sirayla = is => { zincir = zincir.then(is).catch(uyar); return zincir; };

  const E = e => e.id.toUpperCase();
  const sure = t0 => (t0 == null ? 0 : Math.max(0, Math.round(performance.now() - t0)));

  // Bir item'a ilk geçerli seçim gider. Tekrar denemede kapalı bir seçenek gönderilmez (backend 400 verir ve
  // item cevapsız kalınca finish yapılamaz); çocuğun bir sonraki seçimi gönderilir.
  function cevap(itemId, response, t0) {
    if (bitti || gonderilen.has(itemId)) return;
    const kapaliMi = () => !!(response.choice && kapali.has(itemId) && kapali.get(itemId).has(response.choice));
    if (kapaliMi()) return;
    gonderilen.add(itemId);
    const ms = sure(t0);
    sirayla(() => {
      if (mod !== 'normal' || (gecerli && !gecerli.has(itemId))) return;
      if (kapaliMi()) { gonderilen.delete(itemId); return; }
      return K.cevap(itemId, response, ms)
        .then(r => { if (r && !r.already_answered) sayacEkle(r.points_awarded); })   // zaten cevaplanmışsa puanı start'taki tabanda
        .catch(e => { if (e && e.durum === 400) gonderilen.delete(itemId); uyar(e); });
    });
  }

  /* ── Üst damla sayacı: bağlıyken backend puanını gösterir. Start'taki kayıtlı puandan başlar (yarıda bırakılıp
     yeniden açılan adım 0'dan başlamasın), her yeni cevabın points_awarded'ı eklenir. Sayfa kendi sayısını yazarsa
     gözlemci geri yazar; sayfanın damlası oyun içi geri bildirim olarak animasyonda kalır. ── */
  const yuvarla = x => Math.round(Number(x || 0) * 100) / 100;
  const sayac = { puan: null, maks: null, gozcu: null };
  function sayacYaz() {
    if (sayac.puan == null) return;
    const s = document.getElementById('damlaSay'), m = document.getElementById('damlaMaks');
    const yp = yuvarla(sayac.puan).toLocaleString('tr-TR'), ym = yuvarla(sayac.maks).toLocaleString('tr-TR');
    if (s && s.textContent !== yp) s.textContent = yp;
    if (m && m.textContent !== ym) m.textContent = ym;
  }
  function sayacKur(puan, maks) {
    sayac.puan = yuvarla(puan); sayac.maks = yuvarla(maks);
    sayacYaz();
    const s = document.getElementById('damlaSay'), m = document.getElementById('damlaMaks');
    if (!sayac.gozcu && window.MutationObserver && s) {
      sayac.gozcu = new MutationObserver(sayacYaz);
      [s, m].forEach(el => el && sayac.gozcu.observe(el, { childList: true, characterData: true, subtree: true }));
    }
  }
  function sayacEkle(p) { if (sayac.puan == null) return; sayac.puan = yuvarla(sayac.puan + Number(p || 0)); sayacYaz(); }

  /* Harf kartları (K1 serisi): sayfa diziKur'u sıralamayla paylaşır, köprüye aynı 'sira' kancasıyla gelir. Manifestte
     puansız üretim (mechanic 'kelime', kartlar = havuzdaki harfler); doğru yazılınca deneme sayısıyla bir kez gider. */
  const harfDeneme = {};
  function harfYaz(e, yuva, t0) {
    if (bitti || yuva.some(k => k == null)) return;
    harfDeneme[e.id] = (harfDeneme[e.id] || 0) + 1;
    if (!yuva.every((k, i) => e.havuz[k] === e.cevap[i])) return;
    const pid = `${CID}-${E(e)}`, deneme = harfDeneme[e.id], ms = sure(t0);
    sirayla(() => {
      if (mod !== 'normal') return;
      K.uretim({ production_id: pid, mechanic: 'kelime', status: 'completed',
        card_ids: yuva.map(k => `${pid}-C${k + 1}`), tries: deneme, hints_used: deneme - 1, duration_ms: ms });
    });
  }

  const Bag = {
    bagli: true,
    kur(config) { CFG = config; },
    // Tek deneme (_ortak_yama/tek_deneme.py, 28.12.2026): ilk denemede yanlış yazılan harf kartları da bir kez gider; sayfa doğrusunu gösterip geçer.
    harfBitti(e, yuva, t0) {
      if (bitti || yuva.some(k => k == null) || harfDeneme[e.id + ':gitti']) return;
      harfDeneme[e.id + ':gitti'] = true;
      const pid = `${CID}-${E(e)}`, ms = sure(t0);
      sirayla(() => {
        if (mod !== 'normal') return;
        K.uretim({ production_id: pid, mechanic: 'kelime', status: 'completed',
          card_ids: yuva.map(k => `${pid}-C${k + 1}`), tries: 1, hints_used: 0, duration_ms: ms });
      });
    },
    secim(e, soru, kart, t0) {
      const iid = `${CID}-${E(e)}-S${soru + 1}`;
      cevap(iid, { choice: `${iid}-O${kart + 1}` }, t0);
    },
    ikili(e, satir, etiket, t0) {
      const iid = `${CID}-${E(e)}-S${satir + 1}`;
      cevap(iid, { choice: `${iid}-O${etiket + 1}` }, t0);
    },
    sira(e, yuva, t0) {
      if (e.tip === 'harf') return harfYaz(e, yuva, t0);
      if (e.tip !== 'sira' || yuva.some(k => k == null)) return;
      const iid = `${CID}-${E(e)}`;
      const pairs = {};
      yuva.forEach((k, i) => { pairs[`${iid}-K${k + 1}`] = `${iid}-P${i + 1}`; });
      cevap(iid, { pairs }, t0);
    },
    kelime(e, cumle, deneme, t0) {
      if (bitti) return;
      const pid = `${CID}-${E(e)}`;
      const ms = sure(t0);
      sirayla(() => {
        if (mod !== 'normal') return;
        // Her yanlış denemede sayfa bir ipucu gösteriyor.
        K.uretim({ production_id: pid, mechanic: 'kelime', status: 'completed',
          card_ids: cumle.map(k => `${pid}-C${k + 1}`), tries: deneme, hints_used: Math.max(0, deneme - 1), duration_ms: ms });
      });
    },
    tasarla(e, sec, t0) {
      if (bitti) return;
      const pid = `${CID}-${E(e)}`;
      const fields = {};
      e.gruplar.forEach((g, gi) => { if (sec[gi] != null) fields[`${pid}-F${gi + 1}`] = `${pid}-F${gi + 1}-O${Number(sec[gi]) + 1}`; });
      const ms = sure(t0);
      sirayla(() => {
        if (mod !== 'normal') return;
        // Tasarla'nın yanlışı yok: tek gönderim, ipucu yok.
        K.uretim({ production_id: pid, mechanic: 'tasarla', status: 'completed', fields, tries: 1, hints_used: 0, duration_ms: ms });
      });
    },
    // Hata bul: dokunulan her sözcük "yanlış" kutusuna (P1), dokunulmayanlar "doğru" kutusuna (P2).
    hatabulDokun(e, sira) {
      if (sira < 0) return;
      (dokunulan[e.id] = dokunulan[e.id] || new Set()).add(sira);
    },
    // Her doğru dokunuşta çağrılabilir: cevap ancak yanlış sözcüklerin hepsine dokunulunca gider.
    hatabulBitti(e, t0) {
      const iid = `${CID}-${E(e)}`;
      const d = dokunulan[e.id] || new Set();
      const sozler = e.metin.split(' ');
      if (!sozler.every((w, j) => !(w in e.yanlislar) || d.has(j))) return;
      const pairs = {};
      sozler.forEach((_, j) => { pairs[`${iid}-K${j + 1}`] = `${iid}-P${d.has(j) ? 1 : 2}`; });
      cevap(iid, { pairs }, t0);
    },
  };
  const dokunulan = {};
  window.OkuminoBag = Bag;

  /* ── Bölüm süreleri (manifest timers; araclar/manifest.py): görünen panele göre ölçülür.
       p-giris → hazirlik · p-oku, p-senoku → okuma (+ sesli okuma ekranı <CID>-OK1) · p-<etkinlik> → etkinlik + <CID>-<E>
     Backend aynı timer'ın olaylarını deneme başına toplar; kural "her geçişe tek olay": panelden çıkınca (ya da sekme
     gizlenince) o parçanın süresi bir kez gönderilir. Manifestte olmayan kimlik (ör. taramada hazirlik) yalnız o olayı
     reddettirir. Deneme açılmadan olay yazılamadığı için gönderim sıralı zincirde, start'tan sonra yapılır. ── */
  const panelSure = id => {
    if (!id) return [];
    if (id === 'p-giris') return ['hazirlik'];
    if (id === 'p-oku') return ['okuma'];
    if (id === 'p-senoku') return ['okuma', `${CID}-OK1`];
    if (id === 'p-sonuc') return [];
    const e = CFG && Array.isArray(CFG.etkinlikler) && CFG.etkinlikler.find(x => 'p-' + x.id === id);
    return e ? ['etkinlik', `${CID}-${E(e)}`] : [];
  };
  /* Duvar saati değil, etkin süre sayılır. Başka pencerenin altında kalan sekme document.hidden olmaz (attempt 44'te
     OK1 899 sn yazdı); bu yüzden son girdiden (dokunma, fare, tuş, kaydırma) BOS_MS sonra ve çalan ses/video yokken
     sayaç durur. Sesli okuma kaydı sürerken okuma_ekran.js 'readmino:etkin' yayar. Saniyelik tıkta 2 sn'den uzun
     boşluk (uyuyan/donan sekme) sayılmaz. */
  const BOS_MS = 60000;
  let sonEtkin = performance.now();
  const etkin = () => { sonEtkin = performance.now(); };
  ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll'].forEach(t => addEventListener(t, etkin, { passive: true, capture: true }));
  document.addEventListener('readmino:etkin', etkin);
  const medyaCaliyor = () => Array.from(document.querySelectorAll('audio,video')).some(m => !m.paused && !m.ended);
  const parca = { panel: null, aktif: 0, son: 0 };
  function parcaSay() {
    const n = performance.now(), dt = n - parca.son; parca.son = n;
    if (parca.panel && !document.hidden && (n - sonEtkin < BOS_MS || medyaCaliyor())) parca.aktif += Math.min(dt, 2000);
  }
  setInterval(parcaSay, 1000);
  const gorunenPanel = () => { const p = document.querySelector('.panel:not([hidden])'); return p ? p.id : null; };
  function parcaKapat() {
    if (parca.panel) parcaSay();
    const { panel, aktif } = parca; parca.panel = null;
    if (!panel || bitti) return;
    const ms = Math.round(aktif), ids = panelSure(panel);
    if (ms < 500 || !ids.length) return;
    sirayla(() => { if (mod === 'normal') ids.forEach(t => K.sure(t, ms)); });
  }
  function parcaIzle() {
    if (bitti) return;
    const p = document.hidden ? null : gorunenPanel();
    if (p === parca.panel) return;
    parcaKapat();
    if (p) { parca.panel = p; parca.aktif = 0; parca.son = performance.now(); etkin(); }
  }
  if (window.MutationObserver) new MutationObserver(parcaIzle).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
  document.addEventListener('visibilitychange', parcaIzle);
  addEventListener('pagehide', parcaKapat);
  setTimeout(parcaIzle, 0);

  /* Puansız kayıtlar: yalnız sayfanın gerçekten ölçtükleri. */
  function kayitlar(sonuc) {
    const olay = madde => (sonuc.olaylar || []).find(o => o.madde === madde);
    // Hazırlık tahmini: seçenekler giriş ekranındaki düğmeler (manifest de oradan okur).
    if (sonuc.tahmin) {
      const metinler = [...document.querySelectorAll('#tahminSec button')].map(b => b.lastChild.textContent.trim());
      const j = metinler.indexOf(sonuc.tahmin);
      if (j >= 0) K.davranis({ behavior_id: `${CID}-D-HAZIRLIK`, mechanic: 'tahmin', value: `${CID}-D-HAZIRLIK-T${j + 1}` });
    }
    const durak = olay('oku.durak');
    if (durak && CFG && CFG.durak) {
      const j = CFG.durak.secenekler.findIndex(s => s[1] === durak.deger);
      if (j >= 0) K.davranis({ behavior_id: `${CID}-D-DURAK`, mechanic: 'tahmin', value: `${CID}-D-DURAK-T${j + 1}` });
    }
    const sozluk = olay('oku.sozluk');
    if (sozluk && Array.isArray(sozluk.deger)) K.davranis({ behavior_id: `${CID}-D-SOZLUK`, mechanic: 'sozluk', value: sozluk.deger });
    const bak = olay('metne_bak');
    if (bak && Number.isInteger(bak.deger)) K.davranis({ behavior_id: `${CID}-D-METNE_BAK`, mechanic: 'metne_bak', value: bak.deger });
    // Sesli okuma (5, 10, 15): ölçüm varsa okuma_ekran.js kaydı hazırlar.
    if (sonuc.okuma_kaydi) K.okuma(sonuc.okuma_kaydi);
    // Dinleme kaydı (dinlenen ms) sayfada ölçülmüyor; tahmin edilmiş değer gönderilmez.
  }

  /* ── Sonuç ekranı: puan ve geçme kararı backend'den (finish cevabı). Sayfanın kendi damla hesabı yalnız oyun içindir. ── */
  const $ = s => document.querySelector(s);
  const ADIM = (() => { const m = (($('.adim-rozet') || {}).textContent || '').match(/(\d+)\s*\/\s*(\d+)/); return m ? { n: +m[1], t: +m[2] } : null; })();
  const sayi = x => (Math.round(Number(x) * 100) / 100).toLocaleString('tr-TR');

  function notYaz(html) {
    let el = $('#okmSonucNot');
    if (!el) {
      el = document.createElement('p'); el.id = 'okmSonucNot';
      el.style.cssText = 'margin:.6rem auto 0;max-width:34rem;font-weight:600;line-height:1.45;text-align:center';
      const tus = $('#p-sonuc .sonuc-tus'); if (tus) tus.parentNode.insertBefore(el, tus);
    }
    el.innerHTML = html; el.style.display = html ? '' : 'none';
  }

  /* ── Etkinlik satırları (#ozet): sayfanın yerel damla/deneme sayıları backend puanıyla çelişir (ör. 9/17 ↔ 4/6).
     Bağlıyken satırlar finish'in wrong_items listesinden yazılır: doğru soru / soru (geçme kararı da doğru oranına
     göre). Soru kimlikleri manifest.py kuralıyla: secim → sorular, ikili → satirlar, sira/hatabul → 1, diğerleri puansız.
     Sonuç gelene kadar ve inceleme modunda (soru bazında bilgi yok) satırlar gizli. ── */
  function etkinlikSorulari(e) {
    const b = `${CID}-${E(e)}`;
    if (e.tip === 'secim') return (e.sorular || []).map((_, j) => `${b}-S${j + 1}`);
    if (e.tip === 'ikili') return (e.satirlar || []).map((_, j) => `${b}-S${j + 1}`);
    if (e.tip === 'sira' || e.tip === 'hatabul') return [b];
    return [];
  }
  let ozetGozcu = null, ozetYaziyor = false;
  function ozetYaz() {
    const oz = $('#ozet'); if (!oz) return;
    const hazir = mod === 'normal' && sonuc && CFG && Array.isArray(CFG.etkinlikler);
    if (!hazir) { oz.style.visibility = 'hidden'; }
    else {
      const yanlis = new Set(sonuc.wrong_items || []);
      const html = CFG.etkinlikler.filter(e => !['bilgi', 'nefes'].includes(e.tip)).map(e => {
        const q = etkinlikSorulari(e);
        if (!q.length) return `<div><span>${e.ad}</span><em>${e.tip === 'konus' ? '🎙️' : '✓'}</em><small>${e.tip === 'konus' ? 'sesli cevap' : 'puansız'}</small></div>`;
        const d = q.filter(i => !yanlis.has(i)).length;
        return `<div><span>${e.ad}</span><em>${d === q.length ? '✓ ' : ''}${d} / ${q.length}</em><small>doğru soru</small></div>`;
      }).join('');
      ozetYaziyor = true;
      if (oz.innerHTML !== html) oz.innerHTML = html;
      oz.style.visibility = '';
      ozetYaziyor = false;
    }
    if (!ozetGozcu && window.MutationObserver) {      // sayfa satırları yeniden yazarsa (sesli okuma sonrası) geri yaz
      ozetGozcu = new MutationObserver(() => { if (!ozetYaziyor) ozetYaz(); });
      ozetGozcu.observe(oz, { childList: true, subtree: true, characterData: true });
    }
  }

  /* Geçilen (ya da daha önce tamamlanmış) adımda sayfanın düğmesi "Sonraki adım" olur: uygulamadan sonraki adıma,
     son adımda patikaya geçmesini ister (köprü: next_step). Uygulamanın kutlama penceresi yalnız adım ilk kez
     çözülünce çıkar; bu düğme her durumda bir çıkış bırakır. */
  function ileriTus(tus) {
    const son = ADIM && ADIM.n >= ADIM.t;
    notYaz(son ? 'Patikayı bitirdiniz!' : '');
    tus.hidden = false; tus.disabled = false; tus.dataset.okm = 'ileri';
    tus.textContent = son ? 'Patikaya dön →' : 'Sonraki adım →';
  }

  function sonucYansit() {
    ozetYaz();
    const tus = $('#sonrakiAdim'); if (!tus) return;
    const adimAd = ADIM ? `Adım ${ADIM.n}` : 'Bu adım';
    if (mod === 'inceleme') {        // daha önce tamamlanmış: kayıt yok, ilerleme patikadan
      ileriTus(tus);
      notYaz('Bu adımı daha önce tamamladınız.');
      if (incelemeSonuc) setTimeout(() => {      // sayfanın sayacı bitince kayıtlı puan yazılır
        const say = $('#skorSay'), span = $('.skor span');
        if (say) say.textContent = sayi(incelemeSonuc.points);
        if (span) span.textContent = `/ ${sayi(incelemeSonuc.max_points)} damla 💧`;
        sayacKur(incelemeSonuc.points, incelemeSonuc.max_points);
      }, 1500);
      return;
    }
    if (sonuc === null) { tus.disabled = true; tus.textContent = 'Kaydediliyor…'; return; }
    tus.disabled = false;
    if (sonuc === false) {
      notYaz('Sonuç kaydedilemedi. Pencereyi kapatıp adımı patikadan yeniden açın.');
      tus.hidden = true; return;
    }
    // Sayfanın sayacı bitince (≈1 sn) backend puanı yazılır.
    setTimeout(() => {
      const say = $('#skorSay'), span = $('.skor span'), ustSay = $('#damlaSay'), ustMaks = $('#damlaMaks');
      if (say) say.textContent = sayi(sonuc.points);
      if (span) span.textContent = `/ ${sayi(sonuc.max_points)} damla 💧`;
      if (ustSay || ustMaks) sayacKur(sonuc.points, sonuc.max_points);   // üst sayaç kesin finish puanında kalsın
    }, 1500);
    const yuzde = Math.round(sonuc.score_percent || 0), esik = Math.round(sonuc.pass_threshold || 0);
    const baslik = $('#sonucBaslik');
    if (sonuc.passed) {
      if (baslik) baslik.textContent = (yuzde >= 90 ? 'Harika! ' : yuzde >= 60 ? 'Aferin! ' : 'Bravo! ') + `${adimAd} tamam!`;
      ileriTus(tus);
    } else {
      if (baslik) baslik.textContent = `${adimAd} için bir tur daha!`;
      notYaz(`Doğru cevaplarınız %${yuzde}. Adımı geçmek için %${esik} gerekiyor.<br>Yanlış yaptığınız sorulara bir daha bakalım.`);
      tus.hidden = false; tus.dataset.okm = 'tekrar'; tus.textContent = 'Tekrar dene ↻';
    }
  }

  // Bağlıyken sayfa sonraki adıma kendisi geçmez (eski düğme launch kodu olmadan step_NN.html'e gidiyordu ve kilitli
  // adım kayıtsız oynanabiliyordu). Yakalama aşamasında sayfanın kendi onclick'inden önce çalışır.
  document.addEventListener('click', ev => {
    const tus = ev.target && ev.target.closest && ev.target.closest('#sonrakiAdim');
    if (!tus) return;
    ev.preventDefault(); ev.stopImmediatePropagation();
    if (tus.disabled) return;
    if (tus.dataset.okm === 'ileri') {
      // Uygulama sonraki adımı açınca bu iframe kapanır; açmazsa düğme birkaç saniye sonra yeniden basılabilir.
      if (K.sonrakiAdim()) { tus.disabled = true; setTimeout(() => { tus.disabled = false; }, 4000); }
      return;
    }
    if (tus.dataset.okm !== 'tekrar' || !sonuc || sonuc.passed) return;
    tus.disabled = true; tus.textContent = 'Hazırlanıyor…';
    // Geçilmeyen denemeden sonra start/ sıradaki attempt'i kendisi açar (yalnız yanlış sorular, ağırlıklı puan).
    if (K.devret()) location.reload();
    else { notYaz('Tekrar deneme açılamadı. Pencereyi kapatıp adımı patikadan yeniden açın.'); tus.hidden = true; }
  }, true);

  document.addEventListener('readmino:adim-bitti', ev => {
    if (bitti) return;            // sonuç sonradan güncellenince (sesli okuma) olay yeniden gelir
    parcaKapat();                 // son etkinliğin süresi finish'ten önce kuyruğa girsin (sonra gelen olay "geç" sayılır)
    bitti = true;
    const detay = ev.detail || {};
    sonucYansit();
    sirayla(async () => {
      if (mod !== 'normal') { if (mod !== 'inceleme') sonuc = false; sonucYansit(); return; }   // null: oturum açılamadı
      kayitlar(detay);
      try { sonuc = await K.bitir(); } catch (e) { sonuc = false; uyar(e); }
      sonucYansit();
    });
  });
})();
