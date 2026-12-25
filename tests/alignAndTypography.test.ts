import test from 'node:test';
import assert from 'node:assert/strict';
import { alignLayersInDocument } from '../src/engine/align';
import { createPixelBuffer, defaultTransform, getLayerBounds, markPixelBufferDirty } from '../src/engine/compositor';
import { buildFontString, formatTextForRender } from '../src/engine/textWarp';
import { DocumentState, Layer, TextData } from '../src/engine/types';

function makeBaseDoc(layers: Layer[], width = 1200, height = 800): DocumentState {
  return {
    id: 'doc_test',
    name: 'Test',
    width,
    height,
    dpi: 72,
    colorMode: 'RGB',
    colorProfile: 'sRGB',
    softProofing: false,
    layers,
    activeLayerId: layers[0]?.id ?? null,
    selection: null,
    lastSelection: null,
    savedSelections: [],
    paths: [],
    activePathId: null,
    guides: [],
    slices: [],
    history: [],
    historyIndex: 0,
    dirty: false,
    zoom: 1,
    panX: 0,
    panY: 0,
    rotation: 0,
    createdAt: 0,
    updatedAt: 0,
  };
}

function makePaintedPixelLayer(id: string, px: number, py: number, pw: number, ph: number): Layer {
  const buf = createPixelBuffer(1200, 800);
  for (let y = py; y < py + ph; y++) {
    for (let x = px; x < px + pw; x++) {
      const i = (y * 1200 + x) * 4;
      buf.data[i] = 255;
      buf.data[i + 1] = 100;
      buf.data[i + 2] = 50;
      buf.data[i + 3] = 255;
    }
  }
  markPixelBufferDirty(buf);
  return {
    id,
    name: id,
    type: 'pixel',
    visible: true,
    locked: false,
    opacity: 100,
    fillOpacity: 100,
    blendMode: 'normal',
    parentId: null,
    clippingMask: false,
    transform: defaultTransform(),
    pixels: buf,
    styles: {},
  };
}

function makeShapeLayer(id: string, x: number, y: number, w: number, h: number, rotation = 0): Layer {
  return {
    id,
    name: id,
    type: 'shape',
    visible: true,
    locked: false,
    opacity: 100,
    fillOpacity: 100,
    blendMode: 'normal',
    parentId: null,
    clippingMask: false,
    transform: { ...defaultTransform(), x, y, rotation },
    shape: {
      kind: 'rectangle',
      width: w,
      height: h,
      fillColor: '#3b82f6',
      fillOpacity: 100,
      strokeColor: '#ffffff',
      strokeWidth: 0,
      cornerRadius: 0,
    },
    styles: {},
  };
}

test('alignLayersInDocument centers, left-aligns, and right-aligns sparse pixel layers accurately', () => {
  const sparse = makePaintedPixelLayer('sparse', 120, 90, 100, 60);
  const doc = makeBaseDoc([sparse]);

  const centeredH = alignLayersInDocument(doc, 'center-h', ['sparse'], 'canvas');
  assert.equal(centeredH.changed, true);
  const bCenterH = getLayerBounds(centeredH.doc.layers[0], 1200, 800);
  assert.equal(Math.round(bCenterH.x + bCenterH.width / 2), 600);

  const rightAligned = alignLayersInDocument(doc, 'right', ['sparse'], 'canvas');
  const bRight = getLayerBounds(rightAligned.doc.layers[0], 1200, 800);
  assert.equal(Math.round(bRight.x + bRight.width), 1200);

  const bottomAligned = alignLayersInDocument(doc, 'bottom', ['sparse'], 'canvas');
  const bBottom = getLayerBounds(bottomAligned.doc.layers[0], 1200, 800);
  assert.equal(Math.round(bBottom.y + bBottom.height), 800);

  const leftAligned = alignLayersInDocument(rightAligned.doc, 'left', ['sparse'], 'canvas');
  const bLeft = getLayerBounds(leftAligned.doc.layers[0], 1200, 800);
  assert.equal(Math.round(bLeft.x), 0);
});

test('alignLayersInDocument aligns center-aligned text layer and selection marquee cleanly', () => {
  const textLayer: Layer = {
    id: 'txt',
    name: 'Title',
    type: 'text',
    visible: true,
    locked: false,
    opacity: 100,
    fillOpacity: 100,
    blendMode: 'normal',
    parentId: null,
    clippingMask: false,
    transform: { ...defaultTransform(), x: 240, y: 150 },
    text: {
      text: 'STUDIO',
      fontFamily: 'Arial',
      fontSize: 48,
      fontWeight: 700,
      italic: false,
      underline: false,
      letterSpacing: 0,
      lineHeight: 1.2,
      align: 'center',
      orientation: 'horizontal',
      color: '#ffffff',
    },
    styles: {},
  };

  const doc = makeBaseDoc([textLayer]);
  const centered = alignLayersInDocument(doc, 'center-h', ['txt'], 'canvas');
  const bCenter = getLayerBounds(centered.doc.layers[0], 1200, 800);
  assert.ok(Math.abs(bCenter.x + bCenter.width / 2 - 600) <= 0.5);

  const selDoc: DocumentState = {
    ...doc,
    selection: {
      width: 1200,
      height: 800,
      data: new Uint8ClampedArray(1200 * 800),
      bounds: { x: 400, y: 200, width: 300, height: 200 },
    },
  };
  const selRight = alignLayersInDocument(selDoc, 'right', ['txt'], 'selection');
  const bSelRight = getLayerBounds(selRight.doc.layers[0], 1200, 800);
  assert.ok(Math.abs(bSelRight.x + bSelRight.width - 700) <= 0.5);
});

test('alignLayersInDocument distributes 3+ layers evenly between outermost centers', () => {
  const s1 = makeShapeLayer('s1', 100, 100, 60, 60); // center X = 130
  const s2 = makeShapeLayer('s2', 190, 100, 80, 60); // center X = 230
  const s3 = makeShapeLayer('s3', 870, 100, 60, 60); // center X = 900
  const doc = makeBaseDoc([s1, s2, s3]);

  const dist = alignLayersInDocument(doc, 'distribute-h', ['s1', 's2', 's3'], 'auto');
  assert.equal(dist.changed, true);
  const b1 = getLayerBounds(dist.doc.layers[0], 1200, 800);
  const b2 = getLayerBounds(dist.doc.layers[1], 1200, 800);
  const b3 = getLayerBounds(dist.doc.layers[2], 1200, 800);
  assert.equal(Math.round(b1.x + b1.width / 2), 130);
  assert.equal(Math.round(b3.x + b3.width / 2), 900);
  assert.equal(Math.round(b2.x + b2.width / 2), 515);
});

test('formatTextForRender and buildFontString apply Photoshop Character options correctly', () => {
  const formatted = formatTextForRender('1st half 1/2 final', {
    allCaps: false,
    smallCaps: false,
    otOrdinals: true,
    otFractions: true,
    otLigatures: true,
  });
  assert.equal(formatted, '1ˢᵗ half ½ ﬁnal');

  const upper = formatTextForRender('hello', { allCaps: true, smallCaps: false });
  assert.equal(upper, 'HELLO');

  const supFont = buildFontString({
    italic: true,
    fontWeight: 700,
    fontSize: 48,
    fontFamily: 'Arial Black',
    smallCaps: false,
    superscript: true,
    subscript: false,
  } as TextData);
  assert.ok(supFont.startsWith('italic 700 28px "Arial Black"'));
});
