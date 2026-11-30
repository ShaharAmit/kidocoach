import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '../services/firebase';
import { getActiveChildId, getChildren, setActiveChildId, subscribeFamily } from '../services/profile';
import { ChildProfile } from '../types';
import { childIdOf } from '../utils/children';

type Family = {
  /** Every child on this device, oldest first. */
  children: ChildProfile[];
  /** The child whose routines and rewards are on screen. */
  activeChild: ChildProfile | null;
  activeChildId: string | null;
  loading: boolean;
  switchChild: (childId: string) => Promise<void>;
};

/** The family on this device, kept current across edits, child switches and account changes. */
export function useFamily(): Family {
  const [state, setState] = useState<{ children: ChildProfile[]; activeChildId: string | null; loading: boolean }>({
    children: [], activeChildId: null, loading: true,
  });

  useEffect(() => {
    let mounted = true;
    const load = () => {
      Promise.all([getChildren(), getActiveChildId()])
        .then(([children, activeChildId]) => {
          if (mounted) setState({ children, activeChildId, loading: false });
        })
        .catch((err) => {
          console.warn('[useFamily] Failed to load the family:', err);
          if (mounted) setState((previous) => ({ ...previous, loading: false }));
        });
    };
    load();
    const unsubscribeFamily = subscribeFamily(load);
    const unsubscribeAuth = onAuthStateChanged(auth, load);
    return () => {
      mounted = false;
      unsubscribeFamily();
      unsubscribeAuth();
    };
  }, []);

  const switchChild = useCallback(async (childId: string) => {
    await setActiveChildId(childId);
  }, []);

  return {
    children: state.children,
    activeChildId: state.activeChildId,
    activeChild: state.children.find((child) => childIdOf(child) === state.activeChildId) ?? null,
    loading: state.loading,
    switchChild,
  };
}
