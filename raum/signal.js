/* Vermittlung: bringt die Rechner zusammen. Bild, Ton, Chat und Dateien laufen NICHT hierüber.
   Jede Nachricht ist mit einem Schlüssel aus dem Raum-Link verschlüsselt (AES-GCM). Der Teil hinter # im Link
   verlässt den Browser nie, also kann auch der Vermittler nichts mitlesen oder sich dazwischensetzen.
   Der Schlüssel unten ist der öffentliche Supabase-Schlüssel (steht auch in der Medialyte-App). */
const SUPABASE = 'wss://bddogrluopqgeqvqzqmy.supabase.co/realtime/v1/websocket?vsn=1.0.0&apikey=sb_publishable_sXgU2x9PjXlnhsXRH_scoA_NZrthtFe';
/* Reserve, falls Supabase nicht erreichbar ist: öffentliche Nachrichtendienste, sehen nur verschlüsselte Daten */
const RESERVE = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];

const te = new TextEncoder(), td = new TextDecoder();
const zufall = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => (b % 36).toString(36)).join('');
const zuB64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode(...u8.subarray(i, i + 8192)); return btoa(s); };
const vonB64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

export class Vermittlung {
  constructor(geheimnis, ich, beiNachricht, beiStatus) {
    Object.assign(this, { geheimnis, ich, beiNachricht, beiStatus, wege: [], gesehen: new Set(), warten: [], zu: false, reserve: false });
  }
  async start() {
    const h = async t => new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(t + this.geheimnis)));
    this.thema = Array.from((await h('medialyte-raum/thema/')).subarray(0, 16), b => b.toString(16).padStart(2, '0')).join('');
    this.schluessel = await crypto.subtle.importKey('raw', await h('medialyte-raum/schluessel/'), 'AES-GCM', false, ['encrypt', 'decrypt']);
    if (this.zu) return;
    this.weg(supabaseWeg);
    this.reserveUhr = setInterval(() => { if (!this.bereit) this.reserveAn(); }, 5000);
  }
  get bereit() { return this.wege.some(w => w.ok); }
  weg(bauen, url) {
    const w = bauen(this.thema, txt => this.empfangen(txt), () => {
      this.warten.splice(0).forEach(t => w.pub(t));
      this.beiStatus(true);
    }, () => this.beiStatus(this.bereit), url);
    this.wege.push(w);
  }
  reserveAn() { if (this.reserve || this.zu) return; this.reserve = true; RESERVE.forEach(u => this.weg(mqttWeg, u)); }
  async senden(an, art, daten) {
    const klar = te.encode(JSON.stringify({ i: zufall(12), von: this.ich, an, art, daten, zeit: Date.now() }));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const geheim = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.schluessel, klar));
    const alles = new Uint8Array(12 + geheim.length); alles.set(iv); alles.set(geheim, 12);
    const txt = zuB64(alles);
    if (this.zu && art !== 'tschuess') return;
    if (this.bereit) this.wege.forEach(w => w.ok && w.pub(txt));
    else { this.warten.push(txt); if (this.warten.length > 60) this.warten.shift(); }
  }
  async empfangen(txt) {
    let m;
    try {
      const b = vonB64(txt);
      m = JSON.parse(td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.subarray(0, 12) }, this.schluessel, b.subarray(12))));
    } catch { return; } // fremde oder beschädigte Nachricht
    if (this.zu || m.von === this.ich || (m.an && m.an !== this.ich) || this.gesehen.has(m.i)) return;
    this.gesehen.add(m.i); if (this.gesehen.size > 4000) this.gesehen = new Set([...this.gesehen].slice(-2000));
    // Reihenfolge wahren: Entschlüsseln ist asynchron, die Verarbeitung läuft nacheinander
    this.kette = (this.kette || Promise.resolve()).then(() => this.beiNachricht(m)).catch(e => console.warn('Vermittlung', e));
  }
  schliessen() { this.zu = true; clearInterval(this.reserveUhr); setTimeout(() => this.wege.forEach(w => w.schliessen()), 400); }
}

