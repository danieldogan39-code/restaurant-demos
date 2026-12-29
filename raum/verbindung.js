/* Eine direkte Verbindung zu genau einer Person (WebRTC, Ende-zu-Ende verschlüsselt).
   Vier feste Spuren: 0 Stimme, 1 Kamera, 2 Bildschirm, 3 Ton zum Bildschirm. An- und ausschalten heißt nur die Spur
   zu tauschen, dadurch muss nichts neu ausgehandelt werden und nichts ruckelt. */
/* STUN sagt jedem Rechner nur seine öffentliche Adresse. Bewusst kein öffentlicher Umweg-Server (TURN): die kostenlosen sind
   unzuverlässig oder abgeschaltet. Ein eigener ließe sich hier als weiterer Eintrag ergänzen. */
const ICE = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];
const STUECK = 64 * 1024;
const schlaf = ms => new Promise(r => setTimeout(r, ms));
const wuerfel = () => Math.random().toString(36).slice(2, 10);

/* Ton in Studioqualität (Opus, Stereo, hohe Bitrate) und ein zügiger Start beim Bild statt des üblichen langen Hochtastens */
export function aufbessern(sdp, auchBild) {
  return sdp.split(/(?=^m=)/m).map(teil => {
    const setzen = (pt, werte) => {
      const re = new RegExp(`^a=fmtp:${pt} (.*)$`, 'm'), z = teil.match(re);
      if (!z) { teil = teil.replace(new RegExp(`^(a=rtpmap:${pt} .*)$`, 'm'), (_, r) => `${r}\r\na=fmtp:${pt} ${Object.entries(werte).map(e => e.join('=')).join(';')}`); return; }
      const alt = Object.fromEntries(z[1].trim().split(';').map(x => { const [k, ...v] = x.trim().split('='); return [k, v.join('=')]; }));
      teil = teil.replace(re, `a=fmtp:${pt} ${Object.entries({ ...alt, ...werte }).map(([k, v]) => v === '' ? k : `${k}=${v}`).join(';')}`);
    };
    if (teil.startsWith('m=audio')) {
      const o = teil.match(/^a=rtpmap:(\d+) opus\/48000/mi);
      if (o) setzen(o[1], { minptime: 10, useinbandfec: 1, stereo: 1, 'sprop-stereo': 1, maxaveragebitrate: 510000 });
    } else if (auchBild && teil.startsWith('m=video')) {
      for (const [, pt] of teil.matchAll(/^a=rtpmap:(\d+) (?:VP8|VP9|H264|AV1)\/90000/gmi)) setzen(pt, { 'x-google-start-bitrate': 4000 });
    }
    return teil;
  }).join('');
}

const reihenfolge = liste => {
  const alle = RTCRtpReceiver.getCapabilities?.('video')?.codecs || [];
  const rang = c => { const i = liste.indexOf(c.mimeType.split('/')[1].toUpperCase()); return i < 0 ? 99 : i; };
  return alle.map((c, i) => [c, i]).sort((a, b) => rang(a[0]) - rang(b[0]) || a[1] - b[1]).map(x => x[0]);
};
export const starkerRechner = (navigator.hardwareConcurrency || 4) >= 8;

export class Verbindung {
  /* u: { ich, id, senden(art, daten), quellen(), wunsch(), beiAenderung(), beiKanal(text), beiDatei(ereignis) } */
  constructor(u) {
    Object.assign(this, u);
    this.leitet = this.ich < this.id;
    this.stufe = { kamera: 0, schirm: 0 }; this.cpuZaehler = { kamera: 0, schirm: 0 };
    this.werte = {}; this.alt = {}; this.eingang = new Map(); this.postausgang = Promise.resolve();
    this.seit = Date.now(); this.jeVerbunden = false; this.zu = false;
    if (this.leitet) this.neu();
  }
  get steht() { return this.pc?.connectionState === 'connected'; }

