import test from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultTransform,
  getLayerBounds,
  getLayerTransformGeometry,
  getPixelBufferContentBounds,
  markPixelBufferDirty,
  solveLayerPositionForVisualCenter,
  transformLocalOffset,
} from '../src/engine/compositor';
import { strokeBrushLine } from '../src/engine/brushEngine';
import { applyCloneStamp, strokeCloneStampLine } from '../src/engine/retouching';
import { BrushSettings, Layer, PixelBuffer } from '../src/engine/types';

function makeShapeLayer(x: number, y: number, w: number, h: number, overrides: Partial<Layer['transform']> = {}): Layer {
  return {
    id: 'shape_1',
    name: 'Round Shape 1',
    type: 'shape',
    visible: true,
    locked: false,
    opacity: 100,
    fillOpacity: 100,
    blendMode: 'normal',
    parentId: null,
    clippingMask: false,
    transform: { ...defaultTransform(), x, y, ...overrides },
    shape: {
      kind: 'ellipse',
      width: w,
      height: h,
      fillColor: '#3b82f6',
      fillOpacity: 100,
      strokeColor: '#ffffff',
      strokeWidth: 0,
      cornerRadius: 0,
      sides: 5,
    },
    styles: {},
  };
}

function makeSparsePixelLayer(docW: number, docH: number, rectX: number, rectY: number, rectW: number, rectH: number): Layer {
  const data = new Uint8ClampedArray(docW * docH * 4);
  for (let y = rectY; y < rectY + rectH; y++) {
    for (let x = rectX; x < rectX + rectW; x++) {
      const k = (y * docW + x) * 4;
      data[k] = 255;
      data[k + 1] = 80;
      data[k + 2] = 40;
      data[k + 3] = 255;
    }
  }
  return {
    id: 'pix_1',
    name: 'Brush Paint 1',
    type: 'pixel',
    visible: true,
    locked: false,
    opacity: 100,
    fillOpacity: 100,
    blendMode: 'normal',
    parentId: null,
    clippingMask: false,
    transform: defaultTransform(),
    pixels: { width: docW, height: docH, data },
    styles: {},
  };
}

test('getLayerBounds keeps scaled shape centered on its visual pivot center', () => {
  const shapeAt1x = makeShapeLayer(200, 150, 100, 80);
  const b1 = getLayerBounds(shapeAt1x, 1200, 800);
  assert.deepEqual(b1, { x: 200, y: 150, width: 100, height: 80 });

  // Scaling around center (250, 190) by 0.5 puts box at [225..275, 170..210]
  const shapeHalf = makeShapeLayer(200, 150, 100, 80, { scaleX: 0.5, scaleY: 0.5 });
  const bHalf = getLayerBounds(shapeHalf, 1200, 800);
  assert.equal(bHalf.x, 225);
  assert.equal(bHalf.y, 170);
  assert.equal(bHalf.width, 50);
  assert.equal(bHalf.height, 40);
  assert.equal(bHalf.x + bHalf.width / 2, 250);
  assert.equal(bHalf.y + bHalf.height / 2, 190);
});

test('getPixelBufferContentBounds finds tight bounds and invalidates on markPixelBufferDirty', () => {
  const buf: PixelBuffer = { width: 400, height: 300, data: new Uint8ClampedArray(400 * 300 * 4) };
  assert.equal(getPixelBufferContentBounds(buf), null);

  for (let y = 50; y < 90; y++) {
    for (let x = 120; x < 200; x++) {
      buf.data[(y * 400 + x) * 4 + 3] = 255;
    }
  }
  // Version bump via markPixelBufferDirty updates cached bounds
  markPixelBufferDirty(buf);
  assert.deepEqual(getPixelBufferContentBounds(buf), { x: 120, y: 50, width: 80, height: 40 });
});

