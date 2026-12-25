import { BlendMode, ToolId } from './types';

export interface ShortcutItem {
  keys: string;
  label: string;
}

export interface ShortcutCategory {
  id: string;
  title: string;
  items: ShortcutItem[];
}

export const PHOTOSHOP_TOOL_SHORTCUT_GROUPS: Record<string, ToolId[]> = {
  v: ['move'],
  m: ['marquee-rect', 'marquee-ellipse', 'marquee-row', 'marquee-col'],
  l: ['lasso', 'lasso-poly', 'lasso-magnetic'],
  w: ['quick-select', 'magic-wand', 'object-select'],
  c: ['crop', 'perspective-crop'],
  i: ['eyedropper'],
  j: ['spot-heal', 'heal-brush', 'patch', 'content-aware-remove'],
  b: ['brush', 'pencil', 'color-replace', 'mixer-brush'],
  s: ['clone-stamp', 'pattern-stamp'],
  e: ['eraser', 'bg-eraser', 'magic-eraser'],
  g: ['gradient', 'paint-bucket'],
  o: ['dodge', 'burn', 'sponge'],
  p: ['pen', 'freeform-pen', 'curvature-pen'],
  t: ['type-horizontal', 'type-vertical', 'type-mask'],
  a: ['path-select', 'direct-select'],
  u: ['shape-rect', 'shape-rounded', 'shape-ellipse', 'shape-polygon', 'shape-line', 'shape-custom'],
  h: ['hand'],
  r: ['rotate-view'],
  z: ['zoom'],
};

export const PHOTOSHOP_BLEND_MODE_CYCLE: BlendMode[] = [
  'normal',
  'darken',
  'multiply',
  'color-burn',
  'lighten',
  'screen',
  'color-dodge',
  'overlay',
  'soft-light',
  'hard-light',
  'difference',
  'exclusion',
];

export const PAINTING_OPACITY_TOOLS: ReadonlySet<ToolId> = new Set([
  'brush',
  'pencil',
  'color-replace',
  'mixer-brush',
  'spot-heal',
  'heal-brush',
  'clone-stamp',
  'pattern-stamp',
  'eraser',
  'bg-eraser',
  'magic-eraser',
  'blur-tool',
  'sharpen-tool',
  'smudge-tool',
  'dodge',
  'burn',
  'sponge',
  'gradient',
  'paint-bucket',
]);

export const PHOTOSHOP_BLEND_MODE_SHORTCUTS: Record<string, BlendMode> = {
  n: 'normal',
  k: 'darken',
  m: 'multiply',
  b: 'color-burn',
  g: 'lighten',
  s: 'screen',
  d: 'color-dodge',
  o: 'overlay',
  f: 'soft-light',
  h: 'hard-light',
  e: 'difference',
  x: 'exclusion',
};

/**
 * Resolve an ASCII lowercase letter from KeyboardEvent `key` or physical `code`.
 * Ensures Photoshop shortcuts keep working even when CapsLock or a Bengali/non-Latin IME is active.
 */
export function resolveShortcutLetter(key: string, code: string): string {
  const lower = key.toLowerCase();
  if (lower.length === 1 && lower >= 'a' && lower <= 'z') return lower;
  if (code.startsWith('Key') && code.length === 4) {
    return code[3].toLowerCase();
  }
  return lower;
}

export function cycleToolInGroup(current: ToolId, group: ToolId[], alwaysCycle: boolean): ToolId {
  if (group.length === 0) return current;
  const idx = group.indexOf(current);
  if (idx === -1) return group[0];
  if (!alwaysCycle && group.length === 1) return current;
  return group[(idx + 1) % group.length];
}

export function stepBlendMode(current: BlendMode, dir: 1 | -1): BlendMode {
  const idx = PHOTOSHOP_BLEND_MODE_CYCLE.indexOf(current);
  if (idx === -1) return 'normal';
  return PHOTOSHOP_BLEND_MODE_CYCLE[(idx + dir + PHOTOSHOP_BLEND_MODE_CYCLE.length) % PHOTOSHOP_BLEND_MODE_CYCLE.length];
}

