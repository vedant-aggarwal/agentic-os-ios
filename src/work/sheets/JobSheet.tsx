import { type Href, router } from 'expo-router';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { lightTap } from '@/components/Glass';
import { ApiError } from '@/lib/api';
import { DEMO } from '@/lib/demo';
import { C, F } from '@/theme';
import { workApi } from '../api';
import { closeSheet, openSheet } from '../bus';
import { useFanProjects, useProjectHome, useWorkHome, useWorkNotice, work } from '../store';
import type { Engine, EngineHealth, Folder, Perm, ResolvedItem } from '../types';
import { resolvedLine } from '../ui/resolved';
import { appendText, useDictation } from '../voice';
import { DictationLine, MicButton, ProjectChip, ProjectPicker, shortPath, startFolder } from './parts';
import { Chip, Glyph, Press, PrimaryButton, Segmented, SectionLabel, Sheet, SheetFooter, SheetHeader, sheetStyles } from './Sheet';

// With `resume` (a resolved session, from its hold menu) it is "Continue": the saved chat rides along as a skill card
// (continue-resolved), the box asks what to do now (empty means carry on), and it starts where the old one ran.
//
// New job: Claude or Codex as two big buttons, the idea and tasks it carries as chips, Additional context (the mic
// adds to it), the folder it starts in (tap for the project's other folders), and the permission mode. The engines'
// logins are checked first (GET /engines/health): Start stays off while the chosen one can't run, with its reason.
// Start opens the job's thread at once.

const ENGINES: { key: Engine; name: string }[] = [{ key: 'claude', name: 'Claude' }, { key: 'codex', name: 'Codex' }];
const PERMS: { value: Perm; label: string }[] = [{ value: 'ask', label: 'Ask' }, { value: 'edits', label: 'Edits' }, { value: 'auto', label: 'Auto' }];
const PERM_NOTE: Record<Perm, string> = {
  ask: 'Asks you before it edits a file or runs a command.',
  edits: 'Edits files on its own. Asks before running commands.',
  auto: 'Edits files and runs commands without asking.',
};
// the last choices, so the next job starts the way the last one did (this app run)
const last: { engine: Engine; perm: Perm } = { engine: 'claude', perm: 'ask' };
const remember = (engine: Engine, perm: Perm) => { last.engine = engine; last.perm = perm; };

type Health = { s: 'loading' } | { s: 'ok'; h: EngineHealth } | { s: 'error'; status: number; message: string };
function useHealth() {
  const [health, setHealth] = useState<Health>({ s: 'loading' });
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let alive = true;
    const at = new Date().toISOString();
    const run = DEMO
      ? Promise.resolve<EngineHealth>({ claude: { ok: true, detail: null, checkedAt: at }, codex: { ok: true, detail: null, checkedAt: at } })
      : workApi.health();
    run.then((h) => { if (alive) setHealth({ s: 'ok', h }); })
      .catch((e) => { if (alive) setHealth({ s: 'error', status: e instanceof ApiError ? e.status : 0, message: (e as Error).message }); });
    return () => { alive = false; };
  }, [nonce]);
  return { health, retry: () => { setHealth({ s: 'loading' }); setNonce((n) => n + 1); } };
}

type JobProps = { project: string | null; text?: string; idea?: string | null; tasks?: string[]; resume?: ResolvedItem };

export function JobSheet(props: JobProps) {
  return (
    <Sheet label={props.resume ? 'Continue working' : 'New job'}>
      <JobBody {...props} />
    </Sheet>
  );
}