test('solveLayerPositionForVisualCenter keeps off-center pixel object centered during scale and rotation', () => {
  const layer = makeSparsePixelLayer(1200, 800, 300, 200, 120, 100);
  const g0 = getLayerTransformGeometry(layer, 1200, 800);
  assert.deepEqual(g0.bounds, { x: 300, y: 200, width: 120, height: 100 });
  assert.equal(g0.visualCenterX, 360);
  assert.equal(g0.visualCenterY, 250);

  // Rotate 90 degrees around object center (360, 250)
  const rotT = solveLayerPositionForVisualCenter(
    layer,
    { ...layer.transform, rotation: 90 },
    360,
    250,
    1200,
    800
  );
  const rotatedLayer: Layer = { ...layer, transform: rotT };
  const gRot = getLayerTransformGeometry(rotatedLayer, 1200, 800);
  assert.ok(Math.abs(gRot.visualCenterX - 360) < 0.05);
  assert.ok(Math.abs(gRot.visualCenterY - 250) < 0.05);

  // Verify the world coordinates of object local center match visualCenter after matrix transform
  const off = transformLocalOffset(g0.localCenterX - g0.pivotX, g0.localCenterY - g0.pivotY, rotT);
  const renderedWorldX = rotT.x + g0.pivotX + off.x;
  const renderedWorldY = rotT.y + g0.pivotY + off.y;
  assert.ok(Math.abs(renderedWorldX - 360) < 0.05);
  assert.ok(Math.abs(renderedWorldY - 250) < 0.05);

  // Scale to 2x anchored toward new target visual center (420, 300)
  const scaledT = solveLayerPositionForVisualCenter(
    layer,
    { ...layer.transform, scaleX: 2, scaleY: 2 },
    420,
    300,
    1200,
    800
  );
  const gScaled = getLayerTransformGeometry({ ...layer, transform: scaledT }, 1200, 800);
  assert.ok(Math.abs(gScaled.visualCenterX - 420) < 0.05);
  assert.ok(Math.abs(gScaled.visualCenterY - 300) < 0.05);
  assert.equal(gScaled.bounds.width, 240);
  assert.equal(gScaled.bounds.height, 200);
});

test('large brush and large clone stamp complete quickly and modify pixels accurately', () => {
  const buf: PixelBuffer = { width: 1200, height: 800, data: new Uint8ClampedArray(1200 * 800 * 4) };
  const src: PixelBuffer = { width: 1200, height: 800, data: new Uint8ClampedArray(1200 * 800 * 4) };
  for (let i = 0; i < src.data.length; i += 4) {
    src.data[i] = 40;
    src.data[i + 1] = 160;
    src.data[i + 2] = 240;
    src.data[i + 3] = 255;
  }

  const brush: BrushSettings = {
    id: 'test-large',
    name: 'Test Large',
    size: 800,
    hardness: 75,
    opacity: 100,
    flow: 100,
    spacing: 25,
    smoothing: 0,
    pressureSize: false,
    pressureOpacity: false,
    tiltAngle: false,
    shape: 'round',
    angle: 0,
    roundness: 100,
    wetness: 0,
    blendMode: 'normal',
  };

  const t0 = performance.now();
  strokeBrushLine(buf, 200, 400, 600, 400, brush, '#ef4444');
  const tBrushMs = performance.now() - t0;
  assert.ok(buf.data[(400 * 1200 + 400) * 4 + 3] > 200);
  assert.ok(tBrushMs < 1500, `Expected large 800px brush stroke < 1500ms, got ${tBrushMs.toFixed(1)}ms`);

  const t1 = performance.now();
  applyCloneStamp(buf, src, 600, 400, 600, 400, 300, 100, 80);
  strokeCloneStampLine(buf, src, 600, 400, 900, 400, 0, 0, 300, 100, 80, 25);
  const tCloneMs = performance.now() - t1;
  assert.equal(buf.data[(400 * 1200 + 900) * 4 + 2], 240);
  assert.ok(tCloneMs < 1500, `Expected large 600px clone stamp < 1500ms, got ${tCloneMs.toFixed(1)}ms`);
});
