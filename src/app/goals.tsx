import { GoalsPage } from '@/goals/GoalsPage';
import { SignedIn } from '@/line/parts';

// Goals: his mission line, goals by horizon with their pace, adding and closing them, and his life wheel (src/goals).
// Opened from Home's Goals row, the card on Nora's desk and agenticos://goals.
export default function GoalsRoute() {
  return <SignedIn><GoalsPage /></SignedIn>;
}