export const PHOTOSHOP_SHORTCUT_CATEGORIES: ShortcutCategory[] = [
  {
    id: 'tools',
    title: 'Tools (Hold Shift to Cycle Sub-Tools)',
    items: [
      { keys: 'V', label: 'Move Tool' },
      { keys: 'M / Shift+M', label: 'Marquee Tools (Rect / Ellipse / Row / Col)' },
      { keys: 'L / Shift+L', label: 'Lasso Tools (Freehand / Polygonal / Magnetic)' },
      { keys: 'W / Shift+W', label: 'Quick Selection / Magic Wand / Object Select' },
      { keys: 'C / Shift+C', label: 'Crop / Perspective Crop' },
      { keys: 'I', label: 'Eyedropper Tool' },
      { keys: 'J / Shift+J', label: 'Spot Heal / Healing Brush / Patch / Remove' },
      { keys: 'B / Shift+B', label: 'Brush / Pencil / Color Replace / Mixer Brush' },
      { keys: 'S / Shift+S', label: 'Clone Stamp / Pattern Stamp' },
      { keys: 'E / Shift+E', label: 'Eraser / Background Eraser / Magic Eraser' },
      { keys: 'G / Shift+G', label: 'Gradient / Paint Bucket' },
      { keys: 'O / Shift+O', label: 'Dodge / Burn / Sponge' },
      { keys: 'P / Shift+P', label: 'Pen / Freeform Pen / Curvature Pen' },
      { keys: 'T / Shift+T', label: 'Type Tools (Horizontal / Vertical / Mask)' },
      { keys: 'A / Shift+A', label: 'Path Selection / Direct Selection' },
      { keys: 'U / Shift+U', label: 'Shape Tools (Rect / Rounded / Ellipse / Polygon / Line / Custom)' },
      { keys: 'H', label: 'Hand Tool' },
      { keys: 'R', label: 'Rotate View Tool' },
      { keys: 'Z', label: 'Zoom Tool' },
      { keys: 'D', label: 'Default Foreground/Background Colors (B/W)' },
      { keys: 'X', label: 'Swap Foreground and Background Colors' },
      { keys: 'Tab / Shift+Tab', label: 'Toggle Workspace Panels Visibility' },
    ],
  },
  {
    id: 'file',
    title: 'File',
    items: [
      { keys: 'Ctrl+N', label: 'New Document' },
      { keys: 'Ctrl+O', label: 'Open File...' },
      { keys: 'Ctrl+S', label: 'Save (.psd_d)' },
      { keys: 'Ctrl+Shift+S', label: 'Save As...' },
      { keys: 'Ctrl+Alt+S', label: 'Save a Copy...' },
      { keys: 'Ctrl+Alt+Shift+S', label: 'Export / Save for Web...' },
      { keys: 'Ctrl+P', label: 'Print / Export Document...' },
      { keys: 'Ctrl+Tab', label: 'Switch to Next Open Document' },
      { keys: 'F12', label: 'Revert to First History State' },
      { keys: 'Ctrl+W', label: 'Close Active Document' },
      { keys: 'Ctrl+K', label: 'Preferences...' },
    ],
  },
  {
    id: 'edit',
    title: 'Edit & Transform',
    items: [
      { keys: 'Ctrl+Z / Ctrl+Alt+Z', label: 'Undo / Step Backward' },
      { keys: 'Ctrl+Shift+Z', label: 'Redo' },
      { keys: 'Ctrl+X', label: 'Cut' },
      { keys: 'Ctrl+C', label: 'Copy' },
      { keys: 'Ctrl+Shift+C', label: 'Copy Merged' },
      { keys: 'Ctrl+V', label: 'Paste' },
      { keys: 'Ctrl+Shift+V', label: 'Paste in Place' },
      { keys: 'Ctrl+T / Alt+T', label: 'Free Transform (Any Image, Design or Text)' },
      { keys: 'Shift+F5 / Shift+Backspace', label: 'Fill Dialog...' },
      { keys: 'Alt+Backspace', label: 'Fill with Foreground Color' },
      { keys: 'Ctrl+Backspace', label: 'Fill with Background Color' },
      { keys: 'Delete / Backspace', label: 'Clear Selection Pixels or Delete Active Layer' },
      { keys: 'Arrow / Shift+Arrow', label: 'Nudge Active Layer 1px / 10px' },
      { keys: 'Ctrl+Alt+Shift+K / F1', label: 'Keyboard Shortcuts Window' },
      { keys: 'Enter / Escape', label: 'Commit / Cancel Transform or Crop' },
    ],
  },
  {
    id: 'image',
    title: 'Image & Adjustments',
    items: [
      { keys: 'Ctrl+Alt+I', label: 'Image Size...' },
      { keys: 'Ctrl+Alt+C', label: 'Canvas Size...' },
      { keys: 'Ctrl+I', label: 'Invert Colors' },
      { keys: 'Ctrl+L', label: 'Levels Adjustment Layer' },
      { keys: 'Ctrl+M', label: 'Curves Adjustment Layer' },
      { keys: 'Ctrl+U', label: 'Hue / Saturation Adjustment Layer' },
      { keys: 'Ctrl+B', label: 'Color Balance Adjustment Layer' },
      { keys: 'Ctrl+Shift+U', label: 'Desaturate Active Layer' },
      { keys: 'Ctrl+Alt+Shift+B', label: 'Black & White Adjustment Layer' },
      { keys: 'Ctrl+Shift+L', label: 'Auto Tone' },
      { keys: 'Ctrl+Alt+Shift+L', label: 'Auto Contrast' },
      { keys: 'Ctrl+Shift+B', label: 'Auto Color' },
    ],
  },
  {
    id: 'layer',
    title: 'Layers',
    items: [
      { keys: 'Ctrl+Shift+N', label: 'New Layer' },
      { keys: 'Ctrl+J', label: 'Duplicate Layer (Layer via Copy)' },
      { keys: 'Ctrl+Shift+J', label: 'Layer via Cut' },
      { keys: 'Ctrl+G', label: 'New Layer Group' },
      { keys: 'Ctrl+Shift+G', label: 'Ungroup Active Layer / Group' },
      { keys: 'Ctrl+E', label: 'Merge Down' },
      { keys: 'Ctrl+Shift+E', label: 'Merge Visible / Flatten Image' },
      { keys: 'Ctrl+Alt+Shift+E', label: 'Stamp Visible onto New Layer' },
      { keys: 'Ctrl+Alt+G', label: 'Create / Release Clipping Mask' },
      { keys: 'Ctrl+/', label: 'Toggle Lock Layer' },
      { keys: 'Ctrl+Shift+/', label: 'Toggle Lock Transparent Pixels' },
      { keys: '\\', label: 'Toggle Active Layer Mask On/Off' },
      { keys: 'Ctrl+] / Ctrl+[', label: 'Bring Layer Forward / Send Backward' },
      { keys: 'Ctrl+Shift+] / Ctrl+Shift+[', label: 'Bring to Front / Send to Back' },
      { keys: 'Alt+] / Alt+[', label: 'Select Layer Above / Below' },
      { keys: 'Shift+Alt++ / Shift+Alt+-', label: 'Cycle Next / Previous Blend Mode' },
      { keys: 'Shift+Alt+N / M / S / O', label: 'Blend: Normal / Multiply / Screen / Overlay' },
      { keys: 'Shift+Alt+K / G / F / H', label: 'Blend: Darken / Lighten / Soft / Hard Light' },
      { keys: '1–9, 0', label: 'Set Opacity 10%–100% (Brush or Layer)' },
      { keys: 'Shift+1–9, 0', label: 'Set Flow / Fill Opacity 10%–100%' },
    ],
  },
  {
    id: 'brush',
    title: 'Brush & Retouching',
    items: [
      { keys: '[ / ]', label: 'Decrease / Increase Brush Size' },
      { keys: 'Shift+[ / Shift+]', label: 'Decrease / Increase Brush Hardness (25%)' },
      { keys: 'Alt+Click', label: 'Quick Eyedropper / Clone Source' },
    ],
  },
  {
    id: 'select',
    title: 'Selection',
    items: [
      { keys: 'Ctrl+A', label: 'Select All' },
      { keys: 'Ctrl+D', label: 'Deselect' },
      { keys: 'Ctrl+Shift+D', label: 'Reselect' },
      { keys: 'Ctrl+Shift+I / Shift+F7', label: 'Inverse Selection' },
      { keys: 'Shift+F6', label: 'Feather Selection (5px)' },
    ],
  },
  {
    id: 'filter',
    title: 'Filters',
    items: [
      { keys: 'Ctrl+Shift+A', label: 'Camera RAW Studio' },
      { keys: 'Ctrl+Shift+X', label: 'Liquify Studio' },
    ],
  },
  {
    id: 'view',
    title: 'View & Navigation',
    items: [
      { keys: 'Ctrl++ / Ctrl+-', label: 'Zoom In / Zoom Out' },
      { keys: 'Ctrl+0', label: 'Fit on Screen' },
      { keys: 'Ctrl+1 / Ctrl+Alt+0', label: 'Actual Pixels (100%)' },
      { keys: 'Alt+Scroll / Ctrl+Scroll', label: 'Zoom In / Out at Cursor' },
      { keys: 'Scroll / Shift+Scroll', label: 'Pan Up/Down & Left/Right' },
      { keys: 'Space+Drag', label: 'Hand Tool Pan' },
      { keys: 'Ctrl+R', label: 'Toggle Rulers' },
      { keys: 'Ctrl+;', label: 'Toggle Guides' },
      { keys: 'Ctrl+Alt+;', label: 'Lock / Unlock Guides' },
      { keys: 'Ctrl+Shift+;', label: 'Toggle Snap' },
      { keys: "Ctrl+'", label: 'Toggle Grid' },
      { keys: 'Ctrl+H', label: 'Show / Hide Extras (Guides & Grid)' },
      { keys: 'Ctrl+Y', label: 'Toggle CMYK Soft Proofing' },
      { keys: 'F', label: 'Toggle Full Screen Mode' },
    ],
  },
  {
    id: 'panels',
    title: 'Window & Panels',
    items: [
      { keys: 'F5', label: 'Toggle Brushes Panel' },
      { keys: 'F6', label: 'Toggle Color Panel' },
      { keys: 'F7', label: 'Toggle Layers Panel' },
      { keys: 'F8', label: 'Toggle Histogram & Info Panel' },
      { keys: 'F9', label: 'Toggle History Panel' },
      { keys: 'F10', label: 'Toggle Properties Panel' },
    ],
  },
];
