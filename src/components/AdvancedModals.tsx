import React, { useEffect, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { X, FolderOpen, Download, ArrowLeftRight, Save, HardDrive, Cloud, Upload } from 'lucide-react';
import { auth, signInAdminWithGoogle, signOutFirebaseAuth } from '../utils/firebase';
import { getLocalLicenseState, saveLocalLicenseState, mergeLicenseRecords } from '../utils/licenseManager';
import { fetchAllCloudLicenses, syncLocalLicensesToCloud } from '../utils/licenseCloudSync';
import { AppPreferences, ColorMode, DocumentState, Layer, PixelBuffer, RecordedAction } from '../engine/types';
import { ExportFormat, getExportCompatibilityWarnings } from '../engine/fileFormats';
import { DESIGN_TEMPLATES, DesignTemplate } from '../engine/templates';
import { DEFAULT_PREFERENCES } from '../engine/storage';
import { applyFilterToBuffer, FilterParams } from '../engine/filters';
import { applyAdjustmentToBuffer } from '../engine/adjustments';
import {
  DIMENSION_UNITS,
  DimensionUnit,
  convertUnitValue,
  formatPhysicalDimensions,
  toPixels,
} from '../engine/units';
import {
  assessFormatExportFeasibility,
  LARGE_FORMAT_PRESETS,
  validateLargeFormatDocument,
  pyramidTileCache,
} from '../engine/largeFormatEngine';
import { DragGripIndicator, useDraggableDialog } from './FloatingWindow';
import {
  detectHardwareCapabilities,
  estimateGpuMemoryBytes,
  formatBytesCompact,
  getProfileBudget,
  perfMetrics,
  probeWebGpuCapabilitiesAsync,
  resolveEffectiveProfile,
} from '../engine/performanceEngine';
import { CloudInfrastructurePanel } from './CloudInfrastructurePanel';
import {
  clearAllScratchDisk,
  diskTilePager,
  getRealStorageQuotaStatus,
  StorageQuotaStatus,
} from '../engine/largeFileSystem';
import { clearCompositorCaches } from '../engine/compositor';

const COLOR_MODE_PROFILES: Record<ColorMode, string[]> = {
  RGB: ['sRGB IEC61966-2.1', 'Display P3', 'Adobe RGB (1998)'],
  CMYK: ['U.S. Web Coated (SWOP) v2', 'Coated FOGRA39', 'Japan Color 2001 Coated'],
  Grayscale: ['Gray Gamma 2.2', 'Dot Gain 20%'],
  Lab: ['CIELAB D50'],
};

interface NewProjectModalProps {
  initialTab?: 'custom' | 'templates';
  onCreateBlank: (
    name: string,
    width: number,
    height: number,
    dpi: number,
    bg: string | 'transparent',
    colorMode: ColorMode,
    colorProfile: string
  ) => void;
  onCreateTemplate: (tpl: DesignTemplate) => void;
  onClose: () => void;
}

export const NewProjectModal: React.FC<NewProjectModalProps> = ({
  initialTab = 'custom',
  onCreateBlank,
  onCreateTemplate,
  onClose,
}) => {
  const [tab, setTab] = useState<'custom' | 'templates'>(initialTab);
  const [name, setName] = useState('Untitled Project');
  const [unit, setUnit] = useState<DimensionUnit>('px');
  const [widthInput, setWidthInput] = useState('1920');
  const [heightInput, setHeightInput] = useState('1080');
  const [dpiInput, setDpiInput] = useState('72');
  const [colorMode, setColorMode] = useState<ColorMode>('RGB');
  const [colorProfile, setColorProfile] = useState<string>('sRGB IEC61966-2.1');
  const [bg, setBg] = useState<'#1e2024' | '#FFFFFF' | '#000000' | 'transparent'>('#1e2024');
  const [category, setCategory] = useState<string>('All');
  const { windowRef, dragging, resetPosition, headerProps } = useDraggableDialog();

  const categories = ['All', ...Array.from(new Set(DESIGN_TEMPLATES.map((t) => t.category)))];
  const filtered = category === 'All' ? DESIGN_TEMPLATES : DESIGN_TEMPLATES.filter((t) => t.category === category);

  const parsedWidth = Number(widthInput);
  const parsedHeight = Number(heightInput);
  const parsedDpi = Number(dpiInput);
  const validWidth = widthInput.trim() !== '' && Number.isFinite(parsedWidth) && parsedWidth > 0 ? parsedWidth : unit === 'px' ? 1920 : 1;
  const validHeight = heightInput.trim() !== '' && Number.isFinite(parsedHeight) && parsedHeight > 0 ? parsedHeight : unit === 'px' ? 1080 : 1;
  const validDpi = dpiInput.trim() !== '' && Number.isFinite(parsedDpi) && parsedDpi > 0 ? Math.max(18, Math.min(600, Math.round(parsedDpi))) : 72;

  const rawPxW = Math.round(toPixels(validWidth, unit, validDpi));
  const rawPxH = Math.round(toPixels(validHeight, unit, validDpi));
  const lfValidation = validateLargeFormatDocument(validWidth, validHeight, unit, validDpi, colorMode);
  const finalPxW = lfValidation.finalPixelWidth;
  const finalPxH = lfValidation.finalPixelHeight;
  const hasAllDims = widthInput.trim() !== '' && heightInput.trim() !== '' && dpiInput.trim() !== '' && parsedWidth > 0 && parsedHeight > 0;

  const handleUnitChange = (nextUnit: DimensionUnit) => {
    const nextW = convertUnitValue(validWidth, unit, nextUnit, validDpi);
    const nextH = convertUnitValue(validHeight, unit, nextUnit, validDpi);
    setWidthInput(String(nextW));
    setHeightInput(String(nextH));
    setUnit(nextUnit);
  };

  const handleColorModeChange = (nextMode: ColorMode) => {
    setColorMode(nextMode);
    setColorProfile(COLOR_MODE_PROFILES[nextMode][0]);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4">
      <div
        ref={windowRef}
        className="bg-[#1c1e24] border border-[#323640] rounded-lg shadow-2xl w-full max-w-3xl overflow-hidden text-[#e5e7eb]"
      >
        <div
          {...headerProps}
          className={`px-4 py-2.5 bg-[#22252c] border-b border-[#2f333d] flex items-center justify-between select-none ${
            dragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          <div className="flex items-center gap-4">
            <h3 className="text-[14px] font-semibold">New Document & Graphic Design Studio</h3>
            <div className="flex gap-1 bg-[#16181c] p-0.5 rounded border border-[#2c303a] text-[11px]">
              <button type="button" onClick={() => setTab('custom')} className={`px-2.5 py-1 rounded ${tab === 'custom' ? 'bg-[#2563eb] text-white' : 'text-[#9ca3af]'}`}>
                Custom Canvas
              </button>
              <button type="button" onClick={() => setTab('templates')} className={`px-2.5 py-1 rounded ${tab === 'templates' ? 'bg-[#2563eb] text-white' : 'text-[#9ca3af]'}`}>
                Design Templates
              </button>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <DragGripIndicator onReset={resetPosition} />
            <button type="button" onClick={onClose} className="text-[#9ca3af] hover:text-white"><X className="w-4 h-4" /></button>
          </div>
        </div>

        {tab === 'custom' ? (
          <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-5 text-[12px]">
            <div className="space-y-2.5 max-h-[430px] overflow-y-auto pr-1">
              <div className="text-[11px] font-semibold text-[#9ca3af]">Paper & Screen Presets</div>
              <div className="grid grid-cols-2 gap-1.5">
                {[
                  { label: 'HD 1080p', w: 1920, h: 1080, u: 'px' as DimensionUnit, d: 72, mode: 'RGB' as ColorMode },
                  { label: '4K UHD', w: 3840, h: 2160, u: 'px' as DimensionUnit, d: 72, mode: 'RGB' as ColorMode },
                  { label: 'A4 Paper', w: 210, h: 297, u: 'mm' as DimensionUnit, d: 300, mode: 'CMYK' as ColorMode },
                  { label: 'A3 Paper', w: 29.7, h: 42, u: 'cm' as DimensionUnit, d: 300, mode: 'CMYK' as ColorMode },
                  { label: 'US Letter', w: 8.5, h: 11, u: 'in' as DimensionUnit, d: 300, mode: 'CMYK' as ColorMode },
                  { label: 'Photo 4×6 in', w: 4, h: 6, u: 'in' as DimensionUnit, d: 300, mode: 'RGB' as ColorMode },
                ].map((pr) => (
                  <button
                    key={pr.label}
                    type="button"
                    onClick={() => {
                      setUnit(pr.u);
                      setWidthInput(String(pr.w));
                      setHeightInput(String(pr.h));
                      setDpiInput(String(pr.d));
                      handleColorModeChange(pr.mode);
                    }}
                    className="p-2 rounded bg-[#16181c] border border-[#2c303a] hover:border-[#3b82f6] text-left transition-colors"
                  >
                    <div className="font-medium text-white text-[11.5px]">{pr.label}</div>
                    <div className="font-mono text-[9.5px] text-[#9ca3af] tabular-nums">
                      {pr.w} × {pr.h} {pr.u} · {pr.d} dpi · {pr.mode}
                    </div>
                  </button>
                ))}
              </div>
              <div className="text-[11px] font-semibold text-[#60a5fa] pt-1">
                Large-Format Print, Banners &amp; Hoardings (up to 100 ft)
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {LARGE_FORMAT_PRESETS.map((pr) => (
                  <button
                    key={pr.id}
                    type="button"
                    onClick={() => {
                      setUnit(pr.unit);
                      setWidthInput(String(pr.width));
                      setHeightInput(String(pr.height));
                      setDpiInput(String(pr.dpi));
                      handleColorModeChange(pr.colorMode);
                      setName(pr.label);
                    }}
                    className="p-2 rounded bg-[#16181c] border border-[#2c303a] hover:border-[#60a5fa] text-left transition-colors"
                  >
                    <div className="font-medium text-white text-[11px]">{pr.label}</div>
                    <div className="font-mono text-[9.5px] text-[#9ca3af] tabular-nums">
                      {pr.width} × {pr.height} {pr.unit} · {pr.dpi} dpi · {pr.colorMode}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-3">
              <label className="block space-y-1">
                <span>Project Name</span>
                <input type="text" value={name} onChange={(e) => setName(e.target.value)} className="w-full bg-[#14161a] border border-[#323640] rounded px-2.5 py-1.5" />
              </label>

              <div className="grid grid-cols-12 gap-2 items-end">
                <label className="col-span-4 block space-y-1">
                  <span>Width ({unit})</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={widthInput}
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (raw === '' || /^\d*\.?\d*$/.test(raw)) {
                        setWidthInput(raw);
                      }
                    }}
                    onBlur={() => {
                      const n = Number(widthInput);
                      if (widthInput.trim() === '' || !Number.isFinite(n) || n <= 0) {
                        setWidthInput(unit === 'px' ? '1920' : '1');
                      }
                    }}
                    placeholder={unit === 'px' ? '1920' : '10'}
                    className="w-full bg-[#14161a] border border-[#323640] rounded px-2 py-1.5 font-mono tabular-nums"
                  />
                </label>
                <div className="col-span-1 flex justify-center pb-1.5">
                  <button
                    type="button"
                    title="Swap Width & Height (Orientation)"
                    onClick={() => {
                      setWidthInput(heightInput);
                      setHeightInput(widthInput);
                    }}
                    className="p-1.5 rounded bg-[#16181c] border border-[#2c303a] hover:border-[#3b82f6] text-[#9ca3af] hover:text-white"
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5" />
                  </button>
                </div>
                <label className="col-span-4 block space-y-1">
                  <span>Height ({unit})</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={heightInput}
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (raw === '' || /^\d*\.?\d*$/.test(raw)) {
                        setHeightInput(raw);
                      }
                    }}
                    onBlur={() => {
                      const n = Number(heightInput);
                      if (heightInput.trim() === '' || !Number.isFinite(n) || n <= 0) {
                        setHeightInput(unit === 'px' ? '1080' : '1');
                      }
                    }}
                    placeholder={unit === 'px' ? '1080' : '10'}
                    className="w-full bg-[#14161a] border border-[#323640] rounded px-2 py-1.5 font-mono tabular-nums"
                  />
                </label>
                <label className="col-span-3 block space-y-1">
                  <span>Units</span>
                  <select
                    value={unit}
                    onChange={(e) => handleUnitChange(e.target.value as DimensionUnit)}
                    className="w-full bg-[#14161a] border border-[#323640] rounded px-1.5 py-1.5 text-[11px]"
                  >
                    {DIMENSION_UNITS.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2 items-end">
                <label className="block space-y-1">
                  <span>Resolution (DPI / PPI)</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={dpiInput}
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (raw === '' || /^\d*$/.test(raw)) {
                        setDpiInput(raw);
                      }
                    }}
                    onBlur={() => {
                      const n = Number(dpiInput);
                      if (dpiInput.trim() === '' || !Number.isFinite(n) || n <= 0) {
                        setDpiInput('72');
                      } else {
                        setDpiInput(String(Math.max(18, Math.min(600, Math.round(n)))));
                      }
                    }}
                    placeholder="72"
                    className="w-full bg-[#14161a] border border-[#323640] rounded px-2 py-1.5 font-mono tabular-nums"
                  />
                </label>
                <div className="bg-[#14161a] border border-[#2c303a] rounded px-2.5 py-1.5 text-[10.5px] font-mono tabular-nums">
                  <div className="text-[10px] text-[#9ca3af] font-sans">Canvas Output</div>
                  <div className="text-white">{hasAllDims ? `${finalPxW.toLocaleString()} × ${finalPxH.toLocaleString()} px` : '-- × -- px'}</div>
                  {hasAllDims && (
                    <div className="text-[9.5px] text-emerald-400">
                      {lfValidation.isVirtualCanvas
                        ? `Virtual BG: 0 B · Preview: ${formatBytesCompact(lfValidation.previewBytes)}`
                        : `Est. ${formatBytesCompact(lfValidation.naiveFullLayerBytes)} / layer`}
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="block space-y-1">
                  <span>Color Mode</span>
                  <select
                    value={colorMode}
                    onChange={(e) => handleColorModeChange(e.target.value as ColorMode)}
                    className="w-full bg-[#14161a] border border-[#323640] rounded px-2 py-1.5"
                  >
                    <option value="RGB">RGB Color</option>
                    <option value="CMYK">CMYK Color</option>
                    <option value="Grayscale">Grayscale</option>
                    <option value="Lab">Lab Color</option>
                  </select>
                </label>
                <label className="block space-y-1">
                  <span>Color Profile</span>
                  <select
                    value={colorProfile}
                    onChange={(e) => setColorProfile(e.target.value)}
                    className="w-full bg-[#14161a] border border-[#323640] rounded px-2 py-1.5 text-[11px]"
                  >
                    {COLOR_MODE_PROFILES[colorMode].map((prof) => (
                      <option key={prof} value={prof}>
                        {prof}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {hasAllDims && (
                <div className="bg-[#14161a] border border-[#2c303a] rounded px-2.5 py-2 space-y-1 text-[10.5px]">
                  <div className="flex justify-between font-mono text-[#cbd5e1]">
                    <span>Physical:</span>
                    <span>{lfValidation.widthFt} × {lfValidation.heightFt} ft ({lfValidation.widthIn} × {lfValidation.heightIn} in)</span>
                  </div>
                  <div className="flex justify-between font-mono text-[#cbd5e1]">
                    <span>Resolution / MP:</span>
                    <span>{lfValidation.dpi} DPI · {lfValidation.megapixels.toLocaleString()} MP</span>
                  </div>
                  <div className="flex justify-between font-mono text-[#cbd5e1]">
                    <span>Full Bitmap vs Preview:</span>
                    <span>{formatBytesCompact(lfValidation.naiveFullLayerBytes)} → {formatBytesCompact(lfValidation.previewBytes)}</span>
                  </div>
                  <div className="flex justify-between font-mono text-[#cbd5e1]">
                    <span>Est. Export (JPG / PNG):</span>
                    <span>{formatBytesCompact(lfValidation.estJpegExportBytes)} / {formatBytesCompact(lfValidation.estPngExportBytes)}</span>
                  </div>
                  <div className="flex justify-between items-center pt-0.5 border-t border-[#262932]">
                    <span className="text-[#9ca3af]">Workflow Mode</span>
                    <span className={`font-mono ${lfValidation.workflow === 'standard' ? 'text-emerald-400' : 'text-sky-300'}`}>
                      {lfValidation.workflow === 'strip-export'
                        ? 'Virtual Tiled + Strip Export'
                        : lfValidation.workflow === 'virtual-tiled'
                          ? 'Virtual Tiled Canvas'
                          : 'Standard Raster'}
                    </span>
                  </div>
                </div>
              )}

              {lfValidation.warnings.length > 0 && (
                <div className="text-[10.5px] text-amber-200 bg-amber-950/45 border border-amber-700/60 rounded px-2.5 py-1.5 space-y-1">
                  {lfValidation.warnings.map((w, idx) => (
                    <div key={idx}>{w}</div>
                  ))}
                  {lfValidation.recommendedDpi && (
                    <button
                      type="button"
                      onClick={() => setDpiInput(String(lfValidation.recommendedDpi))}
                      className="text-sky-300 underline font-medium cursor-pointer"
                    >
                      Apply recommended {lfValidation.recommendedDpi} DPI
                    </button>
                  )}
                </div>
              )}

              <label className="block space-y-1">
                <span>Background Contents</span>
                <select value={bg} onChange={(e) => setBg(e.target.value as typeof bg)} className="w-full bg-[#14161a] border border-[#323640] rounded px-2 py-1.5">
                  <option value="#1e2024">Studio Dark (#1E2024)</option>
                  <option value="#FFFFFF">White</option>
                  <option value="#000000">Black</option>
                  <option value="transparent">Transparent</option>
                </select>
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={onClose} className="px-3 py-1.5 rounded bg-[#272a33]">Cancel</button>
                <button
                  type="button"
                  onClick={() => {
                    onCreateBlank(name, finalPxW, finalPxH, validDpi, bg, colorMode, colorProfile);
                    onClose();
                  }}
                  className="px-4 py-1.5 rounded bg-[#2563eb] text-white font-medium"
                >
                  Create Document
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="p-4 space-y-3 text-[12px]">
            <div className="flex gap-1.5 flex-wrap">
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={`px-2.5 py-1 rounded text-[11px] ${category === cat ? 'bg-[#2563eb] text-white' : 'bg-[#16181c] text-[#9ca3af] border border-[#2c303a]'}`}
                >
                  {cat}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 max-h-80 overflow-y-auto">
              {filtered.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => {
                    onCreateTemplate(tpl);
                    onClose();
                  }}
                  className="p-3 rounded bg-[#16181c] border border-[#2c303a] hover:border-[#3b82f6] text-left flex flex-col justify-between gap-2"
                >
                  <div>
                    <div className="text-[10px] text-[#60a5fa]">{tpl.category}</div>
                    <div className="font-semibold text-white mt-0.5">{tpl.name}</div>
                  </div>
                  <div className="font-mono text-[10px] text-[#9ca3af] tabular-nums">
                    {tpl.width} × {tpl.height} · {tpl.dpi}dpi
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export interface SaveAsRequest {
  fileName: string;
  format: ExportFormat;
  quality: number;
  asCopy: boolean;
  includeLayers: boolean;
  includeAlpha: boolean;
  separatePdfPages: boolean;
  lowerCaseExtension: boolean;
  useDevicePicker: boolean;
}

const SAVE_AS_FORMATS: Array<{ value: ExportFormat; label: string; ext: string; supportsLayers: boolean; supportsAlpha: boolean }> = [
  { value: 'psdl', label: 'PHOTOSHOP D Tiled Large Project (*.PSDL — up to 100GB)', ext: 'psdl', supportsLayers: true, supportsAlpha: true },
  { value: 'psd_d', label: 'PHOTOSHOP D Native Project (*.PSD_D)', ext: 'psd_d', supportsLayers: true, supportsAlpha: true },
  { value: 'bigtiff', label: 'BigTIFF 64-bit Large Image (*.BTF;*.TIF)', ext: 'btf', supportsLayers: true, supportsAlpha: true },
  { value: 'psd', label: 'Photoshop (*.PSD;*.PDD)', ext: 'psd', supportsLayers: true, supportsAlpha: true },
  { value: 'pdf', label: 'Photoshop PDF (*.PDF)', ext: 'pdf', supportsLayers: true, supportsAlpha: true },
  { value: 'pdf-unmerged', label: 'Non-Merged PDF — Separate Layers (*.PDF)', ext: 'pdf', supportsLayers: true, supportsAlpha: true },
  { value: 'tiff', label: 'TIFF (*.TIF;*.TIFF)', ext: 'tiff', supportsLayers: true, supportsAlpha: true },
  { value: 'png', label: 'PNG (*.PNG)', ext: 'png', supportsLayers: false, supportsAlpha: true },
  { value: 'jpg', label: 'JPEG (*.JPG;*.JPEG;*.JPE)', ext: 'jpg', supportsLayers: false, supportsAlpha: false },
  { value: 'webp', label: 'WebP (*.WEBP)', ext: 'webp', supportsLayers: false, supportsAlpha: true },
  { value: 'bmp', label: 'BMP (*.BMP;*.RLE;*.DIB)', ext: 'bmp', supportsLayers: false, supportsAlpha: true },
  { value: 'svg', label: 'SVG Vector + Layers (*.SVG)', ext: 'svg', supportsLayers: true, supportsAlpha: true },
];

interface SaveAsModalProps {
  doc: DocumentState;
  initialAsCopy?: boolean;
  onSaveAs: (req: SaveAsRequest) => void | Promise<void>;
  onClose: () => void;
}

export const SaveAsModal: React.FC<SaveAsModalProps> = ({ doc, initialAsCopy = false, onSaveAs, onClose }) => {
  const supportsDevicePicker =
    typeof window !== 'undefined' &&
    typeof (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker === 'function';

  const baseName = doc.name.replace(/\.(psdl|psd_d|psd|pdf|btf|bigtiff?|tiff?|png|jpe?g|webp|bmp|svg)$/i, '') || 'Untitled';
  const [fileName, setFileName] = useState(initialAsCopy ? `${baseName} copy` : baseName);
  const [format, setFormat] = useState<ExportFormat>('psd');
  const [quality, setQuality] = useState(94);
  const [asCopy, setAsCopy] = useState(initialAsCopy);
  const [includeLayers, setIncludeLayers] = useState(true);
  const [includeAlpha, setIncludeAlpha] = useState(true);
  const [separatePdfPages, setSeparatePdfPages] = useState(false);
  const [lowerCaseExtension, setLowerCaseExtension] = useState(true);
  const [useDevicePicker, setUseDevicePicker] = useState(supportsDevicePicker);
  const { windowRef, dragging, resetPosition, headerProps } = useDraggableDialog();

  const fmtMeta = SAVE_AS_FORMATS.find((f) => f.value === format) ?? SAVE_AS_FORMATS[0];
  const rawExt = fmtMeta.ext;
  const finalExt = lowerCaseExtension ? rawExt.toLowerCase() : rawExt.toUpperCase();
  const cleanName = (fileName.trim() || baseName).replace(/[\\/:*?"<>|]/g, '_');

  const triggerSave = () => {
    void onSaveAs({
      fileName: cleanName,
      format,
      quality: quality / 100,
      asCopy,
      includeLayers: fmtMeta.supportsLayers ? includeLayers : false,
      includeAlpha: fmtMeta.supportsAlpha ? includeAlpha : false,
      separatePdfPages: format === 'pdf-unmerged' ? separatePdfPages : false,
      lowerCaseExtension,
      useDevicePicker,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
      <div
        ref={windowRef}
        className="bg-[#1c1e24] border border-[#323640] rounded-lg shadow-2xl w-full max-w-lg overflow-hidden text-[#e5e7eb] text-[12px]"
      >
        <div
          {...headerProps}
          className={`px-4 py-2.5 bg-[#22252c] border-b border-[#2f333d] flex items-center justify-between select-none ${
            dragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          <div className="flex items-center gap-2">
            <Save className="w-4 h-4 text-[#60a5fa]" />
            <h3 className="text-[13px] font-semibold">Save As</h3>
          </div>
          <div className="flex items-center gap-1.5">
            <DragGripIndicator onReset={resetPosition} />
            <button type="button" onClick={onClose} className="text-[#9ca3af] hover:text-white">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-4 space-y-3.5">
          {/* Save Location / Device File Picker */}
          <div className="bg-[#14161a] border border-[#2b2e36] rounded p-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <HardDrive className="w-4 h-4 text-[#60a5fa] shrink-0" />
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-white">Save on your computer (Device Location)</div>
                <div className="text-[10px] text-[#9ca3af] truncate">
                  {useDevicePicker && supportsDevicePicker
                    ? 'Opens your device file explorer to select save folder & confirm filename'
                    : 'Saves directly to your browser Downloads folder'}
                </div>
              </div>
            </div>
            {supportsDevicePicker && (
              <label className="flex items-center gap-1.5 text-[11px] text-[#cbd5e1] cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={useDevicePicker}
                  onChange={(e) => setUseDevicePicker(e.target.checked)}
                  className="accent-[#3b82f6]"
                />
                <span>Choose Folder</span>
              </label>
            )}
          </div>

          {/* File name */}
          <label className="block space-y-1">
            <span className="text-[#cbd5e1] font-medium">File name:</span>
            <input
              type="text"
              autoFocus
              value={fileName}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setFileName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  triggerSave();
                }
              }}
              placeholder="Enter file name..."
              className="w-full bg-[#14161a] border border-[#323640] focus:border-[#3b82f6] rounded px-2.5 py-2 text-white outline-none"
            />
          </label>

          {/* Format dropdown directly below File name */}
          <label className="block space-y-1">
            <span className="text-[#cbd5e1] font-medium">Format (Save as type):</span>
            <select
              value={format}
              onChange={(e) => {
                const nextFmt = e.target.value as ExportFormat;
                setFormat(nextFmt);
                if (
                  nextFmt === 'psdl' ||
                  nextFmt === 'bigtiff' ||
                  nextFmt === 'pdf-unmerged' ||
                  nextFmt === 'psd' ||
                  nextFmt === 'psd_d' ||
                  nextFmt === 'tiff'
                ) {
                  setIncludeLayers(true);
                }
              }}
              className="w-full bg-[#14161a] border border-[#323640] focus:border-[#3b82f6] rounded px-2.5 py-2 text-white outline-none"
            >
              {SAVE_AS_FORMATS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
          </label>

          {/* Photoshop Save Options */}
          <div className="bg-[#16181d] border border-[#2b2e36] rounded p-3 space-y-2.5">
            <div className="text-[11px] font-semibold text-[#9ca3af] uppercase tracking-wider">Save Options</div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-[11px]">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={asCopy}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setAsCopy(checked);
                    if (checked && !/\bcopy$/i.test(fileName.trim())) {
                      setFileName(`${fileName.trim() || baseName} copy`);
                    } else if (!checked && /\s+copy$/i.test(fileName.trim())) {
                      setFileName(fileName.trim().replace(/\s+copy$/i, ''));
                    }
                  }}
                  className="accent-[#3b82f6]"
                />
                <span>As a Copy</span>
              </label>

              <label
                className={`flex items-center gap-2 ${
                  fmtMeta.supportsLayers ? 'cursor-pointer' : 'opacity-45 cursor-not-allowed'
                }`}
              >
                <input
                  type="checkbox"
                  disabled={!fmtMeta.supportsLayers}
                  checked={fmtMeta.supportsLayers ? includeLayers : false}
                  onChange={(e) => setIncludeLayers(e.target.checked)}
                  className="accent-[#3b82f6]"
                />
                <span>Layers {format === 'pdf-unmerged' ? '(Unmerged)' : ''}</span>
              </label>

              <label
                className={`flex items-center gap-2 ${
                  fmtMeta.supportsAlpha ? 'cursor-pointer' : 'opacity-45 cursor-not-allowed'
                }`}
              >
                <input
                  type="checkbox"
                  disabled={!fmtMeta.supportsAlpha}
                  checked={fmtMeta.supportsAlpha ? includeAlpha : false}
                  onChange={(e) => setIncludeAlpha(e.target.checked)}
                  className="accent-[#3b82f6]"
                />
                <span>Alpha Channels</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={lowerCaseExtension}
                  onChange={(e) => setLowerCaseExtension(e.target.checked)}
                  className="accent-[#3b82f6]"
                />
                <span>Use Lower Case Extension</span>
              </label>
            </div>

            {format === 'pdf-unmerged' && (
              <label className="flex items-center gap-2 pt-1 border-t border-[#262932] text-[11px] cursor-pointer text-[#93c5fd]">
                <input
                  type="checkbox"
                  checked={separatePdfPages}
                  onChange={(e) => setSeparatePdfPages(e.target.checked)}
                  className="accent-[#3b82f6]"
                />
                <span>Separate Page per Layer (Multi-Page Unmerged PDF)</span>
              </label>
            )}

            {(format === 'jpg' || format === 'webp' || format === 'pdf' || format === 'pdf-unmerged') && (
              <label className="block space-y-1 pt-1 border-t border-[#262932]">
                <div className="flex justify-between text-[11px]">
                  <span className="text-[#9ca3af]">Compression / Quality</span>
                  <span className="font-mono text-white">{quality}%</span>
                </div>
                <input
                  type="range"
                  min={20}
                  max={100}
                  value={quality}
                  onChange={(e) => setQuality(Number(e.target.value))}
                  className="w-full accent-[#3b82f6]"
                />
              </label>
            )}
          </div>

          {(() => {
            const compatWarnings = getExportCompatibilityWarnings(doc, format, fmtMeta.supportsLayers ? includeLayers : false);
            if (compatWarnings.length === 0) return null;
            return (
              <div className="bg-amber-950/45 border border-amber-700/60 rounded px-2.5 py-1.5 text-[10.5px] text-amber-200 space-y-0.5">
                <div className="font-semibold text-amber-100">Format Compatibility Notice</div>
                {compatWarnings.map((w, idx) => (
                  <div key={idx}>{w}</div>
                ))}
              </div>
            );
          })()}

          <div className="flex items-center justify-between text-[11px] text-[#9ca3af] px-0.5">
            <span className="truncate">
              Output: <span className="text-white font-mono">{cleanName}.{finalExt}</span>
            </span>
            <span className="shrink-0 font-mono">
              {doc.width} × {doc.height} px · {doc.dpi} ppi
            </span>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded bg-[#272a33] hover:bg-[#323640]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={triggerSave}
              className="px-4 py-1.5 rounded bg-[#2563eb] hover:bg-[#1d4ed8] text-white font-medium flex items-center gap-1.5"
            >
              {useDevicePicker && supportsDevicePicker ? (
                <>
                  <FolderOpen className="w-3.5 h-3.5" /> Select Location &amp; Save
                </>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5" /> Save
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

interface ExportModalProps {
  doc: DocumentState;
  defaultQuality?: number;
  onExport: (format: ExportFormat, quality: number) => void;
  onClose: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({ doc, defaultQuality = 92, onExport, onClose }) => {
  const [format, setFormat] = useState<ExportFormat>('png');
  const [quality, setQuality] = useState(defaultQuality);
  const { windowRef, dragging, resetPosition, headerProps } = useDraggableDialog();

  return (
    <div className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4">
      <div
        ref={windowRef}
        className="bg-[#1c1e24] border border-[#323640] rounded-lg shadow-2xl w-full max-w-md overflow-hidden text-[#e5e7eb] text-[12px]"
      >
        <div
          {...headerProps}
          className={`px-4 py-2.5 bg-[#22252c] border-b border-[#2f333d] flex items-center justify-between select-none ${
            dragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          <h3 className="text-[13px] font-semibold">Export As</h3>
          <div className="flex items-center gap-1.5">
            <DragGripIndicator onReset={resetPosition} />
            <button type="button" onClick={onClose} className="text-[#9ca3af] hover:text-white"><X className="w-4 h-4" /></button>
          </div>
        </div>
        <div className="p-4 space-y-3.5">
          <div className="bg-[#14161a] border border-[#2c303a] rounded p-2.5 space-y-1 text-[11px]">
            <div className="text-[#cbd5e1]">
              Document: <span className="text-white font-medium">{doc.name}</span>
            </div>
            <div className="font-mono text-[#9ca3af] tabular-nums">
              {doc.width.toLocaleString()} × {doc.height.toLocaleString()} px · {doc.dpi} DPI · {formatPhysicalDimensions(doc.width, doc.height, doc.dpi)}
            </div>
          </div>
          <label className="block space-y-1">
            <span>Format</span>
            <select value={format} onChange={(e) => setFormat(e.target.value as ExportFormat)} className="w-full bg-[#14161a] border border-[#323640] rounded px-2.5 py-2">
              <option value="psdl">PHOTOSHOP D Tiled Large Project (.psdl)</option>
              <option value="psd_d">PHOTOSHOP D Native Project (.psd_d)</option>
              <option value="bigtiff">BigTIFF 64-bit Large Image (.btf)</option>
              <option value="png">PNG (Lossless RGBA)</option>
              <option value="jpg">JPG / JPEG</option>
              <option value="webp">WebP</option>
              <option value="bmp">BMP (32-bit Bitmap)</option>
              <option value="tiff">TIFF (Uncompressed RGBA)</option>
              <option value="svg">SVG (Vector + Embedded Raster)</option>
              <option value="pdf">Photoshop PDF (Composite)</option>
              <option value="pdf-unmerged">Non-Merged PDF (Separate Layers)</option>
              <option value="psd">PSD (Photoshop Compatible Layers)</option>
            </select>
          </label>
          {(() => {
            const feasibility = assessFormatExportFeasibility(doc.width, doc.height, doc.dpi, format);
            const compatWarnings = getExportCompatibilityWarnings(doc, format, true);
            return (
              <div className="space-y-1.5">
                <div className={`text-[10.5px] rounded px-2.5 py-2 border ${feasibility.singleSupported ? 'bg-emerald-950/30 border-emerald-800/50 text-emerald-200' : 'bg-amber-950/45 border-amber-700/60 text-amber-200'}`}>
                  {feasibility.message}
                </div>
                {compatWarnings.length > 0 && (
                  <div className="text-[10.5px] rounded px-2.5 py-1.5 border bg-amber-950/45 border-amber-700/60 text-amber-200 space-y-0.5">
                    {compatWarnings.map((w, idx) => (
                      <div key={idx}>{w}</div>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}
          {(format === 'jpg' || format === 'webp') && (
            <label className="block space-y-1">
              <div className="flex justify-between"><span>Quality</span><span className="font-mono">{quality}%</span></div>
              <input type="range" min={10} max={100} value={quality} onChange={(e) => setQuality(Number(e.target.value))} className="w-full accent-[#3b82f6]" />
            </label>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="px-3 py-1.5 rounded bg-[#272a33]">Cancel</button>
            <button
              type="button"
              onClick={() => {
                onExport(format, quality / 100);
                onClose();
              }}
              className="px-4 py-1.5 rounded bg-[#2563eb] text-white font-medium flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" /> Export File
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

interface PreferencesModalProps {
  prefs: AppPreferences;
  onSave: (next: AppPreferences) => void;
  onClose: () => void;
  onOpenPerformanceMonitor?: () => void;
  onOpenCloudStorage?: () => void;
}

export const PreferencesModal: React.FC<PreferencesModalProps> = ({
  prefs,
  onSave,
  onClose,
  onOpenPerformanceMonitor,
  onOpenCloudStorage,
}) => {
  const [draft, setDraft] = useState<AppPreferences>(() => JSON.parse(JSON.stringify(prefs)));
  const [tab, setTab] = useState<'general' | 'cloudInfra' | 'performance' | 'tools' | 'fileHandling' | 'guides' | 'transparency' | 'shortcuts'>('general');
  const [firebaseUser, setFirebaseUser] = useState<User | null>(() => auth.currentUser);
  const [syncing, setSyncing] = useState(false);
  const [cloudMsg, setCloudMsg] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const [storageQuota, setStorageQuota] = useState<StorageQuotaStatus | null>(null);
  const [webgpuInfo, setWebgpuInfo] = useState<{ active: boolean; maxBufferMb: number | null; label: string } | null>(null);
  const [cacheClearMsg, setCacheClearMsg] = useState<string | null>(null);
  const { windowRef, dragging, resetPosition, headerProps } = useDraggableDialog();

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (tab !== 'performance') return;
    void getRealStorageQuotaStatus().then(setStorageQuota);
    void probeWebGpuCapabilitiesAsync().then(setWebgpuInfo);
  }, [tab]);

  return (
    <div className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4">
      <div
        ref={windowRef}
        className="bg-[#1c1e24] border border-[#323640] rounded-lg shadow-2xl w-full max-w-3xl overflow-hidden text-[#e5e7eb] text-[12px]"
      >
        <div
          {...headerProps}
          className={`px-4 py-2.5 bg-[#22252c] border-b border-[#2f333d] flex items-center justify-between select-none ${
            dragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          <h3 className="text-[13px] font-semibold">PHOTOSHOP D — Preferences & Shortcuts</h3>
          <div className="flex items-center gap-1.5">
            <DragGripIndicator onReset={resetPosition} />
            <button type="button" onClick={onClose} className="text-[#9ca3af] hover:text-white"><X className="w-4 h-4" /></button>
          </div>
        </div>

        <div className="flex min-h-[340px]">
          <div className="w-48 bg-[#181a1f] border-r border-[#2b2e36] p-2 space-y-0.5">
            {(
              [
                ['general', 'General'],
                ['cloudInfra', 'Cloud Infrastructure'],
                ['performance', 'Performance'],
                ['tools', 'Tools & Cursors'],
                ['fileHandling', 'File Handling'],
                ['guides', 'Guides, Grid & Units'],
                ['transparency', 'Transparency & Color'],
                ['shortcuts', 'Keyboard Shortcuts'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`w-full px-2.5 py-1.5 rounded text-left ${tab === id ? 'bg-[#2563eb] text-white' : 'text-[#cbd5e1] hover:bg-[#262932]'}`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex-1 p-4 space-y-3 overflow-y-auto max-h-[380px]">
            {tab === 'general' && (
              <>
                <label className="flex items-center justify-between gap-3">
                  <span>Theme</span>
                  <select value={draft.general.theme} onChange={(e) => setDraft({ ...draft, general: { ...draft.general, theme: e.target.value as AppPreferences['general']['theme'] } })} className="bg-[#14161a] border border-[#323640] rounded px-2 py-1">
                    <option value="dark">Studio Dark</option>
                    <option value="midnight">Midnight Charcoal</option>
                    <option value="slate">Neutral Slate</option>
                  </select>
                </label>
                <label className="flex items-center justify-between gap-3">
                  <span>Workspace Preset</span>
                  <select value={draft.general.workspaceLayout} onChange={(e) => setDraft({ ...draft, general: { ...draft.general, workspaceLayout: e.target.value as AppPreferences['general']['workspaceLayout'] } })} className="bg-[#14161a] border border-[#323640] rounded px-2 py-1">
                    <option value="essentials">Essentials</option>
                    <option value="painting">Digital Painting</option>
                    <option value="typography">Typography &amp; Design</option>
                    <option value="retouching">Photo Retouching</option>
                  </select>
                </label>

                <div className="pt-2 mt-1 border-t border-[#2b2e36] space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-[#93c5fd]">
                      Screen Fit &amp; Laptop / PC Size
                    </span>
                    <span className="text-[10px] font-mono text-[#9ca3af] tabular-nums">
                      {typeof window !== 'undefined' ? `${window.innerWidth} × ${window.innerHeight}` : ''}
                    </span>
                  </div>

                  <label className="flex items-center justify-between gap-3">
                    <span>Screen Fit Mode</span>
                    <select
                      value={draft.general.screenFitMode ?? 'auto'}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          general: { ...draft.general, screenFitMode: e.target.value as 'auto' | 'manual' },
                        })
                      }
                      className="bg-[#14161a] border border-[#323640] rounded px-2 py-1"
                    >
                      <option value="auto">Auto Fit Any Screen (Recommended)</option>
                      <option value="manual">Manual Size</option>
                    </select>
                  </label>

                  <label className="flex items-center justify-between gap-3">
                    <span>Interface Scale {(draft.general.screenFitMode ?? 'auto') === 'auto' ? '(Auto-adjusted)' : ''}</span>
                    <select
                      value={draft.general.uiScale}
                      disabled={(draft.general.screenFitMode ?? 'auto') === 'auto'}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          general: {
                            ...draft.general,
                            screenFitMode: 'manual',
                            uiScale: Number(e.target.value),
                          },
                        })
                      }
                      className="bg-[#14161a] border border-[#323640] rounded px-2 py-1 disabled:opacity-50"
                    >
                      <option value={0.8}>Mini Laptop (80%)</option>
                      <option value={0.9}>Compact Laptop (90%)</option>
                      <option value={1}>Standard PC (100%)</option>
                      <option value={1.1}>Large Screen (110%)</option>
                      <option value={1.25}>Full HD / 2K (125%)</option>
                      <option value={1.5}>4K Display (150%)</option>
                    </select>
                  </label>

                  <label className="flex items-center justify-between gap-3">
                    <span>Tools Bar Layout</span>
                    <select
                      value={draft.general.compactToolbar ?? 'auto'}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          general: {
                            ...draft.general,
                            compactToolbar: e.target.value as 'auto' | 'single' | 'double',
                          },
                        })
                      }
                      className="bg-[#14161a] border border-[#323640] rounded px-2 py-1"
                    >
                      <option value="auto">Auto (2-col on short laptops, 1-col on tall)</option>
                      <option value="single">Single Column</option>
                      <option value="double">Double Column</option>
                    </select>
                  </label>

                  <label className="flex items-center justify-between gap-3 cursor-pointer">
                    <span>Auto-fit &amp; clamp right panels on window resize</span>
                    <input
                      type="checkbox"
                      checked={draft.general.autoCollapseOnSmall ?? true}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          general: { ...draft.general, autoCollapseOnSmall: e.target.checked },
                        })
                      }
                    />
                  </label>

                  <p className="text-[11px] text-[#9ca3af] leading-snug">
                    When Auto Fit is active, all tools, top menus, options, and panels smoothly adapt whenever you move or resize the app between any laptop or desktop screen.
                  </p>
                </div>

                <div className="pt-3 mt-2 border-t border-[#2b2e36] space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-[#38bdf8] flex items-center gap-1.5">
                      <Cloud className="w-3.5 h-3.5" />
                      <span>Google Account Login &amp; Automatic Cloud Backup</span>
                    </span>
                  </div>

                  <div className="p-3 rounded-lg bg-[#14161a] border border-[#2b2e38] space-y-2.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-[#cbd5e1]">
                        {firebaseUser ? (
                          <>Signed in as <strong className="text-white">{firebaseUser.email}</strong></>
                        ) : (
                          'Not signed in with Google'
                        )}
                      </span>
                      {firebaseUser ? (
                        <button
                          type="button"
                          onClick={() => void signOutFirebaseAuth().then(() => setFirebaseUser(null))}
                          className="px-2.5 py-1 rounded bg-[#272a33] hover:bg-[#323642] text-[#cbd5e1] cursor-pointer"
                        >
                          Sign Out
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              const cred = await signInAdminWithGoogle();
                              setFirebaseUser(cred.user);
                              setCloudMsg({ kind: 'info', text: 'Successfully signed in with Google!' });
                            } catch (err) {
                              setCloudMsg({ kind: 'error', text: err instanceof Error ? err.message : 'Google sign-in failed' });
                            }
                          }}
                          className="px-3 py-1 rounded bg-[#2563eb] hover:bg-[#1d4ed8] text-white font-medium cursor-pointer"
                        >
                          Google Login
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-2 pt-1 border-t border-[#22252c]">
                      <button
                        type="button"
                        disabled={syncing}
                        onClick={async () => {
                          setSyncing(true);
                          setCloudMsg(null);
                          try {
                            const localKeys = getLocalLicenseState().keys;
                            const count = await syncLocalLicensesToCloud(localKeys);
                            if (count > 0) {
                              saveLocalLicenseState({
                                keys: localKeys.map((k) => ({ ...k, cloudSynced: true })),
                              });
                            }
                            setCloudMsg({ kind: 'info', text: `Successfully backed up ${count} license record(s) to cloud!` });
                          } catch (err) {
                            setCloudMsg({ kind: 'error', text: err instanceof Error ? err.message : 'Cloud backup failed' });
                          } finally {
                            setSyncing(false);
                          }
                        }}
                        className="flex-1 py-1.5 rounded bg-emerald-600/80 hover:bg-emerald-600 text-white font-medium flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>{syncing ? 'Backing up...' : 'Automatic Backup'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={syncing}
                        onClick={async () => {
                          setSyncing(true);
                          setCloudMsg(null);
                          try {
                            const remoteKeys = await fetchAllCloudLicenses();
                            if (remoteKeys) {
                              const cur = getLocalLicenseState();
                              const remoteSet = new Set(remoteKeys.map((r) => r.key));
                              const unsyncedLocal = cur.keys.filter((k) => !k.cloudSynced && !remoteSet.has(k.key));
                              const merged = mergeLicenseRecords(unsyncedLocal, remoteKeys);
                              saveLocalLicenseState({
                                keys: merged,
                                currentKey:
                                  cur.currentKey && merged.some((m) => m.key === cur.currentKey)
                                    ? cur.currentKey
                                    : null,
                              });
                              setCloudMsg({ kind: 'info', text: `Successfully restored ${remoteKeys.length} cloud backup record(s)!` });
                            } else {
                              setCloudMsg({ kind: 'error', text: 'No cloud records found or not authorized.' });
                            }
                          } catch (err) {
                            setCloudMsg({ kind: 'error', text: err instanceof Error ? err.message : 'Cloud restore failed' });
                          } finally {
                            setSyncing(false);
                          }
                        }}
                        className="flex-1 py-1.5 rounded bg-[#2b2e38] hover:bg-[#373a46] text-[#cbd5e1] font-medium flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{syncing ? 'Restoring...' : 'Automatic Restore'}</span>
                      </button>
                    </div>

                    {cloudMsg && (
                      <div className={`p-2 rounded text-[11px] ${cloudMsg.kind === 'error' ? 'bg-red-950/60 text-red-200 border border-red-800' : 'bg-blue-950/60 text-blue-200 border border-blue-800'}`}>
                        {cloudMsg.text}
                      </div>
                    )}
                  </div>
                  <p className="text-[10px] text-[#9ca3af]">
                    Google sign-in automatically backs up and restores your customer profiles, license keys, and project backups across devices.
                  </p>
                </div>
              </>
            )}

            {tab === 'cloudInfra' && (
              <CloudInfrastructurePanel
                prefs={draft}
                firebaseUser={firebaseUser}
                onOpenCloudStorage={onOpenCloudStorage}
                onOpenPerformanceMonitor={onOpenPerformanceMonitor}
              />
            )}

            {tab === 'performance' && (
              <>
                <label className="flex items-center justify-between gap-2">
                  <span>Adaptive Memory Profile</span>
                  <select
                    value={draft.performance.performanceMode ?? 'auto'}
                    onChange={(e) => setDraft({ ...draft, performance: { ...draft.performance, performanceMode: e.target.value as AppPreferences['performance']['performanceMode'] } })}
                    className="bg-[#14161a] border border-[#323640] rounded px-2 py-1"
                  >
                    <option value="auto">Auto (Detect System RAM)</option>
                    <option value="2gb">2 GB — Ultra Low Memory</option>
                    <option value="4gb">4 GB — Low Memory</option>
                    <option value="6gb">6 GB — Standard</option>
                    <option value="8gb">8 GB — Advanced</option>
                    <option value="12gb">12 GB — Professional</option>
                    <option value="16gb">16 GB+ — High Performance</option>
                    <option value="low-end">Legacy Low-End Mode</option>
                    <option value="balanced">Legacy Balanced</option>
                    <option value="high-quality">Legacy High Quality</option>
                  </select>
                </label>
                {(() => {
                  const hw = detectHardwareCapabilities();
                  const perfSnap = perfMetrics.getSnapshot();
                  const budget = getProfileBudget(resolveEffectiveProfile(draft), draft);
                  const tileStats = pyramidTileCache.getStats();
                  const pagerStats = diskTilePager.getStats();
                  const gpuVramBytes = estimateGpuMemoryBytes(perfSnap);
                  return (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2 bg-[#14161a] border border-[#2c303a] rounded px-2.5 py-2 text-[10.5px]">
                        <div className="text-[#9ca3af] font-mono space-y-0.5 min-w-0">
                          <div className="truncate">
                            {hw.cpuCores} threads · {hw.deviceMemoryGb ? `~${hw.deviceMemoryGb}GB RAM` : 'RAM browser-capped'} ·{' '}
                            {webgpuInfo?.active ? 'WebGPU + ' : ''}
                            {hw.webglVersion === 2 ? 'WebGL2' : hw.webglVersion === 1 ? 'WebGL1' : 'CPU'}
                            {hw.isSoftwareGpu ? ' (SW)' : ''}
                          </div>
                          <div className="text-[#cbd5e1]">
                            Profile: {budget.label} · Est. GPU Tex: {formatBytesCompact(gpuVramBytes)}
                            {webgpuInfo?.maxBufferMb ? ` (max ${webgpuInfo.maxBufferMb} MB)` : ''}
                          </div>
                          <div className="text-[#93c5fd]">
                            Cache: {formatBytesCompact(tileStats.cachedBytes + pagerStats.ramBytes)} / {budget.tileCacheBudgetMb} MB ({tileStats.cachedTiles} GPU + {pagerStats.ramTileCount} RAM / {pagerStats.diskTileCount} Disk tiles)
                          </div>
                        </div>
                        {onOpenPerformanceMonitor && (
                          <button
                            type="button"
                            onClick={onOpenPerformanceMonitor}
                            className="px-2.5 py-1 rounded bg-[#2563eb] hover:bg-[#1d4ed8] text-white font-sans text-[10.5px] font-medium whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            Live Monitor...
                          </button>
                        )}
                      </div>

                      {storageQuota && (
                        <div className={`rounded px-2.5 py-2 border text-[10.5px] space-y-1 ${storageQuota.lowStorageWarning ? 'bg-red-950/45 border-red-700/70 text-red-200' : 'bg-[#14161a] border-[#2c303a] text-[#cbd5e1]'}`}>
                          <div className="flex items-center justify-between font-mono">
                            <span>Disk / {storageQuota.backend.toUpperCase()} Quota</span>
                            <span>
                              {formatBytesCompact(storageQuota.usedBytes)} / {storageQuota.quotaBytes > 0 ? formatBytesCompact(storageQuota.quotaBytes) : 'Dynamic'} ({storageQuota.usagePct}%)
                            </span>
                          </div>
                          <div className="text-[10px] text-[#9ca3af] font-mono">
                            Free: {storageQuota.quotaBytes > 0 ? formatBytesCompact(storageQuota.availableBytes) : 'OS-managed'} · Scratch used: {formatBytesCompact(storageQuota.scratchBytes)}
                          </div>
                          {storageQuota.lowStorageWarning && storageQuota.warningText && (
                            <div className="text-red-200 font-medium">{storageQuota.warningText}</div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}
                <div className="pt-1.5 border-t border-[#2b2e36] text-[10.5px] font-semibold uppercase tracking-wider text-[#60a5fa]">
                  100GB Virtual Pager, RAM &amp; Scratch Controls
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span>RAM Usage Budget Limit</span>
                    <span className="font-mono text-[#93c5fd]">{draft.performance.memoryLimitMb} MB</span>
                  </div>
                  <input
                    type="range"
                    min={512}
                    max={16384}
                    step={256}
                    value={draft.performance.memoryLimitMb}
                    onChange={(e) => setDraft({ ...draft, performance: { ...draft.performance, memoryLimitMb: Number(e.target.value) } })}
                    className="w-full accent-[#3b82f6]"
                  />
                  <div className="text-[10px] text-[#9ca3af]">
                    Bounded by your actual OS &amp; browser heap limits; exceeding this spills tiles to OPFS/scratch disk automatically.
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <label className="flex items-center justify-between gap-2">
                    <span>Tile Size</span>
                    <select
                      value={String(draft.performance.tileSize ?? 'auto')}
                      onChange={(e) => {
                        const val = e.target.value === 'auto' ? 'auto' : (Number(e.target.value) as 256 | 512 | 1024);
                        setDraft({ ...draft, performance: { ...draft.performance, tileSize: val } });
                      }}
                      className="bg-[#14161a] border border-[#323640] rounded px-2 py-1"
                    >
                      <option value="auto">Auto</option>
                      <option value="256">256 px</option>
                      <option value="512">512 px</option>
                      <option value="1024">1024 px</option>
                    </select>
                  </label>
                  <label className="flex items-center justify-between gap-2">
                    <span>Cache Alloc (MB)</span>
                    <input
                      type="number"
                      min={16}
                      max={1024}
                      value={draft.performance.tileCacheBudgetMb ?? 192}
                      onChange={(e) => setDraft({ ...draft, performance: { ...draft.performance, tileCacheBudgetMb: Math.max(16, Math.min(1024, Number(e.target.value) || 192)) } })}
                      className="w-20 bg-[#14161a] border border-[#323640] rounded px-2 py-1 font-mono"
                    />
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="flex items-center justify-between cursor-pointer">
                    <span>Low-Memory Mode</span>
                    <input
                      type="checkbox"
                      checked={Boolean(draft.performance.lowMemoryMode)}
                      onChange={(e) => setDraft({ ...draft, performance: { ...draft.performance, lowMemoryMode: e.target.checked } })}
                    />
                  </label>
                  <label className="flex items-center justify-between cursor-pointer">
                    <span>Background Processing</span>
                    <input
                      type="checkbox"
                      checked={draft.performance.backgroundTileRendering !== false}
                      onChange={(e) => setDraft({ ...draft, performance: { ...draft.performance, backgroundTileRendering: e.target.checked } })}
                    />
                  </label>
                </div>
                <label className="flex items-center justify-between">
                  <span>Large-Document Warning (MP)</span>
                  <input
                    type="number"
                    min={4}
                    max={500}
                    value={draft.performance.largeDocWarningMp ?? 24}
                    onChange={(e) => setDraft({ ...draft, performance: { ...draft.performance, largeDocWarningMp: Math.max(4, Math.min(500, Number(e.target.value) || 24)) } })}
                    className="w-20 bg-[#14161a] border border-[#323640] rounded px-2 py-1 font-mono"
                  />
                </label>
                <label className="flex items-center justify-between">
                  <span>GPU Acceleration (WebGPU / WebGL2)</span>
                  <input type="checkbox" checked={draft.performance.gpuAcceleration} onChange={(e) => setDraft({ ...draft, performance: { ...draft.performance, gpuAcceleration: e.target.checked } })} />
                </label>
                <label className="flex items-center justify-between">
                  <span>Composite Preview Quality</span>
                  <select
                    value={draft.performance.previewQuality}
                    onChange={(e) => setDraft({ ...draft, performance: { ...draft.performance, previewQuality: e.target.value as 'draft' | 'balanced' | 'high' } })}
                    className="bg-[#14161a] border border-[#323640] rounded px-2 py-1"
                  >
                    <option value="draft">Draft (Low Spec PC)</option>
                    <option value="balanced">Balanced</option>
                    <option value="high">High Quality</option>
                  </select>
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  <label className="flex items-center justify-between">
                    <span>Max History States</span>
                    <input type="number" min={10} max={100} value={draft.performance.historyStates} onChange={(e) => setDraft({ ...draft, performance: { ...draft.performance, historyStates: Number(e.target.value) } })} className="w-20 bg-[#14161a] border border-[#323640] rounded px-2 py-1 font-mono" />
                  </label>
                  <label className="flex items-center justify-between">
                    <span>Cache Levels</span>
                    <input type="number" min={1} max={8} value={draft.performance.cacheLevels} onChange={(e) => setDraft({ ...draft, performance: { ...draft.performance, cacheLevels: Math.max(1, Math.min(8, Number(e.target.value) || 4)) } })} className="w-20 bg-[#14161a] border border-[#323640] rounded px-2 py-1 font-mono" />
                  </label>
                </div>
                <label className="flex items-center justify-between gap-3">
                  <span>Preferred Scratch Disk</span>
                  <select
                    value={
                      draft.performance.scratchDiskLabel === 'OPFS Origin Disk (100GB Virtual Pager)' ||
                      draft.performance.scratchDiskLabel === 'Browser IndexedDB / Local Cache' ||
                      draft.performance.scratchDiskLabel === 'Cloud Quota Scratch (.cloud-storage)'
                        ? draft.performance.scratchDiskLabel
                        : 'custom'
                    }
                    onChange={(e) => {
                      if (e.target.value !== 'custom') {
                        setDraft({ ...draft, performance: { ...draft.performance, scratchDiskLabel: e.target.value } });
                      }
                    }}
                    className="w-60 bg-[#14161a] border border-[#323640] rounded px-2 py-1 text-[11px]"
                  >
                    <option value="OPFS Origin Disk (100GB Virtual Pager)">OPFS Origin Disk (Recommended)</option>
                    <option value="Browser IndexedDB / Local Cache">Browser IndexedDB / Local Cache</option>
                    <option value="Cloud Quota Scratch (.cloud-storage)">Cloud Quota Scratch (.cloud-storage)</option>
                    <option value="custom">Custom Path / Label</option>
                  </select>
                </label>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={async () => {
                      const tileFreed = pyramidTileCache.clear();
                      const pagerFreed = diskTilePager.clear();
                      const compFreed = clearCompositorCaches();
                      const { freedBytes: perfFreed } = perfMetrics.releaseUnusedMemory();
                      const { freedBytes: scratchFreed } = await clearAllScratchDisk();
                      const total = tileFreed + pagerFreed + compFreed + perfFreed + scratchFreed;
                      setCacheClearMsg(`Cleared ${formatBytesCompact(total)} from layer cache, tile pager & scratch disk.`);
                      void getRealStorageQuotaStatus().then(setStorageQuota);
                    }}
                    className="px-3 py-1.5 rounded bg-[#272a33] hover:bg-[#353946] text-[#e5e7eb] font-medium cursor-pointer"
                  >
                    Clear Cache &amp; Scratch Disk
                  </button>
                  {cacheClearMsg && <span className="text-[10.5px] text-emerald-400">{cacheClearMsg}</span>}
                </div>
              </>
            )}

            {tab === 'tools' && (
              <>
                <label className="flex items-center justify-between">
                  <span>Painting Cursor Style</span>
                  <select
                    value={draft.tools.cursorStyle}
                    onChange={(e) => setDraft({ ...draft, tools: { ...draft.tools, cursorStyle: e.target.value as AppPreferences['tools']['cursorStyle'] } })}
                    className="bg-[#14161a] border border-[#323640] rounded px-2 py-1"
                  >
                    <option value="brush-circle">Normal Brush Tip Circle</option>
                    <option value="precise">Precise Crosshair</option>
                    <option value="crosshair">Standard Crosshair</option>
                  </select>
                </label>
                <label className="flex items-center justify-between">
                  <span>Image Interpolation</span>
                  <select
                    value={draft.tools.interpolation}
                    onChange={(e) => setDraft({ ...draft, tools: { ...draft.tools, interpolation: e.target.value as AppPreferences['tools']['interpolation'] } })}
                    className="bg-[#14161a] border border-[#323640] rounded px-2 py-1"
                  >
                    <option value="bicubic">Bicubic Smooth (Best Quality)</option>
                    <option value="bilinear">Bilinear (Balanced)</option>
                    <option value="nearest">Nearest Neighbor (Crisp Pixel)</option>
                  </select>
                </label>
                <label className="flex items-center justify-between">
                  <span>Selection Default Tolerance</span>
                  <input type="number" min={1} max={120} value={draft.tools.selectionTolerance} onChange={(e) => setDraft({ ...draft, tools: { ...draft.tools, selectionTolerance: Number(e.target.value) } })} className="w-20 bg-[#14161a] border border-[#323640] rounded px-2 py-1 font-mono" />
                </label>
                <label className="flex items-center justify-between">
                  <span>Snap Distance (px)</span>
                  <input type="number" min={1} max={32} value={draft.tools.snapStrength} onChange={(e) => setDraft({ ...draft, tools: { ...draft.tools, snapStrength: Number(e.target.value) } })} className="w-20 bg-[#14161a] border border-[#323640] rounded px-2 py-1 font-mono" />
                </label>
              </>
            )}

            {tab === 'fileHandling' && (
              <>
                <label className="flex items-center justify-between">
                  <span>Default Export Quality (%)</span>
                  <input type="number" min={10} max={100} value={draft.fileHandling.defaultExportQuality} onChange={(e) => setDraft({ ...draft, fileHandling: { ...draft.fileHandling, defaultExportQuality: Math.max(10, Math.min(100, Number(e.target.value) || 92)) } })} className="w-20 bg-[#14161a] border border-[#323640] rounded px-2 py-1 font-mono" />
                </label>
                <label className="flex items-center justify-between">
                  <span>Autosave Interval (sec)</span>
                  <input type="number" min={5} max={300} value={draft.fileHandling.autosaveIntervalSec} onChange={(e) => setDraft({ ...draft, fileHandling: { ...draft.fileHandling, autosaveIntervalSec: Number(e.target.value) } })} className="w-20 bg-[#14161a] border border-[#323640] rounded px-2 py-1 font-mono" />
                </label>
                <label className="flex items-center justify-between">
                  <span>Crash Recovery Enabled</span>
                  <input type="checkbox" checked={draft.fileHandling.enableRecovery} onChange={(e) => setDraft({ ...draft, fileHandling: { ...draft.fileHandling, enableRecovery: e.target.checked } })} />
                </label>
                <label className="flex items-center justify-between gap-3">
                  <span>Default Save Location</span>
                  <select
                    value={draft.fileHandling.defaultSaveLocation}
                    onChange={(e) => setDraft({ ...draft, fileHandling: { ...draft.fileHandling, defaultSaveLocation: e.target.value as 'device-picker' | 'downloads' } })}
                    className="bg-[#14161a] border border-[#323640] rounded px-2 py-1"
                  >
                    <option value="device-picker">Device Folder Picker</option>
                    <option value="downloads">Browser Downloads Folder</option>
                  </select>
                </label>
              </>
            )}

            {tab === 'guides' && (
              <>
                <label className="flex items-center justify-between">
                  <span>Ruler &amp; Canvas Units</span>
                  <select value={draft.guidesAndGrids.units} onChange={(e) => setDraft({ ...draft, guidesAndGrids: { ...draft.guidesAndGrids, units: e.target.value as 'px' | 'in' | 'cm' | 'ft' | '%' } })} className="bg-[#14161a] border border-[#323640] rounded px-2 py-1">
                    <option value="px">Pixels (px)</option>
                    <option value="in">Inches (in)</option>
                    <option value="cm">Centimeters (cm)</option>
                    <option value="ft">Feet (ft)</option>
                    <option value="%">Percent (%)</option>
                  </select>
                </label>
                <label className="flex items-center justify-between">
                  <span>Gridline Every (px)</span>
                  <input type="number" min={8} max={256} value={draft.guidesAndGrids.gridSpacing} onChange={(e) => setDraft({ ...draft, guidesAndGrids: { ...draft.guidesAndGrids, gridSpacing: Number(e.target.value) } })} className="w-20 bg-[#14161a] border border-[#323640] rounded px-2 py-1 font-mono" />
                </label>
                <label className="flex items-center justify-between">
                  <span>Grid Subdivisions</span>
                  <input type="number" min={1} max={16} value={draft.guidesAndGrids.gridSubdivisions} onChange={(e) => setDraft({ ...draft, guidesAndGrids: { ...draft.guidesAndGrids, gridSubdivisions: Math.max(1, Math.min(16, Number(e.target.value) || 1)) } })} className="w-20 bg-[#14161a] border border-[#323640] rounded px-2 py-1 font-mono" />
                </label>
                <label className="flex items-center justify-between">
                  <span>Guide Color</span>
                  <input type="color" value={draft.guidesAndGrids.guideColor} onChange={(e) => setDraft({ ...draft, guidesAndGrids: { ...draft.guidesAndGrids, guideColor: e.target.value } })} />
                </label>
                <div className="pt-2 border-t border-[#2b2e36] grid grid-cols-2 gap-2">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={draft.guidesAndGrids.showRulers} onChange={(e) => setDraft({ ...draft, guidesAndGrids: { ...draft.guidesAndGrids, showRulers: e.target.checked } })} />
                    <span>Show Rulers</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={draft.guidesAndGrids.showGrid} onChange={(e) => setDraft({ ...draft, guidesAndGrids: { ...draft.guidesAndGrids, showGrid: e.target.checked } })} />
                    <span>Show Grid</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={draft.guidesAndGrids.showGuides} onChange={(e) => setDraft({ ...draft, guidesAndGrids: { ...draft.guidesAndGrids, showGuides: e.target.checked } })} />
                    <span>Show Guides</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={draft.guidesAndGrids.snapEnabled} onChange={(e) => setDraft({ ...draft, guidesAndGrids: { ...draft.guidesAndGrids, snapEnabled: e.target.checked } })} />
                    <span>Snap to Guides/Grid</span>
                  </label>
                </div>
              </>
            )}

            {tab === 'transparency' && (
              <>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#93c5fd]">
                  Transparency Checkerboard
                </div>
                <label className="flex items-center justify-between">
                  <span>Grid Size</span>
                  <select
                    value={draft.transparency?.gridSize ?? 'medium'}
                    onChange={(e) => {
                      const base = draft.transparency ?? { gridSize: 'medium' as const, gridColor: 'dark' as const };
                      setDraft({
                        ...draft,
                        transparency: {
                          ...base,
                          gridSize: e.target.value as 'none' | 'small' | 'medium' | 'large',
                        },
                      });
                    }}
                    className="bg-[#14161a] border border-[#323640] rounded px-2 py-1"
                  >
                    <option value="none">None (Solid White)</option>
                    <option value="small">Small (8px)</option>
                    <option value="medium">Medium (16px)</option>
                    <option value="large">Large (32px)</option>
                  </select>
                </label>
                <label className="flex items-center justify-between">
                  <span>Grid Colors</span>
                  <select
                    value={draft.transparency?.gridColor ?? 'light'}
                    onChange={(e) => {
                      const base = draft.transparency ?? { gridSize: 'medium' as const, gridColor: 'dark' as const };
                      setDraft({
                        ...draft,
                        transparency: {
                          ...base,
                          gridColor: e.target.value as 'light' | 'medium' | 'dark' | 'blue',
                        },
                      });
                    }}
                    className="bg-[#14161a] border border-[#323640] rounded px-2 py-1"
                  >
                    <option value="light">Light Grey / White</option>
                    <option value="medium">Medium Grey</option>
                    <option value="dark">Dark Slate</option>
                    <option value="blue">Soft Blue</option>
                  </select>
                </label>

                <div className="pt-3 mt-1 border-t border-[#2b2e36] space-y-2.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#93c5fd]">
                    Color Management
                  </div>
                  <label className="flex items-center justify-between">
                    <span>RGB Working Space</span>
                    <select
                      value={draft.colorManagement?.workingSpace ?? 'sRGB IEC61966-2.1'}
                      onChange={(e) => {
                        const base = draft.colorManagement ?? {
                          workingSpace: 'sRGB IEC61966-2.1' as const,
                          renderingIntent: 'perceptual' as const,
                          blackPointCompensation: true,
                        };
                        setDraft({
                          ...draft,
                          colorManagement: {
                            ...base,
                            workingSpace: e.target.value as NonNullable<AppPreferences['colorManagement']>['workingSpace'],
                          },
                        });
                      }}
                      className="bg-[#14161a] border border-[#323640] rounded px-2 py-1"
                    >
                      <option value="sRGB IEC61966-2.1">sRGB IEC61966-2.1</option>
                      <option value="Display P3">Display P3</option>
                      <option value="Adobe RGB (1998)">Adobe RGB (1998)</option>
                      <option value="ProPhoto RGB">ProPhoto RGB</option>
                    </select>
                  </label>
                  <label className="flex items-center justify-between">
                    <span>Rendering Intent</span>
                    <select
                      value={draft.colorManagement?.renderingIntent ?? 'perceptual'}
                      onChange={(e) => {
                        const base = draft.colorManagement ?? {
                          workingSpace: 'sRGB IEC61966-2.1' as const,
                          renderingIntent: 'perceptual' as const,
                          blackPointCompensation: true,
                        };
                        setDraft({
                          ...draft,
                          colorManagement: {
                            ...base,
                            renderingIntent: e.target.value as NonNullable<AppPreferences['colorManagement']>['renderingIntent'],
                          },
                        });
                      }}
                      className="bg-[#14161a] border border-[#323640] rounded px-2 py-1"
                    >
                      <option value="perceptual">Perceptual</option>
                      <option value="relative-colorimetric">Relative Colorimetric</option>
                      <option value="saturation">Saturation</option>
                      <option value="absolute-colorimetric">Absolute Colorimetric</option>
                    </select>
                  </label>
                  <label className="flex items-center justify-between cursor-pointer">
                    <span>Use Black Point Compensation</span>
                    <input
                      type="checkbox"
                      checked={draft.colorManagement?.blackPointCompensation ?? true}
                      onChange={(e) => {
                        const base = draft.colorManagement ?? {
                          workingSpace: 'sRGB IEC61966-2.1' as const,
                          renderingIntent: 'perceptual' as const,
                          blackPointCompensation: true,
                        };
                        setDraft({
                          ...draft,
                          colorManagement: {
                            ...base,
                            blackPointCompensation: e.target.checked,
                          },
                        });
                      }}
                    />
                  </label>
                </div>
              </>
            )}

            {tab === 'shortcuts' && (
              <div className="space-y-2">
                <div className="flex justify-between items-center">
                  <span className="text-[#9ca3af]">Click field to customize shortcut</span>
                  <button
                    type="button"
                    onClick={() => setDraft({ ...draft, shortcuts: { ...DEFAULT_PREFERENCES.shortcuts } })}
                    className="px-2 py-1 rounded bg-[#272a33] hover:bg-[#323642] text-[11px]"
                  >
                    Reset Defaults
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {Object.entries(draft.shortcuts).map(([cmd, key]) => (
                    <label key={cmd} className="flex items-center justify-between bg-[#14161a] px-2 py-1 rounded border border-[#2c303a]">
                      <span className="capitalize">{cmd}</span>
                      <input
                        type="text"
                        value={key}
                        onChange={(e) => setDraft({ ...draft, shortcuts: { ...draft.shortcuts, [cmd]: e.target.value } })}
                        className="w-24 text-right bg-transparent font-mono text-[#93c5fd]"
                      />
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="px-4 py-2.5 bg-[#22252c] border-t border-[#2f333d] flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-3 py-1.5 rounded bg-[#272a33]">Cancel</button>
          <button
            type="button"
            onClick={() => {
              diskTilePager.setBudgetMb(draft.performance.tileCacheBudgetMb ?? 128);
              onSave(draft);
              onClose();
            }}
            className="px-4 py-1.5 rounded bg-[#2563eb] text-white font-medium"
          >
            Save Preferences
          </button>
        </div>
      </div>
    </div>
  );
};

interface BatchModalProps {
  actions: RecordedAction[];
  onClose: () => void;
}

export const BatchModal: React.FC<BatchModalProps> = ({ actions, onClose }) => {
  const [files, setFiles] = useState<File[]>([]);
  const [targetWidth, setTargetWidth] = useState<number>(1200);
  const [format, setFormat] = useState<'png' | 'jpg' | 'webp'>('jpg');
  const [watermarkText, setWatermarkText] = useState('PHOTOSHOP D');
  const [selectedActionId, setSelectedActionId] = useState<string>('');
  const [status, setStatus] = useState<string>('');
  const { windowRef, dragging, resetPosition, headerProps } = useDraggableDialog();

  const runBatch = async () => {
    if (files.length === 0) return;
    setStatus(`Processing ${files.length} files...`);
    const action = actions.find((a) => a.id === selectedActionId);

    for (const file of files) {
      const img = new Image();
      const url = URL.createObjectURL(file);
      await new Promise<void>((res) => {
        img.onload = () => res();
        img.src = url;
      });
      const ratio = targetWidth / img.width;
      const w = targetWidth;
      const h = Math.max(1, Math.round(img.height * ratio));
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);

      if (action) {
        let buf: PixelBuffer = { width: w, height: h, data: ctx.getImageData(0, 0, w, h).data };
        for (const step of action.steps) {
          if (step.command === 'adjustment') {
            buf = applyAdjustmentToBuffer(buf, step.params as unknown as Parameters<typeof applyAdjustmentToBuffer>[1]);
          } else if (step.command === 'filter') {
            buf = applyFilterToBuffer(buf, step.params as unknown as FilterParams);
          }
        }
        ctx.putImageData(new ImageData(new Uint8ClampedArray(buf.data), w, h), 0, 0);
      }

      if (watermarkText.trim()) {
        ctx.font = '600 22px "Plus Jakarta Sans", sans-serif';
        ctx.fillStyle = 'rgba(255,255,255,0.65)';
        ctx.textAlign = 'right';
        ctx.fillText(watermarkText, w - 20, h - 20);
      }

      const mime = format === 'jpg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png';
      const blob = await new Promise<Blob | null>((res) => c.toBlob(res, mime, 0.9));
      if (blob) {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `${file.name.replace(/\.[^.]+$/, '')}_batch.${format}`;
        a.click();
      }
    }
    setStatus(`Completed batch export of ${files.length} images.`);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4">
      <div
        ref={windowRef}
        className="bg-[#1c1e24] border border-[#323640] rounded-lg shadow-2xl w-full max-w-lg overflow-hidden text-[#e5e7eb] text-[12px]"
      >
        <div
          {...headerProps}
          className={`px-4 py-2.5 bg-[#22252c] border-b border-[#2f333d] flex items-center justify-between select-none ${
            dragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          <h3 className="text-[13px] font-semibold">Batch Image Processor & Watermark</h3>
          <div className="flex items-center gap-1.5">
            <DragGripIndicator onReset={resetPosition} />
            <button type="button" onClick={onClose} className="text-[#9ca3af] hover:text-white"><X className="w-4 h-4" /></button>
          </div>
        </div>
        <div className="p-4 space-y-3">
          <label className="flex items-center justify-center gap-2 p-4 rounded border border-dashed border-[#3b82f6]/50 bg-[#14161a] cursor-pointer hover:bg-[#1a1d24]">
            <FolderOpen className="w-4 h-4 text-[#60a5fa]" />
            <span>{files.length > 0 ? `${files.length} images selected` : 'Select Multiple Images to Process'}</span>
            <input type="file" multiple accept="image/*" className="hidden" onChange={(e) => setFiles(Array.from(e.target.files || []))} />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1 block">
              <span>Resize Width (px)</span>
              <input type="number" min={64} max={4096} value={targetWidth} onChange={(e) => setTargetWidth(Number(e.target.value))} className="w-full bg-[#14161a] border border-[#323640] rounded px-2 py-1.5 font-mono" />
            </label>
            <label className="space-y-1 block">
              <span>Output Format</span>
              <select value={format} onChange={(e) => setFormat(e.target.value as typeof format)} className="w-full bg-[#14161a] border border-[#323640] rounded px-2 py-1.5">
                <option value="jpg">JPG</option>
                <option value="png">PNG</option>
                <option value="webp">WebP</option>
              </select>
            </label>
          </div>
          <label className="space-y-1 block">
            <span>Apply Recorded Action (Optional)</span>
            <select value={selectedActionId} onChange={(e) => setSelectedActionId(e.target.value)} className="w-full bg-[#14161a] border border-[#323640] rounded px-2 py-1.5">
              <option value="">None</option>
              {actions.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
          <label className="space-y-1 block">
            <span>Watermark Text (Blank to omit)</span>
            <input type="text" value={watermarkText} onChange={(e) => setWatermarkText(e.target.value)} className="w-full bg-[#14161a] border border-[#323640] rounded px-2 py-1.5" />
          </label>
          {status && <div className="text-emerald-400 text-[11px]">{status}</div>}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="px-3 py-1.5 rounded bg-[#272a33]">Close</button>
            <button type="button" disabled={files.length === 0} onClick={runBatch} className="px-4 py-1.5 rounded bg-[#2563eb] disabled:opacity-40 text-white font-medium">
              Run Batch
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export { LayerStyleModal } from './LayerStyleModal';

