import { Vermittlung } from './signal.js?v=3';
import { Verbindung, starkerRechner, stufenZurueck } from './verbindung.js?v=3';

const $ = id => document.getElementById(id), $$ = s => [...document.querySelectorAll(s)];
const HOECHSTENS = 6;
const merken = (k, v) => { try { v === undefined ? 0 : localStorage.setItem('raum-' + k, JSON.stringify(v)); } catch {} };
const gemerkt = (k, sonst) => { try { return JSON.parse(localStorage.getItem('raum-' + k)) ?? sonst; } catch { return sonst; } };
const el = (tag, klasse, text) => { const e = document.createElement(tag); if (klasse) e.className = klasse; if (text != null) e.textContent = text; return e; };
const icon = n => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', '#i-' + n); s.append(u); return s; };
const setIcon = (knopf, n) => knopf.querySelector('use').setAttribute('href', '#i-' + n);
const ruhig = matchMedia('(prefers-reduced-motion: reduce)');

/* ---------- Raum-Link: der Teil hinter # ist der Schlüssel und wird nie an einen Server geschickt ---------- */
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const neuesGeheimnis = () => {
  const z = []; while (z.length < 16) for (const b of crypto.getRandomValues(new Uint8Array(32))) if (b < 248 && z.length < 16) z.push(ALPHABET[b % 31]);
  return z.join('').replace(/(.{4})(?=.)/g, '$1-');
};
const gueltig = s => /^[a-z0-9]{4}(-[a-z0-9]{4}){3}$/.test(s || '');
let geheimnis = decodeURIComponent(location.hash.slice(1)).trim().toLowerCase();
const eingeladen = gueltig(geheimnis) && geheimnis !== gemerkt('letzter');
if (!gueltig(geheimnis)) geheimnis = gueltig(gemerkt('letzter')) ? gemerkt('letzter') : neuesGeheimnis();
history.replaceState(null, '', '#' + geheimnis); merken('letzter', geheimnis);
addEventListener('hashchange', () => location.reload());
const link = () => location.origin + location.pathname + '#' + geheimnis;

/* ---------- Zustand ---------- */
const ICH = Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('');
const S = {
  drin: false, name: gemerkt('name', ''), mikroAn: gemerkt('mikroAn', true), kameraAn: gemerkt('kameraAn', true),
  modus: gemerkt('modus', 'scharf'), kameraQ: String(gemerkt('kameraQ', 1080)), original: gemerkt('original', false), sechzig: gemerkt('sechzig', true), werte: gemerkt('werte', false),
  geraet: gemerkt('geraet', {}), mikro: null, kamera: null, schirm: null, schirmTon: null,
};
const leute = new Map(); // id -> { id, name, stand, v, kacheln, zuletzt }
let vermittlung = null, fokus = null, fokusWahl = false;

/* ---------- Meldungen ---------- */
function melden(text, ms = 4200) {
  if ([...$('meldungen').children].some(c => c.textContent === text)) return;
  const m = el('p', 'meldung', text); $('meldungen').append(m); setTimeout(() => m.remove(), ms);
}

/* ---------- Eigene Geräte ---------- */
const tonWunsch = () => ({
  ...(S.geraet.audioinput ? { deviceId: { ideal: S.geraet.audioinput } } : {}), sampleRate: { ideal: 48000 }, channelCount: { ideal: S.original ? 2 : 1 },
  echoCancellation: !S.original, noiseSuppression: !S.original, autoGainControl: !S.original,
});
const bildWunsch = () => {
  const h = Number(S.kameraQ);
  return { ...(S.geraet.videoinput ? { deviceId: { ideal: S.geraet.videoinput } } : { facingMode: 'user' }), width: { ideal: h * 16 / 9 }, height: { ideal: h }, frameRate: { ideal: S.sechzig ? 60 : 30 } };
};
/* In-App-Fenster (Claude, Instagram, Facebook …) geben Mikrofon und Kamera oft grundsätzlich nicht frei */
const IN_APP = /\bClaude\/|Electron\/|FBAN|FBAV|Instagram|; wv\)/.test(navigator.userAgent);
const MAC = /Mac OS X/.test(navigator.userAgent) && !navigator.maxTouchPoints;
function fehlerText(e, was, mehrere) {
  const ist = mehrere ? 'sind' : 'ist', sie = mehrere ? 'sie' : 'den Zugriff';
  if (e.name === 'NotAllowedError' && /system/i.test(e.message)) return MAC
    ? `Dein Mac sperrt den Zugriff (${was}). Öffne Systemeinstellungen, Datenschutz & Sicherheit, schalte dort deinen Browser ein und starte ihn neu.`
    : `Dein Betriebssystem sperrt den Zugriff (${was}). Erlaube ihn in den Datenschutz-Einstellungen und starte den Browser neu.`;
  if (e.name === 'NotAllowedError') return `${was} ${ist} im Browser gesperrt. Klick links neben der Adresse auf das Symbol und erlaube ${sie}.`;
  if (e.name === 'NotFoundError') return `${was} ${mehrere ? 'wurden' : 'wurde'} nicht gefunden. Prüf, ob alles angeschlossen ist.`;
  if (e.name === 'NotReadableError') return `${was} ${mehrere ? 'werden' : 'wird'} gerade von einem anderen Programm benutzt. Schließ es und versuch es noch einmal.`;
  return `${was} ${mehrere ? 'lassen' : 'lässt'} sich nicht starten (${e.name}).`;
}
const fehler = { mikro: null, kamera: null };
function fehlerZeigen(art) {
  const { mikro: m, kamera: k } = fehler;
  $('sperre').hidden = !(IN_APP && [m, k].some(e => e?.name === 'NotAllowedError'));
  if (S.drin) { if (art && fehler[art]) melden(fehlerText(fehler[art], art === 'mikro' ? 'Mikrofon' : 'Kamera'), 8000); return; }
  const h = $('vHinweis');
  if (!m && !k) { if (h.classList.contains('achtung')) { h.classList.remove('achtung'); h.textContent = 'Alles bereit.'; } return; }
  h.hidden = !$('sperre').hidden; h.classList.add('achtung');
  h.textContent = m && k && m.name === k.name ? fehlerText(m, 'Mikrofon und Kamera', true) : [m && fehlerText(m, 'Mikrofon'), k && fehlerText(k, 'Kamera')].filter(Boolean).join(' ');
}

