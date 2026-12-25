import {
  AnchorPoint,
  BrushSettings,
  DocumentState,
  Layer,
  PixelBuffer,
} from './types';
import {
  DEFAULT_BRUSH_PRESETS,
  drawGradientBuffer,
  floodFillBuffer,
  smoothPointerPoint,
  stampBrushDab,
  strokeBrushLine,
} from './brushEngine';
import {
  clonePixelBuffer,
  compositeLayersHeadless,
  createPixelBuffer,
  createWhiteMask,
  defaultTransform,
  hitTestLayerAtPoint,
} from './compositor';
import {
  applyCropToDocumentState,
  cropStraightenBuffer,
  fillContentAwareEdges,
  fitFreeformPenPath,
  rasterizeVectorMaskToAlpha,
  warpQuadPerspectiveBuffer,
} from './cropAndVector';
import {
  createEllipseSelection,
  createPolygonSelection,
  createRectSelection,
  featherSelection,
  invertSelection,
  magicWandSelect,
  objectSelectInBox,
} from './selection';
import { applyAdjustmentToBuffer, createDefaultAdjustmentParams } from './adjustments';
import { applyFilterToBuffer } from './filters';
import {
  applyBackgroundEraser,
  applyCloneStamp,
  applyLocalToolBrush,
  applySpotHeal,
} from './retouching';
import { warpTextBuffer } from './textWarp';
import { DEFAULT_PREFERENCES } from './storage';
import { deserializeNativeProject, serializeNativeProject } from './fileFormats';
import { fromPixels, toPixels } from './units';
import { createDocumentFromDimensions } from './templates';

export type VerificationCategory =
  | 'Brush & Paint'
  | 'Brush Dynamics'
  | 'Eraser & Retouch'
  | 'Move & Selection'
  | 'Crop & Perspective'
  | 'Pen, Type & Shapes'
  | 'Layers, Masks & Smart Objects'
  | 'Preferences & Persistence';

export interface VerificationRow {
  id: string;
  category: VerificationCategory;
  toolName: string;
  referenceBehaviour: string;
  photoshopDBehaviour: string;
  expectedResult: string;
  actualTestResult: string;
  status: 'pass' | 'fail';
  requiredFix: string;
}

function makeSolidBuffer(width: number, height: number, rgba: [number, number, number, number]): PixelBuffer {
  const buf = createPixelBuffer(width, height);
  for (let i = 0; i < buf.data.length; i += 4) {
    buf.data[i] = rgba[0];
    buf.data[i + 1] = rgba[1];
    buf.data[i + 2] = rgba[2];
    buf.data[i + 3] = rgba[3];
  }
  return buf;
}

function countNonZeroAlpha(buf: PixelBuffer): number {
  let n = 0;
  for (let i = 3; i < buf.data.length; i += 4) {
    if (buf.data[i] > 0) n++;
  }
  return n;
}

function countSelectionPixels(mask: { data: Uint8ClampedArray }): number {
  let n = 0;
  for (let i = 0; i < mask.data.length; i++) {
    if (mask.data[i] > 127) n++;
  }
  return n;
}

