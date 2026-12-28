/* Потоковый парсер демок Counter-Strike 2 (.dem, Source 2). Без зависимостей, работает в Web Worker и Node.
   Формат сверен с открытыми проектами LaihoE/demoparser, dotabuff/manta и skadistats/clarity (MIT/BSD). */
(function (root) {
'use strict';

// ───────── бинарные примитивы ─────────
const utf8 = new TextDecoder();
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
const toFloat = bits => { u32[0] = bits; return f32[0]; };

class Bits {
  constructor(d) { this.d = d; this.p = 0; this.end = d.length * 8; }
  read(n) {
    if (n === 0) return 0;
    const d = this.d, b = this.p >>> 3, s = this.p & 7;
    let v = (d[b] | d[b + 1] << 8 | d[b + 2] << 16 | d[b + 3] << 24) >>> s;
    if (s + n > 32) v |= d[b + 4] << (32 - s);
    this.p += n;
    return n === 32 ? v >>> 0 : (v & ((1 << n) - 1)) >>> 0;
  }
  bool() { const p = this.p++; return (this.d[p >>> 3] >>> (p & 7) & 1) === 1; }
  varint() {
    let r = 0, s = 0, b;
    do { b = this.read(8); r |= (b & 127) << s; s += 7; } while (b & 128 && s < 35);
    return r >>> 0;
  }
  svarint() { const x = this.varint(); return (x >>> 1) ^ -(x & 1); }
  varint64() {
    let r = 0, m = 1, b, i = 0;
    do { b = this.read(8); r += (b & 127) * m; m *= 128; } while (b & 128 && ++i < 10);
    return r;
  }
  ubitvar() {
    const v = this.read(6);
    switch (v & 48) {
      case 16: return v & 15 | this.read(4) << 4;
      case 32: return v & 15 | this.read(8) << 4;
      case 48: return (v & 15 | this.read(28) << 4) >>> 0;
    }
    return v;
  }
  ubitfp() {
    if (this.bool()) return this.read(2);
    if (this.bool()) return this.read(4);
    if (this.bool()) return this.read(10);
    if (this.bool()) return this.read(17);
    return this.read(31);
  }
  bytes(n) {
    const b = this.p >>> 3, s = this.p & 7;
    this.p += n * 8;
    if (this.p > this.end) throw new Error('Неожиданный конец данных');
    if (s === 0) return this.d.subarray(b, b + n);
    const o = new Uint8Array(n), d = this.d;
    for (let i = 0; i < n; i++) o[i] = d[b + i] >>> s | d[b + i + 1] << (8 - s);
    return o;
  }
  string() {
    const a = [];
    for (let c; (c = this.read(8)) !== 0;) { a.push(c); if (this.p > this.end) throw new Error('Неожиданный конец данных'); }
    return utf8.decode(new Uint8Array(a));
  }
  coord() {
    const i = this.bool(), f = this.bool();
    if (!i && !f) return 0;
    const neg = this.bool(), a = i ? this.read(14) + 1 : 0, b = f ? this.read(5) : 0, v = a + b / 32;
    return neg ? -v : v;
  }
}

function unsnappy(s) {
  let p = 0, len = 0, sh = 0, b;
  do { b = s[p++]; len |= (b & 127) << sh; sh += 7; } while (b & 128);
  const o = new Uint8Array(len >>> 0);
  let q = 0;
  while (p < s.length) {
    const t = s[p++];
    if ((t & 3) === 0) {
      let n = t >>> 2;
      if (n >= 60) { const k = n - 59; n = 0; for (let i = 0; i < k; i++) n |= s[p++] << 8 * i; }
      n = (n >>> 0) + 1;
      if (n < 16) for (let i = 0; i < n; i++) o[q++] = s[p++];
      else { o.set(s.subarray(p, p + n), q); p += n; q += n; }
      continue;
    }
    let n, off;
    if ((t & 3) === 1) { n = (t >>> 2 & 7) + 4; off = (t >>> 5) << 8 | s[p++]; }
    else if ((t & 3) === 2) { n = (t >>> 2) + 1; off = s[p] | s[p + 1] << 8; p += 2; }
    else { n = (t >>> 2) + 1; off = (s[p] | s[p + 1] << 8 | s[p + 2] << 16 | s[p + 3] << 24) >>> 0; p += 4; }
    if (off === 0 || off > q) throw new Error('Повреждённые сжатые данные');
    for (let i = 0; i < n; i++, q++) o[q] = o[q - off];
  }
  return o;
}

// Protobuf без схемы: cb(номер поля, значение). Поля длины отдаются как Uint8Array.
function proto(d, cb) {
  let p = 0;
  const vi = () => { let r = 0, m = 1, b; do { b = d[p++]; r += (b & 127) * m; m *= 128; } while (b & 128); return r; };
  while (p < d.length) {
    const k = vi(), w = k & 7;
    let v;
    if (w === 0) v = vi();
    else if (w === 2) { const n = vi(); v = d.subarray(p, p + n); p += n; }
    else if (w === 5) { v = (d[p] | d[p + 1] << 8 | d[p + 2] << 16 | d[p + 3] << 24) >>> 0; p += 4; }
    else if (w === 1) { v = d.subarray(p, p + 8); p += 8; }
    else throw new Error('Неизвестный тип protobuf-поля');
    cb(Math.floor(k / 8), v);
  }
}
// int32 в protobuf: отрицательные идут как 64-битные
const i32 = v => v > 0x7fffffff ? (v >= 2 ** 63 ? -1 * (2 ** 64 - v) | 0 : v | 0) : v;

// ───────── пути полей (Huffman) ─────────
const HUFF = ('0:0 39:10 8:11000 2:110010 29:110011 4:11010 30:110110000 38:1101100010 35:1101100011000000 34:1101100011000001 ' +
  '27:110110001100001 25:1101100011000100 24:1101100011000101 33:1101100011000110 28:1101100011000111 13:1101100011001000 ' +
  '15:11011000110010010 14:11011000110010011 6:110110001100101 21:11011000110011000 20:11011000110011001 23:11011000110011010 ' +
  '22:11011000110011011 17:11011000110011100 16:11011000110011101 19:11011000110011110 18:11011000110011111 5:110110001101 ' +
  '36:11011000111 10:11011001 7:11011010 12:110110110 37:110110111 9:11011100 31:110111010 26:110111011 32:11011110 3:11011111 1:1110 11:1111').split(' ');
const HT = new Uint16Array(1 << 17);
for (const h of HUFF) {
  const [op, code] = h.split(':');
  let v = 0;
  for (let i = 0; i < code.length; i++) if (code[i] === '1') v |= 1 << i;
  for (let k = v; k < HT.length; k += 1 << code.length) HT[k] = op << 5 | code.length;
}

const P = new Int32Array(16);
let L = 0;
const pop = n => { while (n-- > 0) P[L--] = 0; };
function pathOp(op, r) {
  switch (op) {
    case 0: P[L]++; break;
    case 1: P[L] += 2; break;
    case 2: P[L] += 3; break;
    case 3: P[L] += 4; break;
    case 4: P[L] += r.ubitfp() + 5; break;
    case 5: P[++L] = 0; break;
    case 6: P[++L] += r.ubitfp(); break;
    case 7: P[L]++; P[++L] = 0; break;
    case 8: P[L]++; P[++L] = r.ubitfp(); break;
    case 9: P[L] += r.ubitfp(); P[++L] = 0; break;
    case 10: P[L] += r.ubitfp() + 2; P[++L] = r.ubitfp() + 1; break;
    case 11: P[L] += r.read(3) + 2; P[++L] = r.read(3) + 1; break;
    case 12: P[L] += r.read(4) + 2; P[++L] = r.read(4) + 1; break;
    case 13: P[++L] += r.ubitfp(); P[++L] += r.ubitfp(); break;
    case 14: P[++L] = r.read(5); P[++L] = r.read(5); break;
    case 15: P[++L] += r.ubitfp(); P[++L] += r.ubitfp(); P[++L] += r.ubitfp(); break;
    case 16: P[++L] = r.read(5); P[++L] = r.read(5); P[++L] = r.read(5); break;
    case 17: P[L]++; P[++L] += r.ubitfp(); P[++L] += r.ubitfp(); break;
    case 18: P[L]++; P[++L] += r.read(5); P[++L] += r.read(5); break;
    case 19: P[L]++; P[++L] += r.ubitfp(); P[++L] += r.ubitfp(); P[++L] += r.ubitfp(); break;
    case 20: P[L]++; P[++L] += r.read(5); P[++L] += r.read(5); P[++L] += r.read(5); break;
    case 21: P[L] += r.ubitvar() + 2; P[++L] += r.ubitfp(); P[++L] += r.ubitfp(); break;
    case 22: P[L] += r.ubitvar() + 2; P[++L] += r.read(5); P[++L] += r.read(5); break;
    case 23: P[L] += r.ubitvar() + 2; P[++L] += r.ubitfp(); P[++L] += r.ubitfp(); P[++L] += r.ubitfp(); break;
    case 24: P[L] += r.ubitvar() + 2; P[++L] += r.read(5); P[++L] += r.read(5); P[++L] += r.read(5); break;
    case 25: { let n = r.ubitvar(); P[L] += r.ubitvar(); while (n-- > 0 && L < 12) P[++L] += r.ubitfp(); break; }
    case 26: { for (let i = 0; i <= L; i++) if (r.bool()) P[i] += r.svarint() + 1;
      let n = r.ubitvar(); while (n-- > 0 && L < 12) P[++L] = r.ubitfp(); break; }
    case 27: pop(1); P[L]++; break;
    case 28: pop(1); P[L] += r.ubitfp() + 1; break;
    case 29: pop(L); P[0]++; break;
    case 30: pop(L); P[0] += r.ubitfp() + 1; break;
    case 31: pop(L); P[0] += r.read(3) + 1; break;
    case 32: pop(L); P[0] += r.read(6) + 1; break;
    case 33: pop(r.ubitfp()); P[L]++; break;
    case 34: pop(r.ubitfp()); P[L] += r.svarint(); break;
    case 35: pop(r.ubitfp()); for (let i = 0; i <= L; i++) if (r.bool()) P[i] += r.svarint(); break;
    case 36: for (let i = 0; i <= L; i++) if (r.bool()) P[i] += r.svarint(); break;
    case 37: P[L - 1]++; break;
    case 38: for (let i = 0; i <= L; i++) if (r.bool()) P[i] += r.read(4) - 7; break;
    default: throw new Error('Неизвестная операция пути ' + op);
  }
  if (L < 0 || L > 12) throw new Error('Некорректный путь поля');
}

// ───────── декодеры значений ─────────
const D = {
  bool: r => r.bool(),
  uint: r => r.varint(),
  int: r => r.svarint(),
  u64: r => r.varint64(),
  fixed64: r => { const lo = r.read(32), hi = r.read(32); return BigInt(hi) << 32n | BigInt(lo); },
  fixed8: r => r.read(8),
  fixed8s: r => r.read(8) << 24 >> 24,
  float: r => toFloat(r.read(32)),
  coord: r => r.coord(),
  simtime: r => r.varint() / 30,
  string: r => r.string(),
  blob: r => { r.bytes(r.varint()); return null; },
  ammo: r => { const v = r.varint(); return v > 0 ? v - 1 : v; },
  vec3: r => [toFloat(r.read(32)), toFloat(r.read(32)), toFloat(r.read(32))],
  vec3coord: r => [r.coord(), r.coord(), r.coord()],
  rules: r => { const b = r.bool(); r.ubitvar(); return b; },
  qangleVar: r => { const x = r.bool(), y = r.bool(), z = r.bool(); return [x ? r.coord() : 0, y ? r.coord() : 0, z ? r.coord() : 0]; },
  qanglePrecise: r => {
    const x = r.bool(), y = r.bool(), z = r.bool(), a = () => r.read(20) * 360 / 1048576 - 180;
    return [x ? a() : 0, y ? a() : 0, z ? a() : 0];
  },
  normal: r => {
    const hx = r.bool(), hy = r.bool(), n = () => { const s = r.bool(), v = r.read(11) / 2047; return s ? -v : v; };
    const x = hx ? n() : 0, y = hy ? n() : 0, s = r.bool(), z = Math.sqrt(Math.max(0, 1 - x * x - y * y));
    return [x, y, s ? -z : z];
  },
};
const qangleBits = n => r => { r.p += n * 3; return null; };

function quantized(bits, flags, low, high) {
  const F = Math.fround, DOWN = 1, UP = 2, ZERO = 4, INT = 8;
  if (flags) {
    if (low === 0 && flags & DOWN || high === 0 && flags & UP) flags &= ~ZERO;
    if (low === 0 && flags & ZERO) { flags |= DOWN; flags &= ~ZERO; }
    if (high === 0 && flags & ZERO) { flags |= UP; flags &= ~ZERO; }
    if (low > 0 || high < 0) flags &= ~ZERO;
    if (flags & INT) flags &= ~(UP | DOWN | ZERO);
  }
  let steps = 2 ** bits;
  if (flags & DOWN) high = F(high - F(F(high - low) / steps));
  else if (flags & UP) low = F(low + F(F(high - low) / steps));
  if (flags & INT) {
    const range = 2 ** Math.ceil(Math.log2(Math.max(1, high - low)));
    while (2 ** bits <= range) bits++;
    steps = 2 ** bits;
    high = F(low + F(range - F(range / steps)));
  }
  const max = steps - 1, range = F(high - low);
  let mul = Math.abs(range) <= 0 ? max : F(max / range);
  if (F(mul * range) > max) for (const m of [0.9999, 0.99, 0.9, 0.8, 0.7]) { mul = F(F(max / range) * F(m)); if (F(mul * range) <= max) break; }
  const dec = F(1 / max);
  const q = v => v < low ? low : v > high ? high : F(low + F(range * F(Math.floor(F(F(F(v - low) * mul) + 0.5)) * dec)));
  if (flags & DOWN && q(low) === low) flags &= ~DOWN;
  if (flags & UP && q(high) === high) flags &= ~UP;
  if (flags & ZERO && q(0) === 0) flags &= ~ZERO;
  return r => {
    if (flags & DOWN && r.bool()) return low;
    if (flags & UP && r.bool()) return high;
    if (flags & ZERO && r.bool()) return 0;
    return low + range * r.read(bits) * dec;
  };
}

const SIGNED = new Set(['int8', 'int16', 'int32', 'int64']);
const UNSIGNED = new Set(['uint8', 'uint16', 'uint32', 'color32', 'Color', 'CGameSceneNodeHandle', 'CUtlStringToken', 'CHandle', 'CBaseVRHandAttachmentHandle']);
const STRINGS = new Set(['char', 'CUtlString', 'CUtlSymbolLarge', 'CGlobalSymbol']);
const U64 = new Set(['uint64', 'CStrongHandle', 'CEntityHandle', 'ResourceId_t', 'HSequence', 'AttachmentHandle_t', 'CEntityIndex', 'MoveCollide_t', 'MoveType_t', 'RenderMode_t',
  'RenderFx_t', 'SolidType_t', 'SurroundingBoundsType_t', 'ModelConfigHandle_t', 'WeaponState_t', 'DoorState_t', 'BeamType_t', 'BeamClipStyle_t', 'CSWeaponMode', 'CSPlayerState', 'MedalRank_t', 'RelativeDamagedDirection_t', 'CSPlayerBlockingUseAction_t']);
const POINTERS = new Set(['CBodyComponent', 'CLightComponent', 'CPhysicsComponent', 'CRenderComponent', 'CPlayerLocalData']);

function pickDecoder(f, base) {
  const float = () => {
    if (f.name === 'm_flSimulationTime' || f.name === 'm_flAnimTime') return D.simtime;
    if (f.enc === 'coord') return D.coord;
    if (f.bits <= 0 || f.bits >= 32) return D.float;
    return quantized(f.bits, f.flags, f.low, f.high);
  };
  if (f.enc === 'qangle_precise') return D.qanglePrecise;
  if (f.enc === 'fixed8') return SIGNED.has(base) ? D.fixed8s : D.fixed8;
  if (f.name === 'm_iClip1') return D.ammo;
  if (f.name === 'm_PredFloatVariables' || f.name === 'm_OwnerOnlyPredNetFloatVariables') return D.float;
  if (f.name === 'm_PredVectorVariables' || f.name === 'm_OwnerOnlyPredNetVectorVariables') return D.vec3;
  if (base === 'bool') return D.bool;
  if (SIGNED.has(base)) return D.int;
  if (STRINGS.has(base)) return D.string;
  if (base === 'CUtlBinaryBlock') return D.blob;
  if (base === 'GameTime_t' || base === 'Quaternion' || base === 'CTransform') return D.float;
  if (base === 'float32' || base === 'CNetworkedQuantizedFloat') return float();
  if (base === 'Vector' || base === 'VectorWS') {
    if (f.enc === 'normal') return D.normal;
    const d = float();
    return d === D.float ? D.vec3 : d === D.coord ? D.vec3coord : D.normal;
  }
  if (base === 'Vector2D') return r => [toFloat(r.read(32)), toFloat(r.read(32))];
  if (base === 'Vector4D') return r => [toFloat(r.read(32)), toFloat(r.read(32)), toFloat(r.read(32)), toFloat(r.read(32))];
  if (base === 'QAngle') {
    if (f.name === 'm_angEyeAngles' && !f.bits) return D.vec3;
    return f.bits ? qangleBits(f.bits) : D.qangleVar;
  }
  if (U64.has(base)) return f.enc === 'fixed64' ? D.fixed64 : D.u64;
  if (UNSIGNED.has(base)) return D.uint;
  return D.uint;
}

// ───────── что вытаскиваем из сущностей ─────────
const BODY = ['m_cellX', 'm_cellY', 'm_cellZ', 'm_vecX', 'm_vecY', 'm_vecZ'];
const BODYSET = new Set(BODY);
const want = {
  CCSPlayerPawn: [...BODY, 'm_iHealth', 'm_ArmorValue', 'm_lifeState', 'm_angEyeAngles', 'm_iTeamNum', 'm_hActiveWeapon', 'm_hController', 'm_hGroundEntity', 'm_fFlags', 'm_bIsScoped', 'm_flFlashDuration', 'm_flFlashMaxAlpha', 'm_flDuckAmount', 'm_bHasHelmet', 'm_bHasDefuser', 'm_bIsDefusing'],
  CCSPlayerController: ['m_iszPlayerName', 'm_steamID', 'm_hPlayerPawn', 'm_iTeamNum', 'm_iAccount'],
  CCSGameRulesProxy: ['m_totalRoundsPlayed', 'm_bFreezePeriod', 'm_bWarmupPeriod', 'm_eRoundWinReason', 'm_iRoundWinStatus', 'm_nRoundStartCount', 'm_nRoundEndCount', 'm_gamePhase', 'm_bMatchWaitingForResume', 'm_bTechnicalTimeOut'],
  CCSTeam: ['m_iTeamNum', 'm_iScore', 'm_szClanTeamname', 'm_szTeamname'],
  CPlantedC4: [...BODY, 'm_bBombTicking', 'm_bBombDefused', 'm_bHasExploded', 'm_bBeingDefused', 'm_nBombSite'],
  CC4: [...BODY, 'm_hOwnerEntity'],
  CInferno: [...BODY, 'm_firePositions', 'm_bFireIsBurning', 'm_fireCount'],
};
const NADES = { CSmokeGrenadeProjectile: 'smoke', CFlashbangProjectile: 'flash', CHEGrenadeProjectile: 'he', CMolotovProjectile: 'molotov', CDecoyProjectile: 'decoy' };
for (const k in NADES) want[k] = [...BODY, 'm_hOwnerEntity', 'm_hThrower', 'm_bDidSmokeEffect', 'm_vSmokeDetonationPos', 'm_bIsIncGrenade', 'm_nExplodeEffectTickBegin'];
const WEAPON = ['m_iItemDefinitionIndex', 'm_iClip1'];
const isWeapon = n => /^(CWeapon|CAK47$|CDEagle$|CKnife|CC4$|C.*Grenade$|CFlashbang$|CItem_Healthshot)/.test(n);

const ITEMS = { 1: 'Desert Eagle', 2: 'Dual Berettas', 3: 'Five-SeveN', 4: 'Glock-18', 7: 'AK-47', 8: 'AUG', 9: 'AWP', 10: 'FAMAS', 11: 'G3SG1', 13: 'Galil AR', 14: 'M249', 16: 'M4A4', 17: 'MAC-10', 19: 'P90', 23: 'MP5-SD', 24: 'UMP-45', 25: 'XM1014', 26: 'PP-Bizon', 27: 'MAG-7', 28: 'Negev', 29: 'Sawed-Off', 30: 'Tec-9', 31: 'Zeus x27', 32: 'P2000', 33: 'MP7', 34: 'MP9', 35: 'Nova', 36: 'P250', 38: 'SCAR-20', 39: 'SG 553', 40: 'SSG 08', 42: 'Нож', 43: 'Flashbang', 44: 'HE', 45: 'Smoke', 46: 'Molotov', 47: 'Decoy', 48: 'Incendiary', 49: 'C4', 59: 'Нож', 60: 'M4A1-S', 61: 'USP-S', 63: 'CZ75-Auto', 64: 'R8 Revolver' };
const itemName = id => ITEMS[id] || (id >= 500 && id < 600 ? 'Нож' : '');

const EVENTS = new Set(['player_death', 'player_hurt', 'weapon_fire', 'bomb_planted', 'bomb_defused', 'bomb_exploded', 'round_start', 'round_end', 'round_freeze_end', 'round_officially_ended', 'begin_new_match', 'round_announce_match_start', 'hegrenade_detonate', 'flashbang_detonate']);

const EMPTY = new Uint8Array(0);

class DemoParser {
  constructor({ step = 4 } = {}) {
    this.step = step;
    this.buf = new Uint8Array(1 << 20); this.len = 0; this.started = false; this.done = false;
    this.header = {}; this.tables = []; this.baselines = new Map(); this.serializers = new Map(); this.classes = []; this.clsBits = 0;
    this.ents = []; this.live = new Map(); // live: id → сущность, которую отслеживаем
    this.evDesc = new Map(); this.events = [];
    this.tick = 0; this.nextSample = -1;
    this.players = []; this.bySteam = new Map(); this.frames = [];
    this.nades = []; this.fires = []; this.bombs = []; this.states = []; this.floor = new Map(); this.warnings = 0;
    this.rules = null; this.teams = {};
  }

  // ── вход: куски файла любого размера ──
  push(chunk) {
    if (this.done) return;
    if (this.len + chunk.length > this.buf.length) {
      const n = new Uint8Array(Math.max(this.buf.length * 2, this.len + chunk.length));
      n.set(this.buf.subarray(0, this.len)); this.buf = n;
    }
    this.buf.set(chunk, this.len); this.len += chunk.length;
    let p = 0;
    if (!this.started) {
      if (this.len < 16) return;
      if (utf8.decode(this.buf.subarray(0, 7)) !== 'PBDEMS2') {
        const old = utf8.decode(this.buf.subarray(0, 7)) === 'HL2DEMO';
        throw new Error(old ? 'Это демка старой CS:GO. Поддерживаются только демки CS2.' : 'Это не демка CS2 (.dem). Проверьте файл.');
      }
      this.started = true; p = 16;
    }
    while (!this.done) {
      let q = p;
      const h = [0, 0, 0];
      let ok = true;
      for (let i = 0; i < 3 && ok; i++) {
        let s = 0, b;
        do { if (q >= this.len) { ok = false; break; } b = this.buf[q++]; h[i] |= (b & 127) << s; s += 7; } while (b & 128 && s < 35);
      }
      if (!ok || q + h[2] > this.len) break;
      this.frame(h[0], h[1], this.buf.subarray(q, q + h[2]));
      p = q + h[2];
    }
    this.buf.copyWithin(0, p, this.len); this.len -= p;
  }

  frame(cmd, tick, data) {
    const type = cmd & ~64;
    if (type === 0) { this.done = true; return; }
    if (![1, 4, 5, 7, 8, 13].includes(type)) return;
    if (tick >= 0) this.tick = tick;
    if (cmd & 64) data = unsnappy(data);
    if (type === 1) proto(data, (f, v) => { if (f === 5) this.header.map = utf8.decode(v); if (f === 3) this.header.server = utf8.decode(v); if (f === 13) this.header.build = v; });
    else if (type === 4) proto(data, (f, v) => { if (f === 1) this.sendTables(v); });
    else if (type === 5) this.classInfo(data);
    else if (type === 7 || type === 8) { proto(data, (f, v) => { if (f === 3) this.packet(v); }); if (type === 7) this.sample(); }
    else if (type === 13) proto(data, (f, v) => {
      if (f === 1) this.snapshotTables(v); // сами сущности уже актуальны, повторно не разбираем
    });
  }

  packet(d) {
    const r = new Bits(d);
    while (r.end - r.p > 8) {
      const t = r.ubitvar(), n = r.varint(), b = r.bytes(n);
      if (t === 55) this.entities(b);
      else if (t === 44) this.createTable(b);
      else if (t === 45) this.updateTable(b);
      else if (t === 51) this.tables = [];
      else if (t === 205) this.eventList(b);
      else if (t === 207) this.event(b);
    }
  }

  // ── таблицы строк: нужны baseline'ы классов ──
  createTable(b) {
    const t = { name: '', keys: [], flags: 0, bits: 0, fixed: false, varbits: false };
    let n = 0, data = EMPTY, comp = false;
    proto(b, (f, v) => {
      if (f === 1) t.name = utf8.decode(v); else if (f === 2) n = v; else if (f === 3) t.fixed = !!v; else if (f === 5) t.bits = v;
      else if (f === 6) t.flags = v; else if (f === 7) data = v; else if (f === 9) comp = !!v; else if (f === 10) t.varbits = !!v;
    });
    if (t.name === 'instancebaseline') this.readTable(t, comp ? unsnappy(data) : data, n);
    const i = this.tables.findIndex(x => x.name === t.name);
    if (i >= 0) this.tables[i] = t; else this.tables.push(t);
  }
  updateTable(b) {
    let id = 0, n = 0, data = EMPTY;
    proto(b, (f, v) => { if (f === 1) id = v; else if (f === 2) n = v; else if (f === 3) data = v; });
    const t = this.tables[id];
    if (t && t.name === 'instancebaseline') this.readTable(t, data, n);
  }
  readTable(t, data, n) {
    const r = new Bits(data), hist = [];
    let idx = -1;
    for (let i = 0; i < n; i++) {
      idx = r.bool() ? idx + 1 : r.varint() + 1;
      if (r.bool()) {
        let key;
        if (r.bool()) { const pos = r.read(5), len = r.read(5); key = (hist[pos] || '').slice(0, len) + r.string(); } else key = r.string();
        if (hist.length >= 32) hist.shift();
        hist.push(key); t.keys[idx] = key;
      }
      if (r.bool()) {
        let val;
        if (t.fixed) { r.p += t.bits; continue; }
        const comp = (t.flags & 1) && r.bool(), size = t.varbits ? r.ubitvar() : r.read(17);
        val = r.bytes(size);
        if (comp) val = unsnappy(val);
        this.baselines.set(+t.keys[idx], val.slice());
      }
    }
  }
  snapshotTables(b) {
    proto(b, (f, tb) => {
      if (f !== 1) return;
      let name = ''; const items = [];
      proto(tb, (g, v) => { if (g === 1) name = utf8.decode(v); else if (g === 2 && name === 'instancebaseline') items.push(v); });
      if (name !== 'instancebaseline') return;
      const keys = [];
      for (const it of items) {
        let k = '', val = null;
        proto(it, (g, v) => { if (g === 1) k = utf8.decode(v); else if (g === 2) val = v; });
        keys.push(k);
        if (val) this.baselines.set(+k, val.slice());
      }
      const t = this.tables.find(x => x.name === name);
      if (t) t.keys = keys;
    });
  }

  // ── схема полей ──
  sendTables(d) {
    const r = new Bits(d), msg = r.bytes(r.varint());
    const syms = [], rawF = [], rawS = [];
    proto(msg, (f, v) => { if (f === 2) syms.push(utf8.decode(v)); else if (f === 3) rawF.push(v); else if (f === 1) rawS.push(v); });
    const fields = rawF.map(b => {
      const f = { type: '', name: '', bits: 0, low: 0, high: 1, flags: 0, ser: null, enc: '' };
      proto(b, (n, v) => {
        if (n === 1) f.type = syms[v]; else if (n === 2) f.name = syms[v]; else if (n === 3) f.bits = i32(v); else if (n === 4) f.low = toFloat(v);
        else if (n === 5) f.high = toFloat(v); else if (n === 6) f.flags = i32(v); else if (n === 7) f.ser = syms[v]; else if (n === 10) f.enc = syms[v];
      });
      return f;
    });
    for (const b of rawS) {
      let name = ''; const idx = [];
      proto(b, (n, v) => { if (n === 1) name = syms[v]; else if (n === 3) { if (typeof v === 'number') idx.push(v); else { const q = new Bits(v); while (q.p < q.end) idx.push(q.varint()); } } });
      this.serializers.set(name, idx.map(i => fields[i].node || (fields[i].node = this.fieldNode(fields[i]))));
    }
  }
  // Узел: {name, dec, kids | elem}. elem — элемент массива/вектора (индекс пути не важен).
  fieldNode(f) {
    const m = /^([^<[*]+)(?:<\s(.*)\s>)?(\*)?(?:\[(.*)\])?/.exec(f.type) || [null, f.type];
    const base = m[1].trim(), generic = m[2], ptr = !!m[3] || POINTERS.has(base), count = m[4];
    if (ptr) {
      const kids = f.ser ? this.serializers.get(f.ser) : null;
      return { name: f.name, dec: f.ser === 'CCSGameModeRules' || f.name === 'm_pGameModeRules' ? D.rules : D.bool, kids };
    }
    if (f.ser) return { name: f.name, dec: D.uint, elem: { name: f.name, dec: null, kids: this.serializers.get(f.ser) } };
    if (base === 'CUtlVector' || base === 'CNetworkUtlVectorBase') {
      const g = (generic || '').replace(/<.*$/, '').trim();
      return { name: f.name, dec: D.uint, elem: { name: f.name, dec: pickDecoder(f, g), isElem: true } };
    }
    if (count !== undefined && base !== 'char') return { name: f.name, dec: null, elem: { name: f.name, dec: pickDecoder(f, base), isElem: true } };
    return { name: f.name, dec: pickDecoder(f, base) };
  }
  classInfo(b) {
    proto(b, (f, c) => {
      if (f !== 1) return;
      let id = 0, name = '';
      proto(c, (g, v) => { if (g === 1) id = v; else if (g === 2) name = utf8.decode(v); });
      const w = want[name] || (isWeapon(name) ? WEAPON : null);
      const names = w ? new Set(isWeapon(name) ? [...w, ...WEAPON] : w) : null;
      this.classes[id] = { id, name, kids: this.serializers.get(name) || [], want: names, weapon: isWeapon(name) };
    });
    this.clsBits = Math.ceil(Math.log2(this.classes.length + 1));
  }

  // ── сущности ──
  entities(b) {
    let n = 0, data = EMPTY, lens = null, pvs = 0;
    proto(b, (f, v) => { if (f === 2) n = v; else if (f === 7) data = v; else if (f === 13) lens = v; else if (f === 16) pvs = v; });
    const r = new Bits(data), lr = lens && lens.length ? new Bits(lens) : null;
    let id = -1;
    for (let i = 0; i < n; i++) {
      id += 1 + r.ubitvar();
      const cmd = r.read(2);
      if (cmd & 1) { this.remove(id); continue; }
      let e;
      if (cmd === 2) {
        const cls = this.classes[r.read(this.clsBits)];
        r.read(17); r.varint();
        if (!cls) throw new Error('Неизвестный класс сущности');
        this.remove(id);
        e = { id, cls, p: {} };
        this.ents[id] = e;
        if (cls.want) {
          const base = this.baselines.get(cls.id);
          if (base) this.update(e, new Bits(base));
        }
      } else {
        if (pvs && r.read(2) & 1) continue;
        e = this.ents[id];
        if (!e) throw new Error('Обновление несуществующей сущности ' + id);
      }
      const start = r.p, len = lr ? lr.varint() : -1;
      if (e.cls.want || len < 0) {
        try { this.update(e, r); }
        catch (err) { if (len < 0) throw err; this.warnings++; }
      }
      if (len >= 0) r.p = start + len;
      if (cmd === 2 && e.cls.want) this.created(e);
    }
  }
  update(e, r) {
    const paths = this.pathBuf || (this.pathBuf = []);
    let n = 0;
    P.fill(0); P[0] = -1; L = 0;
    for (;;) {
      const p = r.p, d = r.d, b = p >>> 3;
      const h = HT[(d[b] | d[b + 1] << 8 | d[b + 2] << 16) >>> (p & 7) & 0x1ffff];
      r.p = p + (h & 31);
      const op = h >>> 5;
      if (op === 39) break;
      pathOp(op, r);
      if (r.p > r.end) throw new Error('Неожиданный конец данных');
      // сразу находим узел поля
      let node = e.cls.kids[P[0]];
      for (let i = 1; i <= L && node; i++) node = node.elem || (node.kids && node.kids[P[i]]);
      if (!node) throw new Error('Поле не найдено в ' + e.cls.name);
      const o = paths[n] || (paths[n] = { node: null, idx: 0, body: false });
      o.node = node; o.idx = P[L]; o.body = e.cls.kids[P[0]].name === 'CBodyComponent'; n++;
    }
    const w = e.cls.want;
    for (let i = 0; i < n; i++) {
      const { node, idx, body } = paths[i];
      if (!node.dec) throw new Error('Нет декодера для ' + node.name);
      const v = node.dec(r);
      // m_vecX/Y/Z есть и у скорости: координаты берём только из CBodyComponent
      if (w && w.has(node.name) && (body || !BODYSET.has(node.name))) {
        if (node.isElem) (e.p[node.name + '[]'] || (e.p[node.name + '[]'] = []))[idx] = v;
        else e.p[node.name] = v;
      }
    }
  }
  created(e) {
    const n = e.cls.name;
    if (n === 'CCSGameRulesProxy') this.rules = e;
    if (NADES[n]) {
      e.nade = { type: e.p.m_bIsIncGrenade ? 'incendiary' : NADES[n], start: this.tick, end: -1, owner: -1, pts: [], pop: -1 };
      this.nades.push(e.nade);
    } else if (n === 'CInferno') { e.fire = { start: this.tick, end: -1, snaps: [], sig: '' }; this.fires.push(e.fire); }
    else if (n === 'CPlantedC4') { const o = origin(e); e.bomb = { start: this.tick, end: -1, pos: o, defused: -1, exploded: -1 }; this.bombs.push(e.bomb); }
    if (['CCSPlayerPawn', 'CCSPlayerController', 'CCSTeam', 'CC4'].includes(n) || e.nade || e.fire || e.bomb) this.live.set(e.id, e);
  }
  remove(id) {
    const e = this.ents[id];
    if (!e) return;
    const o = e.nade || e.fire || e.bomb;
    if (o) o.end = this.tick;
    if (this.rules === e) this.rules = null;
    this.live.delete(id);
    this.ents[id] = undefined;
  }

  // ── игровые события ──
  eventList(b) {
    proto(b, (f, d) => {
      if (f !== 1) return;
      const ev = { name: '', keys: [] }; let id = 0;
      proto(d, (g, v) => {
        if (g === 1) id = v; else if (g === 2) ev.name = utf8.decode(v);
        else if (g === 3) { let k = ''; proto(v, (h, x) => { if (h === 2) k = utf8.decode(x); }); ev.keys.push(k); }
      });
      this.evDesc.set(id, ev);
    });
  }
  event(b) {
    let id = -1; const vals = [];
    proto(b, (f, v) => { if (f === 2) id = v; else if (f === 3) vals.push(v); });
    const d = this.evDesc.get(id);
    if (!d || !EVENTS.has(d.name)) return;
    const o = { name: d.name, tick: this.tick };
    vals.forEach((k, i) => {
      let v = 0;
      proto(k, (g, x) => { if (g === 1) return; v = g === 2 ? utf8.decode(x) : g === 3 ? toFloat(x) : g === 7 ? !!x : g === 8 ? 0 : i32(x); });
      o[d.keys[i]] = v;
    });
    for (const k of ['userid', 'attacker', 'assister']) if (k in o) o[k] = this.slotOf(o[k]);
    this.events.push(o);
  }
  slotOf(userid) {
    if (userid === 65535 || userid < 0) return -1;
    const c = this.ents[(userid & 0xff) + 1];
    return c && c.cls.name === 'CCSPlayerController' ? this.player(c) : -1;
  }
  player(c) {
    const id = c.p.m_steamID ? String(c.p.m_steamID) : '0';
    const key = id !== '0' ? id : 'bot:' + c.p.m_iszPlayerName;
    let i = this.bySteam.get(key);
    if (i === undefined) {
      if (!c.p.m_iszPlayerName) return -1;
      i = this.players.length;
      this.bySteam.set(key, i);
      this.players.push({ steamid: id, name: c.p.m_iszPlayerName });
    }
    return i;
  }

  // ── снимок состояния ──
  sample() {
    const t = this.tick, rules = this.rules && this.rules.p, teams = {};
    let any = false;
    const full = t >= this.nextSample;
    const rec = full ? [] : null;
    for (const e of this.live.values()) {
      const p = e.p, n = e.cls.name;
      if (n === 'CCSPlayerController') {
        const team = p.m_iTeamNum;
        if (team !== 2 && team !== 3) continue;
        const pawn = this.ents[p.m_hPlayerPawn & 0x3fff];
        if (!pawn || pawn.cls.name !== 'CCSPlayerPawn') continue;
        const i = this.player(e); if (i < 0) continue;
        pawn.slot = i;
        const q = pawn.p, alive = q.m_lifeState === 0 && q.m_iHealth > 0;
        if (alive) this.walk(pawn);
        if (!full) continue;
        any = true;
        if (alive || !pawn.last) pawn.last = [origin(pawn), q.m_angEyeAngles || [0, 0, 0]]; // у мёртвых запоминаем место гибели
        const [o, a] = pawn.last, w = this.ents[(q.m_hActiveWeapon || 0) & 0x3fff];
        rec.push([i, team, alive ? q.m_iHealth : 0, o[0], o[1], o[2], a[1], a[0], w && w.cls.weapon ? w.p.m_iItemDefinitionIndex || 0 : 0, q.m_ArmorValue || 0,
          (q.m_bHasHelmet ? 1 : 0) | (q.m_bHasDefuser ? 2 : 0) | (q.m_bIsScoped ? 4 : 0) | (q.m_flDuckAmount > 0.5 ? 8 : 0) | (q.m_bIsDefusing ? 32 : 0), p.m_iAccount || 0, w && w.p.m_iClip1 >= 0 ? w.p.m_iClip1 : 0]);
      } else if (n === 'CCSTeam') { if (p.m_iTeamNum === 2 || p.m_iTeamNum === 3) teams[p.m_iTeamNum] = p; }
      else if (e.nade) {
        const g = e.nade, o = origin(e);
        if (g.owner < 0) { const pw = this.ents[(p.m_hThrower ?? p.m_hOwnerEntity ?? 0) & 0x3fff]; if (pw && pw.slot !== undefined) g.owner = pw.slot; }
        if (g.type === 'molotov' && p.m_bIsIncGrenade) g.type = 'incendiary';
        if (p.m_bDidSmokeEffect && g.pop < 0) { g.pop = t; g.pos = p.m_vSmokeDetonationPos && p.m_vSmokeDetonationPos.some(Boolean) ? p.m_vSmokeDetonationPos : o; }
        const last = g.pts[g.pts.length - 1];
        if (g.pop < 0 && (!last || t - last[0] >= 2 && Math.hypot(last[1] - o[0], last[2] - o[1], last[3] - o[2]) > 1)) g.pts.push([t, ...o]);
      } else if (e.fire) {
        const f = p['m_firePositions[]'] || [], on = p['m_bFireIsBurning[]'] || [];
        const pts = f.filter((x, i) => x && on[i]);
        if (pts.length !== e.fire.last) { e.fire.last = pts.length; e.fire.snaps.push([t, pts.map(x => x.slice())]); }
      } else if (e.bomb) {
        e.bomb.pos = origin(e);
        if (p.m_bBombDefused && e.bomb.defused < 0) e.bomb.defused = t;
        if (p.m_bHasExploded && e.bomb.exploded < 0) e.bomb.exploded = t;
      }
    }
    if (rules) {
      const s = { tick: t, warmup: !!rules.m_bWarmupPeriod, freeze: !!rules.m_bFreezePeriod, played: rules.m_totalRoundsPlayed | 0, starts: rules.m_nRoundStartCount | 0, win: rules.m_iRoundWinStatus | 0, reason: rules.m_eRoundWinReason | 0,
        score: [teams[2] ? teams[2].m_iScore | 0 : 0, teams[3] ? teams[3].m_iScore | 0 : 0], names: [teams[2]?.m_szClanTeamname || '', teams[3]?.m_szClanTeamname || ''] };
      const l = this.states[this.states.length - 1];
      if (!l || ['warmup', 'freeze', 'played', 'starts', 'win'].some(k => l[k] !== s[k]) || l.score + '' !== s.score + '') this.states.push(s);
    }
    if (full && any) {
      let c4 = null;
      for (const e of this.live.values()) if (e.cls.name === 'CC4') {
        const ow = this.ents[(e.p.m_hOwnerEntity ?? 0x3fff) & 0x3fff];
        c4 = ow && ow.slot !== undefined && ow.cls.name === 'CCSPlayerPawn' ? [ow.slot, 0, 0, 0] : [-1, ...origin(e)];
      }
      this.frames.push({ tick: t, rec, c4 });
      this.nextSample = t + this.step;
    }
  }
  // Пол карты восстанавливаем по следам: где игрок стоял на земле.
  walk(pawn) {
    const p = pawn.p;
    if (p.m_hGroundEntity === undefined ? !(p.m_fFlags & 1) : (p.m_hGroundEntity & 0x3fff) === 0x3fff) return;
    const o = origin(pawn), G = DemoParser.GRID, x = Math.floor(o[0] / G), y = Math.floor(o[1] / G), z = o[2];
    const key = (x + 2048) * 4096 + y + 2048;
    let lv = this.floor.get(key);
    if (!lv) this.floor.set(key, lv = []);
    for (const l of lv) if (Math.abs(l[0] - z) < 40) { l[1]++; l[0] += (z - l[0]) / Math.min(l[1], 50); return; }
    lv.push([z, 1]);
  }

  finish() {
    if (!this.started) throw new Error('Файл пустой или повреждён.');
    if (!this.frames.length) throw new Error('В демке не нашлось игроков: возможно, файл повреждён или скачан не полностью.');
    const N = this.frames.length, M = this.players.length;
    const ticks = new Int32Array(N), pos = new Float32Array(N * M * 5), st = new Uint8Array(N * M * 5), def = new Uint16Array(N * M), money = new Uint16Array(N * M), c4 = new Float32Array(N * 4);
    this.frames.forEach((f, i) => {
      ticks[i] = f.tick;
      for (const r of f.rec) {
        const k = i * M + r[0];
        pos.set(r.slice(3, 8), k * 5);
        st[k * 5] = r[1]; st[k * 5 + 1] = Math.min(255, r[2]); st[k * 5 + 2] = Math.min(255, r[9]); st[k * 5 + 3] = r[10]; st[k * 5 + 4] = Math.min(255, r[12]);
        def[k] = r[8]; money[k] = r[11];
      }
      c4.set(f.c4 || [-2, 0, 0, 0], i * 4);
    });
    for (const g of this.nades) while (g.pts.length > 1 && Math.hypot(g.pts[0][1] - g.pts[1][1], g.pts[0][2] - g.pts[1][2], g.pts[0][3] - g.pts[1][3]) > 200) g.pts.shift();
    for (const b of this.bombs) for (const e of this.events) if (e.tick >= b.start && e.tick <= b.end + 1) {
      if (e.name === 'bomb_exploded' && b.exploded < 0) b.exploded = e.tick;
      if (e.name === 'bomb_defused' && b.defused < 0) b.defused = e.tick;
    }
    const floor = [];
    for (const [k, lv] of this.floor) for (const l of lv) floor.push(Math.floor(k / 4096) - 2048, k % 4096 - 2048, l[0], l[1]);
    return { header: this.header, players: this.players, ticks, pos, st, def, money, c4, floor: new Float32Array(floor), grid: DemoParser.GRID, events: this.events, nades: this.nades,
      fires: this.fires.map(f => ({ start: f.start, end: f.end, snaps: f.snaps })), bombs: this.bombs, rounds: this.rounds(), items: ITEMS, warnings: this.warnings, truncated: !this.done };
  }

  // ── раунды ──
  rounds() {
    const out = [], S = this.states, last = this.frames[this.frames.length - 1].tick;
    let cur = null;
    for (const s of S) {
      if (s.warmup) { cur = null; continue; }
      if (s.freeze && (!cur || cur.live >= 0)) { if (cur) cur.end = s.tick;
        // ножевой, рестарт или откат сервера: раунды с тем же номером переигрываются
        while (out.length && out[out.length - 1].played >= s.played) out.pop();
        cur = { start: s.tick, live: -1, over: -1, end: last, winner: 0, reason: 0, score: s.score, names: s.names, played: s.played }; out.push(cur); }
      if (!cur) { cur = { start: s.tick, live: s.tick, over: -1, end: last, winner: 0, reason: 0, score: s.score, names: s.names, played: s.played }; out.push(cur); }
      if (!s.freeze && cur.live < 0) cur.live = s.tick;
      if (cur.over < 0) {
        if (s.win === 2 || s.win === 3) { cur.over = s.tick; cur.winner = s.win; cur.reason = s.reason; }
        else { cur.score = s.score; cur.names = s.names; }
      }
    }
    const real = out.filter(r => r.live >= 0 && r.end > r.live);
    // запись часто обрывается до объявления победителя последнего раунда — определяем его сами
    const z = real[real.length - 1];
    if (z && z.over < 0) {
      const ev = this.events.filter(e => e.tick >= z.live), boom = ev.find(e => e.name === 'bomb_exploded'), def = ev.find(e => e.name === 'bomb_defused');
      const alive = [0, 0];
      for (const x of this.frames[this.frames.length - 1].rec) if (x[2] > 0) alive[x[1] - 2]++;
      const kill = ev.filter(e => e.name === 'player_death').pop(), planted = ev.some(e => e.name === 'bomb_planted');
      if (def) { z.winner = 3; z.reason = 7; z.over = def.tick; }
      else if (boom) { z.winner = 2; z.reason = 1; z.over = boom.tick; }
      else if (kill && alive[0] && !alive[1]) { z.winner = 2; z.reason = 9; z.over = kill.tick; }
      else if (kill && alive[1] && !alive[0] && !planted) { z.winner = 3; z.reason = 8; z.over = kill.tick; }
    }
    return (real.length ? real : [{ start: this.frames[0].tick, live: this.frames[0].tick, over: -1, end: last, winner: 0, reason: 0, score: [0, 0], names: ['', ''] }]);
  }
}
DemoParser.GRID = 24;
function origin(e) {
  const p = e.p;
  return [(p.m_cellX || 0) * 512 - 16384 + (p.m_vecX || 0), (p.m_cellY || 0) * 512 - 16384 + (p.m_vecY || 0), (p.m_cellZ || 0) * 512 - 16384 + (p.m_vecZ || 0)];
}
DemoParser.itemName = itemName;
root.DemoParser = DemoParser;
if (typeof module !== 'undefined') module.exports = DemoParser;
})(typeof self !== 'undefined' ? self : globalThis);
