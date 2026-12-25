import { ToolId } from './types';

export interface ToolDefinition {
  id: ToolId;
  label: string;
  shortcut?: string;
  group: string;
  description: string;
}

export interface ToolSlot {
  id: string;
  tools: ToolDefinition[];
}

export const TOOL_SLOTS: ToolSlot[] = [
  {
    id: 'slot-move',
    tools: [
      { id: 'move', label: 'Move Tool', shortcut: 'V', group: 'Selection', description: 'Move layers, guides, and selections' },
    ],
  },
  {
    id: 'slot-marquee',
    tools: [
      { id: 'marquee-rect', label: 'Rectangular Marquee', shortcut: 'M', group: 'Selection', description: 'Create a rectangular selection' },
      { id: 'marquee-ellipse', label: 'Elliptical Marquee', shortcut: 'M', group: 'Selection', description: 'Create an elliptical selection' },
      { id: 'marquee-row', label: 'Single Row Marquee', group: 'Selection', description: 'Select a 1px horizontal row' },
      { id: 'marquee-col', label: 'Single Column Marquee', group: 'Selection', description: 'Select a 1px vertical column' },
    ],
  },
  {
    id: 'slot-lasso',
    tools: [
      { id: 'lasso', label: 'Lasso Tool', shortcut: 'L', group: 'Selection', description: 'Draw freehand selection paths' },
      { id: 'lasso-poly', label: 'Polygonal Lasso', shortcut: 'L', group: 'Selection', description: 'Click points for straight-edged selections' },
      { id: 'lasso-magnetic', label: 'Magnetic Lasso', shortcut: 'L', group: 'Selection', description: 'Snap selection points to high-contrast edges' },
    ],
  },
  {
    id: 'slot-smart-select',
    tools: [
      { id: 'quick-select', label: 'Quick Selection', shortcut: 'W', group: 'Selection', description: 'Paint to select similar regions' },
      { id: 'magic-wand', label: 'Magic Wand', shortcut: 'W', group: 'Selection', description: 'Select contiguous or global color regions' },
      { id: 'object-select', label: 'Object Selection', shortcut: 'W', group: 'Selection', description: 'Drag box to isolate foreground objects' },
    ],
  },
  {
    id: 'slot-crop',
    tools: [
      { id: 'crop', label: 'Crop Tool', shortcut: 'C', group: 'Crop', description: 'Trim or expand document canvas bounds' },
      { id: 'perspective-crop', label: 'Perspective Crop', shortcut: 'C', group: 'Crop', description: 'Correct keystone distortion while cropping' },
      { id: 'slice', label: 'Slice Tool', group: 'Crop', description: 'Define export slices on canvas' },
      { id: 'slice-select', label: 'Slice Select Tool', group: 'Crop', description: 'Select and adjust existing export slices' },
    ],
  },
  {
    id: 'slot-eyedropper',
    tools: [
      { id: 'eyedropper', label: 'Eyedropper Tool', shortcut: 'I', group: 'Color', description: 'Sample pixel color into foreground swatch' },
    ],
  },
  {
    id: 'slot-retouch',
    tools: [
      { id: 'spot-heal', label: 'Spot Healing Brush', shortcut: 'J', group: 'Retouching', description: 'Remove blemishes using surrounding texture' },
      { id: 'heal-brush', label: 'Healing Brush', shortcut: 'J', group: 'Retouching', description: 'Blend sampled texture seamlessly' },
      { id: 'patch', label: 'Patch Tool', shortcut: 'J', group: 'Retouching', description: 'Replace selected area with matched texture' },
      { id: 'content-aware-remove', label: 'Content-Aware Removal', shortcut: 'J', group: 'Retouching', description: 'Erase objects with harmonic infill' },
      { id: 'red-eye', label: 'Red Eye Removal', group: 'Retouching', description: 'Neutralize flash red-eye artifacts' },
    ],
  },
  {
    id: 'slot-brush',
    tools: [
      { id: 'brush', label: 'Brush Tool', shortcut: 'B', group: 'Painting', description: 'Paint with pressure, hardness, and texture engine' },
      { id: 'pencil', label: 'Pencil Tool', shortcut: 'B', group: 'Painting', description: 'Draw crisp hard-edged pixel strokes' },
      { id: 'color-replace', label: 'Color Replacement', shortcut: 'B', group: 'Painting', description: 'Replace hue/saturation preserving luminance' },
      { id: 'mixer-brush', label: 'Mixer Brush', shortcut: 'B', group: 'Painting', description: 'Blend foreground paint with canvas pigment' },
    ],
  },
  {
    id: 'slot-clone',
    tools: [
      { id: 'clone-stamp', label: 'Clone Stamp Tool', shortcut: 'S', group: 'Retouching', description: 'Alt+Click source, then paint cloned pixels' },
      { id: 'pattern-stamp', label: 'Pattern Stamp Tool', shortcut: 'S', group: 'Retouching', description: 'Paint repeating texture pattern' },
    ],
  },
  {
    id: 'slot-eraser',
    tools: [
      { id: 'eraser', label: 'Eraser Tool', shortcut: 'E', group: 'Painting', description: 'Erase pixels to transparency or mask' },
      { id: 'bg-eraser', label: 'Background Eraser', shortcut: 'E', group: 'Painting', description: 'Erase sampled background color along strokes' },
      { id: 'magic-eraser', label: 'Magic Eraser', shortcut: 'E', group: 'Painting', description: 'One-click flood erase matching color' },
    ],
  },
  {
    id: 'slot-fill',
    tools: [
      { id: 'gradient', label: 'Gradient Tool', shortcut: 'G', group: 'Painting', description: 'Drag to blend linear or radial color gradients' },
      { id: 'paint-bucket', label: 'Paint Bucket Tool', shortcut: 'G', group: 'Painting', description: 'Flood fill contiguous regions with foreground color' },
    ],
  },
  {
    id: 'slot-focus',
    tools: [
      { id: 'blur-tool', label: 'Blur Tool', group: 'Blur & Exposure', description: 'Soften local image detail along strokes' },
      { id: 'sharpen-tool', label: 'Sharpen Tool', group: 'Blur & Exposure', description: 'Crisp local edge micro-contrast' },
      { id: 'smudge-tool', label: 'Smudge Tool', group: 'Blur & Exposure', description: 'Push and blend pigment along stroke path' },
    ],
  },
  {
    id: 'slot-tone',
    tools: [
      { id: 'dodge', label: 'Dodge Tool', shortcut: 'O', group: 'Blur & Exposure', description: 'Lighten targeted areas' },
      { id: 'burn', label: 'Burn Tool', shortcut: 'O', group: 'Blur & Exposure', description: 'Darken targeted areas' },
      { id: 'sponge', label: 'Sponge Tool', shortcut: 'O', group: 'Blur & Exposure', description: 'Increase local color saturation' },
    ],
  },
  {
    id: 'slot-pen',
    tools: [
      { id: 'pen', label: 'Pen Tool', shortcut: 'P', group: 'Drawing', description: 'Plot Bezier vector paths' },
      { id: 'freeform-pen', label: 'Freeform Pen', shortcut: 'P', group: 'Drawing', description: 'Draw smooth vector paths freehand' },
      { id: 'curvature-pen', label: 'Curvature Pen', shortcut: 'P', group: 'Drawing', description: 'Auto-smooth curved vector points' },
      { id: 'add-anchor', label: 'Add Anchor Point', group: 'Drawing', description: 'Insert anchor point onto active path' },
      { id: 'delete-anchor', label: 'Delete Anchor Point', group: 'Drawing', description: 'Remove anchor point from active path' },
      { id: 'convert-point', label: 'Convert Point Tool', group: 'Drawing', description: 'Convert between corner and smooth Bezier handles' },
    ],
  },
  {
    id: 'slot-type',
    tools: [
      { id: 'type-horizontal', label: 'Horizontal Type Tool', shortcut: 'T', group: 'Text', description: 'Click canvas to add editable horizontal text' },
      { id: 'type-vertical', label: 'Vertical Type Tool', shortcut: 'T', group: 'Text', description: 'Create vertical stacked typography' },
      { id: 'type-mask', label: 'Type Mask Tool', shortcut: 'T', group: 'Text', description: 'Create a selection mask from letterforms' },
    ],
  },
  {
    id: 'slot-path-select',
    tools: [
      { id: 'path-select', label: 'Path Selection', shortcut: 'A', group: 'Drawing', description: 'Select and move whole vector paths' },
      { id: 'direct-select', label: 'Direct Selection', shortcut: 'A', group: 'Drawing', description: 'Move individual anchor points' },
    ],
  },
  {
    id: 'slot-shape',
    tools: [
      { id: 'shape-rect', label: 'Rectangle Tool', shortcut: 'U', group: 'Drawing', description: 'Draw vector rectangle shapes' },
      { id: 'shape-rounded', label: 'Rounded Rectangle', shortcut: 'U', group: 'Drawing', description: 'Draw rounded-corner rectangles' },
      { id: 'shape-ellipse', label: 'Ellipse Tool', shortcut: 'U', group: 'Drawing', description: 'Draw circles and ellipses' },
      { id: 'shape-polygon', label: 'Polygon Tool', shortcut: 'U', group: 'Drawing', description: 'Draw multi-sided polygons' },
      { id: 'shape-line', label: 'Line Tool', shortcut: 'U', group: 'Drawing', description: 'Draw crisp vector lines' },
      { id: 'shape-custom', label: 'Custom Shape Tool', shortcut: 'U', group: 'Drawing', description: 'Draw stars, arrows, T-shape, hearts, double rounds & custom shapes' },
    ],
  },
  {
    id: 'slot-hand',
    tools: [
      { id: 'hand', label: 'Hand Tool', shortcut: 'H', group: 'Navigation', description: 'Pan across the canvas viewport' },
      { id: 'rotate-view', label: 'Rotate View Tool', shortcut: 'R', group: 'Navigation', description: 'Rotate canvas preview angle' },
    ],
  },
  {
    id: 'slot-zoom',
    tools: [
      { id: 'zoom', label: 'Zoom Tool', shortcut: 'Z', group: 'Navigation', description: 'Click to zoom in, Alt+Click to zoom out' },
    ],
  },
];

export const ALL_TOOLS: ToolDefinition[] = TOOL_SLOTS.flatMap((s) => s.tools);

export function getToolDefinition(id: ToolId): ToolDefinition {
  return ALL_TOOLS.find((t) => t.id === id) ?? ALL_TOOLS[0];
}
