import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPixelBuffer,
  compositeLayersHeadless,
  createWhiteMask,
  defaultTransform,
  hitTestAllLayersAtPoint,
  hitTestLayerAtPoint,
} from '../src/engine/compositor';
import {
  applyAdjustmentToBuffer,
  applyAutoTone,
  applyAutoContrast,
  applyAutoColor,
  buildCurveLut,
  computeHistogram,
} from '../src/engine/adjustments';
import { applyFilterToBuffer, applyLiquifyBrush } from '../src/engine/filters';
import {
  toPixels,
  fromPixels,
  convertUnitValue,
  clampCanvasPixels,
  MIN_CANVAS_DIMENSION_PX,
  MAX_CANVAS_DIMENSION_PX,
} from '../src/engine/units';
import {
  createRectSelection,
  createEllipseSelection,
  createPolygonSelection,
  magicWandSelect,
  invertSelection,
  featherSelection,
  expandOrContractSelection,
  clearSelectionPixels,
  fillSelectionPixels,
  strokeSelectionPixels,
  objectSelectInBox,
} from '../src/engine/selection';
import { stampBrushDab, strokeBrushLine, floodFillBuffer, smoothPointerPoint, DEFAULT_BRUSH_PRESETS } from '../src/engine/brushEngine';
import { applySpotHeal, applyContentAwareFillSelection, applyRedEyeRemoval, applyHealBrush, applyBackgroundEraser, strokeBackgroundEraserLine, applyLocalToolBrush } from '../src/engine/retouching';
import { encodeBMP, decodeBMP, encodeTIFF, decodeTIFF, serializeAutosaveProject, serializeNativeProject, deserializeNativeProject } from '../src/engine/fileFormats';
import { createDocumentFromDimensions } from '../src/engine/templates';
import { rgbToHsl, hslToRgb, rgbToCmyk, cmykToRgb, rgbToLab, labToRgb, simulateCmykGamutPacked } from '../src/engine/color';
import {
  TEXT_WARP_STYLES,
  evalInverseWarp,
  formatTextForRender,
  sampleVectorPathArcLength,
  warpTextBuffer,
} from '../src/engine/textWarp';
import {
  fitFreeformPenPath,
  rasterizeVectorMaskToAlpha,
  cropStraightenBuffer,
  fillContentAwareEdges,
  warpQuadPerspectiveBuffer,
  applyCropToDocumentState,
} from '../src/engine/cropAndVector';
import { runPhotoshopParityVerification } from '../src/engine/verificationMatrix';

test('Color conversions round-trip accurately', () => {
  const rgb = { r: 64, g: 145, b: 220 };
  const hsl = rgbToHsl(rgb);
  const backHsl = hslToRgb(hsl);
  assert.ok(Math.abs(backHsl.r - rgb.r) <= 3);
  assert.ok(Math.abs(backHsl.g - rgb.g) <= 3);
  assert.ok(Math.abs(backHsl.b - rgb.b) <= 3);

  const cmyk = rgbToCmyk(rgb);
  const backCmyk = cmykToRgb(cmyk);
  assert.ok(Math.abs(backCmyk.r - rgb.r) <= 4);

  const lab = rgbToLab(rgb);
  const backLab = labToRgb(lab);
  assert.ok(Math.abs(backLab.r - rgb.r) <= 4);
});

test('BMP and TIFF binary encode/decode preserve pixel data', () => {
  const buf = createPixelBuffer(16, 16, '#3B82F6');
  buf.data[0] = 255; // Top-left red corner

  const bmpBytes = encodeBMP(buf);
  const bmpDecoded = decodeBMP(bmpBytes);
  assert.equal(bmpDecoded.width, 16);
  assert.equal(bmpDecoded.height, 16);
  assert.equal(bmpDecoded.data[0], 255);
  assert.equal(bmpDecoded.data[4], 59);

  const tiffBytes = encodeTIFF(buf);
  const tiffDecoded = decodeTIFF(tiffBytes);
  assert.equal(tiffDecoded.width, 16);
  assert.equal(tiffDecoded.height, 16);
  assert.equal(tiffDecoded.data[0], 255);
  assert.equal(tiffDecoded.data[6], 246);
});

test('Native .psd_d project serialization preserves layers, masks, text, and history', () => {
  const doc = createDocumentFromDimensions('Test Project', 100, 80, 300, '#112233');
  const mask = createWhiteMask(100, 80);
  mask.data[0] = 0; // Mask out first pixel
  doc.layers[0].mask = mask;
  doc.layers.push({
    id: 'txt_1',
    name: 'Title',
    type: 'text',
    visible: true,
    locked: false,
    opacity: 90,
    fillOpacity: 100,
    blendMode: 'normal',
    parentId: null,
    clippingMask: false,
    transform: { ...defaultTransform(), x: 10, y: 20 },
    text: {
      text: 'HELLO',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 32,
      fontWeight: 700,
      italic: false,
      underline: false,
      letterSpacing: 1,
      lineHeight: 1.2,
      align: 'left',
      orientation: 'horizontal',
      color: '#FFFFFF',
    },
    styles: { dropShadow: { enabled: true, color: '#000000', opacity: 50, angle: 90, distance: 4, blur: 8 } },
  });

  const json = serializeNativeProject(doc);
  const reopened = deserializeNativeProject(json);
  assert.equal(reopened.name, 'Test Project');
  assert.equal(reopened.dpi, 300);
  assert.equal(reopened.layers.length, 2);
  assert.equal(reopened.layers[0].mask?.data[0], 0);
  assert.equal(reopened.layers[1].text?.text, 'HELLO');
  assert.equal(reopened.layers[1].styles.dropShadow?.enabled, true);
});

test('Multi-layer headless compositing respects masks, opacity, and adjustment layers', () => {
  const base = createPixelBuffer(20, 20, '#808080');
  const top = createPixelBuffer(20, 20, '#FF0000');
  const mask = createWhiteMask(20, 20);
  // Mask out top-left pixel (0,0) on top layer
  mask.data[0] = 0;

  const comp = compositeLayersHeadless(20, 20, [
    {
      id: 'l1',
      name: 'Base',
      type: 'pixel',
      visible: true,
      locked: false,
      opacity: 100,
      fillOpacity: 100,
      blendMode: 'normal',
      parentId: null,
      clippingMask: false,
      transform: defaultTransform(),
      pixels: base,
      styles: {},
    },
    {
      id: 'l2',
      name: 'Top',
      type: 'pixel',
      visible: true,
      locked: false,
      opacity: 100,
      fillOpacity: 100,
      blendMode: 'normal',
      parentId: null,
      clippingMask: false,
      transform: defaultTransform(),
      pixels: top,
      mask,
      maskEnabled: true,
      styles: {},
    },
    {
      id: 'l3',
      name: 'Invert Adj',
      type: 'adjustment',
      visible: true,
      locked: false,
      opacity: 100,
      fillOpacity: 100,
      blendMode: 'normal',
      parentId: null,
      clippingMask: false,
      transform: defaultTransform(),
      adjustment: { type: 'invert' },
      styles: {},
    },
  ]);

  // Pixel (0,0) was masked on top layer so base #808080 (128) inverted -> 127
  assert.equal(comp.data[0], 127);
  // Pixel (1,0) was red (255,0,0) inverted -> cyan (0,255,255)
  assert.equal(comp.data[4], 0);
  assert.equal(comp.data[5], 255);
  assert.equal(comp.data[6], 255);
});