  aufbauen(sitzung) {
    this.abbauen(); this.sitzung = sitzung; this.kandidaten = []; this.eigene = []; this.seit = Date.now(); this.geantwortet = false;
    const pc = this.pc = new RTCPeerConnection({ iceServers: ICE, bundlePolicy: 'max-bundle', iceCandidatePoolSize: 1 });
    this.steuer = pc.createDataChannel('steuer', { negotiated: true, id: 0 });
    this.dateien = pc.createDataChannel('dateien', { negotiated: true, id: 1 });
    this.dateien.binaryType = 'arraybuffer'; this.dateien.bufferedAmountLowThreshold = 1 << 20;
    this.steuer.onopen = () => this.beiAenderung('offen');
    this.steuer.onmessage = e => { try { this.beiKanal(JSON.parse(e.data)); } catch (f) { console.warn(f); } };
    this.dateien.onmessage = e => this.stueck(e.data);
    pc.onicecandidate = e => {
      if (!e.candidate) return;
      this.eigene.push(e.candidate.toJSON());
      if (!this.iceUhr) this.iceUhr = setTimeout(() => { this.iceUhr = null; if (pc === this.pc) this.senden('ice', { s: sitzung, k: this.eigene.splice(0) }); }, 60);
    };
    pc.onconnectionstatechange = () => {
      if (pc !== this.pc) return;
      clearTimeout(this.wackelUhr);
      if (pc.connectionState === 'connected') { this.jeVerbunden = true; this.seit = Date.now(); this.grenzen(); }
      if (pc.connectionState === 'disconnected') this.wackelUhr = setTimeout(() => this.retten(), 3000);
      if (pc.connectionState === 'failed') this.retten();
      this.beiAenderung('zustand');
    };
    return pc;
  }
  spurenMerken(tv) {
    this.tv = tv;
    this.ton = new MediaStream([tv[0].receiver.track]); this.kamera = new MediaStream([tv[1].receiver.track]);
    this.schirm = new MediaStream([tv[2].receiver.track]); this.schirmTon = new MediaStream([tv[3].receiver.track]);
    const setzen = (t, l) => { try { t.setCodecPreferences?.(reihenfolge(l)); } catch {} };
    setzen(tv[1], ['VP9', 'H264', 'AV1', 'VP8']); setzen(tv[2], ['VP9', 'AV1', 'H264', 'VP8']);
    this.beiAenderung('spuren');
  }

  /* ---------- Aushandeln: immer dieselbe Seite macht das Angebot, dadurch kommen sich beide nie in die Quere ---------- */
  async neu() {
    if (this.zu) return;
    const pc = this.aufbauen(wuerfel());
    const ruf = new MediaStream(), schirm = new MediaStream();
    this.spurenMerken([['audio', ruf], ['video', ruf], ['video', schirm], ['audio', schirm]].map(([art, s]) => pc.addTransceiver(art, { direction: 'sendrecv', streams: [s] })));
    await this.spurenSetzen();
    await this.anbieten();
  }
  async anbieten(opt) {
    const pc = this.pc; if (!pc || pc.signalingState === 'closed') return;
    const a = await pc.createOffer(opt);
    await this.lokal(pc, a);
    this.angebotZeit = Date.now();
    this.senden('angebot', { s: this.sitzung, sdp: pc.localDescription.sdp });
  }
  async lokal(pc, d) {
    try { await pc.setLocalDescription({ type: d.type, sdp: aufbessern(d.sdp, false) }); }
    catch { await pc.setLocalDescription(d); }
  }
  async fern(pc, type, sdp) {
    try { await pc.setRemoteDescription({ type, sdp: aufbessern(sdp, true) }); }
    catch { await pc.setRemoteDescription({ type, sdp }); }
    for (const k of this.kandidaten.splice(0)) await pc.addIceCandidate(k).catch(() => {});
  }
  async angebot({ s, sdp }) {
    if (this.leitet || this.zu) return;
    const frisch = !this.pc || this.sitzung !== s;
    const frueher = this.frueh?.s === s ? this.frueh.k : []; this.frueh = null;
    const pc = frisch ? this.aufbauen(s) : this.pc;
    if (frisch) this.kandidaten.push(...frueher);
    await this.fern(pc, 'offer', sdp);
    if (frisch) {
      const tv = pc.getTransceivers(), ruf = new MediaStream(), schirm = new MediaStream();
      tv.forEach((t, i) => { t.direction = 'sendrecv'; try { t.sender.setStreams?.(i < 2 ? ruf : schirm); } catch {} });
      this.spurenMerken(tv); await this.spurenSetzen();
    }
    await this.lokal(pc, await pc.createAnswer());
    this.senden('antwort', { s, sdp: pc.localDescription.sdp });
    this.grenzen();
  }
  async antwort({ s, sdp }) {
    if (!this.leitet || s !== this.sitzung || this.pc?.signalingState !== 'have-local-offer') return;
    await this.fern(this.pc, 'answer', sdp); this.geantwortet = true; this.grenzen();
  }
  async ice({ s, k }) {
    if (!this.pc || s !== this.sitzung) { if (!this.leitet) { if (this.frueh?.s !== s) this.frueh = { s, k: [] }; this.frueh.k.push(...k); } return; }
    for (const c of k) { if (this.pc.remoteDescription) await this.pc.addIceCandidate(c).catch(() => {}); else this.kandidaten.push(c); }
  }

