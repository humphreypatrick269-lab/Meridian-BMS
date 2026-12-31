import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import {
  DEFAULT_PREFERENCES,
  getChartPalette,
  getPrefsStorageKey,
  PREFS_ACTIVE_UID_KEY,
  resolveBackgroundStyle,
  resolveThemeMode,
  sanitizePreferences,
  type AppearancePreferences,
  type ChartPalette,
  type ResolvedTheme,
} from '../lib/theme';

interface ThemeContextValue {
  prefs: AppearancePreferences;
  resolvedTheme: ResolvedTheme;
  effectiveBackground: AppearancePreferences['background'];
  chartColors: ChartPalette;
  syncState: 'local' | 'synced' | 'syncing';
  updatePrefs: (patch: Partial<AppearancePreferences>) => void;
  setThemeMode: (mode: AppearancePreferences['theme']) => void;
  resetPrefs: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function readLocalPrefs(uid?: string | null): AppearancePreferences {
  try {
    const raw = window.localStorage.getItem(getPrefsStorageKey(uid));
    if (!raw) return { ...DEFAULT_PREFERENCES };
    return sanitizePreferences(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

function writeLocalPrefs(prefs: AppearancePreferences, uid?: string | null) {
  try {
    window.localStorage.setItem(getPrefsStorageKey(uid), JSON.stringify(prefs));
    if (uid) {
      window.localStorage.setItem(PREFS_ACTIVE_UID_KEY, uid);
    }
  } catch {
    // Ignore storage quota errors
  }
}

function getSystemDark(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function getSystemReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const initialUid = (() => {
    try {
      return window.localStorage.getItem(PREFS_ACTIVE_UID_KEY);
    } catch {
      return null;
    }
  })();

  const [activeUid, setActiveUid] = useState<string | null>(initialUid);
  const [prefs, setPrefs] = useState<AppearancePreferences>(() => readLocalPrefs(initialUid));
  const [systemDark, setSystemDark] = useState<boolean>(getSystemDark);
  const [systemReduced, setSystemReduced] = useState<boolean>(getSystemReducedMotion);
  const [syncState, setSyncState] = useState<'local' | 'synced' | 'syncing'>('local');
  const syncTimer = useRef<number | null>(null);
  const hydratedForUid = useRef<string | null>(null);

  const resolvedTheme = useMemo(
    () => resolveThemeMode(prefs.theme, systemDark),
    [prefs.theme, systemDark],
  );

  const effectiveBackground = useMemo(
    () => resolveBackgroundStyle(prefs.background, resolvedTheme),
    [prefs.background, resolvedTheme],
  );

  const effectiveMotion = systemReduced || prefs.motion === 'reduced' ? 'reduced' : 'standard';

  const chartColors = useMemo(
    () => getChartPalette(resolvedTheme, prefs.accent),
    [resolvedTheme, prefs.accent],
  );

  // Listen to OS color-scheme & reduced-motion changes
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const darkMq = window.matchMedia('(prefers-color-scheme: dark)');
    const motionMq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onDark = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    const onMotion = (e: MediaQueryListEvent) => setSystemReduced(e.matches);
    darkMq.addEventListener('change', onDark);
    motionMq.addEventListener('change', onMotion);
    return () => {
      darkMq.removeEventListener('change', onDark);
      motionMq.removeEventListener('change', onMotion);
    };
  }, []);

  // Apply centralized CSS attributes on <html> immediately
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = resolvedTheme;
    root.dataset.accent = prefs.accent;
    root.dataset.density = prefs.density;
    root.dataset.textScale = prefs.textScale;
    root.dataset.motion = effectiveMotion;
    root.dataset.bg = effectiveBackground;
    root.style.colorScheme = resolvedTheme;
  }, [resolvedTheme, prefs.accent, prefs.density, prefs.textScale, effectiveMotion, effectiveBackground]);

  // Isolate and sync appearance preferences per authenticated user profile in Firestore
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      const uid = fbUser?.uid ?? null;
      setActiveUid(uid);
      if (!uid) {
        try {
          window.localStorage.removeItem(PREFS_ACTIVE_UID_KEY);
        } catch {
          // Ignore
        }
        setPrefs(readLocalPrefs(null));
        setSyncState('local');
        hydratedForUid.current = null;
        return;
      }

      // Immediately restore local cache scoped to this account
      const localForUser = readLocalPrefs(uid);
      setPrefs(localForUser);
      try {
        window.localStorage.setItem(PREFS_ACTIVE_UID_KEY, uid);
      } catch {
        // Ignore
      }

      if (hydratedForUid.current === uid) return;
      hydratedForUid.current = uid;

      try {
        const snap = await getDoc(doc(db, `users/${uid}`));
        if (snap.exists()) {
          const remotePrefs = snap.data()?.preferences;
          if (remotePrefs && typeof remotePrefs === 'object') {
            const clean = sanitizePreferences(remotePrefs);
            setPrefs(clean);
            writeLocalPrefs(clean, uid);
          }
          setSyncState('synced');
        }
      } catch {
        // Fall back silently to local per-account preferences
        setSyncState('local');
      }
    });
    return unsub;
  }, []);

  const persistToCloud = useCallback((next: AppearancePreferences, uid: string | null) => {
    if (!uid || !auth.currentUser || auth.currentUser.uid !== uid) {
      setSyncState('local');
      return;
    }
    if (syncTimer.current) window.clearTimeout(syncTimer.current);
    setSyncState('syncing');
    syncTimer.current = window.setTimeout(async () => {
      try {
        await updateDoc(doc(db, `users/${uid}`), {
          preferences: next,
          updatedAt: serverTimestamp(),
        });
        setSyncState('synced');
      } catch {
        setSyncState('local');
      }
    }, 350);
  }, []);

  const updatePrefs = useCallback(
    (patch: Partial<AppearancePreferences>) => {
      setPrefs((prev) => {
        const merged = sanitizePreferences({ ...prev, ...patch });
        writeLocalPrefs(merged, activeUid);
        persistToCloud(merged, activeUid);
        return merged;
      });
    },
    [activeUid, persistToCloud],
  );

  const setThemeMode = useCallback(
    (mode: AppearancePreferences['theme']) => {
      updatePrefs({ theme: mode });
    },
    [updatePrefs],
  );

  const resetPrefs = useCallback(() => {
    const clean = { ...DEFAULT_PREFERENCES };
    setPrefs(clean);
    writeLocalPrefs(clean, activeUid);
    persistToCloud(clean, activeUid);
  }, [activeUid, persistToCloud]);

  useEffect(() => {
    return () => {
      if (syncTimer.current) window.clearTimeout(syncTimer.current);
    };
  }, []);

  return (
    <ThemeContext.Provider
      value={{
        prefs,
        resolvedTheme,
        effectiveBackground,
        chartColors,
        syncState,
        updatePrefs,
        setThemeMode,
        resetPrefs,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider');
  return ctx;
}