function JobBody({ project: initial, text, idea, tasks, resume }: JobProps) {
  const projects = useFanProjects();
  const notice = useWorkNotice();
  const { health, retry } = useHealth();
  const [engine, setEngine] = useState<Engine>(resume?.engine === 'codex' || resume?.engine === 'claude' ? resume.engine : last.engine);
  const [perm, setPerm] = useState<Perm>(last.perm);
  const [project, setProject] = useState(initial);
  const [picking, setPicking] = useState(false);
  const [context, setContext] = useState(text ?? '');
  const [ideaId, setIdeaId] = useState(idea ?? null);
  const [taskIds, setTaskIds] = useState(tasks ?? []);
  const [folderPick, setFolderPick] = useState<string | null>(resume?.folder ?? null);
  const [choosingFolder, setChoosingFolder] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const latest = useRef(context);
  useLayoutEffect(() => { latest.current = context; });
  const dict = useDictation((words) => setContext(appendText(latest.current, words)));

  const card = project ? projects?.find((p) => p.slug === project) ?? null : null;
  // Continuing: the folder the old session ran in comes first, even when it isn't one of the project's.
  const ranIn: Folder | null = resume?.folder ? { path: resume.folder, label: 'Where it ran' } : null;
  const own = card?.folders ?? [];
  const folders = ranIn && !own.some((f) => samePath(f.path, ranIn.path)) ? [ranIn, ...own] : own;
  const folder = folders.find((f) => samePath(f.path, folderPick ?? '')) ?? (ranIn && !card ? ranIn : startFolder(card));

  const state = (e: Engine): 'checking' | 'ready' | 'broken' | 'unknown' =>
    health.s === 'loading' ? 'checking' : health.s === 'error' ? 'unknown' : health.h[e]?.ok ? 'ready' : 'broken';
  const chosen = state(engine);
  // a PC without the health route yet still starts jobs; one that can't be reached can't
  const engineOk = chosen === 'ready' || (chosen === 'unknown' && health.s === 'error' && health.status !== 0);
  const hasWork = !!(context.trim() || ideaId || taskIds.length || resume);
  const canStart = engineOk && !!folder && hasWork && dict.state === 'idle' && !busy;

  const start = async () => {
    if (!canStart || !folder) return;
    remember(engine, perm);
    setBusy(true); setFailed(false);
    if (resume) {
      const out = await work.continueResolved(resume.id, { text: context.trim(), engine, perm, folder: folder.path });
      setBusy(false);
      if (!out) { setFailed(true); return; }
      closeSheet();
      if (out.job) router.push(`/work/job/${out.job.id}` as Href);
      return;
    }
    const job = await work.startJob({
      engine, project, perm, folder: folder.path,
      context: context.trim() || undefined, idea: ideaId ?? undefined, tasks: taskIds.length ? taskIds : undefined,
    });
    setBusy(false);
    if (!job) { setFailed(true); return; }
    closeSheet();
    router.push(`/work/job/${job.id}` as Href);
  };

  return (
    <>
      <SheetHeader title={resume ? 'Continue working' : 'New job'} />
      <ScrollView style={s.scroll} contentContainerStyle={[sheetStyles.pad, { gap: 16, paddingTop: 4 }]} keyboardShouldPersistTaps="handled">
        <View style={{ gap: 8 }}>
          <View style={s.engines} accessibilityRole="radiogroup" accessibilityLabel="Engine">
            {ENGINES.map((e) => {
              const st = state(e.key);
              const on = engine === e.key;
              return (
                <Press key={e.key} label={`${e.name}. ${st === 'ready' ? 'Ready' : st === 'broken' ? 'Not ready' : st === 'checking' ? 'Checking' : 'Not checked'}`}
                  selected={on} onPress={() => setEngine(e.key)} style={[s.engine, on && s.engineOn]}>
                  <Text style={s.engineName}>{e.name}</Text>
                  <Text style={[s.engineSub, st === 'broken' && { color: C.danger }]}>
                    {st === 'ready' ? 'Ready' : st === 'broken' ? 'Not ready' : st === 'checking' ? 'Checking' : 'Not checked'}
                  </Text>
                </Press>
              );
            })}
          </View>
          <HealthLine health={health} engine={engine} onRetry={retry} />
        </View>

        {resume ? <ResumeCard item={resume} /> : null}

        {ideaId || taskIds.length ? (
          <Included project={project} idea={ideaId} tasks={taskIds}
            onDropIdea={() => setIdeaId(null)} onDropTask={(id) => setTaskIds((l) => l.filter((x) => x !== id))} />
        ) : null}

        <View style={{ gap: 8 }}>
          <SectionLabel>{resume ? 'What to do now' : ideaId || taskIds.length ? 'Additional context' : 'What should it do?'}</SectionLabel>
          <View style={[sheetStyles.box, s.contextBox]}>
            <TextInput value={context} onChangeText={setContext} multiline
              placeholder={resume ? 'Leave empty to carry on where it stopped' : ideaId || taskIds.length ? 'Anything it should know' : 'Describe the job'}
              placeholderTextColor={C.faint} style={s.context} accessibilityLabel="Additional context" />
            <View style={s.contextMic}><MicButton d={dict} /></View>
          </View>
          <DictationLine d={dict} />
        </View>

        <View style={{ gap: 8 }}>
          <SectionLabel>Starts in</SectionLabel>
          {!project && !ranIn ? (
            <Text style={sheetStyles.note}>Pick a project below. The job runs in its folder.</Text>
          ) : projects === null && !ranIn ? (
            <View style={s.inline}><ActivityIndicator size="small" color={C.muted} /><Text style={sheetStyles.note}>Loading the project</Text></View>
          ) : !folder ? (
            <View style={s.inline}>
              <Text style={[sheetStyles.note, { flex: 1 }]}>This project has no folder yet.</Text>
              {project ? (
                <Pressable accessibilityRole="button" hitSlop={8} onPress={() => { lightTap(); openSheet({ kind: 'projectSettings', project }); }}>
                  <Text style={s.link}>Link a folder</Text>
                </Pressable>
              ) : null}
            </View>
          ) : (
            <>
              {folders.length > 1 ? (
                <Press label={`Starts in ${folder.label}, ${shortPath(folder.path)}. Change`} onPress={() => setChoosingFolder((v) => !v)}
                  selected={choosingFolder} style={[sheetStyles.box, s.folder]}>
                  <FolderText label={folder.label} path={folder.path} />
                  <Glyph name="chevron.up.chevron.down" size={14} color={C.muted} alt="⇅" />
                </Press>
              ) : (
                <View style={[sheetStyles.box, s.folder]} accessible accessibilityLabel={`Starts in ${folder.label}, ${shortPath(folder.path)}`}>
                  <FolderText label={folder.label} path={folder.path} />
                </View>
              )}
              {choosingFolder ? (
                <Animated.View entering={FadeIn.duration(160)} style={[sheetStyles.box, { paddingVertical: 4 }]}>
                  {folders.map((f, i) => (
                    <Pressable key={f.path} accessibilityRole="radio" accessibilityState={{ checked: f.path === folder.path }}
                      onPress={() => { lightTap(); setFolderPick(f.path); setChoosingFolder(false); }}
                      style={({ pressed }) => [s.folderOpt, i > 0 && s.folderLine, pressed && { backgroundColor: 'rgba(255,255,255,0.06)' }]}>
                      <FolderText label={f.label} path={f.path} />
                      {f.path === folder.path ? <Glyph name="checkmark" size={14} alt="✓" /> : null}
                    </Pressable>
                  ))}
                </Animated.View>
              ) : null}
            </>
          )}
        </View>

        <View style={{ gap: 8 }}>
          <SectionLabel>Permissions</SectionLabel>
          <Segmented options={PERMS} value={perm} onChange={setPerm} label="Permission mode" />
          <Text style={sheetStyles.note}>{PERM_NOTE[perm]}</Text>
        </View>

        {failed ? <Text style={sheetStyles.error}>{notice ?? 'Couldn’t start the job. Try again.'}</Text> : null}
      </ScrollView>
      {picking ? <ProjectPicker slug={project} allowInbox={false} onPick={(p) => { setProject(p); setFolderPick(null); setChoosingFolder(false); setPicking(false); }} /> : null}
      <SheetFooter>
        <View style={s.flex}><ProjectChip slug={project} open={picking} onToggle={() => setPicking((v) => !v)} /></View>
        <PrimaryButton label="Start" onPress={start} disabled={!canStart} busy={busy} />
      </SheetFooter>
    </>
  );
}

