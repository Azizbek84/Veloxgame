import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import express from 'express';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(rootDir, 'data');
const tapPackageImageDir = path.join(dataDir, 'tap-package-images');
const maxTapPackageImageBytes = 3 * 1024 * 1024;
const maxTapPackageImageDataLength = 4 * Math.ceil(maxTapPackageImageBytes / 3) + 100;
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(tapPackageImageDir, { recursive: true });

const db = new DatabaseSync(path.join(dataDir, 'velox.db'));
db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');

const run = async (sql, params = []) => {
  const result = db.prepare(sql).run(...params);
  return { lastID: Number(result.lastInsertRowid), changes: result.changes };
};
const get = async (sql, params = []) => db.prepare(sql).get(...params);
const all = async (sql, params = []) => db.prepare(sql).all(...params);
let transactionQueue = Promise.resolve();
function transaction(work) {
  const result = transactionQueue.then(async () => {
    await run('BEGIN IMMEDIATE');
    try {
      const value = await work();
      await run('COMMIT');
      return value;
    } catch (error) {
      await run('ROLLBACK');
      throw error;
    }
  });
  transactionQueue = result.catch(() => {});
  return result;
}
const write = (sql, params = []) => transaction(() => run(sql, params));

await run(`CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL DEFAULT '',
  first_name TEXT NOT NULL DEFAULT 'Velox player',
  photo_url TEXT NOT NULL DEFAULT '',
  coins INTEGER NOT NULL DEFAULT 0 CHECK(coins >= 0),
  frozen_coins INTEGER NOT NULL DEFAULT 0 CHECK(frozen_coins >= 0),
  is_banned INTEGER NOT NULL DEFAULT 0,
  last_seen_at INTEGER NOT NULL DEFAULT 0,
  taps_remaining INTEGER NOT NULL DEFAULT 500,
  tap_reset_at INTEGER NOT NULL,
  referral_code TEXT NOT NULL UNIQUE,
  referred_by TEXT,
  referral_count INTEGER NOT NULL DEFAULT 0,
  last_streak_date TEXT NOT NULL DEFAULT '',
  streak_days INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  FOREIGN KEY(referred_by) REFERENCES users(id)
)`);
await run(`CREATE TABLE IF NOT EXISTS channels (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id TEXT NOT NULL UNIQUE,
  username TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT ''
)`);
{
  const columns = await all('PRAGMA table_info(users)');
  if (!columns.some((entry) => entry.name === 'last_seen_at')) {
    await run('ALTER TABLE users ADD COLUMN last_seen_at INTEGER NOT NULL DEFAULT 0');
  }
}
await run(`CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL CHECK(type IN ('channel', 'visit', 'ad')),
  url TEXT NOT NULL,
  channel_id TEXT NOT NULL DEFAULT '',
  reward INTEGER NOT NULL CHECK(reward > 0),
  max_uses INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
)`);
await run(`CREATE TABLE IF NOT EXISTS task_views (
  user_id TEXT NOT NULL,
  task_id INTEGER NOT NULL,
  started_at INTEGER NOT NULL,
  PRIMARY KEY(user_id, task_id),
  FOREIGN KEY(user_id) REFERENCES users(id),
  FOREIGN KEY(task_id) REFERENCES tasks(id)
)`);
await run(`CREATE TABLE IF NOT EXISTS task_completions (
  user_id TEXT NOT NULL,
  task_id INTEGER NOT NULL,
  completed_on TEXT NOT NULL,
  completed_at INTEGER NOT NULL,
  PRIMARY KEY(user_id, task_id, completed_on),
  FOREIGN KEY(user_id) REFERENCES users(id),
  FOREIGN KEY(task_id) REFERENCES tasks(id)
)`);
await run(`CREATE TABLE IF NOT EXISTS promos (
  code TEXT PRIMARY KEY,
  reward INTEGER NOT NULL CHECK(reward > 0),
  max_uses INTEGER NOT NULL CHECK(max_uses > 0),
  used_count INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
)`);
await run(`CREATE TABLE IF NOT EXISTS promo_claims (
  code TEXT NOT NULL,
  user_id TEXT NOT NULL,
  claimed_at INTEGER NOT NULL,
  PRIMARY KEY(code, user_id),
  FOREIGN KEY(code) REFERENCES promos(code),
  FOREIGN KEY(user_id) REFERENCES users(id)
)`);
await run(`CREATE TABLE IF NOT EXISTS withdrawals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  coins INTEGER NOT NULL,
  payout_cipher TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id)
)`);
await run(`CREATE TABLE IF NOT EXISTS auction_listings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  seller_id TEXT NOT NULL,
  buyer_id TEXT,
  coins INTEGER NOT NULL,
  price_uzs INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'UZS',
  note TEXT NOT NULL DEFAULT '',
  payout_cipher TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'listed',
  payment_proof TEXT NOT NULL DEFAULT '',
  dispute_reason TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  FOREIGN KEY(seller_id) REFERENCES users(id),
  FOREIGN KEY(buyer_id) REFERENCES users(id)
)`);
await run(`CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
)`);
await run(`CREATE TABLE IF NOT EXISTS tap_packages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  image_url TEXT NOT NULL DEFAULT '',
  reward_per_tap INTEGER NOT NULL CHECK(reward_per_tap > 0),
  daily_limit INTEGER NOT NULL CHECK(daily_limit > 0),
  price_coins INTEGER NOT NULL CHECK(price_coins > 0),
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
)`);
await run(`CREATE TABLE IF NOT EXISTS coin_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  amount INTEGER NOT NULL,
  kind TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id)
)`);
await run(`CREATE TABLE IF NOT EXISTS admins (
  user_id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK(role IN ('super_admin', 'admin')),
  added_at INTEGER NOT NULL
)`);
await run(`CREATE TABLE IF NOT EXISTS user_bans (
  user_id TEXT PRIMARY KEY,
  reason TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id)
)`);
await run(`CREATE TABLE IF NOT EXISTS trade_ratings (
  listing_id INTEGER NOT NULL,
  rater_id TEXT NOT NULL,
  target_id TEXT NOT NULL,
  score INTEGER NOT NULL CHECK(score BETWEEN 1 AND 5),
  comment TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  PRIMARY KEY(listing_id, rater_id),
  FOREIGN KEY(listing_id) REFERENCES auction_listings(id),
  FOREIGN KEY(rater_id) REFERENCES users(id),
  FOREIGN KEY(target_id) REFERENCES users(id)
)`);
await run(`CREATE TABLE IF NOT EXISTS suspicious_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  reviewed INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id)
)`);

for (const [table, column, definition] of [
  ['channels', 'active', 'INTEGER NOT NULL DEFAULT 1'],
  ['tasks', 'max_uses', 'INTEGER NOT NULL DEFAULT 0'],
  ['auction_listings', 'payment_proof', "TEXT NOT NULL DEFAULT ''"],
  ['auction_listings', 'dispute_reason', "TEXT NOT NULL DEFAULT ''"],
  ['auction_listings', 'currency', "TEXT NOT NULL DEFAULT 'UZS'"],
  ['auction_listings', 'note', "TEXT NOT NULL DEFAULT ''"],
]) {
  const columns = await all(`PRAGMA table_info(${table})`);
  if (!columns.some((entry) => entry.name === column)) {
    await run(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}
await run(
  'UPDATE users SET tap_reset_at = MIN(tap_reset_at, ?) WHERE taps_remaining < 500',
  [Date.now() + 120000],
);
for (const [column, definition] of [
  ['frozen_coins', 'INTEGER NOT NULL DEFAULT 0'],
  ['is_banned', 'INTEGER NOT NULL DEFAULT 0'],
  ['daily_taps_used', 'INTEGER NOT NULL DEFAULT 0'],
  ['daily_tap_date', "TEXT NOT NULL DEFAULT ''"],
  ['active_tap_reward', 'INTEGER NOT NULL DEFAULT 1'],
  ['active_tap_daily_limit', 'INTEGER NOT NULL DEFAULT 250'],
  ['active_tap_package_id', 'INTEGER'],
]) {
  const columns = await all('PRAGMA table_info(users)');
  if (!columns.some((entry) => entry.name === column)) await run(`ALTER TABLE users ADD COLUMN ${column} ${definition}`);
}
await run(
  `UPDATE users SET frozen_coins = COALESCE((
     SELECT SUM(coins) FROM auction_listings
     WHERE auction_listings.seller_id = users.id
       AND auction_listings.status IN ('listed', 'awaiting_payment', 'paid_review', 'disputed')
   ), 0)`,
);
const configuredAdminIds = (process.env.ADMIN_IDS || '').split(',').map((value) => value.trim()).filter(Boolean);
let ownerSetting = await get("SELECT value FROM settings WHERE key = 'owner_id'");
if (!ownerSetting?.value) {
  const existingOwner = await get("SELECT user_id FROM admins WHERE role = 'super_admin' ORDER BY added_at LIMIT 1");
  const existingAdmin = await get('SELECT user_id FROM admins ORDER BY added_at LIMIT 1');
  const initialOwnerId = configuredAdminIds[0] || existingOwner?.user_id || existingAdmin?.user_id || '';
  await run(
    `INSERT INTO settings (key, value) VALUES ('owner_id', ?)
     ON CONFLICT(key) DO UPDATE SET value = CASE WHEN settings.value = '' THEN excluded.value ELSE settings.value END`,
    [initialOwnerId],
  );
  ownerSetting = await get("SELECT value FROM settings WHERE key = 'owner_id'");
}
const adminImport = await get("SELECT value FROM settings WHERE key = 'admin_ids_imported_v1'");
const existingAdmins = await get('SELECT user_id FROM admins LIMIT 1');
if (!adminImport && (configuredAdminIds.length > 0 || existingAdmins)) {
  for (const id of configuredAdminIds) {
    await run(
      `INSERT INTO admins (user_id, role, added_at) VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET role = excluded.role`,
      [id, id === ownerSetting.value ? 'super_admin' : 'admin', Date.now()],
    );
  }
  await run("INSERT INTO settings (key, value) VALUES ('admin_ids_imported_v1', '1')");
}
const ownerId = String(ownerSetting.value || '');
if (ownerId) {
  await run("UPDATE admins SET role = 'admin' WHERE role = 'super_admin' AND user_id != ?", [ownerId]);
  await run(
    `INSERT INTO admins (user_id, role, added_at) VALUES (?, 'super_admin', ?)
     ON CONFLICT(user_id) DO UPDATE SET role = 'super_admin'`,
    [ownerId, Date.now()],
  );
}
const configuredExchangeRate = Number(process.env.UZS_PER_1000_COINS);
const defaultExchangeRate = Number.isSafeInteger(configuredExchangeRate) && configuredExchangeRate > 0
  ? configuredExchangeRate
  : 25;
await run("INSERT OR IGNORE INTO settings (key, value) VALUES ('uzs_per_1000_coins', ?)", [
  String(defaultExchangeRate),
]);
const savedExchangeRate = await get("SELECT value FROM settings WHERE key = 'uzs_per_1000_coins'");
if (Number(savedExchangeRate.value) <= 0) {
  await run("UPDATE settings SET value = ? WHERE key = 'uzs_per_1000_coins'", [String(defaultExchangeRate)]);
}
const exchangeRateMigration = await get("SELECT value FROM settings WHERE key = 'exchange_rate_uzs_per_1000_v2'");
if (!exchangeRateMigration) {
  if (Number(savedExchangeRate.value) === 25000 && !(Number.isSafeInteger(configuredExchangeRate) && configuredExchangeRate > 0)) {
    await run("UPDATE settings SET value = '25' WHERE key = 'uzs_per_1000_coins'");
  }
  await run("INSERT INTO settings (key, value) VALUES ('exchange_rate_uzs_per_1000_v2', '1')");
}
for (const [key, value] of [
  ['tap_reward', '1'],
  ['referral_bonus', '200'],
  ['referral_percent', '5'],
  ['daily_bonus', '30'],
  ['auction_fee_percent', '10'],
  ['auction_min_coins', '1000'],
  ['auction_max_coins', '1000000000'],
  ['maintenance_mode', '0'],
]) {
  await run('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)', [key, value]);
}
const dailyBonusMigration = await get("SELECT value FROM settings WHERE key = 'daily_bonus_30_v1'");
if (!dailyBonusMigration) {
  const savedDailyBonus = await get("SELECT value FROM settings WHERE key = 'daily_bonus'");
  if (Number(savedDailyBonus.value) === 100) {
    await run("UPDATE settings SET value = '30' WHERE key = 'daily_bonus'");
  }
  await run("INSERT INTO settings (key, value) VALUES ('daily_bonus_30_v1', '1')");
}
const referralBonusMigration = await get("SELECT value FROM settings WHERE key = 'referral_bonus_200_v1'");
if (!referralBonusMigration) {
  const savedReferralBonus = await get("SELECT value FROM settings WHERE key = 'referral_bonus'");
  if (Number(savedReferralBonus.value) === 10000) {
    await run("UPDATE settings SET value = '200' WHERE key = 'referral_bonus'");
  }
  await run("INSERT INTO settings (key, value) VALUES ('referral_bonus_200_v1', '1')");
}

const botToken = process.env.BOT_TOKEN || '';
const isDevelopment = process.env.NODE_ENV !== 'production';
const membershipCache = new Map();
const tapRateLimit = new Map();
const suspiciousAlertSent = new Map(); // userId -> lastAlertTime
const transferTracker = new Map();     // userId -> [{from, amount, time}]
const app = express();
app.use(express.json({ limit: '7mb' }));
app.use('/api/tap-package-images', express.static(tapPackageImageDir, {
  dotfiles: 'deny',
  fallthrough: false,
  index: false,
  maxAge: '1d',
}));

function tashkentDate(timestamp = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tashkent',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(timestamp);
  const part = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${part.year}-${part.month}-${part.day}`;
}

function addDays(date, days) {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function makeReferralCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from(crypto.randomBytes(5), (byte) => alphabet[byte % alphabet.length]).join('');
}

function encryptPayout(value) {
  const key = Buffer.from(process.env.PAYOUT_ENCRYPTION_KEY || '', 'base64');
  if (key.length !== 32) {
    const error = new Error('Admin .env faylida 32-byte base64 PAYOUT_ENCRYPTION_KEY sozlanishi kerak.');
    error.status = 503;
    throw error;
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return `${iv.toString('base64')}.${cipher.getAuthTag().toString('base64')}.${encrypted.toString('base64')}`;
}

function decryptPayout(value) {
  const key = Buffer.from(process.env.PAYOUT_ENCRYPTION_KEY || '', 'base64');
  if (key.length !== 32) throw new Error('PAYOUT_ENCRYPTION_KEY is missing or invalid.');
  const [iv, tag, encrypted] = value.split('.').map((part) => Buffer.from(part, 'base64'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}

function verifyInitData(initData) {
  if (!botToken || !initData) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  const authDate = Number(params.get('auth_date'));
  const now = Date.now() / 1000;
  if (!hash || !Number.isFinite(authDate) || authDate > now + 60 || now - authDate > 86400) return null;
  params.delete('hash');
  const dataCheckString = [...params.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest();
  const received = Buffer.from(hash, 'hex');
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) return null;
  try {
    const user = JSON.parse(params.get('user') || 'null');
    return user && Number.isSafeInteger(user.id) ? { user, startParam: params.get('start_param') || '' } : null;
  } catch {
    return null;
  }
}

async function createOrLoadUser(profile, startParam = '') {
  const id = String(profile.id);
  let user = await get('SELECT * FROM users WHERE id = ?', [id]);
  if (user) {
    await write('UPDATE users SET username = ?, first_name = ?, photo_url = ?, last_seen_at = ? WHERE id = ?', [
      profile.username || '',
      profile.first_name || 'Velox player',
      profile.photo_url || '',
      Date.now(),
      id,
    ]);
    return get('SELECT * FROM users WHERE id = ?', [id]);
  }

  const referralCode = startParam.startsWith('ref_') ? startParam.slice(4).toUpperCase() : '';
  const referrer = referralCode ? await get('SELECT id FROM users WHERE referral_code = ?', [referralCode]) : null;
  await transaction(async () => {
    if (await get('SELECT id FROM users WHERE id = ?', [id])) return;
    let code = makeReferralCode();
    while (await get('SELECT id FROM users WHERE referral_code = ?', [code])) code = makeReferralCode();
    const now = Date.now();
    await run(
      `INSERT INTO users (id, username, first_name, photo_url, tap_reset_at, referral_code, referred_by, created_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        profile.username || '',
        profile.first_name || 'Velox player',
        profile.photo_url || '',
        now + 120000,
        code,
        referrer?.id || null,
        now,
        now,
      ],
    );
    if (referrer && referrer.id !== id) {
      const bonus = await setting('referral_bonus', 200);
      await run('UPDATE users SET referral_count = referral_count + 1, coins = coins + ? WHERE id = ?', [bonus, referrer.id]);
      await addLedger(referrer.id, bonus, 'referral', `Taklif qilingan foydalanuvchi: ${id}`);
    }
  });
  return get('SELECT * FROM users WHERE id = ?', [id]);
}

