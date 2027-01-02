// The sheet's colours in the dark theme (gridwin4.ts's ScGridColors has the light ones).
import type { ScGridColors } from '@lo/sc/source/ui/view/gridwin4.ts';

export const DARK_DOC = '#1e1f22';
export const DARK_GRID_COLORS: Partial<ScGridColors> = { doc: DARK_DOC, appBackground: '#333333', grid: '#3c3f44', cursor: '#e8e8e8', selection: 'rgba(122, 167, 230, 0.22)', selectionBorder: '#7aa7e6', handle: '#7aa7e6' };