const holZaehler = { mikro: 0, kamera: 0 };
function uebernehmen(art, t) {
  const was = art === 'mikro' ? 'Mikrofon' : 'Kamera';
  S[art]?.stop(); S[art] = t; fehler[art] = null; fehlerZeigen();
  t.contentHint = art === 'mikro' ? (S.original ? 'music' : 'speech') : 'motion';
  if (art === 'mikro') { t.enabled = S.mikroAn; pegelAnschliessen(); }
  t.onended = () => { if (S[art] === t) { S[art] = null; if (art === 'kamera') S.kameraAn = false; else S.mikroAn = false; melden(`${was} wurde getrennt.`); verteilen(); } };
}
async function geraetHolen(art) {
  const nr = ++holZaehler[art];
  if (!navigator.mediaDevices?.getUserMedia) { fehler[art] = { name: 'Browser zu alt, nimm ein aktuelles Chrome' }; fehlerZeigen(art); return false; }
  // Erst freigeben: Ein noch offenes Gerät behält sonst seine alte, niedrigere Auflösung
  S[art]?.stop(); S[art] = null;
  try {
    const t = (await navigator.mediaDevices.getUserMedia(art === 'mikro' ? { audio: tonWunsch() } : { video: bildWunsch() })).getTracks()[0];
    if (nr !== holZaehler[art]) { t.stop(); return false; }
    uebernehmen(art, t); return true;
  } catch (e) { if (nr === holZaehler[art]) { fehler[art] = e; fehlerZeigen(art); } return false; }
  finally { listenFuellen(); }
}
async function mikroSchalten(an = !S.mikroAn) {
  S.mikroAn = an; merken('mikroAn', an);
  if (an && !S.mikro && !(await geraetHolen('mikro'))) S.mikroAn = false;
  if (S.mikro) S.mikro.enabled = S.mikroAn;
  verteilen();
}
async function kameraSchalten(an = !S.kameraAn) {
  S.kameraAn = an; merken('kameraAn', an);
  if (an) { zeichnen(); if (!(await geraetHolen('kamera')) && !S.kamera) S.kameraAn = false; if (!S.kameraAn && S.kamera) { S.kamera.stop(); S.kamera = null; } }
  else { holZaehler.kamera++; S.kamera?.stop(); S.kamera = null; fehler.kamera = null; fehlerZeigen(); }
  verteilen();
}
const LEER = { audioinput: 'Standard-Mikrofon', videoinput: 'Standard-Kamera', audiooutput: 'Standard-Lautsprecher' };
async function listenFuellen() {
  const alle = await navigator.mediaDevices?.enumerateDevices?.().catch(() => []) || [];
  for (const s of $$('select[data-geraet]')) {
    const art = s.dataset.geraet, liste = alle.filter(d => d.kind === art && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications');
    const jetzt = art === 'audiooutput' ? S.geraet[art] : (art === 'audioinput' ? S.mikro : S.kamera)?.getSettings?.().deviceId || S.geraet[art];
    s.replaceChildren(new Option(LEER[art], ''), ...liste.map((d, i) => new Option(d.label || `${LEER[art].split('-')[1]} ${i + 1}`, d.deviceId)));
    s.value = liste.some(d => d.deviceId === jetzt) ? jetzt : '';
  }
  $('fLaut').hidden = !('setSinkId' in HTMLMediaElement.prototype);
}
$$('select[data-geraet]').forEach(s => s.onchange = async () => {
  test?.ende(true);
  const art = s.dataset.geraet; S.geraet = { ...S.geraet, [art]: s.value }; merken('geraet', S.geraet);
  if (art === 'audiooutput') { leute.forEach(lautsprecher); listenFuellen(); return; }
  if (art === 'audioinput' ? S.mikroAn : S.kameraAn) await geraetHolen(art === 'audioinput' ? 'mikro' : 'kamera');
  else if (art === 'audioinput') { S.mikro?.stop(); S.mikro = null; }
  verteilen();
});
navigator.mediaDevices?.addEventListener?.('devicechange', listenFuellen);

/* Pegel im Vorraum und „spricht gerade“ bei einem selbst */
let ac, analyse, puffer;
function pegelAnschliessen() {
  try { ac ||= new AudioContext(); analyse?.quelle.disconnect(); const a = ac.createAnalyser(); a.fftSize = 512; a.quelle = ac.createMediaStreamSource(new MediaStream([S.mikro])); a.quelle.connect(a); analyse = a; puffer = new Float32Array(512); } catch {}
}
function lesen(a, p) { a.getFloatTimeDomainData(p); let s = 0, spitze = 0; for (const x of p) { s += x * x; spitze = Math.max(spitze, Math.abs(x)); } return { rms: Math.sqrt(s / p.length), spitze }; }
const eigenerPegel = () => analyse && S.mikroAn && S.mikro ? lesen(analyse, puffer).rms : 0;
const anzeige = rms => Math.max(0, Math.min(1, (20 * Math.log10(rms + 1e-7) + 58) / 48)); // -58 dB leer, -10 dB voll
addEventListener('pointerdown', () => ac?.state === 'suspended' && ac.resume());

/* ---------- Mikrofon testen: 5 Sekunden aufnehmen, bewerten, vorspielen ---------- */
const TEST_SEK = 5;
let test = null;
function testBauen(kasten) {
  const knopf = kasten.querySelector('button'), schrift = knopf.querySelector('span'), balken = kasten.querySelector('.pegel i'), text = kasten.querySelector('p');
  const sagen = (t, art = '') => { text.textContent = t; text.className = art; };
  knopf.onclick = async () => {
    if (test) return test.ende(true);
    const T = test = { stopp: false }; const uhren = []; let spur, ton, url, war = null;
    T.ende = ab => { if (T.zu) return; T.zu = true; T.stopp = ab; uhren.forEach(clearInterval); T.knoten?.disconnect(); try { T.rec?.state === 'recording' && T.rec.stop(); } catch {}
      spur?.stop(); ton?.pause(); T.fertig?.(); if (url) URL.revokeObjectURL(url); if (war !== null && S.mikro) S.mikro.enabled = S.mikroAn;
      balken.style.transform = 'scaleX(0)'; schrift.textContent = 'Noch einmal testen'; knopf.classList.remove('laeuft'); if (test === T) test = null; if (ab) sagen('Test abgebrochen.'); };
    knopf.classList.add('laeuft'); schrift.textContent = 'Abbrechen'; sagen('Mikrofon wird geöffnet');
    try {
      if (S.mikro) { spur = S.mikro.clone(); spur.enabled = true; } else { spur = (await navigator.mediaDevices.getUserMedia({ audio: tonWunsch() })).getTracks()[0]; fehler.mikro = null; fehlerZeigen(); listenFuellen(); }
    } catch (e) { fehler.mikro = e; fehlerZeigen(); T.ende(false); sagen(IN_APP && e.name === 'NotAllowedError' ? 'Dieses Fenster gibt das Mikrofon nicht frei. Öffne den Raum in Chrome.' : fehlerText(e, 'Mikrofon'), 'schlecht'); return; }
    if (T.zu) return spur.stop();
    // Während des Tests hören die anderen nichts
    if (S.drin && S.mikro) { war = S.mikro.enabled; S.mikro.enabled = false; }
    ac ||= new AudioContext(); await ac.resume().catch(() => {});
    const strom = new MediaStream([spur]), an = ac.createAnalyser(), p = new Float32Array(1024); an.fftSize = 1024;
    T.knoten = ac.createMediaStreamSource(strom); T.knoten.connect(an);
    const teile = [], rec = T.rec = new MediaRecorder(strom, { audioBitsPerSecond: 192000 }); rec.ondataavailable = e => e.data.size && teile.push(e.data);
    let laut = 0, voll = 0, mess = 0, von = Date.now();
    uhren.push(setInterval(() => {
      const { rms, spitze } = lesen(an, p); laut = Math.max(laut, rms); mess++; if (spitze > .985) voll++;
      balken.style.transform = `scaleX(${anzeige(rms)})`;
      const rest = Math.ceil(TEST_SEK - (Date.now() - von) / 1000); if (rest > 0) sagen(`Sprich jetzt ganz normal, noch ${rest} s`);
    }, 60));
    rec.start(); await new Promise(r => { T.fertig = r; uhren.push(setTimeout(r, TEST_SEK * 1000)); });
    if (T.zu) return;
    const name = spur.label.replace(/^(Default|Standard) - /, '').replace(/ \([0-9a-f]{4}:[0-9a-f]{4}\)$/, '') || 'Mikrofon';
    await new Promise(r => { rec.onstop = r; rec.stop(); }); uhren.splice(0).forEach(clearInterval);
    if (T.zu) return;
    if (laut < .0008) { T.ende(false); return sagen(`Von „${name}“ kommt kein Ton. Wähl oben ein anderes Mikrofon oder prüf, ob es am Gerät stumm geschaltet ist.`, 'schlecht'); }
    const [urteil, art] = laut < .012 ? [`„${name}“ ist sehr leise. Geh näher ran oder dreh den Eingangspegel in den Systemeinstellungen hoch.`, 'mittel']
      : voll / mess > .04 ? [`„${name}“ übersteuert. Geh etwas weiter weg oder dreh den Eingangspegel runter.`, 'mittel'] : [`„${name}“ funktioniert.`, 'gut'];
    balken.style.transform = 'scaleX(0)'; schrift.textContent = 'Stoppen'; sagen(`${urteil} So hören dich die anderen:`, art);
    ton = new Audio(url = URL.createObjectURL(new Blob(teile, { type: rec.mimeType })));
    await ton.setSinkId?.(S.geraet.audiooutput || '').catch(() => {});
    const r = await new Promise(r => { T.fertig = () => r('ab'); ton.onended = () => r('ok'); ton.onerror = () => r('fehler'); ton.play().catch(() => r('fehler')); });
    if (T.zu) return sagen(urteil, art);
    T.ende(false); sagen(r === 'fehler' ? `${urteil} Die Aufnahme ließ sich nicht abspielen.` : `${urteil} Hast du dich nicht gehört, prüf Lautsprecher und Lautstärke.`, art);
  };
}
$$('[data-miktest]').forEach(testBauen);

/* ---------- Bildschirm teilen ---------- */
const schirmBilder = () => starkerRechner || S.modus === 'fluessig' ? 60 : 30;
async function schirmStarten() {
  if (!navigator.mediaDevices?.getDisplayMedia) return melden('Auf diesem Gerät lässt sich der Bildschirm nicht teilen. Am Computer geht es.');
  const bilder = schirmBilder();
  let st;
  const ton = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 2 }, sampleRate: { ideal: 48000 }, restrictOwnAudio: true };
  try {
    st = await navigator.mediaDevices.getDisplayMedia({ video: { width: { max: 3840 }, height: { max: 2400 }, frameRate: { ideal: bilder, max: 60 } }, audio: ton, systemAudio: 'include', surfaceSwitching: 'include', selfBrowserSurface: 'exclude', monitorTypeSurfaces: 'include' });
  } catch (e) {
    if (e.name === 'NotAllowedError') { if (/system/i.test(e.message)) melden('Dein Betriebssystem erlaubt die Aufnahme nicht. Auf dem Mac: Systemeinstellungen, Datenschutz, Bildschirmaufnahme, Browser einschalten.', 9000); return; }
    try { st = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: bilder } }, audio: true }); }
    catch (f) { if (f.name !== 'NotAllowedError') melden(fehlerText(f, 'Der Bildschirm')); return; }
  }
  if (!S.drin) { st.getTracks().forEach(t => t.stop()); return; }
  schirmWeg();
  S.schirm = st.getVideoTracks()[0]; S.schirmTon = st.getAudioTracks()[0] || null;
  schirmArt();
  S.schirm.onended = () => { schirmWeg(); verteilen(); };
  if (S.schirmTon) S.schirmTon.contentHint = 'music';
  verteilen();
}
function schirmArt() { if (S.schirm) { S.schirm.contentHint = S.modus === 'scharf' ? 'detail' : 'motion'; S.schirm.applyConstraints({ width: { max: 3840 }, height: { max: 2400 }, frameRate: { ideal: schirmBilder(), max: 60 } }).catch(() => {}); } }
function schirmWeg() { for (const k of ['schirm', 'schirmTon']) { if (S[k]) { S[k].onended = null; S[k].stop(); S[k] = null; } } }