async function setting(key, fallback = 0) {
  const result = await get('SELECT value FROM settings WHERE key = ?', [key]);
  return result ? Number(result.value) : fallback;
}

async function addLedger(userId, amount, kind, details = '') {
  await run(
    'INSERT INTO coin_ledger (user_id, amount, kind, details, created_at) VALUES (?, ?, ?, ?, ?)',
    [userId, amount, kind, details, Date.now()],
  );
}

// --- Admin/Ega ga Telegram xabar yuborish ---
async function notifyAdmins(text) {
  if (!botToken) return;
  try {
    const admins = await all('SELECT user_id FROM admins');
    for (const admin of admins) {
      await telegramCall('sendMessage', {
        chat_id: Number(admin.user_id),
        text,
        parse_mode: 'HTML',
      }).catch(() => {});
    }
  } catch {}
}

// --- Shubhali harakatni qayd etish va xabar yuborish ---
async function flagSuspicious(userId, reason, details = '') {
  const now = Date.now();
  const lastAlert = suspiciousAlertSent.get(userId) || 0;
  // Bir foydalanuvchi uchun 10 daqiqada 1 marta xabar
  if (now - lastAlert < 600000) return;
  suspiciousAlertSent.set(userId, now);
  await run(
    `INSERT INTO suspicious_logs (user_id, reason, details, created_at) VALUES (?, ?, ?, ?)`,
    [userId, reason, details, now],
  ).catch(() => {});
  const user = await get('SELECT username, first_name, referral_code, coins FROM users WHERE id = ?', [userId]).catch(() => null);
  if (!user) return;
  const msg =
    `\u26a0\ufe0f <b>Shubhali harakat aniqlandi!</b>\n\n` +
    `👤 Foydalanuvchi: <b>${user.first_name}</b>${user.username ? ` (@${user.username})` : ''}\n` +
    `🔑 Kod: <code>${user.referral_code}</code>\n` +
    `💰 Balans: <b>${Math.floor(user.coins).toLocaleString('uz-UZ')} coin</b>\n` +
    `📌 Sabab: <b>${reason}</b>\n` +
    (details ? `📋 Tafsilot: ${details}` : '');
  await notifyAdmins(msg);
}

async function awardCoins(userId, amount, kind, details = '') {
  await run('UPDATE users SET coins = coins + ? WHERE id = ?', [amount, userId]);
  await addLedger(userId, amount, kind, details);
  const user = await get('SELECT referred_by FROM users WHERE id = ?', [userId]);
  if (user?.referred_by && amount > 0) {
    const percent = await setting('referral_percent', 5);
    const bonus = Math.floor(amount * percent / 100);
    if (bonus > 0) {
      await run('UPDATE users SET coins = coins + ? WHERE id = ?', [bonus, user.referred_by]);
      await addLedger(user.referred_by, bonus, 'referral_commission', `Taklif qilingan do‘st daromadi: ${userId}`);
    }
  }
}

async function resolveUser(req, res) {
  let user;
  if (botToken) {
    const verified = verifyInitData(req.get('x-telegram-init-data') || '');
    if (!verified) {
      res.status(401).json({ error: 'Telegram foydalanuvchisi tasdiqlanmadi. Bot ichidan qayta kiring.' });
      return null;
    }
    user = await createOrLoadUser(verified.user, verified.startParam);
  } else if (!isDevelopment) {
    res.status(503).json({ error: 'Telegram bot tokeni sozlanmagan.' });
    return null;
  } else {
    const demoId = String(req.get('x-demo-user') || 'velox-demo');
    user = await createOrLoadUser({ id: demoId, first_name: 'Demo player', username: 'velox_demo' });
  }
  if (user.is_banned) {
    res.status(403).json({ error: 'Hisobingiz bloklangan. Administrator bilan bog‘laning.' });
    return null;
  }
  if (await setting('maintenance_mode') === 1) {
    res.status(503).json({ error: 'Texnik tanaffus. Iltimos, keyinroq qayta urinib ko‘ring.' });
    return null;
  }
  return user;
}

async function telegramCall(method, body) {
  if (!botToken) return null;
  const response = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error(result.description || `Telegram ${method} failed`);
  return result.result;
}

async function isMember(userId, channel) {
  if (!botToken) return false;
  const numericUserId = Number(userId);
  if (!Number.isSafeInteger(numericUserId)) throw new Error('Telegram user ID noto‘g‘ri.');
  const member = await telegramCall('getChatMember', { chat_id: channel.chat_id, user_id: numericUserId });
  return ['creator', 'administrator', 'member'].includes(member.status)
    || (member.status === 'restricted' && member.is_member === true);
}

async function missingChannels(user, force = false) {
  const cached = membershipCache.get(user.id);
  if (!force && cached && cached.expiresAt > Date.now()) return cached.missing;
  const channels = await all('SELECT id, chat_id, username, title FROM channels WHERE active = 1 ORDER BY id');
  const result = [];
  for (const channel of channels) {
    result.push({ ...channel, joined: await isMember(user.id, channel) });
  }
  const missing = result.filter((channel) => !channel.joined);
  membershipCache.set(user.id, { missing, expiresAt: Date.now() + 15000 });
  return missing;
}

async function requireSubscriptions(user, res) {
  if ((await missingChannels(user)).length) {
    res.status(403).json({ error: 'Avval majburiy kanallarga obuna bo‘ling.' });
    return false;
  }
  return true;
}

function route(handler) {
  return (req, res) => Promise.resolve(handler(req, res)).catch((error) => {
    console.error(`${req.method} ${req.path}:`, error);
    if (!res.headersSent) {
      res.status(error.status || 500).json({ error: error.status ? error.message : 'Serverda xatolik yuz berdi.' });
    }
  });
}

function requireAdmin(req, res, next) {
  const verified = verifyInitData(req.get('x-telegram-init-data') || '');
  if (!verified) return res.status(401).json({ error: 'Admin uchun Telegram orqali tasdiqlash talab qilinadi.' });
  const id = String(verified.user.id);
  Promise.all([
    get('SELECT role FROM admins WHERE user_id = ?', [id]),
    get("SELECT value FROM settings WHERE key = 'owner_id'"),
  ]).then(([admin, owner]) => {
    if (!admin) return res.status(403).json({ error: 'Admin ruxsati yo‘q.' });
    req.admin = { id, role: owner?.value === id ? 'super_admin' : admin.role };
    return next();
  }).catch(next);
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, telegramAuthConfigured: Boolean(botToken), time: Date.now() });
});

