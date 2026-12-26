// Zero-dependency WebAuthn Passkey (Face ID / Touch ID) verifier for Cloudflare Workers.
// Implements standard ES256 (ECDSA P-256 + SHA-256) registration & assertion verification
// using native Web Crypto (crypto.subtle) + minimal deterministic CBOR decoder.

import { randomToken } from './oauth-crypto';
import type { VisaRole } from './visa';

export const CREATE_PASSKEYS = `CREATE TABLE IF NOT EXISTS console_passkeys (
  credential_id TEXT PRIMARY KEY,
  visa_id TEXT NOT NULL,
  role TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  label TEXT NOT NULL,
  public_key_jwk TEXT NOT NULL,
  sign_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
)`;

export const CREATE_PASSKEY_CHALLENGES = `CREATE TABLE IF NOT EXISTS passkey_challenges (
  challenge TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  visa_id TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT '',
  tenant_id TEXT NOT NULL DEFAULT '',
  label TEXT NOT NULL DEFAULT '',
  expires_at INTEGER NOT NULL
)`;

export type PasskeyRow = {
  credential_id: string;
  visa_id: string;
  role: string;
  tenant_id: string;
  label: string;
  public_key_jwk: string;
  sign_count: number;
  created_at: number;
  last_used_at: number | null;
};

export type PasskeySummary = {
  credentialId: string;
  visaId: string;
  role: VisaRole;
  tenantId: string;
  label: string;
  createdAt: number;
  lastUsedAt: number | null;
};

