import { SignedIn } from '@/line/parts';
import { NoraDesk } from '@/nora/desk/Desk';

// Nora's desk: her offers, what she did today, her jobs, her memory and how often she nudges (src/nora/desk).
// Opened from Home's "Nora's desk" row and agenticos://nora/desk.
export default function NoraDeskPage() {
  return <SignedIn><NoraDesk /></SignedIn>;
}
