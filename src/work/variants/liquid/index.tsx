import type { WorkDesign } from '../types';
import { Aurora } from './Aurora';
import { LiquidHeader } from './Header';
import { LiquidSectionHeader, LiquidTile } from './List';

// Liquid: fluid glass. T3 Code's status is a frosted strip with a breathing dot, the list sits on a slow aurora, and
// Active tiles carry a thin line of liquid that flows while agents work.
export const design: WorkDesign = {
  key: 'liquid',
  name: 'Liquid',
  Header: LiquidHeader,
  Ambient: Aurora,
  SectionHeader: LiquidSectionHeader,
  Tile: LiquidTile,
};