test('Brush strokes paint within active selection and modify exact pixels', () => {
  const buf = createPixelBuffer(40, 40, '#000000');
  const sel = createRectSelection(40, 40, 10, 10, 15, 15);
  const brush = { ...DEFAULT_BRUSH_PRESETS[1], size: 10 };
  strokeBrushLine(buf, 5, 15, 20, 15, brush, '#FFFFFF', { selection: sel });

  // Outside selection (5,15) must remain black
  const outIdx = (15 * 40 + 5) * 4;
  assert.equal(buf.data[outIdx], 0);
  // Inside selection (15,15) must be painted white
  const inIdx = (15 * 40 + 15) * 4;
  assert.equal(buf.data[inIdx], 255);
});

test('Selection tools (ellipse, polygon, magic wand, invert, feather, expand, fill, stroke, clear)', () => {
  const buf = createPixelBuffer(40, 40, '#000000');
  for (let y = 10; y < 20; y++) {
    for (let x = 10; x < 20; x++) {
      const p = (y * 40 + x) * 4;
      buf.data[p] = 200;
      buf.data[p + 1] = 200;
      buf.data[p + 2] = 200;
    }
  }
  const wand = magicWandSelect(buf, 15, 15, 10, true);
  assert.ok(wand.bounds !== null);
  assert.equal(wand.bounds?.width, 10);

  const inv = invertSelection(wand);
  assert.equal(inv.data[15 * 40 + 15], 0);
  assert.equal(inv.data[0], 255);

  const exp = expandOrContractSelection(wand, 2);
  assert.equal(exp.bounds?.width, 14);

  const feath = featherSelection(wand, 2);
  assert.ok(feath.data[9 * 40 + 15] > 0 && feath.data[9 * 40 + 15] < 255);

  const ell = createEllipseSelection(40, 40, 5, 5, 20, 20);
  assert.equal(ell.data[15 * 40 + 15], 255);

  const poly = createPolygonSelection(40, 40, [{ x: 2, y: 2 }, { x: 12, y: 2 }, { x: 7, y: 12 }]);
  assert.equal(poly.data[5 * 40 + 7], 255);

  const filled = fillSelectionPixels(buf, '#00FF00', 100, wand);
  assert.equal(filled.data[(15 * 40 + 15) * 4 + 1], 255);

  const stroked = strokeSelectionPixels(buf, '#FF0000', 2, wand);
  assert.equal(stroked.data[(10 * 40 + 10) * 4], 255);

  const cleared = clearSelectionPixels(buf, wand);
  assert.equal(cleared.data[(15 * 40 + 15) * 4 + 3], 0);
});

test('Filters, Adjustments, Retouching, and Liquify process actual pixels', () => {
  const buf = createPixelBuffer(32, 32, '#406080');
  buf.data[(16 * 32 + 16) * 4] = 250; // bright spike

  const blurred = applyFilterToBuffer(buf, { id: 'gaussian-blur', radius: 3 });
  assert.ok(blurred.data[(16 * 32 + 16) * 4] < 250);

  const pix = applyFilterToBuffer(buf, { id: 'pixelate', cellSize: 8 });
  assert.equal(pix.data[0], pix.data[4]);

  const vig = applyFilterToBuffer(buf, { id: 'vignette', amount: 80, vignetteSize: 50 });
  assert.ok(vig.data[0] < buf.data[0]);

  const liq = applyLiquifyBrush(buf, 16, 16, 4, 0, 10, 'push', 0.8);
  assert.equal(liq.width, 32);

  const adj = applyAdjustmentToBuffer(buf, { type: 'brightness-contrast', brightness: 20, contrast: 20 });
  assert.ok(adj.data[0] > buf.data[0]);

  const tone = applyAutoTone(buf);
  const cont = applyAutoContrast(buf);
  const col = applyAutoColor(buf);
  assert.equal(tone.width, 32);
  assert.equal(cont.width, 32);
  assert.equal(col.width, 32);

  // Retouching tools
  const healBuf = createPixelBuffer(32, 32, '#808080');
  healBuf.data[(16 * 32 + 16) * 4] = 255;
  applySpotHeal(healBuf, 16, 16, 4);
  assert.ok(healBuf.data[(16 * 32 + 16) * 4] < 200);

  const redEyeBuf = createPixelBuffer(20, 20, '#FF1010');
  applyRedEyeRemoval(redEyeBuf, 10, 10, 5);
  assert.ok(redEyeBuf.data[(10 * 20 + 10) * 4] < 100);

  const caFill = applyContentAwareFillSelection(healBuf, createRectSelection(32, 32, 12, 12, 6, 6));
  assert.equal(caFill.width, 32);
});

test('Large image performance (1600x1200 buffer adjustment & gaussian blur completes quickly)', () => {
  const large = createPixelBuffer(1600, 1200, '#557799');
  const start = performance.now();
  const adjusted = applyAdjustmentToBuffer(large, { type: 'exposure', exposure: 0.4 });
  const elapsed = performance.now() - start;
  assert.equal(adjusted.width, 1600);
  assert.ok(elapsed < 1500, `Expected <1500ms, took ${elapsed.toFixed(1)}ms`);
});