app.get('/api/bootstrap', route(async (req, res) => {
  const user = await resolveUser(req, res);
  if (!user) return;
  const channels = await missingChannels(user, true);
  const today = tashkentDate();
  const ads = await get(
    `SELECT COUNT(*) AS count FROM task_completions c
     JOIN tasks t ON t.id = c.task_id
     WHERE c.user_id = ? AND c.completed_on = ? AND t.type = 'ad'`,
    [user.id, today],
  );
  const tapPackages = await all(
    'SELECT id, title, image_url, reward_per_tap, daily_limit, price_coins FROM tap_packages WHERE active = 1 ORDER BY price_coins, id',
  );
  const rate = await setting('uzs_per_1000_coins');
  const botUsername = (process.env.BOT_USERNAME || '').replace(/^@/, '');
  const referralLink = botUsername ? `https://t.me/${botUsername}?startapp=ref_${user.referral_code}` : '';
  res.json({
    user: {
      id: user.id,
      username: user.username,
      firstName: user.first_name,
      photoUrl: user.photo_url,
      coins: user.coins,
      frozenCoins: user.frozen_coins,
      dailyTapsUsed: user.daily_tap_date === today ? user.daily_taps_used : 0,
      dailyTapLimit: user.active_tap_daily_limit,
      dailyTapDate: today,
      tapReward: user.active_tap_reward,
      activeTapPackageId: user.active_tap_package_id,
      referralCode: user.referral_code,
      referralCount: user.referral_count,
      streakDays: user.streak_days,
      lastStreakDate: user.last_streak_date,
    },
    missingChannels: channels,
    adsToday: ads.count,
    rateUzsPer1000Coins: rate,
    referralBonus: await setting('referral_bonus', 200),
    referralPercent: await setting('referral_percent', 5),
    dailyBonus: await setting('daily_bonus', 30),
    tapPackages,
    referralLink,
    dailyClaimedToday: user.last_streak_date === today,
  });
}));

app.post('/api/channels/check', route(async (req, res) => {
  const user = await resolveUser(req, res);
  if (!user) return;
  const missing = await missingChannels(user, true);
  res.json({ joined: missing.length === 0, missingChannels: missing });
}));

app.get('/api/leaderboard', route(async (req, res) => {
  const user = await resolveUser(req, res);
  if (!user) return;
  const referrals = req.query.type === 'referrals';
  const limit = req.query.limit === '100' ? 100 : 20;
  const rows = await all(
    `SELECT id, username, first_name, coins, referral_count
     FROM users WHERE is_banned = 0
     ORDER BY ${referrals ? 'referral_count' : 'coins'} DESC, created_at ASC LIMIT ?`,
    [limit],
  );
  res.json({
    type: referrals ? 'referrals' : 'coins',
    users: rows.map((row, index) => ({
      rank: index + 1,
      id: row.id,
      username: row.username,
      firstName: row.first_name,
      coins: row.coins,
      referralCount: row.referral_count,
      isMe: row.id === user.id,
    })),
  });
}));

app.get('/api/history', route(async (req, res) => {
  const user = await resolveUser(req, res);
  if (!user) return;
  const [ledger, trades, withdrawals] = await Promise.all([
    all(
      `SELECT id, amount, kind, details, created_at FROM coin_ledger
       WHERE user_id = ? AND kind NOT IN ('tap', 'withdrawal', 'p2p_sale') ORDER BY id DESC LIMIT 100`,
      [user.id],
    ),
    all(
      `SELECT l.id, l.coins, l.price_uzs, l.currency, l.status, l.created_at, l.dispute_reason,
       CASE WHEN l.seller_id = ? THEN 'seller' ELSE 'buyer' END AS role,
       EXISTS(SELECT 1 FROM trade_ratings r WHERE r.listing_id = l.id AND r.rater_id = ?) AS rated
       FROM auction_listings l WHERE l.seller_id = ? OR l.buyer_id = ? ORDER BY l.id DESC LIMIT 100`,
      [user.id, user.id, user.id, user.id],
    ),
    all(
      'SELECT id, coins, status, created_at FROM withdrawals WHERE user_id = ? ORDER BY id DESC LIMIT 100',
      [user.id],
    ),
  ]);
  const withdrawalStatus = { pending: 'Kutilmoqda', paid: 'To‘landi', rejected: 'Rad etildi' };
  const transactions = [
    ...ledger,
    ...withdrawals.map((item) => ({
      id: `withdrawal-${item.id}`,
      amount: -item.coins,
      kind: 'withdrawal',
      details: `So‘rov #${item.id} · ${withdrawalStatus[item.status] || item.status}`,
      created_at: item.created_at,
    })),
  ].sort((left, right) => right.created_at - left.created_at).slice(0, 100);
  res.json({ transactions, trades });
}));

app.get('/api/tasks', route(async (req, res) => {
  const user = await resolveUser(req, res);
  if (!user) return;
  if (!await requireSubscriptions(user, res)) return;
  const today = tashkentDate();
  const tasks = await all(
    `SELECT t.id, t.title, t.description, t.type, t.url, t.channel_id, t.reward,
       EXISTS(SELECT 1 FROM task_completions c
         WHERE c.task_id = t.id AND c.user_id = ? AND
           (c.completed_on = ? OR t.type != 'ad')) AS completed
     FROM tasks t WHERE t.active = 1 ORDER BY t.id DESC`,
    [user.id, today],
  );
  res.json({ tasks });
}));

app.post('/api/tasks/:id/start', route(async (req, res) => {
  const user = await resolveUser(req, res);
  if (!user) return;
  if (!await requireSubscriptions(user, res)) return;
  const task = await get('SELECT id, type, url, max_uses FROM tasks WHERE id = ? AND active = 1', [req.params.id]);
  if (!task) return res.status(404).json({ error: 'Vazifa topilmadi.' });
  const today = tashkentDate();
  const completed = await get(
    `SELECT task_id FROM task_completions WHERE task_id = ? AND user_id = ?
     AND (completed_on = ? OR ? != 'ad')`,
    [task.id, user.id, today, task.type],
  );
  if (completed) return res.status(400).json({ error: 'Bu vazifa allaqachon bajarilgan.' });
  if (task.max_uses > 0) {
    const count = await get('SELECT COUNT(*) AS count FROM task_completions WHERE task_id = ?', [task.id]);
    if (count.count >= task.max_uses) return res.status(400).json({ error: 'Bu vazifaning bajarish limiti tugagan.' });
  }
  await write(
    `INSERT INTO task_views (user_id, task_id, started_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id, task_id) DO UPDATE SET started_at = excluded.started_at`,
    [user.id, task.id, Date.now()],
  );
  res.json({ url: task.url });
}));

app.post('/api/tasks/:id/complete', route(async (req, res) => {
  const user = await resolveUser(req, res);
  if (!user) return;
  if (!await requireSubscriptions(user, res)) return;
  const task = await get('SELECT * FROM tasks WHERE id = ? AND active = 1', [req.params.id]);
  if (!task) return res.status(404).json({ error: 'Vazifa topilmadi.' });
  const today = tashkentDate();
  const previous = await get(
    `SELECT task_id FROM task_completions WHERE task_id = ? AND user_id = ?
     AND (completed_on = ? OR ? != 'ad')`,
    [task.id, user.id, today, task.type],
  );
  if (previous) return res.status(400).json({ error: 'Bu vazifa allaqachon bajarilgan.' });
  if (task.max_uses > 0) {
    const count = await get('SELECT COUNT(*) AS count FROM task_completions WHERE task_id = ?', [task.id]);
    if (count.count >= task.max_uses) return res.status(400).json({ error: 'Bu vazifaning bajarish limiti tugagan.' });
  }
  if (task.type === 'channel') {
    if (!botToken) return res.status(503).json({ error: 'Kanal a’zoligini tekshirish uchun bot tokeni kerak.' });
    const joined = await isMember(user.id, { chat_id: task.channel_id });
    if (!joined) return res.status(403).json({ error: 'Avval kanalga obuna bo‘ling.' });
  } else {
    const view = await get('SELECT started_at FROM task_views WHERE user_id = ? AND task_id = ?', [user.id, task.id]);
    if (!view || Date.now() - view.started_at < 10000) {
      return res.status(400).json({ error: 'Vazifani kamida 10 soniya ochiq qoldiring.' });
    }
  }
  await transaction(async () => {
    const alreadyCompleted = await get(
      `SELECT task_id FROM task_completions WHERE task_id = ? AND user_id = ?
       AND (completed_on = ? OR ? != 'ad')`,
      [task.id, user.id, today, task.type],
    );
    if (alreadyCompleted) {
      const error = new Error('Bu vazifa allaqachon bajarilgan.');
      error.status = 400;
      throw error;
    }
    if (task.max_uses > 0) {
      const count = await get('SELECT COUNT(*) AS count FROM task_completions WHERE task_id = ?', [task.id]);
      if (count.count >= task.max_uses) {
        const error = new Error('Bu vazifaning bajarish limiti tugagan.');
        error.status = 400;
        throw error;
      }
    }
    await run(
      'INSERT INTO task_completions (user_id, task_id, completed_on, completed_at) VALUES (?, ?, ?, ?)',
      [user.id, task.id, today, Date.now()],
    );
    await awardCoins(user.id, task.reward, 'task', `Vazifa #${task.id}`);
    await run('DELETE FROM task_views WHERE user_id = ? AND task_id = ?', [user.id, task.id]);
  });
  const updated = await get('SELECT coins FROM users WHERE id = ?', [user.id]);
  res.json({ coins: updated.coins, reward: task.reward });
}));

app.post('/api/tap', route(async (req, res) => {
  const user = await resolveUser(req, res);
  if (!user) return;
  if (!await requireSubscriptions(user, res)) return;
  const tapTimes = (tapRateLimit.get(user.id) || []).filter((time) => Date.now() - time < 1000);
  if (tapTimes.length >= 8) {
    await flagSuspicious(user.id, 'Haddan ziyod tez tap', `1 soniyada ${tapTimes.length + 1} ta tap`);
    return res.status(429).json({ error: 'Juda tez bosyapsiz. Bir oz sekinroq urinib ko‘ring.' });
  }
  tapTimes.push(Date.now());
  tapRateLimit.set(user.id, tapTimes);
  const updated = await transaction(async () => {
    const current = await get(
      'SELECT daily_taps_used, daily_tap_date, active_tap_reward, active_tap_daily_limit FROM users WHERE id = ?',
      [user.id],
    );
    const today = tashkentDate();
    const tapsUsed = current.daily_tap_date === today ? current.daily_taps_used : 0;
    const reward = current.active_tap_reward;
    if (tapsUsed + reward > current.active_tap_daily_limit) return null;
    await run(
      'UPDATE users SET daily_taps_used = ?, daily_tap_date = ? WHERE id = ?',
      [tapsUsed + reward, today, user.id],
    );
    await awardCoins(user.id, reward, 'tap', 'Tangani bosish');
    const updatedUser = await get('SELECT coins FROM users WHERE id = ?', [user.id]);
    return {
      coins: updatedUser.coins,
      daily_taps_used: tapsUsed + reward,
      daily_tap_limit: current.active_tap_daily_limit,
      daily_tap_date: today,
      reward,
    };
  });
  if (!updated) return res.status(429).json({ error: 'Bugungi bosish limitingiz tugadi. Limit ertaga yangilanadi.' });
  res.json(updated);
}));

app.post('/api/tap-packages/:id/purchase', route(async (req, res) => {
  const user = await resolveUser(req, res);
  if (!user) return;
  if (!await requireSubscriptions(user, res)) return;
  const packageId = Number(req.params.id);
  if (!Number.isSafeInteger(packageId) || packageId < 1) {
    return res.status(400).json({ error: 'Tarif raqami noto‘g‘ri.' });
  }
  const result = await transaction(async () => {
    const tapPackage = await get('SELECT * FROM tap_packages WHERE id = ? AND active = 1', [packageId]);
    if (!tapPackage) return { error: 'Bu tarif hozir mavjud emas.' };
    const current = await get(
      'SELECT coins, daily_taps_used, daily_tap_date, active_tap_package_id FROM users WHERE id = ?',
      [user.id],
    );
    if (Number(current.active_tap_package_id) === tapPackage.id) {
      return { error: 'Bu tarif sizda allaqachon faol.' };
    }
    if (current.coins < tapPackage.price_coins) return { error: 'Coin balansingiz tarifni sotib olish uchun yetarli emas.' };
    const today = tashkentDate();
    const tapsUsed = current.daily_tap_date === today ? current.daily_taps_used : 0;
    const debit = await run(
      `UPDATE users SET coins = coins - ?, active_tap_reward = ?, active_tap_daily_limit = ?,
       active_tap_package_id = ?, daily_taps_used = ?, daily_tap_date = ?
       WHERE id = ? AND coins >= ?`,
      [
        tapPackage.price_coins,
        tapPackage.reward_per_tap,
        tapPackage.daily_limit,
        tapPackage.id,
        tapsUsed,
        today,
        user.id,
        tapPackage.price_coins,
      ],
    );
    if (!debit.changes) return { error: 'Coin balansingiz tarifni sotib olish uchun yetarli emas.' };
    await addLedger(user.id, -tapPackage.price_coins, 'tap_package_purchase', `Kuchaytirish: ${tapPackage.title}`);
    const updatedUser = await get('SELECT coins FROM users WHERE id = ?', [user.id]);
    return {
      coins: updatedUser.coins,
      tapReward: tapPackage.reward_per_tap,
      dailyTapLimit: tapPackage.daily_limit,
      dailyTapsUsed: tapsUsed,
      activeTapPackageId: tapPackage.id,
    };
  });
  if (result.error) return res.status(400).json({ error: result.error });
  res.json(result);
}));

