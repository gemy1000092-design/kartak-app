/* ==========================================================================
   js/auth.js — حسابك الشخصي وتشفير البيانات محلياً (Web Crypto AES-GCM)
   ==========================================================================
   كل بياناتك المالية (الكروت، المصاريف، المديونيات، الدخل) بتتشفّر بتقنية
   AES-256-GCM قبل ما تتخزّن على الموبايل، بمفتاح بيتولّد من كلمة المرور
   بتاعتك عبر PBKDF2 (150,000 دورة + Salt عشوائي).
   - كلمة المرور لا تُخزّن أبداً كنص واضح.
   - لا يوجد أي سيرفر خارجي — حسابك وبياناتك على جهازك وحدك.
   ========================================================================== */

const ACCOUNT_KEY = 'gemy_account_v2';
const VAULT_KEY = 'gemy_vault_v2';
const PBKDF2_ITERATIONS = 150000;

function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToBytes(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** اشتقاق مفتاح تشفير AES-256-GCM من كلمة المرور + Salt */
export async function deriveKey(password, saltBytes) {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    'PBKDF2',
    false,
    ['deriveKey', 'deriveBits']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
}

/** توليد بصمة تحقق (Verifier) لمطابقة كلمة المرور عند الدخول */
async function computeVerifier(cryptoKey) {
  const raw = await crypto.subtle.exportKey('raw', cryptoKey);
  const digest = await crypto.subtle.digest('SHA-256', raw);
  return bytesToBase64(new Uint8Array(digest));
}

export function getAccountMeta() {
  try {
    const raw = localStorage.getItem(ACCOUNT_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function hasAccount() {
  return Boolean(getAccountMeta());
}

/** تشفير وحفظ حالة التطبيق في localStorage */
export async function saveEncryptedVault(state, cryptoKey) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify(state));
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, cryptoKey, encoded);
  const payload = {
    v: 2,
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(cipherBuf)),
    updatedAt: new Date().toISOString(),
  };
  localStorage.setItem(VAULT_KEY, JSON.stringify(payload));
}

/** فك تشفير البيانات المحفوظة */
export async function loadEncryptedVault(cryptoKey) {
  const raw = localStorage.getItem(VAULT_KEY);
  if (!raw) return null;
  const payload = JSON.parse(raw);
  const iv = base64ToBytes(payload.iv);
  const ct = base64ToBytes(payload.ct);
  const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, cryptoKey, ct);
  return JSON.parse(new TextDecoder().decode(plainBuf));
}

/** إنشاء حساب شخصي جديد بخزنة مشفّرة وفارغة تماماً */
export async function createAccount({ displayName, username, password, initialState }) {
  const cleanName = String(displayName || '').trim();
  const cleanUser = String(username || '').trim().toLowerCase();
  if (!cleanName) throw new Error('اكتب اسمك الأول');
  if (!cleanUser || cleanUser.length < 3) throw new Error('اسم الحساب لازم يكون 3 حروف على الأقل');
  if (!password || password.length < 4) throw new Error('كلمة المرور أو الـ PIN لازم تكون 4 خانات على الأقل');

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cryptoKey = await deriveKey(password, salt);
  const verifier = await computeVerifier(cryptoKey);

  const account = {
    displayName: cleanName,
    username: cleanUser,
    salt: bytesToBase64(salt),
    verifier,
    createdAt: new Date().toISOString(),
  };

  localStorage.removeItem('kartak_app_state_v1'); // إزالة أي بيانات تجريبية قديمة
  localStorage.setItem(ACCOUNT_KEY, JSON.stringify(account));
  await saveEncryptedVault(initialState, cryptoKey);

  return { account, cryptoKey, state: initialState };
}

