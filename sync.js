// Sync between devices. Each signed-in person has their own set of books in Firebase (Firestore):
//   users/{their id}/books/{book id}  ->  the book, plus `updated` (a time) and, for a removed book, `deleted: true`.
// The rule is simple: for each book, the most recent change wins.
import { firebaseConfig } from './firebase-config.js';

export const syncConfigured = !!firebaseConfig;

/**
 * The merge itself, with no Firebase in it (so it can be tested on its own).
 * `local` is the device's books, `deleted` is { id: time } for books removed on this device, `remote` is every document
 * in the cloud. Returns what to do: `books` (the device's new list), `changed` (whether that list differs), and
 * `push` (documents to write to the cloud). Books marked `test` never leave the device.
 */
const copy = o => JSON.parse(JSON.stringify(o)); // the device's books must never share objects with the cloud's copy
export function merge(local, deleted, remote, now = Date.now()) {
  const mine = new Map(local.filter(b => !b.test).map(b => [b.id, b]));
  const remove = new Set(), add = [], push = [], settled = [];
  let changed = false;
  const seen = new Set();
  for (const r of remote) {
    seen.add(r.id);
    const l = mine.get(r.id), gone = deleted[r.id] || 0, rt = r.updated || 0;
    if (r.deleted) {
      if (l && (l.updated || 0) > rt) push.push(l);          // added again here after it was removed elsewhere
      else if (l) { remove.add(r.id); changed = true; }
      settled.push(r.id);
    } else if (!l) {
      if (gone > rt) push.push({ id: r.id, deleted: true, updated: gone }); // removed here since the cloud last heard
      else { add.push(copy(r)); changed = true; settled.push(r.id); }
    } else if (rt > (l.updated || 0)) {                      // newer in the cloud: take it, keeping the same object
      for (const k of Object.keys(l)) delete l[k];
      Object.assign(l, copy(r));
      changed = true;
    } else if ((l.updated || 0) > rt) push.push(l);
  }
  for (const [id, l] of mine) if (!seen.has(id)) { l.updated ||= now; push.push(l); } // the cloud has never seen it
  for (const id of Object.keys(deleted)) if (!seen.has(id)) settled.push(id);           // nor this one: nothing to tell it
  return { books: [...local.filter(b => !remove.has(b.id)), ...add], changed, push, settled };
}

const clean = o => JSON.parse(JSON.stringify(o)); // Firestore refuses `undefined`

/**
 * Connects the app to Firebase. `app` gives: getBooks(), getDeleted(), applyBooks(list), settle(ids), onStatus(state).
 * state = { user: email or null, status: 'signed-out' | 'connecting' | 'synced' | 'syncing' | 'offline' | 'error', message }
 */
export async function startSync(app) {
  if (!syncConfigured) return null;
  const fb = await import('./lib/firebase.js');
  const fbApp = fb.initializeApp(firebaseConfig);
  const auth = fb.getAuth(fbApp);
  const db = fb.initializeFirestore(fbApp, { localCache: fb.persistentLocalCache({ tabManager: fb.persistentMultipleTabManager() }) });
  if (globalThis.BOOKSHELF_EMULATOR) { // used only when testing against the local Firebase emulator
    fb.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    fb.connectFirestoreEmulator(db, '127.0.0.1', 8080);
  }
  let col = null, stop = null, stopProfile = null, remote = [];
  const say = (status, message = '') => app.onStatus({ user: auth.currentUser?.email || null, status, message });
  // The person's name and photo live in one small document, users/{their id}, so they follow the account to every device.
  const profileDoc = () => fb.doc(db, 'users', auth.currentUser.uid);

  async function write(docs) {
    if (!col || !docs.length) return;
    for (let i = 0; i < docs.length; i += 400) { // a batch holds at most 500 writes
      const batch = fb.writeBatch(db);
      for (const d of docs.slice(i, i + 400)) batch.set(fb.doc(col, d.id), clean(d));
      batch.commit().catch(e => say('error', e.message)); // not awaited: offline, it completes once back online
    }
  }
  function reconcile() {
    const m = merge(app.getBooks(), app.getDeleted(), remote);
    if (m.changed) app.applyBooks(m.books);
    app.settle(m.settled);
    write(m.push);
  }

  fb.onAuthStateChanged(auth, user => {
    stop?.(); stop = null; stopProfile?.(); stopProfile = null; col = null; remote = [];
    if (!user) return say('signed-out');
    say('connecting');
    stopProfile = fb.onSnapshot(profileDoc(), snap => { if (snap.exists()) app.onProfile?.(snap.data()); },
      () => {}); // refused until the database rules allow users/{id}: the name and photo then stay on this device
    col = fb.collection(db, 'users', user.uid, 'books');
    stop = fb.onSnapshot(col, { includeMetadataChanges: true }, snap => {
      remote = snap.docs.map(d => ({ ...d.data(), id: d.id }));
      reconcile();
      say(snap.metadata.fromCache ? 'offline' : snap.metadata.hasPendingWrites ? 'syncing' : 'synced');
    }, e => say('error', e.message));
  });

  const nice = e => ({
    'auth/invalid-credential': 'That email and password don’t match an account.',
    'auth/wrong-password': 'That email and password don’t match an account.',
    'auth/user-not-found': 'That email and password don’t match an account.',
    'auth/email-already-in-use': 'There is already an account for that email. Try “Sign in”.',
    'auth/weak-password': 'Choose a password of at least 6 characters.',
    'auth/invalid-email': 'That doesn’t look like an email address.',
    'auth/missing-password': 'Enter a password.',
    'auth/network-request-failed': 'Couldn’t reach the sync service. Check your connection.',
    'auth/operation-not-allowed': 'Email sign-in isn’t switched on in the Firebase project yet.',
  })[e.code] || e.message;
  const attempt = async fn => { try { await fn(); return ''; } catch (e) { return nice(e); } };

  return {
    /** Each returns '' on success, or a message to show. */
    signIn: (email, password) => attempt(() => fb.signInWithEmailAndPassword(auth, email, password)),
    signUp: (email, password) => attempt(() => fb.createUserWithEmailAndPassword(auth, email, password)),
    /** Saves { name, photo } for the signed-in person. Not awaited by callers: offline, it completes once back online. */
    saveProfile: p => {
      if (!auth.currentUser) return;
      const batch = fb.writeBatch(db);
      batch.set(profileDoc(), clean(p));
      batch.commit().catch(() => {});
    },
    resetPassword: email => attempt(() => fb.sendPasswordResetEmail(auth, email)),
    signOut: () => attempt(() => fb.signOut(auth)),
    /** Call after the device's books change. */
    localChanged: () => { if (col) reconcile(); },
  };
}
