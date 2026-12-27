// Camino de respaldo: si el wifi no deja que los celulares se conecten directo,
// los mensajes pasan por servicios públicos de MQTT sobre WebSocket.
// Van cifrados con una clave que sale del código de la sala.
const BROKERS = ['wss://broker.emqx.io:8084/mqtt', 'wss://mqtt.eclipseprojects.io:443/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
const enc = new TextEncoder(), dec = new TextDecoder();
const KEEP_S = 30;

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const rand = () => hex(crypto.getRandomValues(new Uint8Array(8)));
const sha = (s) => crypto.subtle.digest('SHA-256', enc.encode(s));

async function secrets(code) {
  const key = await crypto.subtle.importKey('raw', await sha(`gomas-bloques|clave|${code}`), 'AES-GCM', false, ['encrypt', 'decrypt']);
  return { key, topic: `gb/${hex(await sha(`gomas-bloques|tema|${code}`)).slice(0, 24)}` };
}

export function brokers() {
  const q = new URLSearchParams(location.search).get('mqtt');
  if (['localhost', '127.0.0.1'].includes(location.hostname)) return q ? q.split(',').map((p) => `ws://localhost:${p}`) : [];
  return BROKERS;
}

// Cliente MQTT 3.1.1 mínimo: conectar, suscribirse, publicar sin acuse y latido
export class Mqtt {
  constructor(url, topic, { onUp = () => {}, onMessage }) {
    Object.assign(this, { url, topic, onUp, onMessage });
    this.up = false;
    this.wait = 1500;
    this.open();
  }

  open() {
    if (this.closed) return;
    let ws;
    try { ws = new WebSocket(this.url, 'mqtt'); } catch { return; }
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    let buf = new Uint8Array(0);
    ws.onopen = () => ws.send(packet(0x10, [...str('MQTT'), 4, 2, 0, KEEP_S * 2, ...str(`gb${rand()}`)]));
    ws.onmessage = (e) => {
      if (this.ws !== ws) return;
      this.heard = Date.now();
      const add = new Uint8Array(e.data), all = new Uint8Array(buf.length + add.length);
      all.set(buf);
      all.set(add, buf.length);
      buf = all;
      for (;;) {
        let len = 0, i = 1, more = true;
        for (let shift = 0; more; shift += 7) {
          if (i >= buf.length || shift > 21) return;
          len += (buf[i] & 127) << shift;
          more = buf[i++] > 127;
        }
        if (buf.length < i + len) return;
        this.take(buf[0] >> 4, buf.subarray(i, i + len));
        buf = buf.slice(i + len);
      }
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.drop();
      clearTimeout(this.again);
      this.again = setTimeout(() => this.open(), this.wait);
      this.wait = Math.min(20000, this.wait * 2);
    };
  }

  take(type, body) {
    if (type === 2 && body[1] === 0) this.ws.send(packet(0x82, [0, 1, ...str(this.topic), 0]));
    else if (type === 9) {
      this.up = true;
      this.wait = 1500;
      clearInterval(this.beat);
      this.beat = setInterval(() => {
        if (Date.now() - this.heard > KEEP_S * 2000) return this.restart();
        if (this.ws.readyState === 1) this.ws.send(new Uint8Array([0xc0, 0]));
      }, KEEP_S * 1000);
      this.onUp();
    } else if (type === 3) {
      const n = (body[0] << 8) | body[1];
      this.onMessage(body.slice(2 + n));
    }
  }

  publish(topic, bytes) {
    if (this.up && this.ws.readyState === 1) this.ws.send(packet(0x30, [...str(topic), ...bytes]));
  }

  drop() { this.up = false; clearInterval(this.beat); }

  restart() {
    const ws = this.ws;
    this.ws = null;
    this.drop();
    clearTimeout(this.again);
    ws?.close();
    this.open();
  }

  close() {
    this.closed = true;
    this.drop();
    clearTimeout(this.again);
    this.ws?.close();
  }
}

const str = (s) => { const b = enc.encode(s); return [b.length >> 8, b.length & 255, ...b]; };
function packet(head, body) {
  const len = [];
  let n = body.length;
  do { len.push((n & 127) | (n > 127 ? 128 : 0)); n >>= 7; } while (n);
  return new Uint8Array([head, ...len, ...body]);
}

// Conexión con la misma forma que las de PeerJS: open, send, close, on
class Link {
  constructor(send, bye) {
    this.out = send;
    this.bye = bye;
    this.open = false;
    this.relayed = true;
    this.seq = 0;
    this.next = 0;
    this.handlers = {};
  }
  on(t, f) { this.handlers[t] = f; }
  fire(t, x) { this.handlers[t]?.(x); }
  // Los tableros se juntan y salen unas tres veces por segundo, para no saturar
  send(m) {
    if (!this.open) return;
    if (m.t === 'state' || m.t === 'snake') {
      this.states ||= new Map();
      this.states.set(m.t === 'snake' ? m.t : m.id, m);
      this.timer ||= setTimeout(() => this.flush(), m.t === 'snake' ? 150 : 350);
    } else this.flush(m);
  }
  flush(last) {
    clearTimeout(this.timer);
    this.timer = 0;
    const list = [...(this.states?.values() || [])];
    this.states = null;
    if (last) list.push(last);
    if (list.length && this.open) this.out({ s: this.seq++, m: list });
  }
  take(d) {
    if (!(d.s >= this.next)) return;    // repetido o fuera de orden
    this.next = d.s + 1;
    for (const m of Array.isArray(d.m) ? d.m : []) this.fire('data', m);
  }
  close(quiet) {
    if (this.dead) return;
    this.dead = true;
    clearTimeout(this.timer);
    if (!quiet && this.open) this.bye();
    this.open = false;
    this.fire('close');
  }
}

class Wire {
  constructor() { this.links = []; this.chain = Promise.resolve(); }
  async start(code, suffix, onMessage, onUp) {
    if (!crypto.subtle || !brokers().length) return;
    const s = await secrets(code);
    if (this.closed) return;
    this.key = s.key;
    this.topic = s.topic;
    this.links = brokers().map((url) => {
      const c = new Mqtt(url, `${s.topic}/${suffix}`, {
        onUp: () => onUp?.(c),
        onMessage: async (b) => {
          try {
            const clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12) }, this.key, b.slice(12));
            if (!this.closed) onMessage(JSON.parse(dec.decode(clear)), c);
          } catch { /* ajeno o dañado */ }
        },
      });
      return c;
    });
  }
  // En cadena, para que salgan en el orden en que se mandaron
  send(client, to, data) {
    this.chain = this.chain.then(async () => {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.key, enc.encode(JSON.stringify(data))));
      const all = new Uint8Array(12 + body.length);
      all.set(iv);
      all.set(body, 12);
      client.publish(`${this.topic}/${to}`, all);
    }).catch(() => {});
  }
  wake() { for (const c of this.links) c.restart(); }
  close() { this.closed = true; setTimeout(() => this.links.forEach((c) => c.close()), 200); }
}