app.post('/api/daily/claim', route(async (req, res) => {
  const user = await resolveUser(req, res);
  if (!user) return;
  if (!await requireSubscriptions(user, res)) return;
  const today = tashkentDate();
  if (user.last_streak_date === today) return res.status(400).json({ error: 'Bugungi bonus allaqachon olindi.' });
  const streakDays = user.last_streak_date === addDays(today, -1) ? user.streak_days + 1 : 1;
  const reward = await setting('daily_bonus', 30);
  const result = await transaction(async () => {
    const updated = await run(
      'UPDATE users SET streak_days = ?, last_streak_date = ? WHERE id = ? AND last_streak_date != ?',
      [streakDays, today, user.id, today],
    );
    if (updated.changes) await awardCoins(user.id, reward, 'daily_bonus', 'Kunlik bonus');
    return updated;
  });
  if (!result.changes) return res.status(400).json({ error: 'Bugungi bonus allaqachon olindi.' });
  const updated = await get('SELECT coins FROM users WHERE id = ?', [user.id]);
  res.json({ coins: updated.coins, reward, streakDays });
}));

app.post('/api/promos/redeem', route(async (req, res) => {
  const user = await resolveUser(req, res);
  if (!user) return;
  if (!await requireSubscriptions(user, res)) return;
  const code = String(req.body?.code || '').trim().toUpperCase();
  if (!/^[A-Z0-9_-]{3,32}$/.test(code)) return res.status(400).json({ error: 'Promokod formati noto‘g‘ri.' });
  const result = await transaction(async () => {
    const promo = await get('SELECT * FROM promos WHERE code = ? AND active = 1', [code]);
    if (!promo || (promo.expires_at && promo.expires_at < Date.now()) || promo.used_count >= promo.max_uses) {
      return { error: 'Promokod yaroqsiz yoki limiti tugagan.' };
    }
    const previous = await get('SELECT code FROM promo_claims WHERE code = ? AND user_id = ?', [code, user.id]);
    if (previous) return { error: 'Bu promokod siz tomondan oldin ishlatilgan.' };
    const update = await run('UPDATE promos SET used_count = used_count + 1 WHERE code = ? AND used_count < max_uses', [code]);
    if (!update.changes) return { error: 'Promokod limiti tugagan.' };
    await run('INSERT INTO promo_claims (code, user_id, claimed_at) VALUES (?, ?, ?)', [code, user.id, Date.now()]);
    await awardCoins(user.id, promo.reward, 'promo', `Promokod: ${code}`);
    return { reward: promo.reward };
  });
  if (result.error) return res.status(400).json(result);
  const updated = await get('SELECT coins FROM users WHERE id = ?', [user.id]);
  res.json({ ...result, coins: updated.coins });
}));

app.post('/api/transfer', route(async (req, res) => {
  const user = await resolveUser(req, res);
  if (!user) return;
  if (!await requireSubscriptions(user, res)) return;
  const code = String(req.body?.code || '').trim().toUpperCase();
  const amount = Number(req.body?.amount);
  if (!/^[A-Z0-9]{5}$/.test(code) || !Number.isSafeInteger(amount) || amount <= 0) {
    return res.status(400).json({ error: 'Kod 5 ta belgi, tanga miqdori esa musbat butun son bo‘lishi kerak.' });
  }
  const recipient = await get('SELECT id FROM users WHERE referral_code = ?', [code]);
  if (!recipient) return res.status(404).json({ error: 'Bunday kodli foydalanuvchi topilmadi.' });
  if (recipient.id === user.id) return res.status(400).json({ error: 'O‘zingizga tanga yubora olmaysiz.' });
  // Anti-cheat: bir hisobga 5+ kishi coin yuborsa shubhali
  const senders = transferTracker.get(recipient.id) || [];
  const recentSenders = senders.filter((s) => Date.now() - s.time < 86400000); // 24 soat
  const uniqueSenders = new Set(recentSenders.map((s) => s.from));
  uniqueSenders.add(user.id);
  recentSenders.push({ from: user.id, amount, time: Date.now() });
  transferTracker.set(recipient.id, recentSenders.slice(-50));
  if (uniqueSenders.size >= 5) {
    await flagSuspicious(
      recipient.id,
      '5+ kishi coin yubordi',
      `24 soatda ${uniqueSenders.size} ta turli foydalanuvchi coin yubordi`,
    );
  }
  await transaction(async () => {
    const debit = await run('UPDATE users SET coins = coins - ? WHERE id = ? AND coins >= ?', [amount, user.id, amount]);
    if (!debit.changes) {
      const error = new Error('Tangangiz yetarli emas.');
      error.status = 400;
      throw error;
    }
    await run('UPDATE users SET coins = coins + ? WHERE id = ?', [amount, recipient.id]);
    await addLedger(user.id, -amount, 'transfer_sent', `Foydalanuvchi: ${recipient.id}`);
    await addLedger(recipient.id, amount, 'transfer_received', `Foydalanuvchi: ${user.id}`);
  });
  const updated = await get('SELECT coins FROM users WHERE id = ?', [user.id]);
  res.json({ coins: updated.coins, sent: amount });
}));

app.post('/api/withdrawals', route(async (req, res) => {
  const user = await resolveUser(req, res);
  if (!user) return;
  if (!await requireSubscriptions(user, res)) return;
  const coins = Number(req.body?.coins);
  const payoutType = String(req.body?.payout?.type || '');
  const payoutNumber = String(req.body?.payout?.number || '').trim();
  const payoutHolder = String(req.body?.payout?.holderName || '').trim();
  const normalizedPayoutNumber = payoutNumber.replace(/[\s()-]/g, '');
  if (!Number.isSafeInteger(coins) || coins < 2000000 || coins > user.coins) {
    return res.status(400).json({ error: 'Yechish uchun kamida 2 000 000 tanga kerak; so‘ralgan summa balansdan oshmasin.' });
  }
  const validPayoutNumber = payoutType === 'card'
    ? /^\d{16,19}$/.test(normalizedPayoutNumber)
    : payoutType === 'phone' && /^\+?\d{9,15}$/.test(normalizedPayoutNumber);
  if (!validPayoutNumber || payoutHolder.length < 3 || payoutHolder.length > 80) {
    return res.status(400).json({ error: 'Karta/telefon raqami yoki egasining ism-familiyasini tekshiring.' });
  }
  const rate = Number((await get("SELECT value FROM settings WHERE key = 'uzs_per_1000_coins'"))?.value || 0);
  if (!Number.isFinite(rate) || rate <= 0) return res.status(503).json({ error: 'Admin hali tangani UZS kursini sozlamagan.' });
  const payout = `${payoutType === 'card' ? 'Karta' : 'Telefon'}: ${payoutNumber} · Kimning nomida: ${payoutHolder}`;
  const encrypted = encryptPayout(payout);
  const payoutUzs = Math.floor(coins / 1000 * rate);
  const id = await transaction(async () => {
    const debit = await run('UPDATE users SET coins = coins - ? WHERE id = ? AND coins >= ?', [coins, user.id, coins]);
    if (!debit.changes) {
      const error = new Error('Balans o‘zgardi, sahifani yangilab qayta urinib ko‘ring.');
      error.status = 400;
      throw error;
    }
    const inserted = await run(
      'INSERT INTO withdrawals (user_id, coins, payout_cipher, created_at) VALUES (?, ?, ?, ?)',
      [user.id, coins, encrypted, Date.now()],
    );
    await addLedger(user.id, -coins, 'withdrawal', `Yechish so‘rovi #${inserted.lastID}`);
    return inserted.lastID;
  });
  res.json({ id, coins, payoutUzs, status: 'pending' });
}));

app.get('/api/auction', route(async (req, res) => {
  const user = await resolveUser(req, res);
  if (!user) return;
  if (!await requireSubscriptions(user, res)) return;
  const listings = await all(
    `SELECT l.id, l.seller_id, l.coins, l.price_uzs, l.currency, l.note, l.status, l.created_at,
       u.username AS seller_username, u.first_name AS seller_name,
       (SELECT COUNT(*) FROM auction_listings completed WHERE completed.seller_id = u.id AND completed.status = 'completed') AS seller_trades,
       (SELECT AVG(score) FROM trade_ratings WHERE target_id = u.id) AS seller_rating,
       (SELECT COUNT(*) FROM trade_ratings WHERE target_id = u.id) AS seller_rating_count
     FROM auction_listings l JOIN users u ON u.id = l.seller_id
     WHERE l.status = 'listed' ORDER BY l.created_at DESC`,
  );
  const mine = await all(
    `SELECT id, seller_id, buyer_id, coins, price_uzs, currency, status, created_at, dispute_reason,
       CASE WHEN seller_id = ? THEN 'seller' ELSE 'buyer' END AS role
     FROM auction_listings WHERE (seller_id = ? OR buyer_id = ?) AND status != 'completed' ORDER BY created_at DESC`,
    [user.id, user.id, user.id],
  );
  res.json({ listings, mine });
}));