const samePath = (a: string, b: string) => a.replace(/[\\/]+$/, '').replace(/\//g, '\\').toLowerCase() === b.replace(/[\\/]+$/, '').replace(/\//g, '\\').toLowerCase();

/** The resolved session this job carries on, as the skill card it goes in with. It can't be dropped: it is the job. */
function ResumeCard({ item }: { item: ResolvedItem }) {
  return (
    <View style={{ gap: 8 }}>
      <SectionLabel>Included</SectionLabel>
      <View style={[sheetStyles.box, s.resume]} accessible
        accessibilityLabel={`Resume previous session: ${item.title}. ${resolvedLine(item)}. Goes in as the continue-resolved skill`}>
        <View style={s.resumeIcon}><Glyph name="arrow.uturn.forward" size={15} color={C.text} alt="↻" /></View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={s.resumeKicker}>Resume previous session</Text>
          <Text style={s.resumeTitle} numberOfLines={2}>{item.title}</Text>
          <Text style={s.resumeSub} numberOfLines={1}>{resolvedLine(item)}</Text>
          <View style={s.skillRow}>
            <Text style={s.skill}>Skill · continue-resolved</Text>
            {item.sessionId ? <Text style={s.resumeSub} numberOfLines={1}>{`Session ${item.sessionId.slice(0, 8)}`}</Text> : null}
          </View>
        </View>
      </View>
    </View>
  );
}

function FolderText({ label, path }: { label: string; path: string }) {
  return (
    <View style={{ flex: 1, gap: 2 }}>
      <Text style={s.folderLabel} numberOfLines={1}>{label}</Text>
      <Text style={s.folderPath}>{shortPath(path)}</Text>
    </View>
  );
}

function HealthLine({ health, engine, onRetry }: { health: Health; engine: Engine; onRetry: () => void }) {
  const name = engine === 'claude' ? 'Claude' : 'Codex';
  const again = (
    <Pressable accessibilityRole="button" hitSlop={8} onPress={() => { lightTap(); onRetry(); }}><Text style={s.link}>Check again</Text></Pressable>
  );
  if (health.s === 'loading') return <Text style={sheetStyles.note}>Checking the {name} login on your PC</Text>;
  if (health.s === 'error') {
    if (health.status === 0) return <View style={s.inline}><Text style={[sheetStyles.error, { flex: 1 }]}>{health.message}</Text>{again}</View>;
    return (
      <View style={s.inline}>
        <Text style={[sheetStyles.note, { flex: 1 }]}>Couldn’t check the {name} login, so the job may fail to start.</Text>
        {again}
      </View>
    );
  }
  const e = health.h[engine];
  if (e?.ok) return null;
  return (
    <View style={s.inline}>
      <Text style={[sheetStyles.error, { flex: 1 }]}>{e?.detail ? `${name} can’t start: ${e.detail}` : `${name} can’t start on your PC right now.`}</Text>
      {again}
    </View>
  );
}

/** The idea and tasks the job carries, as chips. Tap one to leave it out. */
function Included(p: { project: string | null; idea: string | null; tasks: string[]; onDropIdea: () => void; onDropTask: (id: string) => void }) {
  return p.project ? <IncludedInProject {...p} project={p.project} /> : <IncludedInInbox {...p} />;
}
function IncludedInProject(p: { project: string; idea: string | null; tasks: string[]; onDropIdea: () => void; onDropTask: (id: string) => void }) {
  const { slot } = useProjectHome(p.project);
  return <IncludedChips {...p} ideas={slot.data?.ideas ?? []} taskRows={slot.data?.tasks ?? []} />;
}
function IncludedInInbox(p: { idea: string | null; tasks: string[]; onDropIdea: () => void; onDropTask: (id: string) => void }) {
  const home = useWorkHome();
  return <IncludedChips {...p} ideas={home.data?.inbox.ideas ?? []} taskRows={home.data?.inbox.tasks ?? []} />;
}
function IncludedChips({ idea, tasks, ideas, taskRows, onDropIdea, onDropTask }: {
  idea: string | null; tasks: string[]; ideas: { id: string; title: string }[]; taskRows: { id: string; title: string }[];
  onDropIdea: () => void; onDropTask: (id: string) => void;
}) {
  const x = <Glyph name="xmark" size={10} color={C.muted} alt="×" />;
  return (
    <View style={{ gap: 8 }}>
      <SectionLabel>Included</SectionLabel>
      <View style={s.chips}>
        {idea ? <Chip label={ideas.find((i) => i.id === idea)?.title ?? 'Idea'} trailing={x} onPress={onDropIdea} a11y="Idea included. Tap to leave it out" /> : null}
        {tasks.map((id) => (
          <Chip key={id} label={taskRows.find((t) => t.id === id)?.title ?? 'Task'} trailing={x} onPress={() => onDropTask(id)} a11y="Task included. Tap to leave it out" />
        ))}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  scroll: { flexShrink: 1 },
  engines: { flexDirection: 'row', gap: 8 },
  engine: {
    flex: 1, height: 72, borderRadius: 16, borderCurve: 'continuous', paddingHorizontal: 16, justifyContent: 'center', gap: 2,
    backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: 1.5, borderColor: 'transparent',
  },
  engineOn: { backgroundColor: 'rgba(255,255,255,0.12)', borderColor: 'rgba(255,255,255,0.7)' },
  engineName: { fontFamily: F.semibold, fontSize: 18, lineHeight: 24, color: C.text },
  engineSub: { fontFamily: F.medium, fontSize: 14, lineHeight: 20, color: C.muted },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  contextBox: { minHeight: 104, paddingLeft: 12, paddingRight: 56, paddingVertical: 8 },
  context: { fontFamily: F.regular, fontSize: 16, lineHeight: 24, color: C.text, minHeight: 88, maxHeight: 180, paddingVertical: 0, textAlignVertical: 'top' },
  contextMic: { position: 'absolute', right: 8, bottom: 8 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  link: { fontFamily: F.semibold, fontSize: 14, lineHeight: 20, color: C.text },
  folder: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 8 },
  folderOpt: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 8 },
  folderLine: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(255,255,255,0.10)' },
  folderLabel: { fontFamily: F.semibold, fontSize: 16, lineHeight: 24, color: C.text },
  folderPath: { fontFamily: F.regular, fontSize: 14, lineHeight: 20, color: C.faint },
  flex: { flex: 1, alignItems: 'flex-start' },
  resume: { flexDirection: 'row', gap: 12, padding: 12 },
  resumeIcon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.1)' },
  resumeKicker: { fontFamily: F.semibold, fontSize: 12, lineHeight: 16, color: C.muted, textTransform: 'uppercase', letterSpacing: 0.4 },
  resumeTitle: { fontFamily: F.semibold, fontSize: 16, lineHeight: 22, color: C.text },
  resumeSub: { fontFamily: F.regular, fontSize: 13, lineHeight: 18, color: C.faint, flexShrink: 1 },
  skillRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  skill: { fontFamily: F.medium, fontSize: 12, lineHeight: 16, color: C.text, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8, backgroundColor: 'rgba(255,255,255,0.1)', overflow: 'hidden' },
});
