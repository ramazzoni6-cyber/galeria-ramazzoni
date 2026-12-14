import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

// Sessões do BFF: tokens do Supabase ficam SOMENTE aqui (memória do servidor); o navegador recebe
// apenas um identificador opaco em cookie HttpOnly. O mapa é indexado pelo hash do identificador,
// então um despejo de memória/log das chaves não revela cookies utilizáveis.
//
// Com `key` (ADMIN_SESSION_SECRET), o cookie leva também uma cópia CIFRADA (AES-256-GCM) do necessário
// para reabrir a sessão depois de um reinício (publicação ou repouso do servidor). O navegador não lê nem
// altera o conteúdo; os prazos de inatividade e de duração máxima continuam valendo.
// ponytail: a lista de revogados é de memória; depois de um reinício quem barra um cookie antigo é o
// Supabase (sair e trocar a senha revogam o refresh token). Várias instâncias pediriam tabela própria.

export function randomToken(bytes = 32) {
  return randomBytes(bytes).toString('base64url');
}

function keyOf(id) {
  return createHash('sha256').update(id).digest('hex');
}

export class SessionStore {
  constructor({ idleMs, maxMs, now = Date.now, key = null }) {
    this.key = key;
    this.revoked = new Map(); // hash do id -> instante
    this.revokedUsers = new Map(); // userId -> instante
    this.idleMs = idleMs;
    this.maxMs = maxMs;
    this.now = now;
    this.map = new Map();
  }

  create(data) {
    const id = randomToken(32);
    const t = this.now();
    this.map.set(keyOf(id), { ...data, createdAt: t, lastSeen: t });
    return id;
  }

  // Valor do cookie: o identificador e, se houver chave, a sessão cifrada.
  cookieValue(id) {
    const s = this.map.get(keyOf(id));
    if (!this.key || !s) return id;
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const data = JSON.stringify([s.userId, s.refreshToken, s.csrf, s.aal, s.verifiedFactorId, s.createdAt, s.lastSeen]);
    const body = Buffer.concat([cipher.update(data, 'utf8'), cipher.final()]);
    return `${id}.${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url')}`;
  }

  // Reabre, depois de um reinício, a sessão descrita no cookie. O access token é renovado em seguida.
  restore(id, sealed) {
    if (!this.key || !sealed || sealed.length > 2000 || this.revoked.has(keyOf(id))) return null;
    let data;
    try {
      const raw = Buffer.from(sealed, 'base64url');
      const decipher = createDecipheriv('aes-256-gcm', this.key, raw.subarray(0, 12), { authTagLength: 16 });
      decipher.setAuthTag(raw.subarray(12, 28));
      data = JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8'));
    } catch {
      return null;
    }
    const [userId, refreshToken, csrf, aal, verifiedFactorId, createdAt, lastSeen] = data;
    if (createdAt <= (this.revokedUsers.get(userId) ?? -1)) return null;
    const s = { userId, refreshToken, csrf, aal, verifiedFactorId, enrollFactorId: null, accessToken: null, expiresAt: 0, createdAt, lastSeen };
    this.map.set(keyOf(id), s);
    return s;
  }

  get(value) {
    if (typeof value !== 'string') return null;
    const [id, sealed] = value.split('.');
    if (id.length < 20 || id.length > 100) return null;
    const k = keyOf(id);
    const s = this.map.get(k) ?? this.restore(id, sealed);
    if (!s) return null;
    const t = this.now();
    if (t - s.lastSeen > this.idleMs || t - s.createdAt > this.maxMs) {
      this.map.delete(k);
      return null;
    }
    s.lastSeen = t;
    return s;
  }

  // Troca o identificador mantendo os dados (rotação após login/MFA contra fixação de sessão).
  rotate(id) {
    const k = keyOf(id);
    const s = this.map.get(k);
    if (!s) return null;
    this.map.delete(k);
    this.revoked.set(k, this.now());
    const newId = randomToken(32);
    this.map.set(keyOf(newId), s);
    return newId;
  }

  destroy(id) {
    if (typeof id !== 'string') return;
    this.map.delete(keyOf(id));
    this.revoked.set(keyOf(id), this.now());
  }

  destroyByUser(userId) {
    this.revokedUsers.set(userId, this.now());
    for (const [k, s] of this.map) if (s.userId === userId) this.map.delete(k);
  }

  sweep() {
    const t = this.now();
    for (const list of [this.revoked, this.revokedUsers]) for (const [k, at] of list) if (t - at > this.maxMs) list.delete(k);
    for (const [k, s] of this.map) {
      if (t - s.lastSeen > this.idleMs || t - s.createdAt > this.maxMs) this.map.delete(k);
    }
  }

  get size() {
    return this.map.size;
  }
}
