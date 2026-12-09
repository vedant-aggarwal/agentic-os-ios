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

export type Settings = { sendToPc: boolean };

export type TargetsResponse = { targets: Target[]; settings: Settings };

export type ItemStatus =
  | 'received' | 'fetching' | 'fetched' | 'analyzing' | 'idea'
  | 'queued' | 'submitted' | 'generated' | 'edited' | 'checked'
  | 'scheduled' | 'held' | 'skipped' | 'saved' | 'failed';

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
  hasSheet: boolean;
  hasVideo: boolean;
  error: string | null;
  createdAt: string;
  updatedAt: string;
};

export type Health = { ok: boolean; name: string; version: string; lan: string[]; time: string };