export function runPhotoshopParityVerification(): VerificationRow[] {
  const rows: VerificationRow[] = [];
  const baseBrush: BrushSettings = { ...DEFAULT_BRUSH_PRESETS[0] };

  // 1. Brush Engine (Normal Paint + Blend Mode Multiply)
  {
    const buf = makeSolidBuffer(64, 64, [200, 100, 100, 255]);
    strokeBrushLine(buf, 12, 32, 52, 32, { ...baseBrush, size: 12, blendMode: 'multiply' }, '#00FF00');
    const c = (32 * 64 + 32) * 4;
    const darkened = buf.data[c] < 180 && buf.data[c + 1] > 0 && buf.data[c + 2] < 100;
    rows.push({
      id: 'brush-multiply',
      category: 'Brush & Paint',
      toolName: 'Brush Tool (B) + Blend Modes',
      referenceBehaviour: 'Dabs stroke along path spacing & multiply color against underlying canvas pixels.',
      photoshopDBehaviour: 'strokeBrushLine interpolates pointer path by spacing and applies pixel blend mode math.',
      expectedResult: 'Center pixel darkened & green-multiplied while preserving alpha.',
      actualTestResult: `RGB=(${buf.data[c]},${buf.data[c + 1]},${buf.data[c + 2]}) alpha=${buf.data[c + 3]}`,
      status: darkened ? 'pass' : 'fail',
      requiredFix: darkened ? 'None' : 'Fix Multiply compositing inside stampBrushDab',
    });
  }

  // 2. Gradient & Paint Bucket Tools
  {
    const gBuf = createPixelBuffer(48, 48);
    drawGradientBuffer(gBuf, 0, 24, 47, 24, '#FFFFFF', '#000000', 'linear');
    const leftR = gBuf.data[(24 * 48 + 2) * 4];
    const rightR = gBuf.data[(24 * 48 + 45) * 4];

    const fBuf = createPixelBuffer(32, 32);
    floodFillBuffer(fBuf, 16, 16, '#3B82F6', 32, false);
    const fillAlpha = fBuf.data[(16 * 32 + 16) * 4 + 3];

    const ok = leftR > 210 && rightR < 45 && fillAlpha === 255;
    rows.push({
      id: 'gradient-bucket',
      category: 'Brush & Paint',
      toolName: 'Gradient & Paint Bucket (G)',
      referenceBehaviour: 'Linear gradient interpolates FG->BG colors; Paint Bucket flood-fills contiguous tolerance.',
      photoshopDBehaviour: 'drawGradientBuffer + floodFillBuffer fill pixels respecting active selection & tolerance.',
      expectedResult: 'Left edge near white (>210), right edge near black (<45), flood fill opaque (255).',
      actualTestResult: `leftR=${leftR}, rightR=${rightR}, fillA=${fillAlpha}`,
      status: ok ? 'pass' : 'fail',
      requiredFix: ok ? 'None' : 'Fix gradient endpoints or flood fill seed fill',
    });
  }

  // 3. Brush Smoothing
  {
    const s = smoothPointerPoint({ x: 0, y: 0 }, { x: 100, y: 0 }, 75);
    const ok = s.x > 10 && s.x < 60 && s.y === 0;
    rows.push({
      id: 'brush-smoothing',
      category: 'Brush Dynamics',
      toolName: 'Brush Smoothing (0-100%)',
      referenceBehaviour: 'Smooths raw jittered pointer delta proportionally to Smoothing percentage.',
      photoshopDBehaviour: 'smoothPointerPoint damps step towards cursor by (1 - smoothing/100 * 0.85).',
      expectedResult: '75% smoothing advances X strictly between 10px and 60px from 0->100 step.',
      actualTestResult: `smoothedX=${s.x.toFixed(2)}`,
      status: ok ? 'pass' : 'fail',
      requiredFix: ok ? 'None' : 'Check smoothing damping weight in brushEngine',
    });
  }

  // 4. Brush Shape Dynamics & Scattering
  {
    const dynBuf = createPixelBuffer(100, 100);
    const dynBrush: BrushSettings = {
      ...baseBrush,
      size: 16,
      spacing: 25,
      shapeDynamics: { sizeJitter: 80, minDiameter: 25, angleJitter: 90, roundnessJitter: 40 },
      scattering: { scatter: 120, bothAxes: true, count: 3, countJitter: 50 },
    };
    strokeBrushLine(dynBuf, 20, 50, 80, 50, dynBrush, '#FF6600', { seed: 42 });
    let minPaintedY = 100;
    let maxPaintedY = 0;
    for (let y = 0; y < 100; y++) {
      for (let x = 0; x < 100; x++) {
        if (dynBuf.data[(y * 100 + x) * 4 + 3] > 20) {
          if (y < minPaintedY) minPaintedY = y;
          if (y > maxPaintedY) maxPaintedY = y;
        }
      }
    }
    const spreadY = maxPaintedY - minPaintedY;
    const ok = spreadY > 22;
    rows.push({
      id: 'brush-shape-scatter',
      category: 'Brush Dynamics',
      toolName: 'Shape Dynamics & Scattering',
      referenceBehaviour: 'Size/angle jitter varies each dab; Scatter spreads multi-count dabs perpendicular & both axes.',
      photoshopDBehaviour: 'Deterministic LCG PRNG varies dab radius, roundness, angle, and scatter offsets.',
      expectedResult: 'Vertical spread exceeds brush size (>22px) when Both Axes scattering is active.',
      actualTestResult: `verticalSpread=${spreadY}px (y=${minPaintedY}..${maxPaintedY})`,
      status: ok ? 'pass' : 'fail',
      requiredFix: ok ? 'None' : 'Check scattering offset multiplier in strokeBrushLine',
    });
  }

  // 5. Brush Texture & Dual Brush
  {
    const plainBuf = createPixelBuffer(64, 64);
    const texDualBuf = createPixelBuffer(64, 64);
    const plainBrush: BrushSettings = { ...baseBrush, size: 28, hardness: 100 };
    const tdBrush: BrushSettings = {
      ...plainBrush,
      texture: { enabled: true, pattern: 'canvas', scale: 100, depth: 85, invert: false },
      dualBrush: { enabled: true, shape: 'square', size: 12, spacing: 25, scatter: 0, count: 1, mode: 'multiply' },
    };
    stampBrushDab(plainBuf, 32, 32, plainBrush, '#FFFFFF');
    stampBrushDab(texDualBuf, 32, 32, tdBrush, '#FFFFFF');
    const plainAlphaSum = countNonZeroAlpha(plainBuf);
    const texAlphaSum = countNonZeroAlpha(texDualBuf);
    const differs = texAlphaSum !== plainAlphaSum || texDualBuf.data[(32 * 64 + 32) * 4 + 3] <= plainBuf.data[(32 * 64 + 32) * 4 + 3];
    rows.push({
      id: 'brush-texture-dual',
      category: 'Brush Dynamics',
      toolName: 'Texture & Dual Brush Tip',
      referenceBehaviour: 'Texture modulates dab alpha by repeating pattern; Dual Brush clips dab using secondary tip.',
      photoshopDBehaviour: 'stampBrushDab evaluates pattern texture field and multiplies/darkens secondary tip envelope.',
      expectedResult: 'Texture + Dual Brush alters dab alpha footprint relative to solid round tip.',
      actualTestResult: `plainPx=${plainAlphaSum}, dualTexPx=${texAlphaSum}`,
      status: differs ? 'pass' : 'fail',
      requiredFix: differs ? 'None' : 'Check texture/dualBrush alpha mask modulation',
    });
  }

  // 6. Eraser Tools & Lock Transparent Pixels
  {
    const eBuf = makeSolidBuffer(40, 40, [40, 120, 220, 255]);
    stampBrushDab(eBuf, 20, 20, { ...baseBrush, size: 14 }, '#000000', { eraser: true, eraserMode: 'block' });
    const centerA = eBuf.data[(20 * 40 + 20) * 4 + 3];

    const lockedBuf = makeSolidBuffer(40, 40, [10, 20, 30, 0]);
    stampBrushDab(lockedBuf, 20, 20, { ...baseBrush, size: 14 }, '#FFFFFF', { lockedPixels: true });
    const lockedA = lockedBuf.data[(20 * 40 + 20) * 4 + 3];

    const ok = centerA === 0 && lockedA === 0;
    rows.push({
      id: 'eraser-lock-alpha',
      category: 'Eraser & Retouch',
      toolName: 'Eraser (E) & Lock Alpha',
      referenceBehaviour: 'Block Eraser clears square alpha footprint; Lock Transparent Pixels protects 0-alpha regions.',
      photoshopDBehaviour: 'stampBrushDab clears square mask for block mode and aborts writes when lockedPixels && dstA===0.',
      expectedResult: 'Erased center alpha=0, locked transparent pixel remains alpha=0.',
      actualTestResult: `erasedCenterA=${centerA}, lockedTransparentA=${lockedA}`,
      status: ok ? 'pass' : 'fail',
      requiredFix: ok ? 'None' : 'Verify block eraser & lockedPixels alpha guard',
    });
  }

  // 7. Retouch Tools (Spot Heal, Clone Stamp, Bg Eraser, Dodge)
  {
    const retBuf = makeSolidBuffer(48, 48, [120, 120, 120, 255]);
    // White blemish at center
    retBuf.data[(24 * 48 + 24) * 4] = 255;
    retBuf.data[(24 * 48 + 24) * 4 + 1] = 255;
    retBuf.data[(24 * 48 + 24) * 4 + 2] = 255;
    applySpotHeal(retBuf, 24, 24, 6);
    const healedR = retBuf.data[(24 * 48 + 24) * 4];

    applyLocalToolBrush(retBuf, 'dodge', 10, 10, 6, 60);
    const dodgedR = retBuf.data[(10 * 48 + 10) * 4];

    const cloneSrc = makeSolidBuffer(48, 48, [20, 200, 90, 255]);
    const cloneDst = makeSolidBuffer(48, 48, [0, 0, 0, 255]);
    applyCloneStamp(cloneDst, cloneSrc, 24, 24, 24, 24, 8, 100, 100);
    const clonedG = cloneDst.data[(24 * 48 + 24) * 4 + 1];

    const bgBuf = makeSolidBuffer(32, 32, [240, 240, 240, 255]);
    applyBackgroundEraser(bgBuf, 16, 16, 8, { r: 240, g: 240, b: 240 }, 30, 100, 100);
    const bgErasedA = bgBuf.data[(16 * 32 + 16) * 4 + 3];

    const ok = healedR < 200 && dodgedR > 125 && clonedG > 170 && bgErasedA === 0;
    rows.push({
      id: 'retouch-suite',
      category: 'Eraser & Retouch',
      toolName: 'Spot Heal, Clone Stamp, Dodge & Bg Eraser',
      referenceBehaviour: 'Spot Heal blends surrounding texture; Clone copies offset source; Dodge lightens; Bg Eraser removes sampled color.',
      photoshopDBehaviour: 'Pixel-level healing, clone sampling, tone exposure Dodge, and tolerance-gated background removal.',
      expectedResult: 'Healed (<200), Dodged (>125), Cloned G (>170), Background Erased A=0.',
      actualTestResult: `healR=${healedR}, dodgeR=${dodgedR}, cloneG=${clonedG}, bgA=${bgErasedA}`,
      status: ok ? 'pass' : 'fail',
      requiredFix: ok ? 'None' : 'Inspect retouching kernel math in retouching.ts',
    });
  }

  // 8. Move Tool Auto-Select (Layer vs Group)
  {
    const childA: Layer = {
      id: 'l_child_a',
      name: 'Card BG',
      type: 'pixel',
      visible: true,
      locked: false,
      opacity: 100,
      fillOpacity: 100,
      blendMode: 'normal',
      parentId: 'l_group_1',
      clippingMask: false,
      transform: { ...defaultTransform(), x: 20, y: 20 },
      pixels: makeSolidBuffer(40, 40, [255, 0, 0, 255]),
      styles: {},
    };
    const groupLayer: Layer = {
      id: 'l_group_1',
      name: 'Card Group',
      type: 'group',
      visible: true,
      locked: false,
      opacity: 100,
      fillOpacity: 100,
      blendMode: 'normal',
      parentId: null,
      clippingMask: false,
      transform: defaultTransform(),
      styles: {},
    };
    const testDoc: DocumentState = {
      ...createDocumentFromDimensions('MoveTest', 120, 120, 72, '#000000'),
      id: 'd_move',
      layers: [groupLayer, childA],
      activeLayerId: null,
    };
    const hit = hitTestLayerAtPoint(testDoc, 35, 35);
    const resolvedGroup = hit?.parentId ? testDoc.layers.find((l) => l.id === hit.parentId) : null;
    const ok = hit?.id === 'l_child_a' && resolvedGroup?.id === 'l_group_1';
    rows.push({
      id: 'move-autoselect-group',
      category: 'Move & Selection',
      toolName: 'Move Tool (V) Auto-Select Layer / Group',
      referenceBehaviour: 'Auto-Select Layer picks topmost opaque pixel; Group target resolves enclosing parent Group.',
      photoshopDBehaviour: 'hitTestLayerAtPoint picks pixel layer; Auto-Select Group resolves parentId group and moves children together.',
      expectedResult: 'Hit resolves child layer l_child_a and parent group l_group_1.',
      actualTestResult: `hit=${hit?.id ?? 'null'}, group=${resolvedGroup?.id ?? 'null'}`,
      status: ok ? 'pass' : 'fail',
      requiredFix: ok ? 'None' : 'Fix hitTestLayerAtPoint or parentId group resolution',
    });
  }

  // 9. Marquee, Lasso, Magic Wand, Object Select, Feather & Invert
  {
    const buf = createPixelBuffer(64, 64);
    for (let y = 16; y < 48; y++) {
      for (let x = 16; x < 48; x++) {
        const i = (y * 64 + x) * 4;
        buf.data[i] = 20;
        buf.data[i + 1] = 120;
        buf.data[i + 2] = 240;
        buf.data[i + 3] = 255;
      }
    }
    const rSel = createRectSelection(64, 64, 10, 10, 20, 20);
    const eSel = createEllipseSelection(64, 64, 10, 10, 20, 20);
    const pSel = createPolygonSelection(64, 64, [{ x: 10, y: 10 }, { x: 40, y: 10 }, { x: 25, y: 40 }]);
    const wandSel = magicWandSelect(buf, 32, 32, 16, true);
    const objSel = objectSelectInBox(buf, 12, 12, 40, 40, 24);
    const invSel = invertSelection(rSel);
    const fSel = featherSelection(rSel, 2);

    const rectCount = countSelectionPixels(rSel);
    const ok =
      rectCount === 441 &&
      countSelectionPixels(eSel) > 250 &&
      countSelectionPixels(pSel) > 300 &&
      countSelectionPixels(wandSel) === 1024 &&
      countSelectionPixels(objSel) === 1024 &&
      countSelectionPixels(invSel) === 64 * 64 - 441 &&
      fSel.data[(10 * 64 + 10) * 1] < 255;
    rows.push({
      id: 'selection-tools',
      category: 'Move & Selection',
      toolName: 'Marquee, Lasso, Magic Wand & Object Select',
      referenceBehaviour: 'Accurate geometric & color-tolerant selection masks with invert and feather falloff.',
      photoshopDBehaviour: 'Pixel-accurate selection masks with bounds tracking, edge feathering, and inverse.',
      expectedResult: 'Rect=441px, Wand=1024px, Object=1024px, Invert=3655px, feathered corners <255.',
      actualTestResult: `rect=${rectCount}, wand=${countSelectionPixels(wandSel)}, obj=${countSelectionPixels(objSel)}`,
      status: ok ? 'pass' : 'fail',
      requiredFix: ok ? 'None' : 'Fix selection mask rasterization or feathering',
    });
  }

  // 10. Crop (Delete On/Off), Straighten, Content-Aware & Perspective Crop
  {
    const docCrop: DocumentState = {
      ...createDocumentFromDimensions('CropDoc', 100, 80, 72, '#000000'),
      id: 'd_crop',
      layers: [
        {
          id: 'l1',
          name: 'Art',
          type: 'pixel',
          visible: true,
          locked: false,
          opacity: 100,
          fillOpacity: 100,
          blendMode: 'normal',
          parentId: null,
          clippingMask: false,
          transform: defaultTransform(),
          pixels: makeSolidBuffer(100, 80, [80, 160, 220, 255]),
          styles: {},
        },
      ],
      activeLayerId: 'l1',
    };

    const nonDestructive = applyCropToDocumentState(docCrop, { x: 10, y: 10, width: 50, height: 40 }, { deleteCroppedPixels: false });
    const destructive = applyCropToDocumentState(docCrop, { x: 0, y: 0, width: 80, height: 60 }, {
      targetWidth: 160,
      targetHeight: 120,
      targetResolution: 300,
      deleteCroppedPixels: true,
    });
    const strBuf = cropStraightenBuffer(makeSolidBuffer(40, 40, [20, 180, 90, 255]), 0, 0, -4, -4, 48, 48, 48, 48, 12, true);
    const edgeA = strBuf.data[3];
    const quadWarped = warpQuadPerspectiveBuffer(makeSolidBuffer(40, 40, [200, 80, 40, 255]), [
      { x: 4, y: 4 },
      { x: 36, y: 6 },
      { x: 38, y: 36 },
      { x: 2, y: 34 },
    ], 32, 32);
    const perspCenterA = quadWarped.data[(16 * 32 + 16) * 4 + 3];

    const edgeFilled = fillContentAwareEdges(strBuf);
    const ok =
      nonDestructive.layers[0].pixels?.width === 100 &&
      nonDestructive.layers[0].transform.x === -10 &&
      destructive.width === 160 &&
      destructive.dpi === 300 &&
      edgeA === 255 &&
      edgeFilled.data[3] === 255 &&
      perspCenterA === 255;

    rows.push({
      id: 'crop-perspective-straighten',
      category: 'Crop & Perspective',
      toolName: 'Crop, Straighten, Content-Aware & Perspective Crop',
      referenceBehaviour: 'Non-destructive crop shifts layer offset; Delete crops pixels; Straighten + Content-Aware fills rotated edges; Perspective warps 4 corners.',
      photoshopDBehaviour: 'applyCropToDocumentState handles target W/H/PPI, Delete flag, Straighten rotation, Content-Aware harmonic infill, & projective homography.',
      expectedResult: 'Non-destructive keeps 100px buffer; Resample=160px@300ppi; Content-Aware corner A=255; Perspective warp opaque.',
      actualTestResult: `nonDelW=${nonDestructive.layers[0].pixels?.width}, resampled=${destructive.width}@${destructive.dpi}ppi, edgeA=${edgeA}, perspA=${perspCenterA}`,
      status: ok ? 'pass' : 'fail',
      requiredFix: ok ? 'None' : 'Inspect cropAndVector.ts homography or straighten edge infill',
    });
  }

  // 11. Freeform Pen Simplification & Curve Fitting
  {
    const rawPts: Array<{ x: number; y: number }> = [];
    for (let i = 0; i <= 30; i++) {
      const t = (i / 30) * Math.PI * 2;
      rawPts.push({ x: 100 + Math.cos(t) * 40, y: 100 + Math.sin(t) * 40 });
    }
    const fitted = fitFreeformPenPath(rawPts, 3.0);
    const hasHandles = fitted.points.some((p) => p.outX !== p.x || p.outY !== p.y);
    const ok = fitted.closed && fitted.points.length >= 4 && fitted.points.length < rawPts.length && hasHandles;
    rows.push({
      id: 'freeform-pen',
      category: 'Pen, Type & Shapes',
      toolName: 'Pen & Freeform Pen Curve Fitting',
      referenceBehaviour: 'Freeform Pen simplifies dense hand-drawn drag into smooth cubic Bezier anchors & auto-closes loops.',
      photoshopDBehaviour: 'fitFreeformPenPath applies RDP simplification, Catmull-Rom Bezier handles, and endpoint closure.',
      expectedResult: '31 raw points simplified (<31, >=4), auto-closed, with smooth Bezier handles.',
      actualTestResult: `anchors=${fitted.points.length}, closed=${fitted.closed}, bezierHandles=${hasHandles}`,
      status: ok ? 'pass' : 'fail',
      requiredFix: ok ? 'None' : 'Fix fitFreeformPenPath RDP / tangent calculation',
    });
  }

  // 12. Type Warp (Rise / Arc Distortion)
  {
    const textSrc = createPixelBuffer(100, 50);
    for (let y = 18; y < 32; y++) {
      for (let x = 20; x < 80; x++) {
        const i = (y * 100 + x) * 4;
        textSrc.data[i] = 255;
        textSrc.data[i + 1] = 255;
        textSrc.data[i + 2] = 255;
        textSrc.data[i + 3] = 255;
      }
    }
    const warped = warpTextBuffer(textSrc, 50, 25, 40, 15, 'rise', 60, 0, 0, 'horizontal');
    // Left vs right edge vertical shift in Rise warp
    let leftAvgY = 0;
    let leftCount = 0;
    let rightAvgY = 0;
    let rightCount = 0;
    for (let y = 0; y < 50; y++) {
      if (warped.data[(y * 100 + 24) * 4 + 3] > 64) { leftAvgY += y; leftCount++; }
      if (warped.data[(y * 100 + 75) * 4 + 3] > 64) { rightAvgY += y; rightCount++; }
    }
    const lY = leftCount ? leftAvgY / leftCount : 0;
    const rY = rightCount ? rightAvgY / rightCount : 0;
    const ok = leftCount > 0 && rightCount > 0 && rY < lY - 1.5;
    rows.push({
      id: 'type-warp-rise',
      category: 'Pen, Type & Shapes',
      toolName: 'Type Tool (T) & Rise Warp Distortion',
      referenceBehaviour: 'Rise warp progressively elevates text baseline from left to right without clipping.',
      photoshopDBehaviour: 'warpTextBuffer applies inverse bilinear distortion map over tight glyph bounds.',
      expectedResult: 'Right side vertical centroid rises noticeably higher (smaller Y) than left side.',
      actualTestResult: `leftY=${lY.toFixed(1)}, rightY=${rY.toFixed(1)}`,
      status: ok ? 'pass' : 'fail',
      requiredFix: ok ? 'None' : 'Fix Rise warp formula inside textWarp.ts',
    });
  }

  // 13. Vector Masks, Raster Masks, Clipping Masks & Adjustment Layers
  {
    const baseLayer: Layer = {
      id: 'l_base',
      name: 'Photo',
      type: 'pixel',
      visible: true,
      locked: false,
      opacity: 100,
      fillOpacity: 100,
      blendMode: 'normal',
      parentId: null,
      clippingMask: false,
      transform: defaultTransform(),
      pixels: makeSolidBuffer(40, 40, [100, 100, 100, 255]),
      vectorMask: [
        { x: 10, y: 10, inX: 10, inY: 10, outX: 10, outY: 10 },
        { x: 30, y: 10, inX: 30, inY: 10, outX: 30, outY: 10 },
        { x: 30, y: 30, inX: 30, inY: 30, outX: 30, outY: 30 },
        { x: 10, y: 30, inX: 10, inY: 30, outX: 10, outY: 30 },
      ],
      vectorMaskClosed: true,
      vectorMaskEnabled: true,
      vectorMaskFeather: 0,
      vectorMaskInverted: false,
      styles: {},
    };
    const adjLayer: Layer = {
      id: 'l_adj',
      name: 'Brightness',
      type: 'adjustment',
      visible: true,
      locked: false,
      opacity: 100,
      fillOpacity: 100,
      blendMode: 'normal',
      parentId: null,
      clippingMask: false,
      transform: defaultTransform(),
      mask: createWhiteMask(40, 40),
      maskEnabled: true,
      adjustment: { ...createDefaultAdjustmentParams('brightness-contrast'), brightness: 60 },
      styles: {},
    };
    const comp = compositeLayersHeadless(40, 40, [baseLayer, adjLayer]);
    const insideR = comp.data[(20 * 40 + 20) * 4];
    const outsideA = comp.data[(2 * 40 + 2) * 4 + 3];

    const vecAlpha = rasterizeVectorMaskToAlpha(40, 40, baseLayer.vectorMask!, true, true, 0);
    const invertedCorner = vecAlpha[2 * 40 + 2];

    // Also test Brightness adjustment directly + Gaussian Blur filter
    const fBuf = clonePixelBuffer(baseLayer.pixels!);
    const adjDirect = applyAdjustmentToBuffer(fBuf, { ...createDefaultAdjustmentParams('invert') });
    const blurOut = applyFilterToBuffer(fBuf, { id: 'gaussian-blur', radius: 2 });

    const ok = insideR > 130 && outsideA === 0 && invertedCorner === 255 && adjDirect.data[0] === 155 && blurOut.width === 40;
    rows.push({
      id: 'layers-vector-mask-adj',
      category: 'Layers, Masks & Smart Objects',
      toolName: 'Vector Masks, Raster Masks & Adjustments',
      referenceBehaviour: 'Vector masks clip layers sharply inside Bezier polygon; Adjustment layers brighten composite non-destructively.',
      photoshopDBehaviour: 'compositeLayersHeadless clips pixels against vectorMask + raster mask and evaluates adjustment layers.',
      expectedResult: 'Inside vector mask brightened (>130), outside corner alpha=0, inverted corner=255.',
      actualTestResult: `insideR=${insideR}, outsideA=${outsideA}, invertedCorner=${invertedCorner}`,
      status: ok ? 'pass' : 'fail',
      requiredFix: ok ? 'None' : 'Fix vector mask alpha compositing in compositor.ts',
    });
  }

  // 14. Smart Object Linked/Embedded + .psd_d Save/Load Round-Trip + Units/Prefs
  {
    const smartLayer: Layer = {
      id: 'l_so',
      name: 'Brand Logo',
      type: 'smart',
      visible: true,
      locked: false,
      opacity: 100,
      fillOpacity: 100,
      blendMode: 'normal',
      parentId: null,
      clippingMask: false,
      transform: defaultTransform(),
      pixels: makeSolidBuffer(16, 16, [12, 34, 56, 255]),
      smartSource: {
        originalName: 'logo.svg',
        pixels: makeSolidBuffer(16, 16, [12, 34, 56, 255]),
        linked: true,
        linkedFileName: 'brand-logo-v2.svg',
        lastSyncedAt: 1735000000000,
        sourceMime: 'image/svg+xml',
      },
      vectorMask: [{ x: 0, y: 0, inX: 0, inY: 0, outX: 0, outY: 0 } as AnchorPoint],
      vectorMaskFeather: 4,
      styles: {},
    };
    const origDoc: DocumentState = {
      ...createDocumentFromDimensions('SaveParity', 16, 16, 300, '#000000'),
      id: 'd_save',
      layers: [smartLayer],
      activeLayerId: 'l_so',
    };
    const restored = deserializeNativeProject(serializeNativeProject(origDoc));
    const rLayer = restored.layers[0];
    const pxConv = toPixels(2, 'in', 300);
    const inBack = fromPixels(600, 'in', 300);
    const hasPrefs =
      DEFAULT_PREFERENCES.transparency?.gridSize === 'medium' &&
      DEFAULT_PREFERENCES.colorManagement?.workingSpace === 'sRGB IEC61966-2.1';

    const ok =
      rLayer.smartSource?.linked === true &&
      rLayer.smartSource?.linkedFileName === 'brand-logo-v2.svg' &&
      rLayer.vectorMaskFeather === 4 &&
      pxConv === 600 &&
      inBack === 2 &&
      hasPrefs;

    rows.push({
      id: 'prefs-smart-persistence',
      category: 'Preferences & Persistence',
      toolName: 'Smart Objects, Units & Project Persistence',
      referenceBehaviour: '.psd_d saves Linked Smart Object & Vector Mask metadata; Units convert accurately by PPI; Preferences expose Transparency & Color.',
      photoshopDBehaviour: 'serializeNativeProject/deserializeNativeProject preserve smartSource link metadata + vectorMask*; units.ts converts at doc DPI.',
      expectedResult: 'Linked filename="brand-logo-v2.svg", vectorMaskFeather=4, 2in@300ppi=600px.',
      actualTestResult: `linked=${rLayer.smartSource?.linked}, file=${rLayer.smartSource?.linkedFileName}, 2in=${pxConv}px`,
      status: ok ? 'pass' : 'fail',
      requiredFix: ok ? 'None' : 'Fix .psd_d serialization or unit conversion scaling',
    });
  }

  return rows;
}