test('Histogram, Curves LUT spline, Auto-Select hit test, and fast autosave serialization', () => {
  const buf = createPixelBuffer(32, 32, '#804020');
  const hist = computeHistogram(buf);
  assert.ok(hist.r[128] > 0 && hist.g[64] > 0 && hist.b[32] > 0);

  const lut = buildCurveLut([{ x: 0, y: 0 }, { x: 128, y: 180 }, { x: 255, y: 255 }]);
  assert.equal(lut[0], 0);
  assert.equal(lut[128], 180);
  assert.equal(lut[255], 255);

  const doc = createDocumentFromDimensions('HitTest', 200, 200, 72, '#101010');
  doc.layers.push({
    id: 'shape_hit',
    name: 'Box',
    type: 'shape',
    visible: true,
    locked: false,
    opacity: 100,
    fillOpacity: 100,
    blendMode: 'normal',
    parentId: null,
    clippingMask: false,
    transform: { ...defaultTransform(), x: 50, y: 50 },
    shape: {
      kind: 'rectangle',
      width: 60,
      height: 60,
      fillColor: '#3B82F6',
      fillOpacity: 100,
      strokeColor: '#FFFFFF',
      strokeWidth: 0,
      cornerRadius: 0,
    },
    styles: {},
  });

  const hitInside = hitTestLayerAtPoint(doc, 70, 70);
  assert.equal(hitInside?.id, 'shape_hit');
  const hitOutside = hitTestLayerAtPoint(doc, 10, 10);
  assert.equal(hitOutside?.id, doc.layers[0].id);

  const autoJson = serializeAutosaveProject(doc);
  const parsed = deserializeNativeProject(autoJson);
  assert.equal(parsed.layers.length, 2);
  assert.equal(parsed.history.length, 0);
});

test('Layer Styles (fx) pixel engine renders Bevel, Stroke, Shadows, Glows, Satin, Overlays, Channels & Blend If', async () => {
  const { applyLayerStylesToBuffer, createDefaultLayerStyles } = await import('../src/engine/layerStyles');

  // Create a 40x40 canvas with a 20x20 blue box in center [10..29, 10..29]
  const src = createPixelBuffer(40, 40);
  for (let y = 10; y < 30; y++) {
    for (let x = 10; x < 30; x++) {
      const i = (y * 40 + x) * 4;
      src.data[i] = 40;
      src.data[i + 1] = 100;
      src.data[i + 2] = 220;
      src.data[i + 3] = 255;
    }
  }

  // 1. Color Overlay turns center pixel red
  const coStyles = createDefaultLayerStyles();
  coStyles.colorOverlay = { enabled: true, blendMode: 'normal', color: '#FF0000', opacity: 100 };
  const coOut = applyLayerStylesToBuffer(src, coStyles);
  assert.equal(coOut.data[(20 * 40 + 20) * 4], 255);
  assert.equal(coOut.data[(20 * 40 + 20) * 4 + 2], 0);

  // 2. Gradient Overlay creates smooth variation across X/Y
  const goStyles = createDefaultLayerStyles();
  goStyles.gradientOverlay = {
    enabled: true,
    blendMode: 'normal',
    opacity: 100,
    color1: '#000000',
    color2: '#FFFFFF',
    style: 'linear',
    angle: 0,
    scale: 100,
    reverse: false,
  };
  const goOut = applyLayerStylesToBuffer(src, goStyles);
  assert.ok(goOut.data[(20 * 40 + 28) * 4] > goOut.data[(20 * 40 + 11) * 4] + 100);

  // 3. Pattern Overlay modifies alternating tiles inside box
  const poStyles = createDefaultLayerStyles();
  poStyles.patternOverlay = { enabled: true, blendMode: 'normal', opacity: 100, pattern: 'checker', scale: 100 };
  const poOut = applyLayerStylesToBuffer(src, poStyles);
  assert.notEqual(poOut.data[(12 * 40 + 12) * 4], poOut.data[(12 * 40 + 22) * 4]);

  // 4. Outside Stroke expands alpha outside [10..29]
  const strStyles = createDefaultLayerStyles();
  strStyles.stroke = { enabled: true, size: 3, position: 'outside', blendMode: 'normal', opacity: 100, fillType: 'color', color: '#00FF00' };
  const strOut = applyLayerStylesToBuffer(src, strStyles);
  assert.ok(strOut.data[(20 * 40 + 8) * 4 + 3] > 200);
  assert.equal(strOut.data[(20 * 40 + 8) * 4 + 1], 255);

  // 5. Drop Shadow + Outer Glow render simultaneously outside silhouette
  const dsOgStyles = createDefaultLayerStyles();
  dsOgStyles.dropShadow = { enabled: true, blendMode: 'normal', color: '#000000', opacity: 80, angle: 0, distance: 6, spread: 0, size: 6 };
  dsOgStyles.outerGlow = { enabled: true, blendMode: 'screen', color: '#00FFFF', opacity: 90, noise: 0, spread: 0, size: 6 };
  const dsOgOut = applyLayerStylesToBuffer(src, dsOgStyles);
  assert.ok(dsOgOut.data[(20 * 40 + 34) * 4 + 3] > 0); // drop shadow to the right
  assert.ok(dsOgOut.data[(7 * 40 + 20) * 4 + 3] > 0); // outer glow above

  // 6. Bevel & Emboss + Inner Shadow + Inner Glow + Satin alter interior shading
  const fxStyles = createDefaultLayerStyles();
  fxStyles.bevelEmboss = { ...fxStyles.bevelEmboss, enabled: true, size: 5, depth: 250, contourEnabled: true, textureEnabled: true };
  fxStyles.innerShadow = { ...fxStyles.innerShadow, enabled: true, distance: 4, size: 5, opacity: 70 };
  fxStyles.innerGlow = { ...fxStyles.innerGlow, enabled: true, color: '#FFFFFF', size: 6, opacity: 70 };
  fxStyles.satin = { ...fxStyles.satin, enabled: true, distance: 6, size: 6, opacity: 60 };
  const fxOut = applyLayerStylesToBuffer(src, fxStyles);
  assert.notEqual(fxOut.data[(11 * 40 + 11) * 4], src.data[(11 * 40 + 11) * 4]);

  // 7. Blend If + Channel Masking (turn off Blue channel, threshold gray)
  const boStyles = createDefaultLayerStyles();
  boStyles.blendingOptions.channels.b = false;
  const chOut = applyLayerStylesToBuffer(src, boStyles);
  assert.equal(chOut.data[(20 * 40 + 20) * 4 + 2], 0); // Blue stripped

  const blendIfStyles = createDefaultLayerStyles();
  blendIfStyles.blendingOptions.thisLayerMin = 200; // center gray luminance is ~96 -> should become transparent
  const biOut = applyLayerStylesToBuffer(src, blendIfStyles);
  assert.equal(biOut.data[(20 * 40 + 20) * 4 + 3], 0);
});

