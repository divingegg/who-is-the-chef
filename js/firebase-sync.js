import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.1.0/firebase-app.js';
import {
  initializeAuth,
  browserLocalPersistence,
  indexedDBLocalPersistence,
  browserSessionPersistence,
  browserPopupRedirectResolver,
  setPersistence,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/11.1.0/firebase-auth.js';
import {
  getFirestore,
  doc,
  getDoc,
  setDoc
} from 'https://www.gstatic.com/firebasejs/11.1.0/firebase-firestore.js';

export const FIREBASE_HOSTING_URL = 'https://chef-diet-divingegg.web.app';

export const firebaseConfig = {
  projectId: 'chef-diet-divingegg',
  appId: '1:258602217864:web:f462440589623e54f1ca3d',
  storageBucket: 'chef-diet-divingegg.firebasestorage.app',
  apiKey: 'AIzaSyB0-K8JoWvwcAb1UfbIld60mBK7fsFQEGw',
  authDomain: 'chef-diet-divingegg.firebaseapp.com',
  messagingSenderId: '258602217864'
};

const app = initializeApp(firebaseConfig);
const auth = initializeAuth(app, {
  persistence: [browserLocalPersistence, indexedDBLocalPersistence, browserSessionPersistence],
  popupRedirectResolver: browserPopupRedirectResolver
});
const db = getFirestore(app);
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

const DEVICE_SETTINGS_KEY = 'chef_device_settings_v2';

export function loadDeviceSettings() {
  try {
    const raw = localStorage.getItem(DEVICE_SETTINGS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    const rawModel = parsed.geminiModel || '';
    const geminiModel = (!rawModel || rawModel.startsWith('gemini-2.5-'))
      ? 'gemini-3.5-flash-lite'
      : rawModel;
    return {
      geminiApiKey: parsed.geminiApiKey || '',
      geminiModel,
      lastSyncedAt: parsed.lastSyncedAt || null
    };
  } catch {
    return {
      geminiApiKey: '',
      geminiModel: 'gemini-3.5-flash-lite',
      lastSyncedAt: null
    };
  }
}

export function saveDeviceSettings(next) {
  localStorage.setItem(DEVICE_SETTINGS_KEY, JSON.stringify(next));
}

export function observeAuth(callback) {
  return onAuthStateChanged(auth, callback);
}

export async function signInWithGoogle() {
  try {
    await setPersistence(auth, browserLocalPersistence).catch(() => {});
    const result = await signInWithPopup(auth, googleProvider);
    const user = result.user;
    await ensureUserProfileDoc(user);
    return user;
  } catch (err) {
    if (err?.code === 'auth/unauthorized-domain') {
      throw new Error(`此網域尚未授權 Google 登入，請改用正式網址開啟：${FIREBASE_HOSTING_URL}`);
    }
    if (err?.code === 'auth/popup-closed-by-user') {
      throw new Error('已取消 Google 登入視窗');
    }
    throw new Error(err?.message || 'Google 登入失敗');
  }
}

export async function signOutUser() {
  await signOut(auth);
}

export async function ensureUserProfileDoc(user) {
  if (!user?.uid) return;
  const ref = doc(db, 'users', user.uid);
  const snap = await getDoc(ref);
  const now = new Date().toISOString();
  if (!snap.exists()) {
    await setDoc(ref, {
      uid: user.uid,
      email: user.email || '',
      displayName: user.displayName || '',
      photoURL: user.photoURL || '',
      createdAt: now,
      updatedAt: now,
      lastLoginAt: now
    });
  } else {
    await setDoc(
      ref,
      {
        email: user.email || '',
        displayName: user.displayName || '',
        photoURL: user.photoURL || '',
        updatedAt: now,
        lastLoginAt: now
      },
      { merge: true }
    );
  }
}

export async function pullUserPreferences(uid) {
  if (!uid) return null;
  const ref = doc(db, 'users', uid, 'settings', 'preferences');
  const snap = await getDoc(ref);
  return snap.exists() ? snap.data() : null;
}

export async function pushUserPreferences(uid, prefs) {
  if (!uid) return;
  const ref = doc(db, 'users', uid, 'settings', 'preferences');
  const payload = {
    customTargets: prefs.customTargets || null,
    quickItems: Array.isArray(prefs.quickItems) ? prefs.quickItems : null,
    updatedAt: new Date().toISOString()
  };
  await setDoc(ref, payload, { merge: true });
}

export async function pullUserMonth(uid, yearMonth) {
  if (!uid || !/^\d{4}-\d{2}$/.test(yearMonth)) return null;
  const ref = doc(db, 'users', uid, 'months', yearMonth);
  const snap = await getDoc(ref);
  return snap.exists() ? snap.data() : null;
}

export async function pushUserMonth(uid, yearMonth, monthData) {
  if (!uid || !/^\d{4}-\d{2}$/.test(yearMonth)) {
    throw new Error('缺少使用者 ID 或月份格式錯誤');
  }
  const ref = doc(db, 'users', uid, 'months', yearMonth);
  const now = new Date().toISOString();
  const payload = {
    yearMonth,
    updatedAt: monthData?.updatedAt || now,
    days: monthData?.days || {}
  };
  await setDoc(ref, payload);
  await setDoc(
    doc(db, 'users', uid),
    {
      uid,
      updatedAt: now,
      lastSyncedAt: now
    },
    { merge: true }
  );
  return payload;
}