/* ---------- Verteilen: Spuren und Zustand an alle ---------- */
const stand = () => ({ name: S.name, mikro: !!(S.mikroAn && S.mikro), kamera: !!(S.kameraAn && S.kamera), schirm: !!S.schirm, schirmTon: !!S.schirmTon });
function verteilen() {
  if (S.drin) leute.forEach(p => { p.v.spurenSetzen(); p.v.sagen({ t: 'stand', ...stand() }); });
  zeichnen();
}
const standLesen = d => ({ name: String(d?.name || 'Gast').slice(0, 40), mikro: !!d?.mikro, kamera: !!d?.kamera, schirm: !!d?.schirm, schirmTon: !!d?.schirmTon });

/* ---------- Leute ---------- */
function person(id, daten) {
  let p = leute.get(id);
  if (!p) {
    if (leute.size >= HOECHSTENS - 1) { vermittlung.senden(id, 'voll'); return null; }
    p = { id, stand: standLesen(daten), zuletzt: Date.now(), kacheln: {} };
    p.tonE = Object.assign(new Audio(), { autoplay: true }); p.schirmTonE = Object.assign(new Audio(), { autoplay: true });
    leute.set(id, p); lautsprecher(p);
    p.v = new Verbindung({
      ich: ICH, id, senden: (art, d) => vermittlung?.senden(id, art, d),
      quellen: () => ({ mikro: S.mikro, kamera: S.kamera, schirm: S.schirm, schirmTon: S.schirmTon }),
      wunsch: () => ({ kamera: S.kameraQ, modus: S.modus, original: S.original, leute: leute.size }),
      beiKanal: m => kanal(p, m), beiDatei: d => dateiKommt(p, d),
      beiAenderung: was => {
        if (!p.v) return; // noch im Aufbau
        if (was === 'offen') p.v.sagen({ t: 'stand', ...stand() });
        if (was === 'spuren') abspielen(p);
        if (was === 'zustand' && p.v.steht && !p.da) { p.da = true; melden(`${p.stand.name} ist da.`, 2600); }
        zeichnen();
      },
    });
    if (p.v.tv) abspielen(p);
    leute.forEach(x => x !== p && x.v.grenzen());
    zeichnen();
  } else if (daten) p.stand = standLesen(daten);
  p.zuletzt = Date.now();
  return p;
}
function abspielen(p) {
  p.tonE.srcObject = p.v.ton; p.schirmTonE.srcObject = p.v.schirmTon;
  for (const a of [p.tonE, p.schirmTonE]) a.play?.().catch(() => {});
}
function lautsprecher(p) { for (const a of [p.tonE, p.schirmTonE]) a.setSinkId?.(S.geraet.audiooutput || '').catch(() => {}); }
function personWeg(id, still) {
  const p = leute.get(id); if (!p) return;
  leute.delete(id); p.v.schliessen(); p.tonE.srcObject = p.schirmTonE.srcObject = null;
  Object.values(p.kacheln).forEach(k => k.remove());
  if (!still) melden(`${p.stand.name} hat den Raum verlassen.`, 2600);
  leute.forEach(x => x.v.grenzen()); zeichnen();
}
async function nachricht(m) {
  if (!S.drin) return;
  const d = m.daten || {};
  if (m.art === 'hallo' || m.art === 'da') {
    // Seite neu geladen: die alte Sitzung derselben Person sofort ersetzen
    for (const [id, p] of leute) if (id !== m.von && d.platz && p.platz === d.platz) personWeg(id, true);
    const p = person(m.von, d.stand); if (!p) return;
    p.platz = d.platz;
    if (m.art === 'hallo') vermittlung.senden(m.von, 'da', { stand: stand(), platz: PLATZ });
    return;
  }
  if (m.art === 'tschuess') return personWeg(m.von);
  if (m.art === 'voll') { melden(`Der Raum ist voll. Mehr als ${HOECHSTENS} Leute gehen bei direkter Verbindung nicht.`, 8000); return; }
  const p = m.art === 'angebot' ? leute.get(m.von) || person(m.von) : leute.get(m.von); if (!p) return;
  p.zuletzt = Date.now();
  if (m.art === 'angebot') await p.v.angebot(d);
  else if (m.art === 'antwort') await p.v.antwort(d);
  else if (m.art === 'ice') await p.v.ice(d);
  else if (m.art === 'neustart' && p.v.leitet && d.ganz) p.v.neu();
  else if (m.art === 'neustart' && p.v.leitet && (!p.v.steht || Date.now() - p.v.seit > 8000)) { if (p.v.steht) p.v.anbieten({ iceRestart: true }); else p.v.retten(); }
}
/* Beim Neuladen bleibt der Platz gleich, ein zweiter Tab bekommt einen eigenen */
const PLATZ = (() => { try { const alt = performance.getEntriesByType('navigation')[0]?.type === 'reload' && sessionStorage.getItem('raum-platz'); const p = alt || ICH; sessionStorage.setItem('raum-platz', p); return p; } catch { return ICH; } })();

