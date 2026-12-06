import { useEffect, useRef, useState, useSyncExternalStore, type ComponentRef, type RefObject } from 'react';
import { AppState, Dimensions, type View } from 'react-native';

// When Today's looping animations may run: only while Today is the screen in front (no page pushed over it, no aspect
// page grown over it), the app is in the foreground, and the thing itself is on screen. Everything that loops forever
// on Today (the gym figure, the Now strip's glow and live dot) asks here, so a page that sits still draws nothing.
// Today sets `motion.set(on)` and calls `motion.scrolled()` from its scroll; the wide layout leaves it on.

type Sub = () => void;
const subs = new Set<Sub>();
const scrollSubs = new Set<Sub>();
/** What `useMotion` measures: the View it is given a ref to. */
export type MotionBox = ComponentRef<typeof View>;
let front = true; // Today is in front (set by the screen)
let foreground = AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
const tell = () => subs.forEach((f) => f());
AppState.addEventListener('change', (st) => {
  const on = st === 'active';
  if (on !== foreground) { foreground = on; tell(); }
});

export const motion = {
  /** Today is (or stops being) the screen in front. */
  set(on: boolean) { if (on !== front) { front = on; tell(); } },
  /** Today's page scrolled: whatever asked where it sits measures again. */
  scrolled() { scrollSubs.forEach((f) => f()); },
};

const allowed = () => front && foreground;
/** Today is in front and the app in the foreground. */
export function useMotionAllowed() {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, allowed, allowed);
}

/** Whether a looping animation in `ref`'s view may run: Today in front, the app in the foreground, and the view at
 *  least partly on screen. Measured when it mounts, on every scroll report, and when Today comes back; still until then. */
export function useMotion(ref: RefObject<MotionBox | null>) {
  const ok = useMotionAllowed();
  const [seen, setSeen] = useState(false); // still until measured
  const last = useRef(false);
  useEffect(() => {
    if (!ok) return;
    let alive = true;
    const measure = () => {
      ref.current?.measureInWindow((_x: number, y: number, _w: number, h: number) => {
        if (!alive || !h) return;
        const on = y < Dimensions.get('window').height && y + h > 0;
        if (on !== last.current) { last.current = on; setSeen(on); }
      });
    };
    measure();
    const later = setTimeout(measure, 120); // the first layout may not have landed yet
    scrollSubs.add(measure);
    return () => { alive = false; clearTimeout(later); scrollSubs.delete(measure); };
  }, [ok, ref]);
  return ok && seen;
}

/** Today in front only for the app being in the foreground (the dock's orb turns over aspect pages too). */
const fg = () => foreground;
export function useForeground() {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, fg, fg);
}

/** False until `open` first turns true, then true for good: a sheet that is never opened is never drawn, and one that
 *  was opened keeps its state (what was typed, a dictation running while it is hidden) as it always did. */
export function useEver(open: boolean) {
  const [ever, setEver] = useState(open);
  if (open && !ever) setEver(true);
  return ever || open;
}