/* Supabase Realtime (Broadcast), ohne Bibliothek */
function supabaseWeg(thema, beiText, beiAuf, beiAb) {
  const W = { ok: false }, t = 'realtime:raum-' + thema;
  let ws, puls, nr = 1, versuch = 0, zu = false, antwort = 0;
  const raus = (topic, event, payload) => { const ref = String(nr++); ws.send(JSON.stringify({ topic, event, payload, ref, join_ref: topic === t ? '1' : null })); return ref; };
  const auf = () => {
    if (zu) return;
    ws = new WebSocket(SUPABASE); nr = 1; antwort = Date.now();
    const meins = ws;
    ws.onopen = () => {
      raus(t, 'phx_join', { config: { broadcast: { ack: false, self: false }, presence: { key: '' }, postgres_changes: [], private: false } });
      puls = setInterval(() => { if (Date.now() - antwort > 45000) return meins.close(); try { raus('phoenix', 'heartbeat', {}); } catch {} }, 15000);
    };
    ws.onmessage = e => {
      antwort = Date.now();
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.topic === t && m.event === 'phx_reply' && m.ref === '1') {
        if (m.payload?.status === 'ok') { W.ok = true; versuch = 0; beiAuf(); } else meins.close();
      } else if (m.topic === t && m.event === 'broadcast') { const x = m.payload?.payload?.x; if (typeof x === 'string') beiText(x); }
      else if (m.topic === t && (m.event === 'phx_error' || m.event === 'phx_close')) meins.close();
    };
    ws.onclose = () => { clearInterval(puls); const war = W.ok; W.ok = false; if (war) beiAb(); if (!zu) setTimeout(auf, Math.min(8000, 500 * 2 ** versuch++)); };
  };
  auf();
  W.pub = x => { try { raus(t, 'broadcast', { type: 'broadcast', event: 'm', payload: { x } }); } catch {} };
  W.schliessen = () => { zu = true; try { ws.close(); } catch {} };
  return W;
}

/* MQTT 3.1.1 über WebSocket, nur das Nötigste */
function mqttWeg(thema, beiText, beiAuf, beiAb, url) {
  const W = { ok: false }, topic = 'medialyte-raum/v1/' + thema;
  let ws, puls, versuch = 0, zu = false;
  const laenge = n => { const o = []; do { let b = n % 128; n = Math.floor(n / 128); if (n) b |= 128; o.push(b); } while (n); return o; };
  const str = s => { const b = te.encode(s); return [b.length >> 8, b.length & 255, ...b]; };
  const paket = (kopf, a, b = new Uint8Array(0)) => { const l = laenge(a.length + b.length), p = new Uint8Array(1 + l.length + a.length + b.length); p[0] = kopf; p.set(l, 1); p.set(a, 1 + l.length); p.set(b, 1 + l.length + a.length); return p; };
  const auf = () => {
    if (zu) return;
    let puffer = new Uint8Array(0);
    ws = new WebSocket(url, 'mqtt'); ws.binaryType = 'arraybuffer';
    ws.onopen = () => ws.send(paket(0x10, [...str('MQTT'), 4, 2, 0, 40, ...str('mr' + zufall(14))]));
    ws.onmessage = e => {
      const neu = new Uint8Array(e.data), p = new Uint8Array(puffer.length + neu.length); p.set(puffer); p.set(neu, puffer.length); puffer = p;
      for (;;) {
        let i = 1, l = 0, f = 1, c;
        do { if (i >= puffer.length) return; c = puffer[i++]; l += (c & 127) * f; f *= 128; } while (c & 128);
        if (puffer.length < i + l) return;
        const art = puffer[0] >> 4, k = puffer.subarray(i, i + l);
        if (art === 2) { if (k[1]) return ws.close(); ws.send(paket(0x82, [0, 1, ...str(topic), 0])); }
        else if (art === 9) { W.ok = true; versuch = 0; puls = setInterval(() => { try { ws.send(new Uint8Array([0xc0, 0])); } catch {} }, 25000); beiAuf(); }
        else if (art === 3) beiText(td.decode(k.subarray(2 + ((k[0] << 8) | k[1]))));
        puffer = puffer.slice(i + l);
      }
    };
    ws.onclose = () => { clearInterval(puls); const war = W.ok; W.ok = false; if (war) beiAb(); if (!zu) setTimeout(auf, Math.min(20000, 1000 * 2 ** versuch++)); };
  };
  auf();
  W.pub = x => { try { ws.send(paket(0x30, str(topic), te.encode(x))); } catch {} };
  W.schliessen = () => { zu = true; try { ws.close(); } catch {} };
  return W;
}