/* ---------- Betreten und verlassen ---------- */
let uhren = [];
async function betreten() {
  test?.ende(true);
  S.drin = true; document.body.dataset.ansicht = 'raum'; $('vorraum').hidden = true; $('raum').hidden = false;
  ac?.resume?.();
  vermittlung = new Vermittlung(geheimnis, ICH, nachricht, ok => { if (ok) hallo(); else if (S.drin) setTimeout(() => S.drin && !vermittlung?.bereit && melden('Kein Netz. Ich verbinde neu, sobald es wieder da ist.'), 3000); });
  zeichnen(); wach();
  const start = Date.now();
  uhren = [
    setInterval(() => {
      for (const [id, p] of leute) {
        p.v.pruefen();
        if (!p.v.steht && Date.now() - p.zuletzt > 45000) personWeg(id);
      }
      // Wer allein bleibt oder hängt, meldet sich noch ein paar Mal
      const haengt = [...leute.values()].some(p => !p.v.steht), alt = Date.now() - start;
      if (haengt || (!leute.size && (alt < 16000 || alt % 60000 < 4000))) hallo();
      if (!leute.size && alt > 15000) vermittlung.reserveAn();
    }, 4000),
    setInterval(async () => { for (const p of leute.values()) await p.v.messen().catch(() => {}); werteZeigen(); }, 1000),
    setInterval(sprecher, 140),
  ];
  try { await vermittlung.start(); } catch (e) { melden('Der Raum konnte nicht geöffnet werden: ' + e.message, 9000); }
}
const hallo = () => vermittlung?.senden(null, 'hallo', { stand: stand(), platz: PLATZ });
function verlassen() {
  if (!S.drin) return;
  test?.ende(true);
  vermittlung?.senden(null, 'tschuess'); vermittlung?.schliessen(); vermittlung = null;
  uhren.forEach(clearInterval); uhren = [];
  [...leute.keys()].forEach(id => personWeg(id, true)); schirmWeg();
  S.drin = false; fokus = null; fokusWahl = false; seite(null);
  document.body.dataset.ansicht = 'vorraum'; $('raum').hidden = true; $('vorraum').hidden = false;
  $('beitritt').querySelector('h1').textContent = 'Du bist raus'; $('vHinweis').textContent = 'Der Link bleibt gültig, ihr könnt jederzeit wieder rein.'; $('vHinweis').classList.remove('achtung'); $('vHinweis').hidden = false; $('rein').textContent = 'Wieder betreten';
  wachE?.release?.().catch(() => {}); zeichnen();
}
addEventListener('pagehide', () => { if (S.drin) { leute.forEach(p => p.v.sagen({ t: 'tschuess' })); vermittlung?.senden(null, 'tschuess'); } });
addEventListener('online', () => leute.forEach(p => p.v.retten()));
let wachE = null;
async function wach() { try { if (S.drin && document.visibilityState === 'visible') wachE = await navigator.wakeLock?.request('screen'); } catch {} }
document.addEventListener('visibilitychange', wach);

