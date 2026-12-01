import { SignedIn } from '@/line/parts';
import { ScreenTimePage } from '@/nora/screentime/ScreenTimePage';

// Screen Time: feed minutes, Nora's lock and Unlock now (src/nora/screentime). Opened from the card on Nora's desk and
// agenticos://nora/screentime (the shield's "Nora se poocho" notification).
export default function ScreenTimeRoute() {
  return <SignedIn><ScreenTimePage /></SignedIn>;
}