  /* ---------- Selbstheilung ---------- */
  retten() {
    if (this.zu || this.steht) return;
    if (!this.leitet) { this.senden('neustart', { s: this.sitzung }); return; }
    if (this.rettung && Date.now() - this.rettung < 9000) return;
    const zweiter = this.rettung && Date.now() - this.rettung < 30000; this.rettung = Date.now();
    if (zweiter || !this.jeVerbunden) this.neu(); else this.anbieten({ iceRestart: true }).catch(() => this.neu());
  }
  /* alle paar Sekunden: hängt etwas? */
  pruefen() {
    if (this.zu || this.steht) return;
    const t = Date.now();
    if (this.leitet) {
      if (this.pc?.signalingState === 'have-local-offer' && t - this.angebotZeit > 4000) { this.angebotZeit = t; this.senden('angebot', { s: this.sitzung, sdp: this.pc.localDescription.sdp }); }
      else if (t - this.seit > 15000) { this.seit = t; this.neu(); }
    } else if (this.jeVerbunden || t - this.seit > 8000) this.senden('neustart', { s: this.sitzung });
  }

  /* ---------- Was gesendet wird ---------- */
  async spurenSetzen() {
    if (!this.tv) return;
    const q = this.quellen();
    await Promise.all([q.mikro, q.kamera, q.schirm, q.schirmTon].map((t, i) => this.tv[i].sender.track === (t || null) ? null : this.tv[i].sender.replaceTrack(t || null).catch(e => console.warn('Spur', i, e))));
    await this.grenzen();
  }
  async grenzen() {
    if (!this.tv) return;
    const w = this.wunsch(), n = Math.max(1, w.leute);
    const je = (mbit, min) => Math.round(Math.max(min, mbit / n) * 1e6);
    const kam = { 720: 5, 1080: 10, 2160: 28 }[w.kamera] || 10;
    const listen = {
      kamera: ['VP9', 'H264', 'VP8'],
      schirm: w.modus === 'scharf' && starkerRechner ? ['AV1', 'VP9', 'H264'] : ['VP9', 'H264', 'VP8'],
    };
    const setzen = async (i, art, g, halten) => {
      const s = this.tv?.[i]?.sender; if (!s) return;
      const p = s.getParameters(); if (!p.encodings?.length) return;
      Object.assign(p.encodings[0], { active: true, ...g });
      if (halten) p.degradationPreference = halten;
      if (art && p.codecs?.length) {
        const rest = listen[art].slice(this.stufe[art]);
        const c = rest.map(n => p.codecs.find(c => c.mimeType.toUpperCase() === 'VIDEO/' + n && !/profile-id=[123]|profile=1/.test(c.sdpFmtpLine || ''))).find(Boolean);
        if (c) p.encodings[0].codec = { mimeType: c.mimeType, clockRate: c.clockRate, ...(c.sdpFmtpLine ? { sdpFmtpLine: c.sdpFmtpLine } : {}) };
      }
      try { await s.setParameters(p); }
      catch { try { const q = s.getParameters(); if (q.encodings?.length) { Object.assign(q.encodings[0], g); delete q.encodings[0].codec; await s.setParameters(q); } } catch (e) { console.warn('Grenzen', i, e.message); } }
    };
    await setzen(0, null, { maxBitrate: w.original ? 320000 : 128000, priority: 'high', networkPriority: 'high' });
    await setzen(1, 'kamera', { maxBitrate: je(kam, 2) }, 'balanced');
    await setzen(2, 'schirm', { maxBitrate: je(w.modus === 'scharf' ? 30 : 45, 4), maxFramerate: w.modus === 'scharf' ? 30 : 60, priority: 'medium' }, w.modus === 'scharf' ? 'maintain-resolution' : 'balanced');
    await setzen(3, null, { maxBitrate: 320000, priority: 'high' });
  }