/* ---------- Kacheln ---------- */
const eigene = {};
function kachel(ort, art, wer, titel) {
  if (ort[art]) return ort[art];
  const k = el('div', 'kachel ' + art); k.dataset.id = wer + ':' + art;
  const v = document.createElement('video'); v.autoplay = v.muted = v.playsInline = true;
  const schild = el('div', 'schild'); schild.append(el('span'));
  const zeug = el('div', 'werkzeug');
  const gross = el('button', 'rund'); gross.type = 'button'; gross.append(icon('gross')); gross.title = 'Vollbild'; gross.setAttribute('aria-label', 'Vollbild');
  gross.onclick = e => { e.stopPropagation(); vollbild(k); };
  if (art === 'schirm') {
    const lupe = el('button', 'rund'); lupe.type = 'button'; lupe.append(icon('lupe')); lupe.title = 'Originalgröße, Punkt für Punkt'; lupe.setAttribute('aria-label', 'Originalgröße'); lupe.setAttribute('aria-pressed', 'false');
    lupe.onclick = e => { e.stopPropagation(); lupe.setAttribute('aria-pressed', k.classList.toggle('original')); };
    zeug.append(lupe);
  }
  zeug.append(gross);
  k.append(v, el('div', 'initiale'), el('p', 'zustand'), el('div', 'werte'), schild, zeug);
  k.onclick = () => { if (k.classList.contains('original')) return; if (fokus === k.dataset.id && fokusWahl) { fokus = null; fokusWahl = false; } else { fokus = k.dataset.id; fokusWahl = true; } zeichnen(); };
  k.ondblclick = () => vollbild(k);
  ziehbar(k);
  $('buehne').append(k); k.neuDa = true;
  return ort[art] = k;
}
const vollbild = k => { if (document.fullscreenElement) document.exitFullscreen(); else (k.requestFullscreen?.() || k.querySelector('video').webkitEnterFullscreen?.()); };
function ziehbar(k) { // in Originalgröße mit der Maus verschieben
  let a = null;
  k.addEventListener('pointerdown', e => { if (k.classList.contains('original') && !e.target.closest('button')) { a = { x: e.clientX + k.scrollLeft, y: e.clientY + k.scrollTop }; k.setPointerCapture(e.pointerId); } });
  k.addEventListener('pointermove', e => { if (a) { k.scrollLeft = a.x - e.clientX; k.scrollTop = a.y - e.clientY; } });
  for (const t of ['pointerup', 'pointercancel']) k.addEventListener(t, () => a = null);
}
const quelle = (k, spur) => { const v = k.querySelector('video'); if (v.spur === spur) return; v.spur = spur; v.srcObject = spur ? new MediaStream([spur]) : null; if (spur) v.play().catch(() => {}); };
const kuerzel = n => (n || '?').trim().split(/\s+/).slice(0, 2).map(w => [...w][0]).join('').toUpperCase();
function kachelFuellen(k, { name, spur, stumm, zustand, spiegel }) {
  quelle(k, spur || null);
  k.classList.toggle('ohne', !spur); k.classList.toggle('spiegel', !!spiegel);
  k.querySelector('.initiale').textContent = kuerzel(name);
  k.querySelector('.schild span').textContent = name;
  const s = k.querySelector('.schild svg'); if (stumm && !s) k.querySelector('.schild').append(icon('mikro-aus')); else if (!stumm && s) s.remove();
  k.querySelector('.zustand').textContent = zustand || '';
}
const weg = (ort, art) => { if (ort[art]) { if (fokus === ort[art].dataset.id) { fokus = null; fokusWahl = false; } ort[art].remove(); delete ort[art]; } };

function zustandText(p) {
  if (p.v.steht) return '';
  if (p.v.jeVerbunden) return 'Verbindung unterbrochen, wird wiederhergestellt';
  p.wartetSeit ||= Date.now();
  return Date.now() - p.wartetSeit > 25000 ? 'Ein Netzwerk blockt die direkte Verbindung. Schaltet VPN aus oder probiert den Handy-Hotspot.' : 'Verbindung wird aufgebaut';
}

/* ---------- Zeichnen ---------- */
function zeichnen() {
  // Vorraum
  document.querySelector('.vorschau').classList.toggle('an', !!(S.kameraAn && S.kamera));
  quelleVorschau();
  $('vLeer').textContent = S.kameraAn ? 'Kamera wird gestartet' : 'Kamera ist aus';
  for (const [a, b] of [['vMikro', 'bMikro']]) for (const id of [a, b]) { $(id).setAttribute('aria-pressed', S.mikroAn); setIcon($(id), S.mikroAn ? 'mikro' : 'mikro-aus'); }
  for (const id of ['vKamera', 'bKamera']) { $(id).setAttribute('aria-pressed', S.kameraAn); setIcon($(id), S.kameraAn ? 'kamera' : 'kamera-aus'); }
  $('bSchirm').setAttribute('aria-pressed', !!S.schirm); $('bSchirm').querySelector('span').textContent = S.schirm ? 'Teilen beenden' : 'Bildschirm';
  if (!S.drin) return;

  const allein = !leute.size;
  $('allein').hidden = !(allein && !S.schirm);
  const liste = [];
  for (const p of leute.values()) {
    if (p.stand.schirm && p.v.tv) { const k = kachel(p.kacheln, 'schirm', p.id); kachelFuellen(k, { name: `Bildschirm von ${p.stand.name}`, spur: p.v.tv[2].receiver.track, zustand: zustandText(p) }); liste.push(k); }
    else weg(p.kacheln, 'schirm');
    const k = kachel(p.kacheln, 'kamera', p.id);
    kachelFuellen(k, { name: p.stand.name, spur: p.stand.kamera && p.v.tv && p.v.jeVerbunden ? p.v.tv[1].receiver.track : null, stumm: !p.stand.mikro, zustand: zustandText(p) }); liste.push(k);
  }
  if (S.schirm) { const k = kachel(eigene, 'schirm', 'ich'); kachelFuellen(k, { name: 'Dein Bildschirm', spur: S.schirm }); liste.push(k); } else weg(eigene, 'schirm');
  const k = kachel(eigene, 'kamera', 'ich'); kachelFuellen(k, { name: 'Du', spur: S.kameraAn ? S.kamera : null, stumm: !S.mikroAn || !S.mikro, spiegel: true }); liste.push(k);
  anordnen(liste, allein && !S.schirm);
}
function quelleVorschau() { const v = $('vVideo'), t = S.drin ? null : S.kamera; if (v.spur !== t) { v.spur = t; v.srcObject = t ? new MediaStream([t]) : null; } }

