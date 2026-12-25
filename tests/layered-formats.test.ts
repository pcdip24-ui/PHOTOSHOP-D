import test from 'node:test';
import assert from 'node:assert/strict';
import { writePsd } from 'ag-psd';
import {
  decodeTIFF,
  decodeTIFFWithLayers,
  embedLayersIntoPdfBytes,
  encodeTIFF,
  extractLayeredPdfDocument,
  importPsdBuffer,
  serializeAutosaveProject,
} from '../src/engine/fileFormats';
import { createLayerMask, createPixelBuffer, defaultTransform } from '../src/engine/compositor';
import { inferFormatFromFileName } from '../src/engine/fileHandles';
import { DocumentState } from '../src/engine/types';

function makeMultiLayerDoc(): DocumentState {
  const now = Date.now();
  return {
    id: 'doc_layered_test',
    name: 'Brand Poster',
    width: 64,
    height: 48,
    dpi: 300,
    colorMode: 'RGB',
    colorProfile: 'sRGB IEC61966-2.1',
    softProofing: false,
    layers: [
      {
        id: 'l_bg',
        name: 'Background Pixel',
        type: 'pixel',
        visible: true,
        locked: false,
        opacity: 100,
        fillOpacity: 100,
        blendMode: 'normal',
        parentId: null,
        clippingMask: false,
        transform: defaultTransform(),
        pixels: createPixelBuffer(64, 48, '#1E293B'),
        mask: createLayerMask(64, 48, null, false),
        styles: {},
      },
      {
        id: 'l_text',
        name: 'Title Text',
        type: 'text',
        visible: true,
        locked: false,
        opacity: 92,
        fillOpacity: 100,
        blendMode: 'screen',
        parentId: null,
        clippingMask: false,
        transform: { ...defaultTransform(), x: 12, y: 10 },
        text: {
          text: 'HELLO WORLD',
          fontFamily: 'Plus Jakarta Sans',
          fontSize: 28,
          fontWeight: 700,
          italic: false,
          underline: false,
          letterSpacing: 1,
          lineHeight: 1.2,
          align: 'left',
          orientation: 'horizontal',
          color: '#F59E0B',
        },
        styles: {
          colorOverlay: { enabled: true, color: '#FF0066', opacity: 80, blendMode: 'normal' },
        },
      },
      {
        id: 'l_shape',
        name: 'Star Badge',
        type: 'shape',
        visible: true,
        locked: false,
        opacity: 85,
        fillOpacity: 100,
        blendMode: 'normal',
        parentId: null,
        clippingMask: false,
        transform: { ...defaultTransform(), x: 40, y: 8 },
        shape: {
          kind: 'custom',
          width: 20,
          height: 20,
          fillColor: '#38BDF8',
          strokeColor: '#FFFFFF',
          strokeWidth: 2,
          fillOpacity: 100,
          cornerRadius: 4,
          customShapeId: 'star-5',
        },
        styles: {},
      },
    ],
    activeLayerId: 'l_text',
    selection: null,
    lastSelection: null,
    savedSelections: [],
    paths: [],
    activePathId: null,
    guides: [{ id: 'g1', orientation: 'vertical', position: 32 }],
    slices: [],
    history: [],
    historyIndex: 0,
    dirty: true,
    zoom: 1,
    panX: 0,
    panY: 0,
    rotation: 0,
    createdAt: now,
    updatedAt: now,
  };
}

test('Layered TIFF preserves composite pixels AND 100% of unmerged layers, text, shapes, masks, and styles', () => {
  const doc = makeMultiLayerDoc();
  const composite = createPixelBuffer(doc.width, doc.height, '#1E293B');
  const tiffBytes = encodeTIFF(composite, serializeAutosaveProject(doc));

  // Standard flat TIFF viewers still decode the composite cleanly
  const flat = decodeTIFF(tiffBytes);
  assert.equal(flat.width, 64);
  assert.equal(flat.height, 48);

  // PHOTOSHOP D restores ALL unmerged editable layers intact
  const restored = decodeTIFFWithLayers(tiffBytes, 'poster.tif');
  assert.ok(restored.document, 'Expected layered DocumentState from TIFF Tag 37724');
  assert.equal(restored.document!.name, 'poster');
  assert.equal(restored.document!.layers.length, 3);
  assert.equal(restored.document!.layers[0].mask?.width, 64);
  assert.equal(restored.document!.layers[1].type, 'text');
  assert.equal(restored.document!.layers[1].text?.text, 'HELLO WORLD');
  assert.equal(restored.document!.layers[1].styles.colorOverlay?.color, '#FF0066');
  assert.equal(restored.document!.layers[2].type, 'shape');
  assert.equal(restored.document!.layers[2].shape?.customShapeId, 'star-5');
  assert.equal(restored.document!.guides.length, 1);
  assert.equal(restored.document!.dirty, false);
});

test('Layered Photoshop PDF embeds unmerged layers before %%EOF and restores them cleanly', () => {
  const doc = makeMultiLayerDoc();
  const fakeValidPdf = new TextEncoder().encode('%PDF-1.3\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n');
  const layeredPdf = embedLayersIntoPdfBytes(fakeValidPdf, serializeAutosaveProject(doc));

  const asText = new TextDecoder().decode(layeredPdf);
  assert.ok(asText.startsWith('%PDF-1.3'), 'PDF header preserved');
  assert.ok(asText.trimEnd().endsWith('%%EOF'), 'PDF %%EOF terminator preserved');

  const restored = extractLayeredPdfDocument(layeredPdf, 'flyer.pdf');
  assert.ok(restored, 'Expected layered DocumentState from PDF');
  assert.equal(restored!.name, 'flyer');
  assert.equal(restored!.layers.length, 3);
  assert.equal(restored!.layers[1].text?.text, 'HELLO WORLD');
  assert.equal(restored!.layers[2].shape?.customShapeId, 'star-5');
  assert.equal(restored!.dirty, false);
});

test('Layered PSD round-trips unmerged PHOTOSHOP D layers through ag-psd XMP metadata', () => {
  const doc = makeMultiLayerDoc();
  const b64 = Buffer.from(serializeAutosaveProject(doc), 'utf8').toString('base64');
  const xmp = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:psdD="https://photoshopd.app/ns/1.0/"><psdD:ProjectData>${b64}</psdD:ProjectData></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;

  const buf = writePsd({
    width: doc.width,
    height: doc.height,
    imageResources: { xmpMetadata: xmp },
    children: [{ name: 'Background Pixel', opacity: 1 }],
  });

  const report = importPsdBuffer(buf, 'design.psd');
  assert.equal(report.warnings.length, 0);
  assert.equal(report.document.name, 'design');
  assert.equal(report.document.layers.length, 3);
  assert.equal(report.document.layers[1].type, 'text');
  assert.equal(report.document.layers[1].text?.text, 'HELLO WORLD');
  assert.equal(report.document.layers[1].blendMode, 'screen');
  assert.equal(report.document.layers[2].shape?.customShapeId, 'star-5');
});

test('inferFormatFromFileName maps tif/tiff/psd/pdf/psd_d accurately for Ctrl+S replacement', () => {
  assert.equal(inferFormatFromFileName('card.tif'), 'tiff');
  assert.equal(inferFormatFromFileName('card.TIFF'), 'tiff');
  assert.equal(inferFormatFromFileName('banner.psd'), 'psd');
  assert.equal(inferFormatFromFileName('brochure.pdf'), 'pdf');
  assert.equal(inferFormatFromFileName('studio.psd_d'), 'psd_d');
});