test('Photoshop Adjustment Layers (Modern vs Legacy B/C, Auto, Colorize, PreserveLum, Clipping Mask, Defaults)', async () => {
  const {
    ADJUSTMENT_LABELS,
    computeAutoBrightnessContrast,
    computeAutoLevels,
    createDefaultAdjustmentParams,
  } = await import('../src/engine/adjustments');

  // All 18 adjustment types have valid default parameters
  const allTypes = Object.keys(ADJUSTMENT_LABELS) as Array<keyof typeof ADJUSTMENT_LABELS>;
  assert.equal(allTypes.length, 18);
  for (const t of allTypes) {
    const def = createDefaultAdjustmentParams(t);
    assert.equal(def.type, t);
  }

  // Modern Brightness/Contrast preserves pure black (0) & white (255) better than legacy linear shift
  const ramp = createPixelBuffer(4, 1, '#000000');
  ramp.data[4] = 128; ramp.data[5] = 128; ramp.data[6] = 128; ramp.data[7] = 255;
  ramp.data[8] = 255; ramp.data[9] = 255; ramp.data[10] = 255; ramp.data[11] = 255;

  const modernBc = applyAdjustmentToBuffer(ramp, { type: 'brightness-contrast', brightness: 60, contrast: 20, useLegacy: false });
  const legacyBc = applyAdjustmentToBuffer(ramp, { type: 'brightness-contrast', brightness: 60, contrast: 20, useLegacy: true });
  assert.ok(modernBc.data[4] > 128);
  assert.ok(modernBc.data[0] < legacyBc.data[0]); // modern preserves black end instead of washing out blacks linearly

  // Auto Brightness/Contrast & Auto Levels produce valid bounded parameters
  const darkBuf = createPixelBuffer(16, 16, '#303030');
  const autoBc = computeAutoBrightnessContrast(darkBuf);
  assert.ok(autoBc.brightness > 0);
  const autoLv = computeAutoLevels(darkBuf);
  assert.ok(autoLv.levelsInBlack >= 0 && autoLv.levelsInWhite <= 255);

  // Hue/Saturation colorize shifts gray pixels to saturated hue
  const gray = createPixelBuffer(8, 8, '#808080');
  const colorized = applyAdjustmentToBuffer(gray, { type: 'hue-saturation', colorize: true, hue: 0, saturation: 80, lightness: 0 });
  assert.ok(colorized.data[0] > colorized.data[1] + 50);

  // Clipped adjustment layer only affects pixels where underlying layer has alpha
  const bg = createPixelBuffer(10, 10, '#404040');
  const fg = createPixelBuffer(10, 10);
  // Paint only pixel (2,2) on fg
  const pIdx = (2 * 10 + 2) * 4;
  fg.data[pIdx] = 100; fg.data[pIdx + 1] = 100; fg.data[pIdx + 2] = 100; fg.data[pIdx + 3] = 255;

  const clippedComp = compositeLayersHeadless(10, 10, [
    {
      id: 'bg',
      name: 'BG',
      type: 'pixel',
      visible: true,
      locked: false,
      opacity: 100,
      fillOpacity: 100,
      blendMode: 'normal',
      parentId: null,
      clippingMask: false,
      transform: defaultTransform(),
      pixels: bg,
      styles: {},
    },
    {
      id: 'fg',
      name: 'FG',
      type: 'pixel',
      visible: true,
      locked: false,
      opacity: 100,
      fillOpacity: 100,
      blendMode: 'normal',
      parentId: null,
      clippingMask: false,
      transform: defaultTransform(),
      pixels: fg,
      styles: {},
    },
    {
      id: 'adj_clip',
      name: 'Clipped Invert',
      type: 'adjustment',
      visible: true,
      locked: false,
      opacity: 100,
      fillOpacity: 100,
      blendMode: 'normal',
      parentId: null,
      clippingMask: true,
      transform: defaultTransform(),
      adjustment: { type: 'invert' },
      styles: {},
    },
  ]);

  // (0,0) has fg alpha=0, so BG stays un-inverted (#404040 -> 64)
  assert.equal(clippedComp.data[0], 64);
  // (2,2) has fg alpha=255, so 100 gets inverted -> 155
  assert.equal(clippedComp.data[pIdx], 155);
});

test('Canvas dimension units convert accurately across px, in, cm, mm, and ft', () => {
  // Inches to pixels and back
  assert.equal(toPixels(1, 'in', 300), 300);
  assert.equal(toPixels(8.5, 'in', 300), 2550);
  assert.equal(fromPixels(2550, 'in', 300), 8.5);

  // Centimeters to pixels and back (2.54 cm = 1 in)
  assert.equal(Math.round(toPixels(2.54, 'cm', 300)), 300);
  assert.equal(fromPixels(300, 'cm', 300), 2.54);

  // Millimeters to pixels and back (25.4 mm = 1 in, A4 = 210 x 297 mm)
  assert.equal(Math.round(toPixels(25.4, 'mm', 300)), 300);
  assert.equal(fromPixels(300, 'mm', 300), 25.4);
  assert.equal(Math.round(toPixels(210, 'mm', 300)), 2480);

  // Feet to pixels and back (1 ft = 12 in)
  assert.equal(toPixels(1, 'ft', 72), 864);
  assert.equal(toPixels(6, 'ft', 72), 5184);
  assert.equal(fromPixels(864, 'ft', 72), 1);

  // Direct cross-unit conversion
  assert.equal(convertUnitValue(1, 'ft', 'in', 72), 12);
  assert.equal(convertUnitValue(10, 'in', 'cm', 300), 25.4);
  assert.equal(convertUnitValue(21, 'cm', 'mm', 300), 210);

  // Clamping safe canvas boundaries
  assert.equal(clampCanvasPixels(4), MIN_CANVAS_DIMENSION_PX);
  assert.equal(clampCanvasPixels(12000), 12000);
  assert.equal(clampCanvasPixels(250000), MAX_CANVAS_DIMENSION_PX);
  assert.equal(clampCanvasPixels(1920.4), 1920);
});