/* Große Fläche: ein fremder geteilter Bildschirm, sonst das gewählte Bild, zu zweit immer das Gegenüber */
function anordnen(liste, allein) {
  const B = $('buehne'), W = B.clientWidth, H = B.clientHeight, L = 10; if (!W || !H) return;
  const fremde = liste.filter(k => !k.dataset.id.startsWith('ich:'));
  if (fokus && !liste.some(k => k.dataset.id === fokus)) { fokus = null; fokusWahl = false; }
  const schirme = fremde.filter(k => k.classList.contains('schirm'));
  if (!fokusWahl) fokus = schirme[0]?.dataset.id || (fremde.length === 1 ? fremde[0].dataset.id : null);
  const orte = new Map();
  if (allein) { const b = Math.min(240, W * .4); orte.set(liste[0], [W - b, H - b * 9 / 16, b, b * 9 / 16]); }
  else if (fokus) {
    const rest = liste.filter(k => k.dataset.id !== fokus), g = liste.find(k => k.dataset.id === fokus);
    // zu zweit ohne Bildschirm: Gegenüber füllt alles, eigenes Bild liegt klein in der Ecke
    if (rest.length === 1 && g.classList.contains('kamera')) {
      orte.set(g, [0, 0, W, H]); const b = Math.max(120, Math.min(260, W * .24)); orte.set(rest[0], [W - b - 14, H - b * 9 / 16 - 14, b, b * 9 / 16]);
    } else if (rest.length) {
      if (W >= H * 1.15) { const h = Math.min(132, (H - L * (rest.length - 1)) / rest.length), b = h * 16 / 9; orte.set(g, [0, 0, W - b - L, H]); rest.forEach((k, i) => orte.set(k, [W - b, i * (h + L), b, h])); }
      else { const b = Math.min(170, (W - L * (rest.length - 1)) / rest.length), h = b * 9 / 16; orte.set(g, [0, 0, W, H - h - L]); rest.forEach((k, i) => orte.set(k, [i * (b + L), H - h, b, h])); }
    } else orte.set(g, [0, 0, W, H]);
  } else {
    let best = [0, 1];
    for (let s = 1; s <= liste.length; s++) { const z = Math.ceil(liste.length / s), b = Math.min((W - L * (s - 1)) / s, (H - L * (z - 1)) / z * 16 / 9); if (b > best[0]) best = [b, s]; }
    const [b, s] = best, h = b * 9 / 16, z = Math.ceil(liste.length / s), oben = (H - z * h - (z - 1) * L) / 2;
    liste.forEach((k, i) => { const r = Math.floor(i / s), inReihe = Math.min(s, liste.length - r * s); orte.set(k, [(W - inReihe * b - (inReihe - 1) * L) / 2 + (i % s) * (b + L), oben + r * (h + L), b, h]); });
  }
  for (const [k, [x, y, b, h]] of orte) {
    const istGross = k.dataset.id === fokus, neu = [x, y, b, h].map(Math.round).join();
    k.classList.toggle('gross', istGross); k.style.zIndex = istGross ? 0 : 1;
    if (!istGross && k.classList.contains('original')) { k.classList.remove('original'); k.querySelector('[aria-pressed]')?.setAttribute('aria-pressed', 'false'); }
    if (k.ort === neu) continue;
    const alt = k.neuDa ? null : k.getBoundingClientRect(), r = B.getBoundingClientRect(); k.ort = neu;
    Object.assign(k.style, { left: Math.round(x) + 'px', top: Math.round(y) + 'px', width: Math.round(b) + 'px', height: Math.round(h) + 'px' });
    if (ruhig.matches || document.fullscreenElement) { k.neuDa = false; continue; }
    k.lauf?.cancel();
    // weich vom sichtbaren Stand zum neuen Platz (nur transform, daher ruckelfrei)
    k.lauf = alt && alt.width ? k.animate([{ transform: `translate(${alt.left - r.left - x}px, ${alt.top - r.top - y}px) scale(${alt.width / b}, ${alt.height / h})` }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.32,.72,0,1)' })
      : k.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: 'ease-out' });
    k.neuDa = false;
  }
}
new ResizeObserver(() => S.drin && zeichnen()).observe($('buehne'));

function sprecher() {
  const ich = eigenerPegel(), t = S.mikro;
  eigene.kamera?.classList.toggle('spricht', ich > .03 && !test);
  document.querySelector('.aussteuerung').style.transform = `scaleX(${test ? 0 : anzeige(ich)})`;
  // Ein echtes Mikrofon rauscht immer ein wenig. Kam seit dem Öffnen noch gar nichts, ist es am Gerät oder im System stumm
  if (t && S.mikroAn && !test && ac?.state === 'running') {
    if (ich > 1e-5) t.hatTon = true;
    else if (!t.hatTon && !t.gewarnt && Date.now() - (t.seit ||= Date.now()) > 12000) { t.gewarnt = true; melden('Von deinem Mikrofon kommt kein Ton. Teste es in den Einstellungen.', 8000); }
  }
  leute.forEach(p => { const jetzt = p.v.steht && p.stand.mikro && p.v.lautstaerke() > .03; if (jetzt) p.sprach = Date.now(); p.kacheln.kamera?.classList.toggle('spricht', Date.now() - (p.sprach || 0) < 350); });
}
const zahl = n => n.toLocaleString('de-DE', { maximumFractionDigits: 1 });
const werteText = (w, extra) => w?.b ? `${w.b} × ${w.h}, ${w.fps} Bilder/s, ${zahl(w.mbit)} Mbit/s, ${w.codec}${extra || ''}` : '';
function werteZeigen() {
  leute.forEach(p => {
    const w = p.v.werte, wie = p.v.steht ? `, ${w.umweg ? 'Umweg' : 'direkt'} ${w.ms ?? 0} ms` : '';
    for (const a of ['kamera', 'schirm']) { const e = p.kacheln[a]?.querySelector('.werte'); if (e) { e.textContent = p.stand[a] ? werteText(w['rein_' + a], wie) : ''; e.hidden = !e.textContent; } }
    const z = p.kacheln.kamera?.querySelector('.zustand'); if (z) z.textContent = zustandText(p);
  });
  const erster = [...leute.values()].find(p => p.v.steht), l = erster?.v.werte.leitung;
  $('leitung').textContent = l ? `Leitung zu ${erster.stand.name}: ${erster.v.werte.knapp ? 'am Limit bei ' : 'mindestens '}${zahl(Math.min(l, 95))} Mbit/s, ${erster.v.werte.ms} ms` : '';
  for (const a of ['kamera', 'schirm']) { const e = eigene[a]?.querySelector('.werte'); if (e) { e.textContent = erster ? werteText(erster.v.werte['raus_' + a], { bandwidth: ', Leitung am Limit', cpu: ', Rechner am Limit' }[erster.v.werte['raus_' + a]?.grund]) : ''; e.hidden = !e.textContent; } }
}

