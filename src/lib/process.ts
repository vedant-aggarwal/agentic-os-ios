// Process now: show the cost first when paid tools may be used, then ask the PC to start
// a T3 Code session for this one item. The tap is the go-ahead for that item only.
import { Alert } from 'react-native';
import { getEstimate, processItem } from './net';
import type { Estimate, Item } from './types';

/** queued · processing · ready · posting · posted · failed (plus skipped/saved). */
export function displayStatus(i: Item): string {
  switch (i.status) {
    case 'processing':
      return i.session?.status === 'waiting' ? 'needs you in T3' : 'processing';
    case 'ready':
      return i.post?.status === 'failed' ? 'ready · post failed' : 'ready';
    case 'posting':
      return 'posting';
    case 'posted':
    case 'scheduled':
      return i.post?.status === 'scheduled' || (i.scheduledAt && Date.parse(i.scheduledAt) > Date.now()) ? 'scheduled' : 'posted';
    case 'failed':
    case 'skipped':
    case 'saved':
      return i.status;
    default:
      return 'queued';
  }
}

export function statusKey(i: Item): string {
  const d = displayStatus(i);
  if (d.startsWith('ready')) return 'ready';
  if (d === 'scheduled') return 'posted';
  if (d === 'needs you in T3') return 'held';
  return d;
}

export function canProcess(i: Item) {
  return i.targetId === 'content-os' && !['processing', 'posting', 'posted', 'scheduled', 'saved'].includes(i.status);
}

const rs = (n: number | null | undefined) => (n == null ? 'unknown' : `Rs ${n}`);

function costMessage(e: Estimate) {
  const lines = [e.note];
  if (e.capInr > 0) {
    lines.push(`Estimated: ${e.paid === 'unlikely' ? 'Rs 0 (free tools)' : rs(e.inr)}.`);
    lines.push(`Left today: Rs ${e.remainingInr} of your Rs ${e.capInr} cap.`);
  }
  return lines.join('\n\n');
}

/** Resolves with the updated item, or null if he cancelled. Throws on PC errors. */
export async function processNow(item: Item): Promise<Item | null> {
  const { estimate: e } = await getEstimate(item.id);
  const choice = await new Promise<'paid' | 'free' | null>((resolve) => {
    const buttons: { text: string; style?: 'cancel' | 'default' | 'destructive'; onPress: () => void }[] = [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(null) },
    ];
    if (e.capInr > 0 && e.paidAllowed) {
      buttons.push({ text: 'Free tools only', onPress: () => resolve('free') });
      buttons.push({ text: e.inr != null ? `Process (about Rs ${e.inr})` : `Process (up to Rs ${e.remainingInr})`, onPress: () => resolve('paid') });
    } else {
      buttons.push({ text: e.capInr > 0 ? 'Process with free tools' : 'Process now', onPress: () => resolve('free') });
    }
    Alert.alert('Process now?', costMessage(e), buttons, { cancelable: true, onDismiss: () => resolve(null) });
  });
  if (!choice) return null;
  const res = await processItem(item.id, choice === 'paid');
  return res.item;
}