export function base64UrlToBytes(b64u: string): Uint8Array {
  const norm = b64u.replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
  const bin = atob(norm + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

function toArrayBuffer(u8: Uint8Array): ArrayBuffer {
  const ab = new ArrayBuffer(u8.byteLength);
  new Uint8Array(ab).set(u8);
  return ab;
}

/** Minimal CBOR decoder supporting WebAuthn attestationObject & COSE EC2 public keys. */
function decodeCbor(bytes: Uint8Array, offset = 0): { value: unknown; next: number } {
  if (offset >= bytes.length) throw new Error('CBOR truncated');
  const head = bytes[offset++]!;
  const major = head >> 5;
  const info = head & 0x1f;

  const readUint = (): number => {
    if (info < 24) return info;
    if (info === 24) return bytes[offset++]!;
    if (info === 25) {
      const v = (bytes[offset]! << 8) | bytes[offset + 1]!;
      offset += 2;
      return v;
    }
    if (info === 26) {
      const v =
        bytes[offset]! * 0x1000000 +
        ((bytes[offset + 1]! << 16) | (bytes[offset + 2]! << 8) | bytes[offset + 3]!);
      offset += 4;
      return v;
    }
    throw new Error('Unsupported CBOR integer length');
  };

  if (major === 0) return { value: readUint(), next: offset };
  if (major === 1) return { value: -1 - readUint(), next: offset };
  if (major === 2) {
    const len = readUint();
    const slice = bytes.slice(offset, offset + len);
    return { value: slice, next: offset + len };
  }
  if (major === 3) {
    const len = readUint();
    const str = new TextDecoder().decode(bytes.subarray(offset, offset + len));
    return { value: str, next: offset + len };
  }
  if (major === 4) {
    const len = readUint();
    const arr: unknown[] = [];
    for (let i = 0; i < len; i++) {
      const item = decodeCbor(bytes, offset);
      arr.push(item.value);
      offset = item.next;
    }
    return { value: arr, next: offset };
  }
  if (major === 5) {
    const len = readUint();
    const map = new Map<unknown, unknown>();
    for (let i = 0; i < len; i++) {
      const k = decodeCbor(bytes, offset);
      offset = k.next;
      const v = decodeCbor(bytes, offset);
      offset = v.next;
      map.set(k.value, v.value);
    }
    return { value: map, next: offset };
  }
  if (major === 7) {
    if (info === 20) return { value: false, next: offset };
    if (info === 21) return { value: true, next: offset };
    if (info === 22 || info === 23) return { value: null, next: offset };
  }
  throw new Error(`Unsupported CBOR major type ${major}`);
}

/** Converts ASN.1 DER ECDSA signature (used by WebAuthn) into raw IEEE P1363 (r||s) 64-byte format for Web Crypto. */
export function derEcdsaToP1363(der: Uint8Array): Uint8Array {
  if (der.length === 64 && der[0] !== 0x30) return der;
  if (der[0] !== 0x30) throw new Error('Invalid DER signature');
  let pos = 2;
  if (der[1]! & 0x80) pos += der[1]! & 0x7f;
  if (der[pos++] !== 0x02) throw new Error('Invalid DER r integer');
  const rLen = der[pos++]!;
  const rBytes = der.subarray(pos, pos + rLen);
  pos += rLen;
  if (der[pos++] !== 0x02) throw new Error('Invalid DER s integer');
  const sLen = der[pos++]!;
  const sBytes = der.subarray(pos, pos + sLen);

  const out = new Uint8Array(64);
  const copyTrimmed = (src: Uint8Array, dstOffset: number) => {
    let start = 0;
    while (start < src.length && src[start] === 0 && src.length - start > 32) start++;
    const slice = src.subarray(start);
    if (slice.length > 32) throw new Error('ECDSA coordinate exceeds 32 bytes');
    out.set(slice, dstOffset + (32 - slice.length));
  };
  copyTrimmed(rBytes, 0);
  copyTrimmed(sBytes, 32);
  return out;
}

/** Extracts credentialId, signCount, and P-256 JWK from WebAuthn attestationObject while strictly verifying clientDataJSON. */
export function extractPasskeyFromAttestation(params: {
  attestationObjectB64: string;
  clientDataJSONB64: string;
  publicKeySpkiB64?: string;
  expectedChallenge: string;
  expectedOrigin: string;
  expectedRpId: string;
}): Promise<{ credentialId: string; publicKeyJwk: JsonWebKey; signCount: number }> {
  return (async () => {
    if (!params.clientDataJSONB64) throw new Error('缺少 clientDataJSON 校验数据');
    const clientDataBytes = base64UrlToBytes(params.clientDataJSONB64);
    const clientData = JSON.parse(new TextDecoder().decode(clientDataBytes)) as {
      type?: string;
      challenge?: string;
      origin?: string;
    };
    if (clientData.type !== 'webauthn.create') throw new Error('无效的 Passkey 注册类型');
    if (clientData.challenge !== params.expectedChallenge) throw new Error('注册安全挑战码不匹配或已过期');
    if (clientData.origin !== params.expectedOrigin) throw new Error('注册来源域名不匹配');

    const attBytes = base64UrlToBytes(params.attestationObjectB64);
    const decoded = decodeCbor(attBytes).value;
    if (!(decoded instanceof Map)) throw new Error('Invalid attestationObject');
    const authData = decoded.get('authData');
    if (!(authData instanceof Uint8Array) || authData.length < 55) {
      throw new Error('Invalid authData in attestationObject');
    }

    // Verify rpIdHash (first 32 bytes)
    const expectedRpHash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(params.expectedRpId)));
    for (let i = 0; i < 32; i++) {
      if (authData[i] !== expectedRpHash[i]) throw new Error('RP ID hash mismatch');
    }

    const flags = authData[32]!;
    const userPresent = (flags & 0x01) !== 0;
    const attestedDataIncluded = (flags & 0x40) !== 0;
    if (!userPresent || !attestedDataIncluded) throw new Error('Attested credential data missing');

    const signCount =
      authData[33]! * 0x1000000 + ((authData[34]! << 16) | (authData[35]! << 8) | authData[36]!);

    // aaguid: 16 bytes (37..53), credIdLen: 2 bytes (53..55)
    const credIdLen = (authData[53]! << 8) | authData[54]!;
    const credIdStart = 55;
    const credIdEnd = credIdStart + credIdLen;
    if (credIdEnd > authData.length) throw new Error('Credential ID length out of range');
    const credentialId = bytesToBase64Url(authData.subarray(credIdStart, credIdEnd));

    // Decode COSE public key starting at credIdEnd
    const cose = decodeCbor(authData, credIdEnd).value;
    if (cose instanceof Map) {
      const kty = cose.get(1); // 2 = EC2
      const alg = cose.get(3); // -7 = ES256
      const crv = cose.get(-1); // 1 = P-256
      const x = cose.get(-2);
      const y = cose.get(-3);
      if (kty === 2 && alg === -7 && crv === 1 && x instanceof Uint8Array && y instanceof Uint8Array) {
        const publicKeyJwk: JsonWebKey = {
          kty: 'EC',
          crv: 'P-256',
          x: bytesToBase64Url(x),
          y: bytesToBase64Url(y),
          ext: true,
        };
        // Validate key imports cleanly in Web Crypto
        await crypto.subtle.importKey('jwk', publicKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
        return { credentialId, publicKeyJwk, signCount };
      }
    }

    // Fallback: import SPKI from browser's response.getPublicKey() if available
    if (params.publicKeySpkiB64) {
      const spkiBytes = base64UrlToBytes(params.publicKeySpkiB64);
      const key = await crypto.subtle.importKey('spki', toArrayBuffer(spkiBytes), { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify']);
      const publicKeyJwk = (await crypto.subtle.exportKey('jwk', key)) as JsonWebKey;
      return { credentialId, publicKeyJwk, signCount };
    }

    throw new Error('仅支持 ES256 (P-256) Passkey 密钥，请在 iOS/macOS Safari 或现代浏览器重试');
  })();
}

export async function verifyPasskeyAssertion(params: {
  publicKeyJwk: JsonWebKey;
  authenticatorDataB64: string;
  clientDataJSONB64: string;
  signatureB64: string;
  expectedChallenge: string;
  expectedOrigin: string;
  expectedRpId: string;
}): Promise<{ ok: true; signCount: number } | { ok: false; error: string }> {
  try {
    const clientDataBytes = base64UrlToBytes(params.clientDataJSONB64);
    const clientData = JSON.parse(new TextDecoder().decode(clientDataBytes)) as {
      type?: string;
      challenge?: string;
      origin?: string;
    };
    if (clientData.type !== 'webauthn.get') return { ok: false, error: '无效的认证类型' };
    if (clientData.challenge !== params.expectedChallenge) return { ok: false, error: '安全挑战码不匹配或已过期' };
    if (clientData.origin !== params.expectedOrigin) return { ok: false, error: '来源域名不匹配' };

    const authData = base64UrlToBytes(params.authenticatorDataB64);
    if (authData.length < 37) return { ok: false, error: 'authenticatorData 长度非法' };
    const expectedRpHash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(params.expectedRpId)));
    for (let i = 0; i < 32; i++) {
      if (authData[i] !== expectedRpHash[i]) return { ok: false, error: 'RP ID 校验失败' };
    }
    const flags = authData[32]!;
    if ((flags & 0x01) === 0) return { ok: false, error: '未检测到用户存在确认' };

    const clientDataHash = new Uint8Array(await crypto.subtle.digest('SHA-256', toArrayBuffer(clientDataBytes)));
    const signedPayload = concatBytes(authData, clientDataHash);
    const sigRaw = derEcdsaToP1363(base64UrlToBytes(params.signatureB64));

    const pubKey = await crypto.subtle.importKey(
      'jwk',
      params.publicKeyJwk,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    const verified = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      pubKey,
      toArrayBuffer(sigRaw),
      toArrayBuffer(signedPayload),
    );
    if (!verified) return { ok: false, error: 'Face ID / Passkey 签名验证未通过' };

    const signCount =
      authData[33]! * 0x1000000 + ((authData[34]! << 16) | (authData[35]! << 8) | authData[36]!);
    return { ok: true, signCount };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Passkey 验证失败' };
  }
}

/** W3C WebAuthn §7.2 signCount anti-cloning check: both 0 is valid (e.g. iCloud synced passkeys); otherwise must strictly increase. */
export function isValidSignCountIncrement(storedSignCount: number, incomingSignCount: number): boolean {
  if (storedSignCount === 0 && incomingSignCount === 0) return true;
  return incomingSignCount > storedSignCount;
}

export function createPasskeyChallenge(
  sql: SqlStorage,
  params: { kind: 'register' | 'auth'; visaId?: string; role?: string; tenantId?: string; label?: string; now?: number },
): string {
  const now = params.now ?? Date.now();
  sql.exec('DELETE FROM passkey_challenges WHERE expires_at <= ?', now);
  const challenge = randomToken();
  sql.exec(
    'INSERT INTO passkey_challenges (challenge,kind,visa_id,role,tenant_id,label,expires_at) VALUES(?,?,?,?,?,?,?)',
    challenge,
    params.kind,
    params.visaId ?? '',
    params.role ?? '',
    params.tenantId ?? '',
    (params.label ?? '').slice(0, 48),
    now + 5 * 60_000,
  );
  return challenge;
}

export function consumePasskeyChallenge(
  sql: SqlStorage,
  challenge: string,
  expectedKind: 'register' | 'auth',
  now = Date.now(),
): { visaId: string; role: string; tenantId: string; label: string } | null {
  const row = sql
    .exec<{ challenge: string; visa_id: string; role: string; tenant_id: string; label: string }>(
      'SELECT challenge,visa_id,role,tenant_id,label FROM passkey_challenges WHERE challenge=? AND kind=? AND expires_at>?',
      challenge.trim(),
      expectedKind,
      now,
    )
    .toArray()[0];
  if (!row) return null;
  sql.exec('DELETE FROM passkey_challenges WHERE challenge=?', row.challenge);
  return { visaId: row.visa_id, role: row.role, tenantId: row.tenant_id, label: row.label };
}

export function listPasskeys(sql: SqlStorage, filterTenantId?: string): PasskeySummary[] {
  const rows = filterTenantId
    ? sql.exec<PasskeyRow>('SELECT * FROM console_passkeys WHERE tenant_id=? ORDER BY created_at DESC LIMIT 20', filterTenantId).toArray()
    : sql.exec<PasskeyRow>('SELECT * FROM console_passkeys ORDER BY created_at DESC LIMIT 30').toArray();
  return rows.map((r) => ({
    credentialId: r.credential_id,
    visaId: r.visa_id,
    role: (r.role === 'owner_master' ? 'owner_master' : r.role === 'owner_standard' ? 'owner_standard' : 'family') as VisaRole,
    tenantId: r.tenant_id,
    label: r.label,
    createdAt: r.created_at,
    lastUsedAt: r.last_used_at,
  }));
}

export function deletePasskey(sql: SqlStorage, credentialId: string, restrictTenantId?: string): boolean {
  const rows = restrictTenantId
    ? sql
        .exec<{ credential_id: string }>(
          'DELETE FROM console_passkeys WHERE credential_id=? AND tenant_id=? RETURNING credential_id',
          credentialId.trim(),
          restrictTenantId,
        )
        .toArray()
    : sql.exec<{ credential_id: string }>('DELETE FROM console_passkeys WHERE credential_id=? RETURNING credential_id', credentialId.trim()).toArray();
  return rows.length > 0;
}