/** تسجيل الدخول / فتح القفل */
export async function unlockAccount({ username, password, fallbackState }) {
  const account = getAccountMeta();
  if (!account) throw new Error('لا يوجد حساب على هذا الجهاز بعد');

  if (username && username.trim().toLowerCase() !== account.username) {
    throw new Error('اسم الحساب غير صحيح');
  }
  if (!password) throw new Error('أدخل كلمة المرور أو رمز الـ PIN');

  const salt = base64ToBytes(account.salt);
  const cryptoKey = await deriveKey(password, salt);
  const verifier = await computeVerifier(cryptoKey);

  if (verifier !== account.verifier) {
    throw new Error('كلمة المرور غير صحيحة');
  }

  let state = fallbackState;
  try {
    const decrypted = await loadEncryptedVault(cryptoKey);
    if (decrypted) state = decrypted;
  } catch {
    throw new Error('تعذر فك تشفير البيانات المحفوظة');
  }

  return { account, cryptoKey, state };
}

/** تغيير كلمة المرور وإعادة تشفير الخزنة بالكامل */
export async function changeAccountPassword({ currentPassword, newPassword, state }) {
  const account = getAccountMeta();
  if (!account) throw new Error('لا يوجد حساب');
  if (!newPassword || newPassword.length < 4) {
    throw new Error('كلمة المرور الجديدة لازم تكون 4 خانات على الأقل');
  }

  // تحقق من كلمة المرور الحالية أولاً
  await unlockAccount({ password: currentPassword, fallbackState: state });

  const newSalt = crypto.getRandomValues(new Uint8Array(16));
  const newKey = await deriveKey(newPassword, newSalt);
  const newVerifier = await computeVerifier(newKey);

  const updated = { ...account, salt: bytesToBase64(newSalt), verifier: newVerifier };
  localStorage.setItem(ACCOUNT_KEY, JSON.stringify(updated));
  await saveEncryptedVault(state, newKey);

  return { account: updated, cryptoKey: newKey };
}

/** تصدير نسخة احتياطية مشفّرة بالكامل (صالحة للحفظ في iCloud Drive / Files) */
export function downloadEncryptedBackup() {
  const account = getAccountMeta();
  const rawVault = localStorage.getItem(VAULT_KEY);
  if (!account || !rawVault) throw new Error('لا توجد بيانات للتصدير');

  const bundle = {
    app: 'Gemy',
    format: 'gemy-encrypted-backup-v2',
    exportedAt: new Date().toISOString(),
    account,
    vault: JSON.parse(rawVault),
  };
  const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `gemy-backup-${stamp}.gemy.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** استرجاع نسخة احتياطية مشفّرة والتحقق منها بكلمة المرور */
export async function restoreEncryptedBackup(rawText, password) {
  const parsed = JSON.parse(rawText);
  if (parsed.format !== 'gemy-encrypted-backup-v2' || !parsed.account || !parsed.vault) {
    throw new Error('ملف النسخة الاحتياطية غير صالح');
  }
  const salt = base64ToBytes(parsed.account.salt);
  const cryptoKey = await deriveKey(password, salt);
  const verifier = await computeVerifier(cryptoKey);
  if (verifier !== parsed.account.verifier) {
    throw new Error('كلمة المرور غير مطابقة للنسخة الاحتياطية');
  }

  const iv = base64ToBytes(parsed.vault.iv);
  const ct = base64ToBytes(parsed.vault.ct);
  const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, cryptoKey, ct);
  const state = JSON.parse(new TextDecoder().decode(plainBuf));

  localStorage.setItem(ACCOUNT_KEY, JSON.stringify(parsed.account));
  localStorage.setItem(VAULT_KEY, JSON.stringify(parsed.vault));
  return { account: parsed.account, cryptoKey, state };
}

/** حذف الحساب والخزنة بالكامل من هذا الجهاز */
export function wipeLocalAccount() {
  localStorage.removeItem(ACCOUNT_KEY);
  localStorage.removeItem(VAULT_KEY);
  localStorage.removeItem('kartak_app_state_v1');
}
