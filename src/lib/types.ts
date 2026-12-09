// Types from plans/share-gateway-api.md (Share gateway API v1).

export type ProcessOption = { id: string; label: string; default?: boolean; enabled: boolean; note?: string };

export type Target = {
  id: string;
  type: 'content-os' | 'send-to-pc' | 'duet' | string;
  label: string;
  description?: string;
  accepts: ('url' | 'file' | 'text')[];
  modes: string[];
  enabled: boolean;
  accounts?: string[];
  defaultAccount?: string;
  processOptions?: ProcessOption[];
};

export type Settings = { sendToPc: boolean; dailyCapInr?: number; spentTodayInr?: number; inrPerCredit?: number | null };

export type TargetsResponse = { targets: Target[]; settings: Settings };

export type ItemStatus =
  | 'received' | 'fetching' | 'fetched' | 'analyzing' | 'idea'
  | 'queued' | 'submitted' | 'generated' | 'edited' | 'checked'
  | 'scheduled' | 'held' | 'skipped' | 'saved' | 'failed'
  | 'processing' | 'ready' | 'posting' | 'posted';

export type Session = {
  purpose: 'make' | 'post';
  status: string;
  link: string | null;
  paidBudgetInr: number;
  startedAt: string;
  endedAt: string | null;
};

export type PostState = { status: string; target?: string; at?: string | null; url?: string | null; error?: string; postId?: string };

export type Estimate = {
  paid: 'yes' | 'maybe' | 'unlikely';
  credits: number | null;
  inr: number | null;
  inrPerCredit: number | null;
  capInr: number;
  spentTodayInr: number;
  remainingInr: number;
  paidAllowed: boolean;
  note: string;
};

export type PostTarget = { id: string; label: string; platform: string; via: 'realflow' | 'browser'; slots: string[]; timezone: string };
export type PostOptions = { defaultTarget: string | null; targets: PostTarget[] };

export type Idea = {
  name: string;
  replace: string;
  summary: string;
  plan: string;
  estimateCredits: number | null;
  comparedWith: string[];
};

export type Item = {
  id: string;
  targetId: string;
  mode: 'quick' | 'feedback' | 'file' | 'note';
  status: ItemStatus;
  url: string | null;
  fileName: string | null;
  account: string | null;
  note: string | null;
  process: 'queue' | 'higgsfield-cli';
  dontMake: boolean;
  postToday: boolean;
  idea: Idea | null;
  hold: string | null;
  scheduledAt: string | null;
  kind?: 'link' | 'file' | 'image';
  session?: Session | null;
  result?: { title: string | null; caption: string | null; readyAt: string } | null;
  post?: PostState | null;
  hasSheet: boolean;
  hasVideo: boolean;
  hasPoster?: boolean;
  error: string | null;
  createdAt: string;
  updatedAt: string;
};

export type Health = { ok: boolean; name: string; version: string; lan: string[]; time: string };