/* ---------- Chat und Dateien ---------- */
let ungelesen = 0; const eintraege = new Map();
function eintrag(wer, ich) {
  $('verlauf').querySelector('.leer')?.remove();
  const n = el('div', 'nachricht' + (ich ? ' ich' : '')), b = el('div', 'blase');
  n.append(el('small', '', `${ich ? 'Du' : wer}, ${new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`), b);
  const v = $('verlauf'), unten = v.scrollHeight - v.scrollTop - v.clientHeight < 120; v.append(n); if (unten || ich) v.scrollTop = v.scrollHeight;
  if (!ich && !$('chat').classList.contains('offen')) { ungelesen++; $('neu').hidden = false; $('neu').textContent = ungelesen; }
  return b;
}
function mitLinks(b, text) {
  let i = 0;
  for (const m of text.matchAll(/https?:\/\/[^\s<>"]+/g)) { b.append(text.slice(i, m.index)); const a = el('a', '', m[0]); a.href = m[0]; a.target = '_blank'; a.rel = 'noopener noreferrer'; b.append(a); i = m.index + m[0].length; }
  b.append(text.slice(i));
}
function kanal(p, m) {
  if (m.t === 'stand') { p.stand = standLesen(m); zeichnen(); }
  else if (m.t === 'text' && typeof m.text === 'string') { mitLinks(eintrag(p.stand.name), m.text.slice(0, 4000)); if (!$('chat').classList.contains('offen')) melden(`${p.stand.name}: ${m.text.slice(0, 80)}`); }
  else if (m.t === 'zuviel' && (m.art === 'kamera' || m.art === 'schirm')) p.v.leichter(m.art);
  else if (m.t === 'tschuess') personWeg(p.id);
}
const groesse = b => b > 1e9 ? zahl(b / 1e9) + ' GB' : b > 1e6 ? zahl(b / 1e6) + ' MB' : Math.max(1, Math.round(b / 1e3)) + ' KB';
function anhang(b, name, size) {
  const a = el('div', 'anhang'), t = el('span', '', `${name} (${groesse(size)})`), f = document.createElement('progress'); f.max = 1; f.value = 0; f.setAttribute('aria-label', 'Übertragung');
  a.append(t, f); b.append(a); return { a, t, f };
}
function dateiKommt(p, d) {
  const id = p.id + d.id;
  if (d.art === 'start') return eintraege.set(id, anhang(eintrag(p.stand.name), d.name, d.size));
  const e = eintraege.get(id); if (!e) return;
  if (d.art === 'weiter') e.f.value = d.anteil;
  if (d.art === 'abbruch') { e.f.remove(); e.a.append('Übertragung abgebrochen'); eintraege.delete(id); }
  if (d.art === 'fertig') {
    e.f.remove(); eintraege.delete(id);
    const url = URL.createObjectURL(d.blob);
    if (/^video\//.test(d.mime)) { const v = document.createElement('video'); v.controls = true; v.src = url; v.playsInline = true; e.a.prepend(v); }
    else if (/^image\/(png|jpe?g|gif|webp|avif)$/.test(d.mime)) { const i = new Image(); i.src = url; i.alt = d.name; e.a.prepend(i); }
    else if (/^audio\//.test(d.mime)) { const v = document.createElement('audio'); v.controls = true; v.src = url; e.a.prepend(v); }
    const l = el('a', '', 'Speichern'); l.href = url; l.download = d.name; e.a.append(l);
    $('verlauf').scrollTop = $('verlauf').scrollHeight;
  }
}
function dateienSenden(liste) {
  const ziele = [...leute.values()].filter(p => p.v.steht);
  if (!ziele.length) return melden('Es ist noch niemand da, der die Datei bekommen kann.');
  seite('chat');
  for (const f of liste) {
    const e = anhang(eintrag('', true), f.name || 'Bild.png', f.size), stand = ziele.map(() => 0), id = Math.random().toString(36).slice(2);
    Promise.allSettled(ziele.map((p, i) => p.v.datei(f, id, x => { stand[i] = x; e.f.value = Math.min(...stand); }))).then(r => {
      e.f.remove(); const f = r.filter(x => x.status === 'rejected').length; e.a.append(el('span', '', f ? 'Nicht bei allen angekommen. Schick sie noch einmal.' : 'Gesendet'));
    });
  }
}
$('schreiben').onsubmit = e => {
  e.preventDefault(); const text = $('text').value.trim(); if (!text) return;
  const n = [...leute.values()].filter(p => p.v.sagen({ t: 'text', text })).length;
  if (!n) return melden('Es ist noch niemand da, der das lesen kann.');
  mitLinks(eintrag('', true), text); $('text').value = '';
};
$('datei').onchange = e => { dateienSenden([...e.target.files]); e.target.value = ''; };
let ziehTiefe = 0;
const hatDatei = e => S.drin && [...(e.dataTransfer?.types || [])].includes('Files');
addEventListener('dragenter', e => { if (hatDatei(e)) { ziehTiefe++; $('ablage').hidden = false; } });
addEventListener('dragleave', e => { if (hatDatei(e) && --ziehTiefe <= 0) { ziehTiefe = 0; $('ablage').hidden = true; } });
addEventListener('dragover', e => { if ([...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault(); });
addEventListener('drop', e => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); ziehTiefe = 0; $('ablage').hidden = true; if (S.drin && e.dataTransfer.files.length) dateienSenden([...e.dataTransfer.files]); } });
addEventListener('paste', e => { if (S.drin && e.clipboardData?.files.length) { e.preventDefault(); dateienSenden([...e.clipboardData.files]); } });

/* ---------- Bedienung ---------- */
function seite(welche) {
  for (const id of ['chat', 'mehr']) { const auf = id === welche; $(id).classList.toggle('offen', auf); $(id).inert = !auf; $(id === 'chat' ? 'bChat' : 'bMehr').setAttribute('aria-expanded', auf); }
  $('raum').classList.toggle('mit-seite', !!welche);
  if (welche === 'chat') { ungelesen = 0; $('neu').hidden = true; if (matchMedia('(hover: hover)').matches) $('text').focus({ preventScroll: true }); }
}
const umschalten = id => seite($(id).classList.contains('offen') ? null : id);
$('vMikro').onclick = $('bMikro').onclick = () => mikroSchalten();
$('vKamera').onclick = $('bKamera').onclick = () => kameraSchalten();
$('bSchirm').onclick = () => { if (S.schirm) { schirmWeg(); verteilen(); } else schirmStarten(); };
$('bChat').onclick = () => umschalten('chat'); $('bMehr').onclick = () => umschalten('mehr');
$$('[data-zu]').forEach(b => b.onclick = () => { seite(null); $(b.dataset.zu === 'chat' ? 'bChat' : 'bMehr').focus(); });
$('bRaus').onclick = verlassen;
$$('[data-tun="link"]').forEach(b => b.onclick = async () => {
  const s = b.querySelector('span') || b, alt = s.dataset.alt ||= s.textContent;
  try { await navigator.clipboard.writeText(link()); } catch { const i = [$('linkText'), $('linkSperre')].find(x => x.offsetParent); if (i) { i.select(); if (!document.execCommand('copy')) return melden('Der Link ist markiert, kopier ihn mit Strg oder Cmd und C.'); } else return void prompt('Link zum Kopieren', link()); }
  s.textContent = 'Kopiert'; clearTimeout(s.uhr); s.uhr = setTimeout(() => s.textContent = alt, 1800);
});
$('neuerRaum').onclick = () => { geheimnis = neuesGeheimnis(); history.replaceState(null, '', '#' + geheimnis); merken('letzter', geheimnis); linkSetzen(); $('vHinweis').classList.remove('achtung'); $('vHinweis').textContent = 'Neuer Raum mit neuem Link. Der alte Link führt nicht mehr zu dir.'; };
function linkSetzen() {
  $('linkText').value = $('linkSperre').value = link(); const t = `Komm in meinen Raum: ${link()}`;
  $('perWhatsapp').href = 'https://wa.me/?text=' + encodeURIComponent(t); $('perMail').href = 'mailto:?subject=' + encodeURIComponent('Medialyte Raum') + '&body=' + encodeURIComponent(t);
}
$('beitritt').onsubmit = e => { e.preventDefault(); S.name = $('name').value.trim(); if (!S.name) return $('name').focus(); merken('name', S.name); betreten(); };
$('wModus').onchange = e => { S.modus = e.target.value; merken('modus', S.modus); schirmArt(); stufenZurueck('schirm'); leute.forEach(p => { p.v.stufe.schirm = 0; p.v.grenzen(); }); };
$('wKamera').onchange = async e => { S.kameraQ = e.target.value; merken('kameraQ', Number(S.kameraQ)); if (S.kameraAn) await geraetHolen('kamera'); verteilen(); };
$('wSechzig').onchange = async e => { S.sechzig = e.target.checked; merken('sechzig', S.sechzig); if (S.kameraAn) await geraetHolen('kamera'); verteilen(); };
$('wOriginal').onchange = async e => { S.original = e.target.checked; merken('original', S.original); if (S.mikro) await geraetHolen('mikro'); verteilen(); };
$('wWerte').onchange = e => { S.werte = e.target.checked; merken('werte', S.werte); document.body.classList.toggle('mit-werten', S.werte); };
addEventListener('keydown', e => {
  if (!S.drin || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
  if (e.key === 'Escape' && !document.fullscreenElement) return seite(null);
  if (e.target.closest('input, select, textarea')) return;
  const t = { m: () => mikroSchalten(), v: () => kameraSchalten(), s: () => $('bSchirm').click(), c: () => umschalten('chat') }[e.key.toLowerCase()];
  if (t) { e.preventDefault(); t(); }
});

/* ---------- Los ---------- */
$('name').value = S.name; $('wKamera').value = S.kameraQ; $('wOriginal').checked = S.original; $('wSechzig').checked = S.sechzig; $('wWerte').checked = S.werte;
document.body.classList.toggle('mit-werten', S.werte);
document.querySelector(`input[name="modus"][value="${S.modus}"]`).checked = true;
if (!navigator.mediaDevices?.getDisplayMedia) $('bSchirm').hidden = true;
if (eingeladen) $('beitritt').querySelector('h1').textContent = 'Du bist eingeladen';
linkSetzen(); listenFuellen(); zeichnen();
setInterval(() => { if (!S.drin) $('vPegel').style.transform = `scaleX(${anzeige(eigenerPegel())})`; }, 90);
(async () => {
  // Beides zusammen anfragen, damit der Browser nur einmal nachfragt
  let beides = false;
  if (S.mikroAn && S.kameraAn && navigator.mediaDevices?.getUserMedia) {
    const m = ++holZaehler.mikro, k = ++holZaehler.kamera;
    try {
      for (const t of (await navigator.mediaDevices.getUserMedia({ audio: tonWunsch(), video: bildWunsch() })).getTracks()) {
        const art = t.kind === 'audio' ? 'mikro' : 'kamera';
        if (holZaehler[art] === (art === 'mikro' ? m : k)) uebernehmen(art, t); else t.stop();
      }
      beides = true; listenFuellen();
    } catch {}
  }
  if (!beides) { if (S.mikroAn && !(await geraetHolen('mikro'))) S.mikroAn = false; if (S.kameraAn && !(await geraetHolen('kamera'))) S.kameraAn = false; }
  verteilen();
})();
for (const [name, art, schalten] of [['microphone', 'mikro', mikroSchalten], ['camera', 'kamera', kameraSchalten]])
  navigator.permissions?.query({ name }).then(p => p.onchange = () => { if (p.state === 'granted' && fehler[art]) schalten(true); }).catch(() => {});
if (location.hostname === 'localhost') window.__raum = { S, leute }; // nur für Tests am eigenen Rechner
