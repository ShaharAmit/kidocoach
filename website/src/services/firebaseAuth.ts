import {
  type Auth,
  browserLocalPersistence,
  getAuth,
  browserSessionPersistence,
  indexedDBLocalPersistence,
  initializeAuth,
} from 'firebase/auth';
import { app } from './firebaseApp';

// Same persistence as getAuth(), but without the popup resolver: getAuth() preloads Google's auth
// iframe (~130 KB of scripts) on every page. Popup sign-in passes browserPopupRedirectResolver.
function createAuth(): Auth {
  try {
    return initializeAuth(app, {
      persistence: [indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence],
    });
  } catch {
    // Already initialized (dev hot reload).
    return getAuth(app);
  }
}

export const auth = createAuth();
