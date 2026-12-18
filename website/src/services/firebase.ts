// Split per SDK so the home page loads only what it uses (firebaseApp, firebaseAuth, firebaseFunctions).
import { getFirestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import { app } from './firebaseApp';

export { app } from './firebaseApp';
export { auth } from './firebaseAuth';
export { functions } from './firebaseFunctions';
export const db = getFirestore(app);
export const storage = getStorage(app);