app.post('/api/auction/:id/rating', route(async (req, res) => {
  const user = await resolveUser(req, res);
  if (!user) return;
  const score = Number(req.body?.score);
  const comment = String(req.body?.comment || '').trim();
  if (!Number.isSafeInteger(score) || score < 1 || score > 5 || comment.length > 300) {
    return res.status(400).json({ error: 'Baho 1–5 oralig‘ida bo‘lishi kerak.' });
  }
  const result = await transaction(async () => {
    const listing = await get(
      `SELECT seller_id, buyer_id, status FROM auction_listings
       WHERE id = ? AND (seller_id = ? OR buyer_id = ?)`,
      [req.params.id, user.id, user.id],
    );
    if (!listing || listing.status !== 'completed') return { error: 'Faqat yakunlangan savdoni baholash mumkin.' };
    const targetId = listing.seller_id === user.id ? listing.buyer_id : listing.seller_id;
    if (!targetId) return { error: 'Savdo qatnashchisi topilmadi.' };
    try {
      await run(
        `INSERT INTO trade_ratings (listing_id, rater_id, target_id, score, comment, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [req.params.id, user.id, targetId, score, comment, Date.now()],
      );
    } catch (error) {
      if (String(error.message).includes('UNIQUE')) return { error: 'Bu savdoga baho bergansiz.' };
      throw error;
    }
    return { ok: true };
  });
  if (result.error) return res.status(400).json(result);
  res.json(result);
}));

app.post('/api/auction', route(async (req, res) => {
  const user = await resolveUser(req, res);
  if (!user) return;
  if (!await requireSubscriptions(user, res)) return;
  const coins = Number(req.body?.coins);
  const priceUzs = Number(req.body?.priceUzs);
  const payout = String(req.body?.payout || '').trim();
  const currency = String(req.body?.currency || 'UZS');
  const note = String(req.body?.note || '').trim();
  const minCoins = await setting('auction_min_coins', 1000);
  const maxCoins = await setting('auction_max_coins', 1000000000);
  if (!Number.isSafeInteger(coins) || coins < minCoins || coins > maxCoins || coins > user.coins) {
    return res.status(400).json({ error: `Sotiladigan miqdor ${minCoins.toLocaleString('uz-UZ')}–${maxCoins.toLocaleString('uz-UZ')} coin oralig‘ida bo‘lishi kerak.` });
  }
  if (!Number.isSafeInteger(priceUzs) || priceUzs < 1000 || priceUzs > 1000000000) {
    return res.status(400).json({ error: 'Narx kamida 1 000 bo‘lishi kerak.' });
  }
  if (!['UZS', 'USD', 'RUB', 'USDT'].includes(currency)) return res.status(400).json({ error: 'Valyutani tanlang.' });
  if (payout.length < 8 || payout.length > 120 || note.length > 300) return res.status(400).json({ error: 'To‘lov ma’lumoti yoki izohni tekshiring.' });
  const encrypted = encryptPayout(payout);
  const listingId = await transaction(async () => {
    const debit = await run('UPDATE users SET coins = coins - ? WHERE id = ? AND coins >= ?', [coins, user.id, coins]);
    if (!debit.changes) {
      const error = new Error('Balans o‘zgardi, sahifani yangilang.');
      error.status = 400;
      throw error;
    }
    await run('UPDATE users SET frozen_coins = frozen_coins + ? WHERE id = ?', [coins, user.id]);
    const listing = await run(
      `INSERT INTO auction_listings (seller_id, coins, price_uzs, currency, note, payout_cipher, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [user.id, coins, priceUzs, currency, note, encrypted, Date.now()],
    );
    await addLedger(user.id, -coins, 'auction_escrow', `E’lon #${listing.lastID}`);
    return listing.lastID;
  });
  res.json({ id: listingId, status: 'listed' });
}));

app.post('/api/auction/:id/buy', route(async (req, res) => {
  const user = await resolveUser(req, res);
  if (!user) return;
  if (!await requireSubscriptions(user, res)) return;
  const result = await transaction(async () => {
    const listing = await get('SELECT * FROM auction_listings WHERE id = ?', [req.params.id]);
    if (!listing || listing.status !== 'listed') return { error: 'E’lon endi mavjud emas.' };
    if (listing.seller_id === user.id) return { error: 'O‘z e’loningizni xarid qila olmaysiz.' };
    const update = await run(
      `UPDATE auction_listings SET buyer_id = ?, status = 'awaiting_payment'
       WHERE id = ? AND status = 'listed'`,
      [user.id, listing.id],
    );
    if (!update.changes) return { error: 'Boshqa foydalanuvchi bu e’lonni oldi.' };
    return {
      listingId: listing.id,
      priceUzs: listing.price_uzs,
      currency: listing.currency,
      payout: decryptPayout(listing.payout_cipher),
      status: 'awaiting_payment',
    };
  });
  if (result.error) return res.status(400).json(result);
  res.json(result);
}));

app.post('/api/auction/:id/proof', route(async (req, res) => {
  const user = await resolveUser(req, res);
  if (!user) return;
  if (!await requireSubscriptions(user, res)) return;
  const proof = String(req.body?.proof || '');
  const proofMatch = proof.match(/^data:(image\/(jpeg|png|webp)|application\/pdf);base64,([A-Za-z0-9+/=]+)$/);
  if (!proofMatch || Buffer.from(proofMatch[3], 'base64').length > 5 * 1024 * 1024) {
    return res.status(400).json({ error: 'To‘lov cheki JPG, PNG, WEBP yoki PDF bo‘lishi va 5 MB dan oshmasligi kerak.' });
  }
  const proofCipher = encryptPayout(proof);
  const result = await write(
    `UPDATE auction_listings SET payment_proof = ?, status = 'paid_review'
     WHERE id = ? AND buyer_id = ? AND status = 'awaiting_payment'`,
    [proofCipher, req.params.id, user.id],
  );
  if (!result.changes) return res.status(400).json({ error: 'Chek yuborish uchun faol buyurtma topilmadi.' });
  res.json({ status: 'paid_review' });
}));

app.post('/api/auction/:id/dispute', route(async (req, res) => {
  const user = await resolveUser(req, res);
  if (!user) return;
  if (!await requireSubscriptions(user, res)) return;
  const reason = String(req.body?.reason || '').trim();
  if (reason.length < 5 || reason.length > 500) {
    return res.status(400).json({ error: 'Nizo sababini 5–500 belgi oralig‘ida yozing.' });
  }
  const result = await write(
    `UPDATE auction_listings SET status = 'disputed', dispute_reason = ?
     WHERE id = ? AND (buyer_id = ? OR seller_id = ?) AND status IN ('awaiting_payment', 'paid_review')`,
    [reason, req.params.id, user.id, user.id],
  );
  if (!result.changes) return res.status(400).json({ error: 'Nizo ochish uchun faol savdo topilmadi.' });
  res.json({ status: 'disputed' });
}));

app.post('/api/auction/:id/cancel', route(async (req, res) => {
  const user = await resolveUser(req, res);
  if (!user) return;
  if (!await requireSubscriptions(user, res)) return;
  const result = await transaction(async () => {
    const listing = await get('SELECT * FROM auction_listings WHERE id = ?', [req.params.id]);
    if (!listing) {
      return { error: 'Bu e’lonni bekor qilib bo‘lmaydi.' };
    }
    if (listing.buyer_id === user.id && listing.status === 'awaiting_payment') {
      await run(
        `UPDATE auction_listings SET status = 'cancelled'
         WHERE id = ? AND buyer_id = ? AND status = 'awaiting_payment'`,
        [listing.id, user.id],
      );
      const nextListing = await run(
        `INSERT INTO auction_listings
         (seller_id, coins, price_uzs, currency, note, payout_cipher, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [listing.seller_id, listing.coins, listing.price_uzs, listing.currency, listing.note, listing.payout_cipher, Date.now()],
      );
      return { status: 'listed', listingId: nextListing.lastID };
    }
    if (listing.seller_id !== user.id || listing.status !== 'listed') {
      return { error: 'Bu e’lonni bekor qilib bo‘lmaydi.' };
    }
    await run("UPDATE auction_listings SET status = 'cancelled' WHERE id = ?", [listing.id]);
    await run('UPDATE users SET coins = coins + ?, frozen_coins = frozen_coins - ? WHERE id = ?', [listing.coins, listing.coins, user.id]);
    await addLedger(user.id, listing.coins, 'auction_refund', `E’lon #${listing.id} bekor qilindi`);
    return { status: 'cancelled' };
  });
  if (result.error) return res.status(400).json(result);
  res.json(result);
}));

app.use('/api/admin', requireAdmin);

// --- Shubhalilar ro'yxati ---
app.get('/api/admin/suspicious', route(async (req, res) => {
  const logs = await all(
    `SELECT s.id, s.user_id, s.reason, s.details, s.reviewed, s.created_at,
       u.username, u.first_name, u.referral_code, u.coins
     FROM suspicious_logs s JOIN users u ON u.id = s.user_id
     ORDER BY s.created_at DESC LIMIT 200`,
  );
  res.json({ logs });
}));

app.post('/api/admin/suspicious/:id/review', route(async (req, res) => {
  await write('UPDATE suspicious_logs SET reviewed = 1 WHERE id = ?', [req.params.id]);
  res.json({ ok: true });
}));

// --- Foydalanuvchiga ogohlantirish yuborish ---
app.post('/api/admin/users/:id/warn', route(async (req, res) => {
  const user = await get('SELECT id, first_name, referral_code FROM users WHERE id = ?', [req.params.id]);
  if (!user) return res.status(404).json({ error: 'Foydalanuvchi topilmadi.' });
  if (!botToken) return res.status(503).json({ error: 'Bot token sozlanmagan.' });
  const msg =
    `⚠️ <b>Ogohlantirish!</b>\n\n` +
    `Hisobingizda shubhali harakatlar aniqlandi.\n\n` +
    `Agar bu holat davom etsa, Telegram bot tomonidan cheklovlar qo\u02bbllanishi mumkin.\n\n` +
    `Iltimos, qoidalarga rioya qiling.`;
  try {
    await telegramCall('sendMessage', { chat_id: Number(user.id), text: msg, parse_mode: 'HTML' });
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Xabar yuborilmadi: ' + e.message });
  }
}));

// --- Ega o'ziga coin olishi (foydalanuvchi tarixida ko'rinmaydi) ---
app.post('/api/admin/coins/take', route(async (req, res) => {
  // Ega ham, admin ham ishlatishi mumkin
  const referralCode = String(req.body?.referralCode || '').trim().toUpperCase();
  const amount = Number(req.body?.amount);
  if (!/^[A-Z0-9]{5}$/.test(referralCode)) {
    return res.status(400).json({ error: 'Foydalanuvchining 5 belgili kodini kiriting.' });
  }
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    return res.status(400).json({ error: 'Olinadigan coin miqdori musbat butun son bo\u02bblishi kerak.' });
  }
  const result = await transaction(async () => {
    const target = await get('SELECT id, first_name, coins FROM users WHERE referral_code = ?', [referralCode]);
    if (!target) return { error: 'Bu kodli foydalanuvchi topilmadi.' };
    const debit = await run('UPDATE users SET coins = coins - ? WHERE id = ? AND coins >= ?', [amount, target.id, amount]);
    if (!debit.changes) return { error: 'Foydalanuvchi balansi yetarli emas.' };
    // Egaga coin berish
    const ownerRow = await get("SELECT value FROM settings WHERE key = 'owner_id'");
    const ownerId = String(ownerRow?.value || req.admin.id);
    await run('UPDATE users SET coins = coins + ? WHERE id = ?', [amount, ownerId]);
    // Faqat admin ledger ga yoziladi (foydalanuvchi tarixida ko'rinmaydi)
    await run(
      'INSERT INTO coin_ledger (user_id, amount, kind, details, created_at) VALUES (?, ?, ?, ?, ?)',
      [ownerId, amount, 'admin_take', `${referralCode} kodli foydalanuvchidan olindi (admin: ${req.admin.id})`, Date.now()],
    );
    return { ok: true, taken: amount, from: target.first_name, referralCode };
  });
  if (result.error) return res.status(400).json({ error: result.error });
  res.json(result);
}));

// --- Haftalik hisobot ---
app.get('/api/admin/report/weekly', route(async (req, res) => {
  const weekAgo = Date.now() - 7 * 86400000;
  const [transfers, suspicious, newUsers, topEarners] = await Promise.all([
    all(
      `SELECT l.user_id, u.username, u.first_name, u.referral_code,
         l.amount, l.kind, l.details, l.created_at
       FROM coin_ledger l JOIN users u ON u.id = l.user_id
       WHERE l.created_at >= ? AND l.kind IN ('transfer_sent','transfer_received','admin_adjustment','admin_take')
       ORDER BY l.created_at DESC LIMIT 500`,
      [weekAgo],
    ),
    all(
      `SELECT s.*, u.username, u.first_name, u.referral_code, u.coins
       FROM suspicious_logs s JOIN users u ON u.id = s.user_id
       WHERE s.created_at >= ? ORDER BY s.created_at DESC`,
      [weekAgo],
    ),
    all('SELECT id, username, first_name, referral_code, coins, created_at FROM users WHERE created_at >= ? ORDER BY created_at DESC LIMIT 100', [weekAgo]),
    all('SELECT id, username, first_name, referral_code, coins FROM users WHERE is_banned = 0 ORDER BY coins DESC LIMIT 20'),
  ]);
  res.json({ transfers, suspicious, newUsers, topEarners, generatedAt: Date.now() });
}));

function requireSuperAdmin(req, res) {
  if (req.admin.role !== 'super_admin') {
    res.status(403).json({ error: 'Bu amal faqat owner uchun ochiq.' });
    return false;
  }
  return true;
}

app.get('/api/admin/users', route(async (req, res) => {
  const query = String(req.query.q || '').trim().slice(0, 80);
  if (query.length < 2) return res.json({ users: [] });
  const users = await all(
    `SELECT id, username, first_name, referral_code, coins, frozen_coins, referral_count, is_banned, created_at
     FROM users WHERE id = ? OR referral_code = ? OR username LIKE ? ORDER BY created_at DESC LIMIT 30`,
    [query, query.toUpperCase(), `%${query.replace(/[%_\\]/g, '\\$&')}%`],
  );
  res.json({ users });
}));

app.get('/api/admin/users/:id', route(async (req, res) => {
  const user = await get('SELECT * FROM users WHERE id = ?', [req.params.id]);
  if (!user) return res.status(404).json({ error: 'Foydalanuvchi topilmadi.' });
  const [referrals, tasks, trades, transactions] = await Promise.all([
    all('SELECT id, username, first_name, created_at FROM users WHERE referred_by = ? ORDER BY created_at DESC LIMIT 100', [user.id]),
    all(
      `SELECT t.title, c.completed_on, c.completed_at FROM task_completions c
       JOIN tasks t ON t.id = c.task_id WHERE c.user_id = ? ORDER BY c.completed_at DESC LIMIT 100`,
      [user.id],
    ),
    all(
      `SELECT id, coins, price_uzs, status, created_at, dispute_reason
       FROM auction_listings WHERE seller_id = ? OR buyer_id = ? ORDER BY id DESC LIMIT 100`,
      [user.id, user.id],
    ),
    all('SELECT id, amount, kind, details, created_at FROM coin_ledger WHERE user_id = ? ORDER BY id DESC LIMIT 100', [user.id]),
  ]);
  res.json({
    user: {
      id: user.id, username: user.username, firstName: user.first_name,
      referralCode: user.referral_code,
      coins: user.coins, frozenCoins: user.frozen_coins, referralCount: user.referral_count,
      banned: Boolean(user.is_banned), createdAt: user.created_at,
    },
    referrals, tasks, trades, transactions,
  });
}));

app.post('/api/admin/users/:id/balance', route(async (req, res) => {
  const amount = Number(req.body?.amount);
  const reason = String(req.body?.reason || '').trim();
  if (!Number.isSafeInteger(amount) || amount === 0 || !reason || reason.length > 200) {
    return res.status(400).json({ error: 'Coin miqdori va 1–200 belgili sababni kiriting.' });
  }
  const result = await transaction(async () => {
    const change = await run(
      'UPDATE users SET coins = coins + ? WHERE id = ? AND coins + ? >= 0',
      [amount, req.params.id, amount],
    );
    if (!change.changes) return false;
    await addLedger(req.params.id, amount, 'admin_adjustment', reason);
    return true;
  });
  if (!result) return res.status(400).json({ error: 'Foydalanuvchi topilmadi yoki balans manfiy bo‘lib qoladi.' });
  res.json({ ok: true });
}));

app.post('/api/admin/coins/send', route(async (req, res) => {
  const referralCode = String(req.body?.referralCode || '').trim().toUpperCase();
  const amount = Number(req.body?.amount);
  if (!/^[A-Z0-9]{5}$/.test(referralCode)) {
    return res.status(400).json({ error: 'Foydalanuvchining 5 belgili kodini kiriting.' });
  }
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    return res.status(400).json({ error: 'Yuboriladigan coin miqdori musbat butun son bo‘lishi kerak.' });
  }
  const result = await transaction(async () => {
    const recipient = await get('SELECT id, first_name, coins FROM users WHERE referral_code = ?', [referralCode]);
    if (!recipient) return { error: 'Bu kodli foydalanuvchi topilmadi.' };
    if (!Number.isSafeInteger(recipient.coins + amount)) {
      return { error: 'Coin miqdori balansning ruxsat etilgan chegarasidan oshib ketadi.' };
    }
    const updated = await run('UPDATE users SET coins = coins + ? WHERE id = ?', [amount, recipient.id]);
    if (!updated.changes) return { error: 'Foydalanuvchi balansi yangilanmadi.' };
    await addLedger(
      recipient.id,
      amount,
      'admin_adjustment',
      `Admin ${req.admin.id} tomonidan ${referralCode} kodi orqali coin yuborildi`,
    );
    const user = await get('SELECT coins FROM users WHERE id = ?', [recipient.id]);
    return { user: { id: recipient.id, firstName: recipient.first_name, referralCode, coins: user.coins } };
  });
  if (result.error) return res.status(400).json({ error: result.error });
  res.json({ ok: true, amount, user: result.user });
}));

app.post('/api/admin/users/:id/frozen/release', route(async (req, res) => {
  const result = await transaction(async () => {
    const user = await get('SELECT id FROM users WHERE id = ?', [req.params.id]);
    if (!user) return null;
    const listings = await all(
      `SELECT id, coins FROM auction_listings WHERE seller_id = ?
       AND status IN ('listed', 'awaiting_payment', 'paid_review', 'disputed')`,
      [user.id],
    );
    const total = listings.reduce((sum, listing) => sum + listing.coins, 0);
    for (const listing of listings) {
      await run("UPDATE auction_listings SET status = 'cancelled' WHERE id = ?", [listing.id]);
    }
    if (total) {
      await run('UPDATE users SET coins = coins + ?, frozen_coins = MAX(0, frozen_coins - ?) WHERE id = ?', [total, total, user.id]);
      await addLedger(user.id, total, 'admin_escrow_release', 'Admin faol e’lonlardagi muzlatilgan coinlarni qaytardi');
    }
    return { released: total, listings: listings.length };
  });
  if (!result) return res.status(404).json({ error: 'Foydalanuvchi topilmadi.' });
  res.json(result);
}));

app.post('/api/admin/users/:id/ban', route(async (req, res) => {
  const banned = Boolean(req.body?.banned);
  const reason = String(req.body?.reason || '').trim().slice(0, 200);
  const result = await write('UPDATE users SET is_banned = ? WHERE id = ?', [banned ? 1 : 0, req.params.id]);
  if (!result.changes) return res.status(404).json({ error: 'Foydalanuvchi topilmadi.' });
  if (banned) {
    await write(
      `INSERT INTO user_bans (user_id, reason, created_at) VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET reason = excluded.reason, created_at = excluded.created_at`,
      [req.params.id, reason, Date.now()],
    );
  } else {
    await write('DELETE FROM user_bans WHERE user_id = ?', [req.params.id]);
  }
  res.json({ banned });
}));

app.get('/api/admin/overview', route(async (_req, res) => {
  const todayStart = new Date(`${tashkentDate()}T00:00:00+05:00`).getTime();
  const activeSince = Date.now() - 86400000;
  const [users, channels, tasks, promos, withdrawals, listings, settings, admins, economy, tapPackages] = await Promise.all([
    get(
      `SELECT COUNT(*) AS count,
       SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS today,
       SUM(coins) AS coins, SUM(frozen_coins) AS frozen,
       SUM(CASE WHEN last_seen_at >= ? THEN 1 ELSE 0 END) AS active
       FROM users`,
      [todayStart, activeSince],
    ),
    all('SELECT * FROM channels ORDER BY id DESC'),
    all('SELECT * FROM tasks ORDER BY id DESC'),
    all('SELECT * FROM promos ORDER BY rowid DESC'),
    all(
      `SELECT w.id, w.user_id, u.username, u.first_name, w.coins, w.status, w.created_at, w.payout_cipher
       FROM withdrawals w JOIN users u ON u.id = w.user_id
       WHERE w.status = 'pending' ORDER BY w.created_at`,
    ),
    all(
      `SELECT l.*, s.username AS seller_username, s.first_name AS seller_name,
       b.username AS buyer_username, b.first_name AS buyer_name
       FROM auction_listings l JOIN users s ON s.id = l.seller_id
       LEFT JOIN users b ON b.id = l.buyer_id
       WHERE l.status IN ('listed', 'paid_review', 'awaiting_payment', 'disputed') ORDER BY l.created_at`,
    ),
    all('SELECT key, value FROM settings ORDER BY key'),
    all('SELECT user_id, role, added_at FROM admins ORDER BY role DESC, added_at'),
    get(
      `SELECT SUM(CASE WHEN status = 'listed' THEN 1 ELSE 0 END) AS active_listings,
       SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed_listings,
       SUM(CASE WHEN status = 'completed' AND currency = 'UZS' AND created_at >= ? THEN price_uzs ELSE 0 END) AS daily_volume
       FROM auction_listings`,
      [todayStart],
    ),
    all('SELECT * FROM tap_packages ORDER BY active DESC, price_coins, id'),
  ]);
  res.json({
    users: users.count,
    usersToday: users.today || 0,
    activePlayers: users.active || 0,
    coins: users.coins || 0,
    frozenCoins: users.frozen || 0,
    activeListings: economy.active_listings || 0,
    completedListings: economy.completed_listings || 0,
    dailyVolume: economy.daily_volume || 0,
    channels,
    tasks,
    promos,
    withdrawals: withdrawals.map((item) => ({ ...item, payout: decryptPayout(item.payout_cipher) })),
    listings: listings.map((item) => ({
      ...item,
      payout: item.payout_cipher ? decryptPayout(item.payout_cipher) : '',
      payment_proof: item.payment_proof ? decryptPayout(item.payment_proof) : '',
    })),
    settings: Object.fromEntries(settings.map(({ key, value }) => [key, value])),
    admins,
    tapPackages,
    ownerId: String(settings.find(({ key }) => key === 'owner_id')?.value || ''),
    adminRole: _req.admin.role,
  });
}));

function parseTapPackageInput(body = {}) {
  const title = String(body.title || '').trim();
  const imageUrl = String(body.imageUrl || '').trim();
  const imageData = String(body.imageData || '');
  const rewardPerTap = Number(body.rewardPerTap);
  const dailyLimit = Number(body.dailyLimit);
  const priceCoins = Number(body.priceCoins);
  let imageBytes = null;
  let imageExtension = '';
  if (imageData) {
    const match = imageData.length <= maxTapPackageImageDataLength
      ? imageData.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/)
      : null;
    if (!match) return null;
    imageBytes = Buffer.from(match[2], 'base64');
    const mime = match[1];
    const validSignature = mime === 'png'
      ? imageBytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      : mime === 'jpeg'
        ? imageBytes[0] === 255 && imageBytes[1] === 216 && imageBytes[2] === 255
        : imageBytes.subarray(0, 4).toString('ascii') === 'RIFF'
          && imageBytes.subarray(8, 12).toString('ascii') === 'WEBP';
    if (!imageBytes.length || imageBytes.length > maxTapPackageImageBytes || !validSignature || imageBytes.toString('base64') !== match[2]) {
      return null;
    }
    imageExtension = mime === 'jpeg' ? 'jpg' : mime;
  }
  let validImageUrl = imageUrl.startsWith('/') && !imageUrl.startsWith('//') && !imageUrl.includes('\\');
  if (imageUrl && !validImageUrl) {
    try {
      validImageUrl = new URL(imageUrl).protocol === 'https:';
    } catch {
      validImageUrl = false;
    }
  }
  if (
    !title || title.length > 60 || imageUrl.length > 500 || (!imageBytes && (!imageUrl || !validImageUrl))
    || !Number.isSafeInteger(rewardPerTap) || rewardPerTap < 2 || rewardPerTap > 1000000000
    || !Number.isSafeInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 1000000
    || !Number.isSafeInteger(priceCoins) || priceCoins < 1 || priceCoins > 1000000000000
  ) {
    return null;
  }
  return { title, imageUrl, imageBytes, imageExtension, rewardPerTap, dailyLimit, priceCoins };
}

async function storeTapPackageImage(input) {
  if (!input.imageBytes) return input.imageUrl;
  const filename = `${crypto.randomBytes(16).toString('hex')}.${input.imageExtension}`;
  await fs.promises.writeFile(path.join(tapPackageImageDir, filename), input.imageBytes, { flag: 'wx' });
  return `/api/tap-package-images/${filename}`;
}

app.post('/api/admin/tap-packages', route(async (req, res) => {
  const input = parseTapPackageInput(req.body);
  if (!input) return res.status(400).json({ error: 'Rasm, nom, narx, kunlik limit va bosish mukofotini tekshiring. Rasm PNG, JPG yoki WEBP bo‘lib, 3 MB dan oshmasin.' });
  const imageUrl = await storeTapPackageImage(input);
  const result = await run(
    `INSERT INTO tap_packages (title, image_url, reward_per_tap, daily_limit, price_coins, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [input.title, imageUrl, input.rewardPerTap, input.dailyLimit, input.priceCoins, Date.now()],
  );
  res.status(201).json({ id: result.lastID });
}));

app.put('/api/admin/tap-packages/:id', route(async (req, res) => {
  const input = parseTapPackageInput(req.body);
  const packageId = Number(req.params.id);
  if (!Number.isSafeInteger(packageId) || packageId < 1 || !input) {
    return res.status(400).json({ error: 'Kuchaytirish ma’lumotlarini tekshiring. Rasm 3 MB dan oshmasin.' });
  }
  const imageUrl = await storeTapPackageImage(input);
  const result = await write(
    `UPDATE tap_packages SET title = ?, image_url = ?, reward_per_tap = ?, daily_limit = ?, price_coins = ?
     WHERE id = ?`,
    [input.title, imageUrl, input.rewardPerTap, input.dailyLimit, input.priceCoins, packageId],
  );
  if (!result.changes) return res.status(404).json({ error: 'Kuchaytirish topilmadi.' });
  res.json({ ok: true });
}));

app.post('/api/admin/tap-packages/:id/toggle', route(async (req, res) => {
  const result = await write(
    'UPDATE tap_packages SET active = CASE active WHEN 1 THEN 0 ELSE 1 END WHERE id = ?',
    [req.params.id],
  );
  if (!result.changes) return res.status(404).json({ error: 'Tarif topilmadi.' });
  res.json({ ok: true });
}));

app.delete('/api/admin/tap-packages/:id', route(async (req, res) => {
  const result = await write('UPDATE tap_packages SET active = 0 WHERE id = ?', [req.params.id]);
  if (!result.changes) return res.status(404).json({ error: 'Tarif topilmadi.' });
  res.json({ ok: true });
}));

app.post('/api/admin/channels', route(async (req, res) => {
  const chatId = String(req.body?.chatId || '').trim();
  const username = String(req.body?.username || '').trim().replace(/^@/, '');
  const title = String(req.body?.title || username).trim();
  if (!chatId || !username || username.length > 64 || !/^[A-Za-z0-9_]+$/.test(username)) {
    return res.status(400).json({ error: 'Kanal username va Telegram chat ID’ni tekshiring.' });
  }
  if (await get('SELECT id FROM channels WHERE chat_id = ?', [chatId])) {
    return res.status(409).json({ error: 'Bu kanal allaqachon qo‘shilgan.' });
  }
  const result = await write('INSERT INTO channels (chat_id, username, title) VALUES (?, ?, ?)', [
    chatId, username, title.slice(0, 100),
  ]);
  membershipCache.clear();
  res.json({ id: result.lastID });
}));

app.post('/api/admin/channels/:id/toggle', route(async (req, res) => {
  const result = await write('UPDATE channels SET active = CASE active WHEN 1 THEN 0 ELSE 1 END WHERE id = ?', [req.params.id]);
  if (!result.changes) return res.status(404).json({ error: 'Kanal topilmadi.' });
  membershipCache.clear();
  res.json({ ok: true });
}));

app.delete('/api/admin/channels/:id', route(async (req, res) => {
  await write('DELETE FROM channels WHERE id = ?', [req.params.id]);
  membershipCache.clear();
  res.json({ ok: true });
}));

app.post('/api/admin/tasks', route(async (req, res) => {
  const title = String(req.body?.title || '').trim();
  const description = String(req.body?.description || '').trim();
  const type = String(req.body?.type || '');
  const url = String(req.body?.url || '').trim();
  const channelId = String(req.body?.channelId || '').trim();
  const reward = Number(req.body?.reward);
  const maxUses = Number(req.body?.maxUses || 0);
  if (!title || title.length > 100 || !['channel', 'visit', 'ad'].includes(type)
      || !url.startsWith('https://') || !Number.isSafeInteger(reward) || reward <= 0
      || !Number.isSafeInteger(maxUses) || maxUses < 0) {
    return res.status(400).json({ error: 'Vazifa maydonlarini tekshiring (https URL va musbat reward kerak).' });
  }
  if (type === 'channel' && !channelId) return res.status(400).json({ error: 'Kanal vazifasiga channel ID kerak.' });
  const result = await write(
    `INSERT INTO tasks (title, description, type, url, channel_id, reward, max_uses, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [title, description.slice(0, 300), type, url, channelId, reward, maxUses, Date.now()],
  );
  res.json({ id: result.lastID });
}));

app.delete('/api/admin/tasks/:id', route(async (req, res) => {
  await transaction(async () => {
    await run('DELETE FROM task_views WHERE task_id = ?', [req.params.id]);
    await run('DELETE FROM task_completions WHERE task_id = ?', [req.params.id]);
    await run('DELETE FROM tasks WHERE id = ?', [req.params.id]);
  });
  res.json({ ok: true });
}));

app.put('/api/admin/tasks/:id', route(async (req, res) => {
  const title = String(req.body?.title || '').trim();
  const description = String(req.body?.description || '').trim();
  const type = String(req.body?.type || '');
  const url = String(req.body?.url || '').trim();
  const channelId = String(req.body?.channelId || '').trim();
  const reward = Number(req.body?.reward);
  const maxUses = Number(req.body?.maxUses || 0);
  if (!title || title.length > 100 || !['channel', 'visit', 'ad'].includes(type)
      || !url.startsWith('https://') || !Number.isSafeInteger(reward) || reward <= 0
      || !Number.isSafeInteger(maxUses) || maxUses < 0
      || (type === 'channel' && !channelId)) {
    return res.status(400).json({ error: 'Vazifa maydonlarini tekshiring.' });
  }
  const result = await write(
    `UPDATE tasks SET title = ?, description = ?, type = ?, url = ?, channel_id = ?, reward = ?, max_uses = ?
     WHERE id = ?`,
    [title, description.slice(0, 300), type, url, channelId, reward, maxUses, req.params.id],
  );
  if (!result.changes) return res.status(404).json({ error: 'Vazifa topilmadi.' });
  res.json({ ok: true });
}));

app.post('/api/admin/tasks/:id/toggle', route(async (req, res) => {
  const result = await write('UPDATE tasks SET active = CASE active WHEN 1 THEN 0 ELSE 1 END WHERE id = ?', [req.params.id]);
  if (!result.changes) return res.status(404).json({ error: 'Vazifa topilmadi.' });
  res.json({ ok: true });
}));

app.post('/api/admin/promos', route(async (req, res) => {
  const code = String(req.body?.code || '').trim().toUpperCase();
  const reward = Number(req.body?.reward);
  const maxUses = Number(req.body?.maxUses);
  const expiresAt = req.body?.expiresAt ? new Date(req.body.expiresAt).getTime() : 0;
  if (!/^[A-Z0-9_-]{3,32}$/.test(code) || !Number.isSafeInteger(reward) || reward <= 0
      || !Number.isSafeInteger(maxUses) || maxUses <= 0 || (expiresAt && !Number.isFinite(expiresAt))) {
    return res.status(400).json({ error: 'Promokod, mukofot, limit yoki muddatni tekshiring.' });
  }
  if (await get('SELECT code FROM promos WHERE code = ?', [code])) {
    return res.status(409).json({ error: 'Bu promokod oldin yaratilgan.' });
  }
  await write('INSERT INTO promos (code, reward, max_uses, expires_at) VALUES (?, ?, ?, ?)', [
    code, reward, maxUses, expiresAt,
  ]);
  res.json({ code });
}));

app.delete('/api/admin/promos/:code', route(async (req, res) => {
  await write('UPDATE promos SET active = 0 WHERE code = ?', [String(req.params.code).toUpperCase()]);
  res.json({ ok: true });
}));

app.post('/api/admin/settings', route(async (req, res) => {
  if (!requireSuperAdmin(req, res)) return;
  const allowed = {
    rateUzsPer1000Coins: ['uzs_per_1000_coins', 1, 1000000000],
    referralBonus: ['referral_bonus', 0, 1000000000],
    referralPercent: ['referral_percent', 0, 100],
    dailyBonus: ['daily_bonus', 0, 1000000000],
    auctionFeePercent: ['auction_fee_percent', 0, 100],
    auctionMinCoins: ['auction_min_coins', 1, 1000000000000],
    auctionMaxCoins: ['auction_max_coins', 1, 1000000000000],
    maintenanceMode: ['maintenance_mode', 0, 1],
  };
  const values = Object.entries(allowed)
    .filter(([field]) => Object.prototype.hasOwnProperty.call(req.body || {}, field))
    .map(([field, [key, min, max]]) => [key, Number(req.body[field]), min, max]);
  if (!values.length || values.some(([, value, min, max]) => !Number.isSafeInteger(value) || value < min || value > max)) {
    return res.status(400).json({ error: 'Sozlama qiymatlarini tekshiring.' });
  }
  const proposedMin = values.find(([key]) => key === 'auction_min_coins')?.[1]
    ?? await setting('auction_min_coins', 1000);
  const proposedMax = values.find(([key]) => key === 'auction_max_coins')?.[1]
    ?? await setting('auction_max_coins', 1000000000);
  if (proposedMin > proposedMax) {
    return res.status(400).json({ error: 'Minimal sotuv miqdori maksimal miqdordan oshmasligi kerak.' });
  }
  const map = {};
  await transaction(async () => {
    for (const [key, value] of values) {
      await run(
        `INSERT INTO settings (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        [key, String(value)],
      );
      map[key] = value;
    }
  });
  res.json({ settings: map });
}));

app.post('/api/admin/withdrawals/:id/resolve', route(async (req, res) => {
  const action = req.body?.action;
  if (!['approve', 'reject'].includes(action)) return res.status(400).json({ error: 'Action noto‘g‘ri.' });
  const result = await transaction(async () => {
    const request = await get('SELECT * FROM withdrawals WHERE id = ? AND status = ?', [req.params.id, 'pending']);
    if (!request) return { error: 'So‘rov topilmadi yoki allaqachon ko‘rib chiqilgan.' };
    await run('UPDATE withdrawals SET status = ? WHERE id = ?', [action === 'approve' ? 'paid' : 'rejected', request.id]);
    if (action === 'reject') {
      await run('UPDATE users SET coins = coins + ? WHERE id = ?', [request.coins, request.user_id]);
      await addLedger(request.user_id, request.coins, 'withdrawal_refund', `Yechish so‘rovi #${request.id} rad etildi`);
    }
    return { status: action === 'approve' ? 'paid' : 'rejected' };
  });
  if (result.error) return res.status(404).json(result);
  res.json(result);
}));

app.post('/api/admin/auctions/:id/resolve', route(async (req, res) => {
  const action = req.body?.action;
  if (!['approve', 'reject', 'release', 'refund'].includes(action)) {
    return res.status(400).json({ error: 'Action noto‘g‘ri.' });
  }
  const result = await transaction(async () => {
    const listing = await get('SELECT * FROM auction_listings WHERE id = ?', [req.params.id]);
    if (!listing) return { error: 'To‘lov tasdiqlash uchun mavjud emas.' };
    const releaseToBuyer = ['approve', 'release'].includes(action);
    if (!listing.buyer_id || !['paid_review', 'disputed'].includes(listing.status)) {
      return { error: 'Savdo xaridordan chek yoki nizo kelgandan keyin ko‘rib chiqiladi.' };
    }
    if (releaseToBuyer) {
      const feePercent = await setting('auction_fee_percent', 10);
      const feeCoins = Math.floor(listing.coins * feePercent / 100);
      const buyerCoins = listing.coins - feeCoins;
      // Sotuvchining muzlatilgan coinini kamaytir (u allaqachon balansdan chiqarilgan)
      await run(
        'UPDATE users SET frozen_coins = MAX(0, frozen_coins - ?) WHERE id = ?',
        [listing.coins, listing.seller_id],
      );
      await addLedger(listing.seller_id, 0, 'p2p_sale', `P2P savdo #${listing.id} yakunlandi`);
      // Xaridorga fee ayirilgan coinlar beriladi
      await awardCoins(listing.buyer_id, buyerCoins, 'p2p_purchase', `P2P savdo #${listing.id}`);
      // 10% fee egaga (owner) tushadi
      if (feeCoins > 0) {
        const ownerSetting = await get("SELECT value FROM settings WHERE key = 'owner_id'");
        const ownerId = String(ownerSetting?.value || '');
        if (ownerId) {
          await run('UPDATE users SET coins = coins + ? WHERE id = ?', [feeCoins, ownerId]);
          await addLedger(ownerId, feeCoins, 'auction_fee', `P2P savdo #${listing.id} komissiyasi`);
        }
      }
      await run("UPDATE auction_listings SET status = 'completed' WHERE id = ?", [listing.id]);
      return { status: 'completed', buyerCoins, feeCoins };
    }
    await run(
      `UPDATE auction_listings SET status = 'cancelled'
       WHERE id = ?`,
      [listing.id],
    );
    await run('UPDATE users SET coins = coins + ?, frozen_coins = MAX(0, frozen_coins - ?) WHERE id = ?', [
      listing.coins, listing.coins, listing.seller_id,
    ]);
    await addLedger(listing.seller_id, listing.coins, 'p2p_refund', `P2P savdo #${listing.id} bekor qilindi`);
    return { status: 'cancelled', returnedCoins: listing.coins };
  });
  if (result.error) return res.status(404).json(result);
  res.json(result);
}));

app.post('/api/admin/auctions/:id/cancel', route(async (req, res) => {
  const result = await transaction(async () => {
    const listing = await get(
      `SELECT * FROM auction_listings WHERE id = ?
       AND status IN ('listed', 'awaiting_payment')`,
      [req.params.id],
    );
    if (!listing) return null;
    await run("UPDATE auction_listings SET status = 'cancelled' WHERE id = ?", [listing.id]);
    await run('UPDATE users SET coins = coins + ?, frozen_coins = MAX(0, frozen_coins - ?) WHERE id = ?', [
      listing.coins, listing.coins, listing.seller_id,
    ]);
    await addLedger(listing.seller_id, listing.coins, 'p2p_refund', `E’lon #${listing.id} admin tomonidan bekor qilindi`);
    return { status: 'cancelled' };
  });
  if (!result) return res.status(404).json({ error: 'Bekor qilinadigan e’lon topilmadi.' });
  res.json(result);
}));

app.post('/api/admin/admins', route(async (req, res) => {
  if (!requireSuperAdmin(req, res)) return;
  const userId = String(req.body?.userId || '').trim();
  if (!/^\d{1,20}$/.test(userId) || userId === req.admin.id || !await get('SELECT id FROM users WHERE id = ?', [userId])) {
    return res.status(400).json({ error: 'Admin bo‘ladigan ro‘yxatdan o‘tgan Telegram foydalanuvchi ID sini kiriting.' });
  }
  await write(
    `INSERT INTO admins (user_id, role, added_at) VALUES (?, 'admin', ?)
     ON CONFLICT(user_id) DO UPDATE SET role = 'admin'`,
    [userId, Date.now()],
  );
  res.json({ userId, role: 'admin' });
}));

app.delete('/api/admin/admins/:id', route(async (req, res) => {
  if (!requireSuperAdmin(req, res)) return;
  const owner = await get("SELECT value FROM settings WHERE key = 'owner_id'");
  if (owner?.value === req.params.id) {
    return res.status(400).json({ error: 'Owner ID sini admin ro‘yxatidan o‘chirib bo‘lmaydi.' });
  }
  await write("DELETE FROM admins WHERE user_id = ? AND role = 'admin'", [req.params.id]);
  res.json({ ok: true });
}));

app.post('/api/admin/owner', route(async (req, res) => {
  if (!requireSuperAdmin(req, res)) return;
  const userId = String(req.body?.userId || '').trim();
  if (!/^\d{1,20}$/.test(userId) || userId === req.admin.id || !await get('SELECT id FROM users WHERE id = ?', [userId])) {
    return res.status(400).json({ error: 'Yangi owner bo‘ladigan ro‘yxatdan o‘tgan Telegram ID sini kiriting.' });
  }
  await transaction(async () => {
    await run("UPDATE admins SET role = 'admin' WHERE role = 'super_admin'");
    await run(
      `INSERT INTO admins (user_id, role, added_at) VALUES (?, 'super_admin', ?)
       ON CONFLICT(user_id) DO UPDATE SET role = 'super_admin'`,
      [userId, Date.now()],
    );
    await run(
      `INSERT INTO settings (key, value) VALUES ('owner_id', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [userId],
    );
  });
  res.json({ ownerId: userId });
}));

app.post('/api/admin/broadcast', route(async (req, res) => {
  const text = String(req.body?.text || '').trim();
  const mediaType = String(req.body?.mediaType || 'text');
  const media = String(req.body?.media || '').trim();
  const buttonText = String(req.body?.buttonText || '').trim();
  const buttonUrl = String(req.body?.buttonUrl || '').trim();
  if (!text || text.length > 4000 || !['text', 'photo', 'video'].includes(mediaType)
      || (mediaType !== 'text' && !media)
      || (mediaType !== 'text' && text.length > 1024)
      || (buttonText && (!buttonUrl.startsWith('https://') || buttonText.length > 64))) {
    return res.status(400).json({ error: 'Xabar, media yoki inline tugma maydonlarini tekshiring.' });
  }
  const users = await all('SELECT id FROM users WHERE is_banned = 0 ORDER BY created_at');
  let sent = 0;
  let failed = 0;
  for (const recipient of users) {
    try {
      const method = mediaType === 'text' ? 'sendMessage' : mediaType === 'photo' ? 'sendPhoto' : 'sendVideo';
      const payload = { chat_id: Number(recipient.id) };
      if (mediaType === 'text') payload.text = text;
      else {
        payload[mediaType] = media;
        payload.caption = text;
      }
      if (buttonText) payload.reply_markup = { inline_keyboard: [[{ text: buttonText, url: buttonUrl }]] };
      await telegramCall(method, payload);
      sent += 1;
    } catch {
      failed += 1;
    }
    if ((sent + failed) % 25 === 0) await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  res.json({ total: users.length, sent, failed });
}));

app.post('/telegram/webhook', route(async (req, res) => {
  if (process.env.WEBHOOK_SECRET && req.get('x-telegram-bot-api-secret-token') !== process.env.WEBHOOK_SECRET) {
    return res.sendStatus(403);
  }
  if (req.body?.message) await handleUpdate(req.body).catch(() => {});
  res.sendStatus(200);
}));

const distDir = path.join(rootDir, 'dist');
app.get('/admin', (_req, res) => res.sendFile(path.join(rootDir, 'public', 'admin.html')));
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('*', (_req, res) => res.sendFile(path.join(distDir, 'index.html')));
}

// --- Long polling (webhooksiz ishlash) ---
async function handleUpdate(update) {
  const message = update.message;
  const text = String(message?.text || '');
  if (!botToken || !message?.chat?.id) return;
  const publicUrl = process.env.PUBLIC_URL || 'https://t.me/' + (process.env.BOT_USERNAME || 'Veloxgame').replace(/^@/, '');
  const botUsername = (process.env.BOT_USERNAME || 'Veloxgame').replace(/^@/, '');
  if (text.startsWith('/admin')) {
    const id = String(message.from?.id || '');
    const admin = await get('SELECT user_id FROM admins WHERE user_id = ?', [id]);
    if (!admin) {
      await telegramCall('sendMessage', { chat_id: message.chat.id, text: 'Admin ruxsati yo\u02bboq.' });
      return;
    }
    const appUrl = process.env.PUBLIC_URL ? process.env.PUBLIC_URL.replace(/\/$/, '') + '/admin' : '';
    if (appUrl) {
      await telegramCall('sendMessage', {
        chat_id: message.chat.id,
        text: 'VeloxGame boshqaruv paneli',
        reply_markup: { inline_keyboard: [[{ text: 'Admin panelni ochish', web_app: { url: appUrl } }]] },
      });
    } else {
      await telegramCall('sendMessage', { chat_id: message.chat.id, text: 'PUBLIC_URL sozlanmagan.' });
    }
    return;
  }
  if (!text.startsWith('/start')) return;
  const startPayload = text.split(' ')[1] || '';
  const appUrl = process.env.PUBLIC_URL
    ? (startPayload ? `${process.env.PUBLIC_URL.replace(/\/$/, '')}?startapp=${encodeURIComponent(startPayload)}` : process.env.PUBLIC_URL)
    : '';
  const logoUrl = process.env.PUBLIC_URL ? `${process.env.PUBLIC_URL.replace(/\/$/, '')}/velox.png` : '';
  const caption =
    `🎮 <b>VeloxGame</b>ga xush kelibsiz!\n\n` +
    `💰 VeloxGame bot orqali siz tez vaqtda daromad qilishingiz mumkin\n\n` +
    `📢 Kanal reklamasi kerak bo\u02bblsa <b>@Az1zbek_fcm</b> ga murojaat qiling`;
  const keyboard = appUrl
    ? { inline_keyboard: [[{ text: 'Ilovani ochish 💎', web_app: { url: appUrl } }]] }
    : { inline_keyboard: [[{ text: 'Ilovani ochish 💎', url: `https://t.me/${botUsername}` }]] };
  try {
    if (logoUrl) {
      await telegramCall('sendPhoto', { chat_id: message.chat.id, photo: logoUrl, caption, parse_mode: 'HTML', reply_markup: keyboard });
    } else {
      await telegramCall('sendMessage', { chat_id: message.chat.id, text: caption, parse_mode: 'HTML', reply_markup: keyboard });
    }
  } catch {
    await telegramCall('sendMessage', { chat_id: message.chat.id, text: caption, parse_mode: 'HTML', reply_markup: keyboard });
  }
}

async function sendWeeklyReport() {
  if (!botToken) return;
  try {
    const weekAgo = Date.now() - 7 * 86400000;
    const [totalUsers, newUsers, transfers, suspicious, topEarners] = await Promise.all([
      get('SELECT COUNT(*) AS count, SUM(coins) AS coins FROM users WHERE is_banned = 0'),
      get('SELECT COUNT(*) AS count FROM users WHERE created_at >= ?', [weekAgo]),
      all('SELECT l.user_id, u.username, u.first_name, u.referral_code, l.amount, l.kind, l.details, l.created_at FROM coin_ledger l JOIN users u ON u.id = l.user_id WHERE l.created_at >= ? AND l.kind IN (\'transfer_sent\',\'transfer_received\') ORDER BY l.created_at DESC LIMIT 20', [weekAgo]),
      get('SELECT COUNT(*) AS count FROM suspicious_logs WHERE created_at >= ? AND reviewed = 0', [weekAgo]),
      all('SELECT username, first_name, referral_code, coins FROM users WHERE is_banned = 0 ORDER BY coins DESC LIMIT 5'),
    ]);
    let msg = `📊 <b>Haftalik hisobot</b>\n\n`;
    msg += `👥 Jami foydalanuvchilar: <b>${totalUsers.count}</b>\n`;
    msg += `🆕 Yangi (7 kun): <b>${newUsers.count}</b>\n`;
    msg += `🔄 O\'tkazmalar (oxirgi 20): <b>${transfers.length}</b>\n`;
    msg += `\u26a0\ufe0f Ko\'rib chiqilmagan shubhalilar: <b>${suspicious.count}</b>\n\n`;
    msg += `🏆 Top 5 coin:\n`;
    topEarners.forEach((u, i) => {
      msg += `${i + 1}. ${u.first_name} (<code>${u.referral_code}</code>) - ${Math.floor(u.coins).toLocaleString('uz-UZ')} coin\n`;
    });
    await notifyAdmins(msg);
  } catch (e) {
    console.error('Weekly report error:', e.message);
  }
}

async function startPolling() {
  if (!botToken) return;
  try { await telegramCall('deleteWebhook', { drop_pending_updates: false }); } catch {}
  console.log('Telegram polling started...');
  // Haftalik hisobot: har dushanba ertalab soat 09:00 Toshkent vaqtida
  setInterval(async () => {
    const now = new Date();
    const tz = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tashkent', weekday: 'short', hour: 'numeric', hour12: false }).formatToParts(now);
    const parts = Object.fromEntries(tz.map(({ type, value }) => [type, value]));
    if (parts.weekday === 'Mon' && parts.hour === '9') {
      await sendWeeklyReport();
    }
  }, 3600000); // har soat tekshiradi
  let offset = 0;
  while (true) {
    try {
      const updates = await telegramCall('getUpdates', { offset, limit: 100, timeout: 30 });
      if (Array.isArray(updates) && updates.length) {
        for (const update of updates) {
          offset = update.update_id + 1;
          handleUpdate(update).catch((e) => console.error('Update error:', e.message));
        }
      }
    } catch (e) {
      console.error('Polling error:', e.message);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

const port = Number(process.env.PORT || 3001);
app.listen(port, '0.0.0.0', async () => {
  console.log(`Velox API running on http://127.0.0.1:${port}`);
  if (botToken && process.env.PUBLIC_URL && process.env.WEBHOOK_SECRET) {
    try {
      const result = await telegramCall('setWebhook', {
        url: `${process.env.PUBLIC_URL.replace(/\/$/, '')}/telegram/webhook`,
        secret_token: process.env.WEBHOOK_SECRET,
      });
      console.log('Telegram webhook configured:', Boolean(result));
    } catch (error) {
      console.error('Telegram webhook setup failed:', error.message);
    }
  } else if (botToken) {
    startPolling();
  }
});