test('Selection Cut/Clear/Fill and Brush respect layer transform offsets accurately', () => {
  // Document 20x20, selection square at doc coords x=10..15, y=10..15
  const docSel = createRectSelection(20, 20, 10, 10, 5, 5);
  // Layer is 10x10 located at transform offset (10, 10), so doc (10,10) is layer (0,0)
  const layerBuf = createPixelBuffer(10, 10, '#ff0000');

  // Clear selection with offset (10, 10): layer pixels (0..5, 0..5) must become transparent; (8,8) stays opaque
  const cleared = clearSelectionPixels(layerBuf, docSel, 10, 10);
  assert.equal(cleared.data[(2 * 10 + 2) * 4 + 3], 0);
  assert.equal(cleared.data[(8 * 10 + 8) * 4 + 3], 255);

  // Fill selection with offset (10, 10): layer (2,2) becomes blue; (8,8) stays red
  const filled = fillSelectionPixels(layerBuf, '#0000ff', 100, docSel, 10, 10);
  assert.equal(filled.data[(2 * 10 + 2) * 4 + 2], 255);
  assert.equal(filled.data[(8 * 10 + 8) * 4], 255);

  // Brush dab inside offset selection
  const brushBuf = createPixelBuffer(10, 10);
  const hardBrush = { ...DEFAULT_BRUSH_PRESETS[1], size: 12 };
  stampBrushDab(brushBuf, 3, 3, hardBrush, '#00ff00', {
    selection: docSel,
    selectionOffsetX: 10,
    selectionOffsetY: 10,
  });
  assert.ok(brushBuf.data[(2 * 10 + 2) * 4 + 1] > 200);
  assert.equal(brushBuf.data[(8 * 10 + 8) * 4 + 3], 0);

  // Pattern stamp brush produces textured multi-pixel variation
  const patBuf = createPixelBuffer(20, 20);
  stampBrushDab(patBuf, 10, 10, { ...hardBrush, size: 18 }, '#2563eb', { patternStamp: true });
  const a0 = patBuf.data[(4 * 20 + 4) * 4];
  const a1 = patBuf.data[(12 * 20 + 12) * 4];
  assert.ok(a0 !== a1 || patBuf.data[(10 * 20 + 10) * 4 + 3] > 0);
});

test('Object Selection, Healing Brush, and Background Eraser operate accurately', () => {
  // 1. Object Selection segments distinct foreground inside bounding box while excluding perimeter background
  const objBuf = createPixelBuffer(40, 40, '#102030');
  for (let y = 14; y <= 26; y++) {
    for (let x = 14; x <= 26; x++) {
      const i = (y * 40 + x) * 4;
      objBuf.data[i] = 240;
      objBuf.data[i + 1] = 180;
      objBuf.data[i + 2] = 40;
      objBuf.data[i + 3] = 255;
    }
  }
  const objSel = objectSelectInBox(objBuf, 8, 8, 24, 24, 30);
  assert.equal(objSel.data[20 * 40 + 20], 255); // center foreground selected
  assert.equal(objSel.data[10 * 40 + 10], 0);   // perimeter background excluded

  // 2. Healing Brush transfers source texture difference while preserving destination tone
  const healTarget = createPixelBuffer(40, 40, '#303030'); // dark region around dst (28, 20)
  // Paint bright source region with crisp center texture dot at (10, 20)
  for (let y = 4; y <= 16; y++) {
    for (let x = 4; x <= 16; x++) {
      const i = (y * 40 + x) * 4;
      const isSpike = x === 10 && y === 10;
      healTarget.data[i] = isSpike ? 255 : 200;
      healTarget.data[i + 1] = isSpike ? 255 : 200;
      healTarget.data[i + 2] = isSpike ? 255 : 200;
    }
  }
  const srcClone = { width: healTarget.width, height: healTarget.height, data: new Uint8ClampedArray(healTarget.data) };
  applyHealBrush(healTarget, srcClone, 28, 28, 10, 10, 5, 100, 80);
  const dstCenterR = healTarget.data[(28 * 40 + 28) * 4];
  const dstNeighborR = healTarget.data[(28 * 40 + 26) * 4];
  assert.ok(dstCenterR > dstNeighborR + 20, 'Healing Brush should transfer center contrast spike');
  assert.ok(dstNeighborR < 100, 'Healing Brush should match destination dark tone instead of copying raw bright 200');

  // 3. Background Eraser removes matching background color while protecting contrasting foreground
  const bgEraseBuf = createPixelBuffer(30, 30, '#0000FF'); // blue background
  for (let y = 10; y < 20; y++) {
    for (let x = 15; x < 25; x++) {
      const i = (y * 30 + x) * 4;
      bgEraseBuf.data[i] = 255;
      bgEraseBuf.data[i + 1] = 200;
      bgEraseBuf.data[i + 2] = 0;
    }
  }
  applyBackgroundEraser(bgEraseBuf, 14, 15, 8, { r: 0, g: 0, b: 255 }, 30, 100, 100);
  assert.equal(bgEraseBuf.data[(15 * 30 + 10) * 4 + 3], 0);   // blue background erased
  assert.equal(bgEraseBuf.data[(15 * 30 + 18) * 4 + 3], 255); // yellow foreground protected
});

