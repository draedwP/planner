// Web Push with the platform's own cryptography: VAPID (RFC 8292) and aes128gcm (RFC 8291).
export type Subscription = { endpoint: string; keys: { auth: string; p256dh: string } };
export type PushKeys = { publicKey: string; privateKey: string };

const text = (value: string) => new TextEncoder().encode(value);
const encode = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const decode = (value: string) => Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), c => c.charCodeAt(0));
function join(...parts: Uint8Array[]) {
  const all = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  parts.reduce((offset, part) => (all.set(part, offset), offset + part.length), 0);
  return all;
}
const jwk = ({ publicKey, privateKey }: PushKeys) => {
  const point = decode(publicKey);
  return { kty: "EC", crv: "P-256", x: encode(point.slice(1, 33)), y: encode(point.slice(33)), d: privateKey };
};

export async function createKeys(): Promise<PushKeys> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as CryptoKeyPair;
  const { x, y, d } = await crypto.subtle.exportKey("jwk", pair.privateKey) as JsonWebKey;
  return { publicKey: encode(join(Uint8Array.of(4), decode(x!), decode(y!))), privateKey: d! };
}

async function derive(salt: Uint8Array<ArrayBuffer>, secret: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, length: number) {
  const key = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
}

// The salt and sender keys must be new for every message. Only the test passes its own.
export async function encrypt({ keys }: Subscription, message: string, sender?: PushKeys, salt = crypto.getRandomValues(new Uint8Array(16))) {
  const own = sender ?? await createKeys();
  const receiver = decode(keys.p256dh), from = decode(own.publicKey), curve = { name: "ECDH", namedCurve: "P-256" };
  const shared = new Uint8Array(await crypto.subtle.deriveBits(
    { name: "ECDH", public: await crypto.subtle.importKey("raw", receiver, curve, false, []) },
    await crypto.subtle.importKey("jwk", jwk(own), curve, false, ["deriveBits"]), 256));
  const secret = await derive(decode(keys.auth), shared, join(text("WebPush: info\0"), receiver, from), 32);
  const key = await crypto.subtle.importKey("raw", await derive(salt, secret, text("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["encrypt"]);
  const iv = await derive(salt, secret, text("Content-Encoding: nonce\0"), 12);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, join(text(message), Uint8Array.of(2))));
  return join(salt, Uint8Array.of(0, 0, 16, 0, from.length), from, body);
}

async function authorization(endpoint: string, contact: string, keys: PushKeys) {
  const part = (value: object) => encode(text(JSON.stringify(value)));
  const unsigned = part({ typ: "JWT", alg: "ES256" }) + "." +
    part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: contact });
  const key = await crypto.subtle.importKey("jwk", jwk(keys), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, text(unsigned));
  return "vapid t=" + unsigned + "." + encode(new Uint8Array(signature)) + ", k=" + keys.publicKey;
}

export async function sendPush(device: Subscription, message: string, ttl: number, contact: string, keys: PushKeys) {
  const response = await fetch(device.endpoint, {
    method: "POST", body: await encrypt(device, message), redirect: "manual", signal: AbortSignal.timeout(8000),
    headers: { Authorization: await authorization(device.endpoint, contact, keys), TTL: String(ttl),
      "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream" },
  });
  await response.body?.cancel();
  if (!response.ok) throw Object.assign(Error("Push was not accepted"), { statusCode: response.status });
}
