import * as Haptics from 'expo-haptics';
import { useCallback, useMemo, useState } from 'react';
import type { GestureResponderEvent } from 'react-native';
import { tap } from '@/components/Glass';
import { SignIn } from '@/components/SignIn';
import { openSheet } from '@/work/bus';
import { fanOrder, useT3, useWorkHome, work } from '@/work/store';
import type { ProjectCard } from '@/work/types';
import { HubList, type Item, type ListHandlers, type Sec } from '@/work/ui/HubList';
import { IdeaIcon, JobIcon, TaskIcon } from '@/work/ui/icons';
import { useAnswered } from '@/work/ui/NeedCard';
import { type MenuAt, ProjectMenu } from '@/work/ui/ProjectMenu';
import { isIdeaProject, type ProjectTab, ProjectTabs } from '@/work/ui/projects';
import { Shell, useShellInsets } from '@/work/ui/Shell';
import { useResolveFlow } from '@/work/ui/useResolveFlow';
import { design } from '@/work/variants/liquid';

// The Work orb's tap. Top: the Liquid head (T3 Code's status line; src/work/variants/liquid), then everything
// waiting on him, the app jobs running, the T3 Code threads working or waiting on him (read-only: a tap shows the
// newest message), his projects (Active as tiles, idea projects behind a switch), the inbox, and what he resolved.
// Draws from the phone's copy at once. Swipe a job row left to resolve it (its chat is saved); hold a resolved row to
// carry it on in a new job.

const INBOX_CUT = 6;
const T3_CUT = 6;
const RESOLVED_CUT = 4;

const newProject = () => openSheet({ kind: 'project' });
const QUICK = [
  { key: 'idea', label: 'Idea', a11y: 'New idea', icon: <IdeaIcon />, onPress: () => openSheet({ kind: 'idea', project: null }) },
  { key: 'task', label: 'Task', a11y: 'New task', icon: <TaskIcon />, onPress: () => openSheet({ kind: 'task', project: null }) },
  { key: 'job', label: 'Job', a11y: 'New job', icon: <JobIcon />, onPress: () => openSheet({ kind: 'job', project: null }) },
];

