import { useCallback, useEffect, useState } from 'react';
import { kv } from '@/work/kv';

// A group folded shut (Today's "Done today", Home's "Later" and "Completed today"): closed until he opens it, and
// remembered on the device, so it opens the way he left it next time.

const KEY = 'fold:v1:';
const known = new Map<string, boolean>(); // read once per launch, then kept here

/** [open, toggle] for the group `id`; closed by default. */
export function useFold(id: string): [boolean, () => void] {
  const [open, setOpen] = useState(() => known.get(id) ?? false);
  useEffect(() => {
    if (known.has(id)) return;
    let live = true;
    kv.get(KEY + id).then((v) => {
      const on = v === '1';
      known.set(id, on);
      if (live) setOpen(on);
    }).catch(() => {});
    return () => { live = false; };
  }, [id]);
  const toggle = useCallback(() => {
    setOpen((o) => {
      const next = !o;
      known.set(id, next);
      void kv.set(KEY + id, next ? '1' : '0').catch(() => {});
      return next;
    });
  }, [id]);
  return [open, toggle];
}
