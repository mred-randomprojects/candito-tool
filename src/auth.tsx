import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User,
} from "firebase/auth";
import { auth } from "./firebase";

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  /**
   * Whether this device belongs to a lifter who has signed in before. Training
   * lives in localStorage, so this is enough to open the app and train — the
   * Firebase user is only needed to sync, and waiting on it in a gym with no
   * signal is what left the app stuck on a spinner.
   */
  signedInBefore: boolean;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const googleProvider = new GoogleAuthProvider();

const SIGNED_IN_KEY = "candito-signed-in";

function readSignedInFlag(): boolean {
  try {
    return localStorage.getItem(SIGNED_IN_KEY) != null;
  } catch {
    // Storage blocked (private mode) — fall back to the normal sign-in flow.
    return false;
  }
}

function writeSignedInFlag(uid: string | null): void {
  try {
    if (uid == null) {
      localStorage.removeItem(SIGNED_IN_KEY);
    } else {
      localStorage.setItem(SIGNED_IN_KEY, uid);
    }
  } catch {
    // Only a startup hint; losing it costs a sign-in, not data.
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [signedInBefore, setSignedInBefore] = useState(readSignedInFlag);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setLoading(false);
      if (firebaseUser != null) {
        writeSignedInFlag(firebaseUser.uid);
        setSignedInBefore(true);
        return;
      }
      // A null user while offline usually means Firebase could not restore its
      // own session, not that the lifter signed out — keep local access.
      if (navigator.onLine) {
        writeSignedInFlag(null);
        setSignedInBefore(false);
      }
    });
    return unsubscribe;
  }, []);

  const signIn = useCallback(async () => {
    await signInWithPopup(auth, googleProvider);
  }, []);

  const signOut = useCallback(async () => {
    writeSignedInFlag(null);
    setSignedInBefore(false);
    await firebaseSignOut(auth);
  }, []);

  return (
    <AuthContext.Provider
      value={{ user, loading, signedInBefore, signIn, signOut }}
    >
      {children}
    </AuthContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (ctx == null) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return ctx;
}