export default function WorkHome() {
  const home = useWorkHome();
  const t3 = useT3();
  const pad = useShellInsets(false);
  const { hidden, hide, unhide } = useAnswered();
  const [refreshing, setRefreshing] = useState(false);
  const [allInbox, setAllInbox] = useState(false);
  const [allT3, setAllT3] = useState(false);
  const [allResolved, setAllResolved] = useState(false);
  const flow = useResolveFlow();
  const [tab, setTab] = useState<ProjectTab>('active');
  const [menu, setMenu] = useState<MenuAt | null>(null);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try { await Promise.all([work.loadHome(), work.loadT3()]); } finally { setRefreshing(false); }
  }, []);

  const handlers = useMemo<ListHandlers>(() => ({
    onHide: hide,
    onUndo: unhide,
    onSent: () => { work.loadHome(); },
    onHold: (project: ProjectCard, e: GestureResponderEvent) => {
      tap(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium));
      setMenu({ project, y: e.nativeEvent.pageY });
    },
    onProjectAction: (project, action) => {
      if (action === 'pin') work.patchProject(project.slug, { pinned: !project.pinned });
      else openSheet({ kind: 'projectSettings', project: project.slug });
    },
    onResolve: flow.onResolve,
    onResolvedHold: flow.onResolvedHold,
  }), [hide, unhide, flow.onResolve, flow.onResolvedHold]);

  const threads = useMemo(() => (t3.data?.status.running ? t3.data.threads : []), [t3.data]);

  const sections = useMemo<Sec[]>(() => {
    const d = home.data;
    if (!d) {
      if (home.load === 'error') {
        return [{ key: 'error', data: [{ kind: 'error', key: 'error', title: 'Work didn’t load', message: home.error, onRetry: () => { work.loadHome(); } }] }];
      }
      return [{ key: 'loading', data: [{ kind: 'loading', key: 'loading' }] }];
    }
    const names = new Map(d.projects.map((p) => [p.slug, p.name]));
    const out: Sec[] = [];

    const needs = d.needs.filter((n) => !hidden.has(n.id));
    if (needs.length) {
      out.push({
        key: 'needs', title: 'Needs you', count: needs.length,
        data: needs.map((n): Item => ({ kind: 'need', key: `n:${n.id}`, need: n, heading: n.project ? names.get(n.project) ?? n.project : 'Inbox' })),
      });
    }

    const live = d.live.map((j): Item => ({ kind: 'job', key: `j:${j.id}`, job: j, where: j.project ? names.get(j.project) ?? j.project : null }));
    if (live.length) out.push({ key: 'live', title: 'Live', count: live.length, data: live });

    // T3 Code: its threads that work or wait on him, the waiting ones first (the PC sorts them).
    if (threads.length) {
      const cut = !allT3 && threads.length > T3_CUT + 1;
      out.push({
        key: 't3', title: 'T3 Code', count: threads.length,
        data: [
          ...(cut ? threads.slice(0, T3_CUT) : threads).map((t): Item => ({ kind: 't3', key: `t3:${t.id}`, thread: t })),
          ...(cut ? [{ kind: 'more', key: 't3:more', label: `Show all ${threads.length}`, onPress: () => setAllT3(true) } as Item] : []),
        ],
      });
    }

    // Projects: Active as tiles (pairs), idea projects as quiet rows.
    const ordered = fanOrder(d.projects);
    const active = ordered.filter((p) => !isIdeaProject(p));
    const ideas = ordered.filter(isIdeaProject);
    const shown = tab === 'active' ? active : ideas;
    let rows: Item[];
    if (!d.projects.length) rows = [{ kind: 'empty', key: 'p:empty', text: 'No projects yet', add: { label: 'New project', onPress: newProject } }];
    else if (!shown.length) rows = [{ kind: 'empty', key: 'p:none', text: tab === 'active' ? 'Nothing active. Hold an idea project to move it here.' : 'No idea projects. Hold a project to park it here.' }];
    else if (tab === 'ideas') rows = ideas.map((p): Item => ({ kind: 'ideaProject', key: `ip:${p.slug}`, project: p }));
    else {
      rows = [];
      for (let i = 0; i < active.length; i += 2) {
        const pair = active.slice(i, i + 2).map((p) => ({ project: p }));
        rows.push({ kind: 'tiles', key: `pt:${pair.map((x) => x.project.slug).join('+')}`, projects: pair });
      }
    }
    out.push({
      key: 'projects', title: 'Projects', add: { label: 'New project', onPress: newProject },
      extra: d.projects.length ? <ProjectTabs tab={tab} counts={{ active: active.length, ideas: ideas.length }} onChange={setTab} /> : undefined,
      data: rows,
    });

    const inbox: Item[] = [
      ...d.inbox.ideas.map((i): Item => ({ kind: 'idea', key: `i:${i.id}`, idea: i })),
      ...d.inbox.tasks.map((t): Item => ({ kind: 'task', key: `t:${t.id}`, task: t })),
    ];
    if (inbox.length) {
      const cut = !allInbox && inbox.length > INBOX_CUT + 2;
      out.push({
        key: 'inbox', title: 'Inbox', count: inbox.length,
        data: cut
          ? [...inbox.slice(0, INBOX_CUT), { kind: 'more', key: 'inbox:more', label: `Show all ${inbox.length}`, onPress: () => setAllInbox(true) }]
          : inbox,
      });
    }

    // Resolved: swiped away, chat saved. Tap reads it; hold carries it on.
    const resolved = d.resolved ?? [];
    if (resolved.length) {
      const cut = !allResolved && resolved.length > RESOLVED_CUT + 1;
      out.push({
        key: 'resolved', title: 'Resolved', count: resolved.length,
        data: [
          ...(cut ? resolved.slice(0, RESOLVED_CUT) : resolved).map((r): Item => ({
            kind: 'resolved', key: `x:${r.id}`, item: r, where: r.project ? names.get(r.project) ?? r.project : null,
          })),
          ...(cut ? [{ kind: 'more', key: 'resolved:more', label: `Show all ${resolved.length}`, onPress: () => setAllResolved(true) } as Item] : []),
        ],
      });
    }
    return out;
  }, [home, hidden, allInbox, allT3, allResolved, tab, threads]);

  if (home.load === 'signedOut') return <SignIn onDone={() => { work.loadHome(); work.loadT3(); }} />;

  const d = home.data;
  const counts = {
    needs: (d ? d.needs.filter((n) => !hidden.has(n.id)).length : 0) + threads.filter((t) => t.status === 'needs_you').length,
    live: (d ? d.live.length : 0) + threads.filter((t) => t.status === 'working').length,
    active: d ? d.projects.filter((p) => !isIdeaProject(p)).length : 0,
  };
  const Head = design.Header;
  const Ambient = design.Ambient;
  const header = <Head t3={t3.data} t3Error={t3.error} counts={counts} />;

  return (
    <Shell
      actions={QUICK}
      ambient={Ambient ? <Ambient /> : null}
      overlay={menu ? (
        <ProjectMenu at={menu} top={pad.safeTop + 16} bottom={pad.bottom} onClose={() => setMenu(null)}
          onStart={() => { openSheet({ kind: 'job', project: menu.project.slug }); setMenu(null); }}
          onPin={() => { work.patchProject(menu.project.slug, { pinned: !menu.project.pinned }); setMenu(null); }}
          onMove={() => {
            const toIdeas = menu.project.status !== 'paused';
            work.setProjectStatus(menu.project.slug, toIdeas ? 'paused' : 'active');
            work.notify(`${menu.project.name} moved to ${toIdeas ? 'Ideas' : 'Active'}.`);
            setMenu(null);
          }}
          onSettings={() => { openSheet({ kind: 'projectSettings', project: menu.project.slug }); setMenu(null); }} />
      ) : flow.overlay}>
      <HubList sections={sections} header={header} refreshing={refreshing} onRefresh={refresh} handlers={handlers} skin={design} topBar={false} />
    </Shell>
  );
}