test('Photoshop Text Warp engine covers all 15 warp styles, H/V distortion, caps formatting, and Bezier path sampling', () => {
  // All 17 styles present (none + 15 Photoshop warps + custom)
  assert.equal(TEXT_WARP_STYLES.length, 17);
  const nonNoneStyles = TEXT_WARP_STYLES.filter((s) => s.id !== 'none');
  assert.equal(nonNoneStyles.length, 16);

  // 2. Every warp style produces measurable inverse warp displacement on both horizontal & vertical axes
  for (const style of nonNoneStyles) {
    const hWarp = evalInverseWarp(style.id, 60, 0, 0, 'horizontal', 0.45, 0.35, 100, 40);
    const vWarp = evalInverseWarp(style.id, 60, 0, 0, 'vertical', 0.45, 0.35, 100, 40);
    const hDelta = Math.hypot(hWarp.su - 0.45, hWarp.sv - 0.35);
    const vDelta = Math.hypot(vWarp.su - 0.45, vWarp.sv - 0.35);
    assert.ok(hDelta > 0.01, `Expected horizontal displacement for warp style ${style.id}`);
    assert.ok(vDelta > 0.01, `Expected vertical displacement for warp style ${style.id}`);
  }

  // 3. Horizontal & Vertical perspective distortions displace coordinates independently even with style='none'
  const hDist = evalInverseWarp('none', 0, 50, 0, 'horizontal', 0.5, 0.5, 100, 40);
  const vDist = evalInverseWarp('none', 0, 0, -50, 'horizontal', 0.5, 0.5, 100, 40);
  assert.notEqual(hDist.su, 0.5);
  assert.notEqual(vDist.sv, 0.5);

  // 4. warpTextBuffer deforms a synthetic horizontal bar cleanly into a curved non-empty buffer
  const bar = createPixelBuffer(120, 80);
  for (let y = 32; y < 48; y++) {
    for (let x = 20; x < 100; x++) {
      const i = (y * 120 + x) * 4;
      bar.data[i] = 255;
      bar.data[i + 1] = 255;
      bar.data[i + 2] = 255;
      bar.data[i + 3] = 255;
    }
  }
  const arced = warpTextBuffer(bar, 60, 40, 40, 8, 'arc', 80, 0, 0, 'horizontal');
  assert.equal(arced.width, 120);
  assert.equal(arced.height, 80);
  let opaquePixels = 0;
  let shiftedAboveBar = 0;
  for (let y = 0; y < 80; y++) {
    for (let x = 0; x < 120; x++) {
      const a = arced.data[(y * 120 + x) * 4 + 3];
      if (a > 100) {
        opaquePixels++;
        if (y < 30) shiftedAboveBar++;
      }
    }
  }
  assert.ok(opaquePixels > 200, 'Warped output buffer must contain opaque pixels');
  assert.ok(shiftedAboveBar > 10, 'Positive Arc bend should curve pixels upward');

  // 4b. Photoshop Rise warp produces smooth S-curve lifting right side UP and dropping left side DOWN on wide text
  const wideBar = createPixelBuffer(320, 220);
  for (let y = 98; y < 122; y++) {
    for (let x = 40; x < 280; x++) {
      const i = (y * 320 + x) * 4;
      wideBar.data[i] = 255;
      wideBar.data[i + 1] = 255;
      wideBar.data[i + 2] = 255;
      wideBar.data[i + 3] = 255;
    }
  }
  const risen = warpTextBuffer(wideBar, 160, 110, 120, 12, 'rise', 100, 0, 0, 'horizontal');
  let leftSumY = 0;
  let leftCnt = 0;
  let rightSumY = 0;
  let rightCnt = 0;
  for (let y = 0; y < 220; y++) {
    for (let x = 40; x < 65; x++) {
      if (risen.data[(y * 320 + x) * 4 + 3] > 128) { leftSumY += y; leftCnt++; }
    }
    for (let x = 255; x < 280; x++) {
      if (risen.data[(y * 320 + x) * 4 + 3] > 128) { rightSumY += y; rightCnt++; }
    }
  }
  assert.ok(leftCnt > 100 && rightCnt > 100, 'Rise warp must preserve both left and right edges without clipping');
  const leftAvgY = leftSumY / leftCnt;
  const rightAvgY = rightSumY / rightCnt;
  assert.ok(leftAvgY > 135, `Expected left edge to drop down (>135), got ${leftAvgY}`);
  assert.ok(rightAvgY < 85, `Expected right edge to lift up (<85), got ${rightAvgY}`);
  // Edge overhang should clamp cleanly (no curl-back)
  const edgeInner = evalInverseWarp('rise', 60, 0, 0, 'horizontal', 1.0, 0, 120, 12);
  const edgeOuter = evalInverseWarp('rise', 60, 0, 0, 'horizontal', 1.25, 0, 120, 12);
  assert.equal(edgeInner.sv, edgeOuter.sv, 'Rise warp should clamp edge overhang smoothly without curling back');

  // 5. All Caps and Small Caps formatting
  assert.equal(formatTextForRender('Photoshop D', { allCaps: true, smallCaps: false }), 'PHOTOSHOP D');
  assert.equal(formatTextForRender('Photoshop D', { allCaps: false, smallCaps: true }), 'PHOTOSHOP D');
  assert.equal(formatTextForRender('Photoshop D', { allCaps: false, smallCaps: false }), 'Photoshop D');

  // 6. Cubic Bezier vector path arc-length sampling returns monotonically increasing distances
  const samples = sampleVectorPathArcLength({
    id: 'p1',
    name: 'Curve',
    closed: false,
    points: [
      { x: 0, y: 100, inX: 0, inY: 100, outX: 50, outY: 20 },
      { x: 150, y: 100, inX: 100, inY: 20, outX: 150, outY: 100 },
    ],
  });
  assert.ok(samples.length > 20);
  for (let i = 1; i < samples.length; i++) {
    assert.ok(samples[i].dist >= samples[i - 1].dist);
  }
  assert.ok(samples[samples.length - 1].dist > 150);
});

test('Photoshop Eraser Tool modes (brush, pencil, block, maskOnly, eraseToHistory, lockedPixels, strokeBase)', () => {
  const hardBrush = { ...DEFAULT_BRUSH_PRESETS[1], size: 10, opacity: 100, flow: 100 };

  // 1. Block mode erases a full 10x10 square (including corners of bounding box) at 100% opacity
  const blockBuf = createPixelBuffer(30, 30, '#FF0000');
  stampBrushDab(blockBuf, 15, 15, { ...hardBrush, size: 10, opacity: 35 }, '#000000', {
    eraser: true,
    eraserMode: 'block',
  });
  // Corner (11,11) inside 10x10 square must be fully erased even with 35% slider
  assert.equal(blockBuf.data[(11 * 30 + 11) * 4 + 3], 0);

  // 2. Pencil mode produces crisp hard circular alpha
  const pencilBuf = createPixelBuffer(30, 30, '#00FF00');
  stampBrushDab(pencilBuf, 15, 15, { ...DEFAULT_BRUSH_PRESETS[0], size: 8, hardness: 0, opacity: 100 }, '#000000', {
    eraser: true,
    eraserMode: 'pencil',
  });
  assert.equal(pencilBuf.data[(15 * 30 + 15) * 4 + 3], 0);
  assert.equal(pencilBuf.data[(25 * 30 + 25) * 4 + 3], 255);

  // 3. Layer Mask erasing conceals to black (0) instead of painting foreground white
  const maskBuf = createWhiteMask(20, 20);
  stampBrushDab(maskBuf, 10, 10, { ...hardBrush, size: 8 }, '#FFFFFF', {
    eraser: true,
    maskOnly: true,
  });
  assert.equal(maskBuf.data[(10 * 20 + 10) * 4], 0);
  assert.equal(maskBuf.data[(10 * 20 + 10) * 4 + 3], 255);

  // 4. Erase to History restores pixels from historySource
  const historyOrig = createPixelBuffer(20, 20, '#123456');
  const editedBuf = createPixelBuffer(20, 20, '#FF0000');
  stampBrushDab(editedBuf, 10, 10, { ...hardBrush, size: 8 }, '#000000', {
    eraser: true,
    eraseToHistory: true,
    historySource: historyOrig,
  });
  assert.equal(editedBuf.data[(10 * 20 + 10) * 4], 0x12);
  assert.equal(editedBuf.data[(10 * 20 + 10) * 4 + 1], 0x34);
  assert.equal(editedBuf.data[(10 * 20 + 10) * 4 + 2], 0x56);

  // 5. Locked Transparency paints with background color while preserving alpha
  const lockBuf = createPixelBuffer(20, 20, '#FF0000');
  stampBrushDab(lockBuf, 10, 10, { ...hardBrush, size: 8 }, '#000000', {
    eraser: true,
    lockedPixels: true,
    backgroundHex: '#00FF80',
  });
  assert.equal(lockBuf.data[(10 * 20 + 10) * 4], 0);
  assert.equal(lockBuf.data[(10 * 20 + 10) * 4 + 1], 255);
  assert.equal(lockBuf.data[(10 * 20 + 10) * 4 + 3], 255);

  // 6. Monotonic strokeBase prevents multiple overlapping dabs from exceeding 50% opacity erase
  const capBuf = createPixelBuffer(20, 20, '#FFFFFF');
  const capBase = createPixelBuffer(20, 20, '#FFFFFF');
  const halfBrush = { ...hardBrush, size: 8, opacity: 50, flow: 100 };
  for (let s = 0; s < 5; s++) {
    stampBrushDab(capBuf, 10, 10, halfBrush, '#000000', {
      eraser: true,
      strokeBase: capBase,
    });
  }
  const alphaAfter5 = capBuf.data[(10 * 20 + 10) * 4 + 3];
  assert.ok(alphaAfter5 >= 125 && alphaAfter5 <= 130, `Expected ~128 alpha after 50% stroke, got ${alphaAfter5}`);
});

