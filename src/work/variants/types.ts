import type { GestureResponderEvent } from 'react-native';
import type { ProjectCard, T3State } from '../types';

// The Work page's design slots. A design draws the page's head (the title and T3 Code's status line), may lay an
// ambient layer behind the list, and may restyle section headers and Active project tiles. Rows, cards, sheets and
// all behaviour stay shared (src/work/ui). Vedant picked Liquid (src/work/variants/liquid) on 2026-11-24; Orbit,
// Terminal, Editorial and the earlier design are in commit 725749c.

export type HeaderProps = {
  /** T3 Code's threads on the PC; null until the PC answers. `t3.status.running` false: T3 isn't open there. */
  t3: T3State | null;
  /** Why T3's state couldn't be read, when it couldn't. */
  t3Error: string | null;
  /** What waits on him and what runs right now (app jobs and T3 threads), and how many projects are Active. */
  counts: { needs: number; live: number; active: number };
};

export type SectionHeaderProps = {
  title: string; count?: number; add?: { label: string; onPress: () => void }; extra?: React.ReactNode;
};

export type TileProps = {
  project: ProjectCard;
  onPress: () => void; onLongPress: (e: GestureResponderEvent) => void;
};

export type WorkDesign = {
  key: string;
  /** Shown in the design switcher. */
  name: string;
  /** The page head. Required. */
  Header: (p: HeaderProps) => React.ReactElement;
  /** Behind the list, full screen, under the chrome. Keep it cheap: static, or UI-thread animation only. */
  Ambient?: () => React.ReactElement | null;
  SectionHeader?: (p: SectionHeaderProps) => React.ReactElement | null;
  /** One Active project tile; two sit side by side. */
  Tile?: (p: TileProps) => React.ReactElement;
};
