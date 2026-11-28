'use client';

import { initializeApp, getApps, getApp, FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged as firebaseOnAuthStateChanged,
  User,
  Auth,
  NextOrObserver,
  ErrorFn,
  CompleteFn,
  Unsubscribe,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDocFromServer,
  Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const isBrowser = typeof window !== 'undefined';

const app: FirebaseApp | null = isBrowser
  ? getApps().length > 0
    ? getApp()
    : initializeApp(firebaseConfig)
  : null;

export const db: Firestore = (
  isBrowser && app
    ? getFirestore(app, firebaseConfig.firestoreDatabaseId)
    : null
) as unknown as Firestore;

export const auth: Auth = (
  isBrowser && app
    ? getAuth(app)
    : ({ currentUser: null } as unknown as Auth)
) as Auth;

export function onAuthStateChanged(
  authInstance: Auth,
  nextOrObserver: NextOrObserver<User>,
  error?: ErrorFn,
  completed?: CompleteFn
): Unsubscribe {
  if (!isBrowser || !app) {
    return () => {};
  }
  return firebaseOnAuthStateChanged(authInstance, nextOrObserver, error, completed);
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          displayName: provider.displayName,
          email: provider.email,
          photoUrl: provider.photoURL,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function signInWithGooglePopup(): Promise<User> {
  if (!isBrowser || !app) {
    throw new Error('Google Sign-In is only available in the browser.');
  }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const credential = await signInWithPopup(auth, provider);
  return credential.user;
}

export async function signOutFromCloudSync(): Promise<void> {
  if (!isBrowser || !app) return;
  await signOut(auth);
}

export type { User };

let connectionTested = false;
export async function verifyFirestoreConnectivityOnce(): Promise<void> {
  if (!isBrowser || !app || !db || connectionTested) return;
  connectionTested = true;
  try {
    await getDocFromServer(doc(db, '_connection_probe_', 'ping'));
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes('the client is offline')
    ) {
      console.error(
        'Please check your Firebase configuration. The Firestore client reported offline state.'
      );
    }
  }
}