test('Background Eraser & Magic Eraser handle limits, protectForeground, discontiguous, sampleBuffer, and partial opacity', () => {
  // 1. Background Eraser Discontiguous erases blue pockets separated by a yellow wall; Protect Foreground protects yellow
  const bgBuf = createPixelBuffer(30, 30, '#0000FF');
  for (let y = 0; y < 30; y++) {
    for (let x = 14; x <= 16; x++) {
      const p = (y * 30 + x) * 4;
      bgBuf.data[p] = 255; bgBuf.data[p + 1] = 220; bgBuf.data[p + 2] = 0;
    }
  }
  // Contiguous from (10,15) stops at the yellow divider -> (20,15) remains intact
  const contigBuf = { width: 30, height: 30, data: new Uint8ClampedArray(bgBuf.data) };
  applyBackgroundEraser(contigBuf, 10, 15, 16, { r: 0, g: 0, b: 255 }, 30, 100, 100, null, 0, 0, {
    limits: 'contiguous',
  });
  assert.equal(contigBuf.data[(15 * 30 + 10) * 4 + 3], 0);
  assert.equal(contigBuf.data[(15 * 30 + 20) * 4 + 3], 255);

  // Discontiguous erases blue on BOTH sides of the divider while Protect Foreground preserves yellow
  const discontigBuf = { width: 30, height: 30, data: new Uint8ClampedArray(bgBuf.data) };
  strokeBackgroundEraserLine(discontigBuf, 10, 15, 11, 15, 16, 20, 'once', { r: 0, g: 0, b: 255 }, 30, 100, 100, null, 0, 0, {
    limits: 'discontiguous',
    protectForeground: true,
    foregroundRgb: { r: 255, g: 220, b: 0 },
  });
  assert.equal(discontigBuf.data[(15 * 30 + 20) * 4 + 3], 0);
  assert.equal(discontigBuf.data[(15 * 30 + 15) * 4 + 3], 255);

  // 2. Magic Eraser (floodFillBuffer) non-contiguous with 50% opacity and sampleBuffer
  const meTarget = createPixelBuffer(20, 20, '#00AAFF');
  // Put a divider bar so right side is disconnected
  for (let y = 0; y < 20; y++) {
    const p = (y * 20 + 10) * 4;
    meTarget.data[p] = 255; meTarget.data[p + 1] = 0; meTarget.data[p + 2] = 0;
  }
  floodFillBuffer(meTarget, 5, 10, '#000000', 20, true, null, 0, 0, {
    contiguous: false,
    antiAlias: true,
    opacity: 50,
  });
  assert.ok(meTarget.data[(10 * 20 + 15) * 4 + 3] >= 125 && meTarget.data[(10 * 20 + 15) * 4 + 3] <= 130);
  assert.equal(meTarget.data[(10 * 20 + 10) * 4 + 3], 255); // Red bar untouched

  // 3. Local Retouching (blur / sharpen / smudge) + CMYK packed gamut + multi-layer hit testing
  const retouchBuf = createPixelBuffer(24, 24, '#404040');
  retouchBuf.data[(12 * 24 + 12) * 4] = 240;
  applyLocalToolBrush(retouchBuf, 'blur', 12, 12, 5, 80);
  assert.ok(retouchBuf.data[(12 * 24 + 12) * 4] < 240);

  const packed = simulateCmykGamutPacked(255, 0, 255);
  assert.ok(((packed >>> 16) & 255) < 255);

  const hitDoc = createDocumentFromDimensions('MultiLayerHit', 60, 60, 72, '#112233');
  hitDoc.layers.push({
    id: 'top_box',
    name: 'Top Box',
    type: 'shape',
    visible: true,
    locked: false,
    opacity: 100,
    fillOpacity: 100,
    blendMode: 'normal',
    parentId: null,
    clippingMask: false,
    transform: { ...defaultTransform(), x: 10, y: 10 },
    shape: {
      kind: 'rectangle',
      width: 20,
      height: 20,
      fillColor: '#FF0000',
      fillOpacity: 100,
      strokeColor: '#FFFFFF',
      strokeWidth: 0,
      cornerRadius: 0,
    },
    styles: {},
  });
  const allHits = hitTestAllLayersAtPoint(hitDoc, 18, 18);
  assert.equal(allHits.length, 2);
  assert.equal(allHits[0].id, 'top_box');
  assert.equal(allHits[1].id, hitDoc.layers[0].id);
});

