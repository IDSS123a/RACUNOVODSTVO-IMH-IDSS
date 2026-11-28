import { createContext, useContext, useEffect } from 'react';

/**
 * One „Nazad“ button for the whole application (Director, 2026-11-28: the family screen had two — „Nazad“ on top and
 * ← next to the name — leading to different places). A page that has a step of its own (an open family → the list of
 * families) registers it; the top „Nazad“ then goes one step back, and only from the page itself to where the
 * operator came from.
 */
export interface BackStep {
  /** Said on the button: „Nazad {label}“, e.g. „na spisak porodica“. */
  readonly label: string;
  readonly go: () => void;
}

export const BackStepContext = createContext<(step: BackStep | null) => void>(() => undefined);

/** Register the page's own back step while it is shown; pass a memoised value (or null for none). */
export function useBackStep(step: BackStep | null): void {
  const register = useContext(BackStepContext);
  useEffect(() => {
    register(step);
    return () => {
      register(null);
    };
  }, [register, step]);
}