export class RelayHost extends Wire {
  constructor(code, onLink) {
    super();
    const peers = new Map();
    this.start(code, 'h', (d, client) => {
      const id = String(d.c || '').slice(0, 20);
      if (!id) return;
      let link = peers.get(id);
      if (d.k === 'hi') {
        if (!link) {
          if (peers.size > 60) return;
          link = new Link((x) => this.send(client, id, x), () => this.send(client, id, { k: 'bye' }));
          link.client = client;
          link.open = true;
          peers.set(id, link);
          onLink(link);
        }
        if (link.client === client) this.send(client, id, { k: 'ok' });
      } else if (!link) this.send(client, id, { k: 'bye' });
      else if (link.client !== client) return;
      else if (d.k === 'bye') { peers.delete(id); link.close(true); }
      else link.take(d);
      if (link?.dead) peers.delete(id);
    });
  }
}

// Intenta por todos los servicios a la vez y se queda con el primero que conteste
export class RelayGuest extends Wire {
  constructor(code, onLink) {
    super();
    const c = rand();
    let link = null;
    this.start(code, c, (d, client) => {
      if (d.k === 'ok') {
        if (link) return;
        clearInterval(this.hi);
        link = new Link((x) => this.send(client, 'h', { c, ...x }), () => this.send(client, 'h', { c, k: 'bye' }));
        link.client = client;
        link.open = true;
        onLink(link);
      } else if (!link || link.client !== client) return;
      else if (d.k === 'bye') link.close(true);
      else link.take(d);
    }, (client) => { if (!link) this.send(client, 'h', { c, k: 'hi' }); });
    this.hi = setInterval(() => { for (const x of this.links) if (x.up) this.send(x, 'h', { c, k: 'hi' }); }, 2000);
  }
  close() { clearInterval(this.hi); super.close(); }
}