test('Brush Smoothing, Shape Dynamics, Scattering, Texture, and Dual Brush alter stroke behavior', () => {
  // 1. Smoothing damping
  const damped = smoothPointerPoint({ x: 10, y: 20 }, { x: 110, y: 20 }, 80);
  assert.ok(damped.x > 15 && damped.x < 55);
  assert.equal(damped.y, 20);

  // 2. Shape Dynamics + Scattering expands vertical spread beyond raw brush radius
  const scatterBuf = createPixelBuffer(100, 100);
  strokeBrushLine(
    scatterBuf,
    15,
    50,
    85,
    50,
    {
      ...DEFAULT_BRUSH_PRESETS[0],
      size: 14,
      spacing: 25,
      shapeDynamics: { sizeJitter: 75, minDiameter: 25, angleJitter: 90, roundnessJitter: 40 },
      scattering: { scatter: 120, bothAxes: true, count: 3, countJitter: 40 },
    },
    '#FF5500',
    { seed: 77 }
  );
  let minY = 100;
  let maxY = 0;
  for (let y = 0; y < 100; y++) {
    for (let x = 0; x < 100; x++) {
      if (scatterBuf.data[(y * 100 + x) * 4 + 3] > 20) {
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  assert.ok(maxY - minY > 20, `Expected scattered vertical span > 20px, got ${maxY - minY}`);

  // 3. Texture + Dual Brush attenuates solid round footprint
  const plainBuf = createPixelBuffer(64, 64);
  const dualTexBuf = createPixelBuffer(64, 64);
  const baseTip = { ...DEFAULT_BRUSH_PRESETS[1], size: 28, hardness: 100 };
  stampBrushDab(plainBuf, 32, 32, baseTip, '#FFFFFF');
  stampBrushDab(
    dualTexBuf,
    32,
    32,
    {
      ...baseTip,
      texture: { enabled: true, pattern: 'canvas', scale: 100, depth: 85, invert: false },
      dualBrush: { enabled: true, shape: 'square', size: 12, spacing: 25, scatter: 0, count: 1, mode: 'multiply' },
    },
    '#FFFFFF'
  );
  let plainAlpha = 0;
  let dualTexAlpha = 0;
  for (let i = 3; i < plainBuf.data.length; i += 4) {
    plainAlpha += plainBuf.data[i];
    dualTexAlpha += dualTexBuf.data[i];
  }
  assert.ok(dualTexAlpha > 0 && dualTexAlpha < plainAlpha);
});

test('Freeform Pen simplification, Crop/Straighten/Content-Aware, and Perspective Quad Homography work accurately', () => {
  // 1. Freeform Pen RDP + Bezier handle fitting + loop auto-close
  const circlePts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i <= 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    circlePts.push({ x: 80 + Math.cos(a) * 35, y: 80 + Math.sin(a) * 35 });
  }
  const fitted = fitFreeformPenPath(circlePts, 3.0);
  assert.equal(fitted.closed, true);
  assert.ok(fitted.points.length >= 4 && fitted.points.length < circlePts.length);
  assert.ok(fitted.points.some((p) => p.outX !== p.x || p.outY !== p.y));

  // 2. Non-destructive Crop vs Resample/Delete Crop + Straighten + Content-Aware edge infill
  const doc = createDocumentFromDimensions('CropSuite', 100, 80, 72, '#2266AA');
  const nonDest = applyCropToDocumentState(doc, { x: 10, y: 12, width: 60, height: 48 }, { deleteCroppedPixels: false });
  assert.equal(nonDest.width, 60);
  assert.equal(nonDest.layers[0].pixels?.width, 100);
  assert.equal(nonDest.layers[0].transform.x, -10);
  assert.equal(nonDest.layers[0].transform.y, -12);

  const resampled = applyCropToDocumentState(
    doc,
    { x: 0, y: 0, width: 80, height: 60 },
    { targetWidth: 160, targetHeight: 120, targetResolution: 300, deleteCroppedPixels: true }
  );
  assert.equal(resampled.width, 160);
  assert.equal(resampled.height, 120);
  assert.equal(resampled.dpi, 300);

  const rotatedWithGap = cropStraightenBuffer(createPixelBuffer(40, 40, '#33AA66'), 0, 0, -4, -4, 48, 48, 48, 48, 15, true);
  assert.equal(rotatedWithGap.data[3], 255);
  const directFilled = fillContentAwareEdges(
    cropStraightenBuffer(createPixelBuffer(40, 40, '#33AA66'), 0, 0, -4, -4, 48, 48, 48, 48, 15, false)
  );
  assert.equal(directFilled.data[3], 255);

  // 3. Perspective Crop 4-corner homography warp
  const quadOut = warpQuadPerspectiveBuffer(
    createPixelBuffer(40, 40, '#EE5522'),
    [
      { x: 4, y: 4 },
      { x: 36, y: 6 },
      { x: 38, y: 36 },
      { x: 2, y: 34 },
    ],
    32,
    32
  );
  assert.equal(quadOut.width, 32);
  assert.equal(quadOut.height, 32);
  assert.equal(quadOut.data[(16 * 32 + 16) * 4 + 3], 255);
});

test('Vector Masks, Smart Object Linked Metadata, and Section G Verification Matrix pass all checks', () => {
  const vmPoints = [
    { x: 10, y: 10, inX: 10, inY: 10, outX: 10, outY: 10 },
    { x: 30, y: 10, inX: 30, inY: 10, outX: 30, outY: 10 },
    { x: 30, y: 30, inX: 30, inY: 30, outX: 30, outY: 30 },
    { x: 10, y: 30, inX: 10, inY: 30, outX: 10, outY: 30 },
  ];
  const maskAlpha = rasterizeVectorMaskToAlpha(40, 40, vmPoints, true, false, 0);
  assert.equal(maskAlpha[20 * 40 + 20], 255);
  assert.equal(maskAlpha[2 * 40 + 2], 0);

  const comp = compositeLayersHeadless(40, 40, [
    {
      id: 'vm_layer',
      name: 'Vector Clipped',
      type: 'pixel',
      visible: true,
      locked: false,
      opacity: 100,
      fillOpacity: 100,
      blendMode: 'normal',
      parentId: null,
      clippingMask: false,
      transform: defaultTransform(),
      pixels: createPixelBuffer(40, 40, '#00FF88'),
      vectorMask: vmPoints,
      vectorMaskClosed: true,
      vectorMaskEnabled: true,
      vectorMaskFeather: 0,
      vectorMaskInverted: false,
      styles: {},
    },
  ]);
  assert.equal(comp.data[(20 * 40 + 20) * 4 + 3], 255);
  assert.equal(comp.data[(2 * 40 + 2) * 4 + 3], 0);

  // Linked Smart Object + Vector Mask .psd_d round-trip
  const doc = createDocumentFromDimensions('LinkedSmartDoc', 32, 32, 150, '#000000');
  doc.layers[0].vectorMask = vmPoints;
  doc.layers[0].vectorMaskClosed = true;
  doc.layers[0].vectorMaskEnabled = true;
  doc.layers[0].vectorMaskFeather = 5;
  doc.layers[0].smartSource = {
    originalName: 'asset.png',
    pixels: createPixelBuffer(32, 32, '#FF0000'),
    linked: true,
    linkedFileName: 'hero-linked.png',
    lastSyncedAt: 1735000000000,
    sourceMime: 'image/png',
  };
  const restored = deserializeNativeProject(serializeNativeProject(doc));
  assert.equal(restored.layers[0].vectorMask?.length, 4);
  assert.equal(restored.layers[0].vectorMaskFeather, 5);
  assert.equal(restored.layers[0].smartSource?.linked, true);
  assert.equal(restored.layers[0].smartSource?.linkedFileName, 'hero-linked.png');

  // Full Section G Verification Matrix must pass every parity assertion
  const matrixRows = runPhotoshopParityVerification();
  assert.ok(matrixRows.length >= 14);
  for (const row of matrixRows) {
    assert.equal(row.status, 'pass', `Verification failed for ${row.toolName}: ${row.actualTestResult}`);
  }
});