  /* ---------- Messwerte, dazu Ausweichen auf ein leichteres Format, wenn der Rechner nicht hinterherkommt ---------- */
  async messen() {
    if (!this.steht) return;
    const st = await this.pc.getStats(), neu = {}, w = {};
    const spur = mid => ['ton', 'kamera', 'schirm', 'schirmTon'][this.tv.findIndex(t => t.mid === mid)];
    let paar;
    st.forEach(r => {
      if (r.type === 'transport' && r.selectedCandidatePairId) paar = st.get(r.selectedCandidatePairId);
      if (r.type !== 'inbound-rtp' && r.type !== 'outbound-rtp') return;
      const n = spur(r.mid); if (!n) return;
      const rein = r.type === 'inbound-rtp', k = (rein ? 'rein_' : 'raus_') + n, bytes = rein ? r.bytesReceived : r.bytesSent, a = this.alt[k];
      neu[k] = { bytes, t: r.timestamp };
      w[k] = { b: r.frameWidth, h: r.frameHeight, fps: Math.round(r.framesPerSecond || 0), mbit: a ? Math.max(0, (bytes - a.bytes) * 8 / (r.timestamp - a.t) / 1000) : 0,
        codec: (st.get(r.codecId)?.mimeType || '').split('/')[1], grund: r.qualityLimitationReason, verlust: r.packetsLost };
    });
    if (!paar) st.forEach(r => { if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') paar = r; });
    if (paar) { w.umweg = [st.get(paar.localCandidateId), st.get(paar.remoteCandidateId)].some(c => c?.candidateType === 'relay'); w.ms = Math.round((paar.currentRoundTripTime || 0) * 1000); }
    this.alt = neu; this.werte = w;
    for (const art of ['kamera', 'schirm']) {
      this.cpuZaehler[art] = w['raus_' + art]?.grund === 'cpu' ? this.cpuZaehler[art] + 1 : 0;
      if (this.cpuZaehler[art] >= 8 && this.stufe[art] < 2) { this.stufe[art]++; this.cpuZaehler[art] = 0; this.grenzen(); }
    }
  }
  lautstaerke() { try { return Math.max(0, ...this.tv[0].receiver.getSynchronizationSources().map(s => s.audioLevel || 0)); } catch { return 0; } }

  /* ---------- Chat, Zustand, Dateien ---------- */
  sagen(o) { if (this.steuer?.readyState === 'open') { this.steuer.send(JSON.stringify(o)); return true; } return false; }
  datei(file, id, fortschritt) {
    const lauf = async () => {
      const k = this.dateien; if (k?.readyState !== 'open') throw new Error('keine Verbindung');
      const groesse = Math.min(STUECK, (this.pc.sctp?.maxMessageSize || STUECK) - 0);
      k.send(JSON.stringify({ id, name: file.name, size: file.size, mime: file.type }));
      for (let p = 0; p < file.size;) {
        const block = await file.slice(p, p + (4 << 20)).arrayBuffer();
        for (let i = 0; i < block.byteLength; i += groesse) {
          while (k.bufferedAmount > 8 << 20) await Promise.race([new Promise(r => k.addEventListener('bufferedamountlow', r, { once: true })), schlaf(1000)]);
          if (k.readyState !== 'open') throw new Error('Verbindung getrennt');
          k.send(block.slice(i, i + groesse));
          fortschritt((p + Math.min(i + groesse, block.byteLength)) / file.size);
        }
        p += block.byteLength;
      }
      if (!file.size) fortschritt(1);
    };
    return (this.postausgang = this.postausgang.catch(() => {}).then(lauf));
  }
  stueck(d) {
    if (typeof d === 'string') {
      const m = JSON.parse(d);
      this.laeuft = { id: String(m.id), name: String(m.name).slice(0, 200), size: Number(m.size) || 0, mime: String(m.mime || ''), teile: [], frisch: [], frischB: 0, da: 0 };
      this.beiDatei({ art: 'start', ...this.laeuft });
    } else if (this.laeuft) {
      const l = this.laeuft; l.frisch.push(d); l.frischB += d.byteLength; l.da += d.byteLength;
      // große Dateien stückweise aus dem Arbeitsspeicher nehmen
      if (l.frischB > 32 << 20) { l.teile.push(new Blob(l.frisch)); l.frisch = []; l.frischB = 0; }
      const jetzt = performance.now(); if (jetzt - (l.zuletzt || 0) > 120) { l.zuletzt = jetzt; this.beiDatei({ art: 'weiter', id: l.id, anteil: l.da / l.size }); }
    }
    const l = this.laeuft;
    if (l && l.da >= l.size) { this.laeuft = null; this.beiDatei({ art: 'fertig', id: l.id, name: l.name, mime: l.mime, size: l.size, blob: new Blob([...l.teile, ...l.frisch], { type: l.mime }) }); }
  }

  abbauen() {
    clearTimeout(this.wackelUhr); clearTimeout(this.iceUhr); this.iceUhr = null; this.alt = {}; this.werte = {};
    if (this.laeuft) { this.beiDatei({ art: 'abbruch', id: this.laeuft.id }); this.laeuft = null; }
    const pc = this.pc; this.pc = null; this.tv = null;
    if (pc) { pc.onicecandidate = pc.onconnectionstatechange = null; pc.close(); }
  }
  schliessen() { this.zu = true; this.abbauen(); }
}
