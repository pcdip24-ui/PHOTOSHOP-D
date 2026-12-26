import React, { useEffect, useRef, useState } from 'react';
import { RefreshCw, Upload } from 'lucide-react';
import { TextData } from '../engine/types';
import {
  ensureFontLoaded,
  FONT_CATALOG,
  FontEntry,
  hydrateStoredCustomFonts,
  PHOTOSHOP_FONT_FAMILIES,
  queryInstalledLocalFonts,
  registerCustomFontFile,
  TEXT_WARP_STYLES,
} from '../engine/textWarp';

interface CharacterParagraphPanelProps {
  curText: TextData;
  onChangeTextStyle: (patch: Partial<TextData>, historyLabel?: string) => void;
  onOpenWarpText: () => void;
}

const FONT_SIZE_PRESETS = [6, 8, 9, 10, 11, 12, 14, 18, 24, 30, 36, 48, 49, 60, 72, 96, 120];
const TRACKING_PRESETS = [-100, -75, -50, -25, -10, 0, 10, 25, 50, 75, 100, 150, 200];
const LEADING_PRESETS = ['auto', 8, 10, 12, 14, 18, 24, 30, 36, 48, 60, 72] as const;
const LANGUAGES = [
  'English: USA',
  'Bengali',
  'Hindi: Devanagari',
  'Polish',
  'French',
  'German',
  'Spanish',
  'Japanese',
  'Arabic',
];

function resolveFontStyleValue(t: TextData): string {
  if (t.fontWeight >= 700 && t.italic) return 'bold-italic';
  if (t.italic) return 'italic';
  if (t.fontWeight >= 700) return 'bold';
  if (t.fontWeight >= 600) return 'semibold';
  if (t.fontWeight >= 500) return 'medium';
  return 'regular';
}

export const CharacterParagraphPanel: React.FC<CharacterParagraphPanelProps> = ({
  curText,
  onChangeTextStyle,
  onOpenWarpText,
}) => {
  const [activeTab, setActiveTab] = useState<'character' | 'paragraph'>('character');
  const [menuOpen, setMenuOpen] = useState(false);
  const [customFonts, setCustomFonts] = useState<FontEntry[]>([]);
  const [localFonts, setLocalFonts] = useState<FontEntry[]>([]);
  const [scanningLocal, setScanningLocal] = useState(false);
  const [fontFilter, setFontFilter] = useState<'all' | 'bengali' | 'hindi' | 'english' | 'custom'>('all');
  const [fontSearch, setFontSearch] = useState('');
  const [sizeDropdownOpen, setSizeDropdownOpen] = useState(false);
  const [leadingDropdownOpen, setLeadingDropdownOpen] = useState(false);
  const [trackingDropdownOpen, setTrackingDropdownOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let mounted = true;
    hydrateStoredCustomFonts().then((entries) => {
      if (mounted && entries.length > 0) setCustomFonts(entries);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const handleRefreshLocalFonts = async () => {
    setScanningLocal(true);
    try {
      const res = await queryInstalledLocalFonts();
      if (res.status === 'ok') {
        setLocalFonts(res.fonts);
      }
    } finally {
      setScanningLocal(false);
    }
  };

  const allFontFamilies = React.useMemo(() => {
    const q = fontSearch.trim().toLowerCase();
    const entries: FontEntry[] = [
      ...customFonts,
      ...localFonts,
      ...FONT_CATALOG,
    ];
    const seen = new Set<string>();
    const out: string[] = [];
    if (curText.fontFamily && !q && fontFilter === 'all') {
      seen.add(curText.fontFamily.toLowerCase());
      out.push(curText.fontFamily);
    }
    for (const f of entries) {
      const k = f.family.toLowerCase();
      if (seen.has(k)) continue;
      if (fontFilter === 'bengali' && f.category !== 'bengali') continue;
      if (fontFilter === 'hindi' && f.category !== 'hindi') continue;
      if (fontFilter === 'english' && ['bengali', 'hindi'].includes(f.category)) continue;
      if (fontFilter === 'custom' && f.source !== 'custom' && f.source !== 'local') continue;
      if (q && !k.includes(q) && !f.sample.toLowerCase().includes(q)) continue;
      seen.add(k);
      out.push(f.family);
    }
    if (out.length === 0) {
      return Array.from(new Set([curText.fontFamily, ...PHOTOSHOP_FONT_FAMILIES].filter(Boolean)));
    }
    return out;
  }, [customFonts, localFonts, curText.fontFamily, fontFilter, fontSearch]);

  const handleUploadFonts = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    let lastAdded: FontEntry | null = null;
    for (const f of Array.from(files)) {
      if (!/\.(ttf|otf|woff2?|eot)$/i.test(f.name)) continue;
      try {
        const entry = await registerCustomFontFile(f);
        lastAdded = entry;
        setCustomFonts((prev) => [entry, ...prev.filter((p) => p.family !== entry.family)]);
      } catch {
        // ignore invalid font file
      }
    }
    if (lastAdded) {
      ensureFontLoaded(lastAdded.family);
      onChangeTextStyle({ fontFamily: lastAdded.family }, 'Custom Font');
    }
  };

  const resetCharacter = () => {
    onChangeTextStyle(
      {
        fontWeight: 400,
        italic: false,
        underline: false,
        strikethrough: false,
        allCaps: false,
        smallCaps: false,
        superscript: false,
        subscript: false,
        scaleX: 100,
        scaleY: 100,
        baselineShift: 0,
        letterSpacing: 0,
        lineHeight: 1.2,
        leadingAuto: true,
        kerningMode: 'metrics',
        kerning: 0,
        otLigatures: false,
        otContextual: false,
        otDiscretionary: false,
        otSwash: false,
        otStylistic: false,
        otTitling: false,
        otOrdinals: false,
        otFractions: false,
      },
      'Reset Character'
    );
  };

  const isAutoLeading = curText.leadingAuto !== false && Math.abs(curText.lineHeight - 1.2) < 0.02;
  const leadingPt = Math.round(curText.fontSize * curText.lineHeight);
  const trackingVal = Math.round(curText.letterSpacing);
  const kerningSelection =
    curText.kerning && curText.kerning !== 0
      ? String(curText.kerning)
      : curText.kerningMode === 'optical'
      ? 'optical'
      : 'metrics';

  const applyFontStyle = (styleKey: string) => {
    if (styleKey === 'regular') onChangeTextStyle({ fontWeight: 400, italic: false, fontStyleLabel: 'Regular' }, 'Font Style');
    else if (styleKey === 'medium') onChangeTextStyle({ fontWeight: 500, italic: false, fontStyleLabel: 'Medium' }, 'Font Style');
    else if (styleKey === 'semibold') onChangeTextStyle({ fontWeight: 600, italic: false, fontStyleLabel: 'SemiBold' }, 'Font Style');
    else if (styleKey === 'bold') onChangeTextStyle({ fontWeight: 700, italic: false, fontStyleLabel: 'Bold' }, 'Font Style');
    else if (styleKey === 'italic') onChangeTextStyle({ fontWeight: 400, italic: true, fontStyleLabel: 'Italic' }, 'Font Style');
    else if (styleKey === 'bold-italic') onChangeTextStyle({ fontWeight: 700, italic: true, fontStyleLabel: 'Bold Italic' }, 'Font Style');
  };

  return (
    <div
      data-character-paragraph-panel="true"
      className="bg-[#383838] text-[#e6e6e6] text-[11px] select-none border-t border-[#4b4b4b]"
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".ttf,.otf,.woff,.woff2"
        multiple
        className="hidden"
        onChange={(e) => {
          handleUploadFonts(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Adobe Photoshop Character | Paragraph Tabs Strip */}
      <div
        role="tablist"
        aria-label="Typography Panels"
        className="flex items-center justify-between bg-[#2c2c2c] border-b border-[#1f1f1f] h-7"
      >
        <div className="flex items-stretch h-full">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'character'}
            onClick={() => setActiveTab('character')}
            className={`px-3.5 h-full text-[11px] font-medium border-r border-[#1f1f1f] transition-colors ${
              activeTab === 'character'
                ? 'bg-[#383838] text-white font-semibold border-t-2 border-t-[#5c8df6]'
                : 'bg-[#2c2c2c] text-[#a8a8a8] hover:text-[#e6e6e6]'
            }`}
          >
            Character
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'paragraph'}
            onClick={() => setActiveTab('paragraph')}
            className={`px-3.5 h-full text-[11px] font-medium border-r border-[#1f1f1f] transition-colors ${
              activeTab === 'paragraph'
                ? 'bg-[#383838] text-white font-semibold border-t-2 border-t-[#5c8df6]'
                : 'bg-[#2c2c2c] text-[#a8a8a8] hover:text-[#e6e6e6]'
            }`}
          >
            Paragraph
          </button>
        </div>

        <div className="relative flex items-center gap-1 pr-1.5">
          <button
            type="button"
            title="Detect / Refresh Windows System Fonts"
            aria-label="Detect System Fonts"
            disabled={scanningLocal}
            onClick={handleRefreshLocalFonts}
            className="p-1 rounded hover:bg-[#4a4a4a] text-[#cfcfcf] hover:text-white disabled:opacity-50"
          >
            <RefreshCw className={`w-3 h-3 ${scanningLocal ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            title="Upload Custom Font (.ttf, .otf, .woff, .woff2)"
            aria-label="Upload Custom Font"
            onClick={() => fileInputRef.current?.click()}
            className="p-1 rounded hover:bg-[#4a4a4a] text-[#cfcfcf] hover:text-white"
          >
            <Upload className="w-3 h-3" />
          </button>
          <button
            type="button"
            title="Character Panel Menu"
            aria-label="Character Panel Menu"
            onClick={() => setMenuOpen((v) => !v)}
            className="px-1 py-0.5 rounded hover:bg-[#4a4a4a] text-[#cfcfcf] hover:text-white text-[11px] leading-none"
          >
            ≡
          </button>
          {menuOpen && (
            <div className="absolute right-0 top-7 z-40 w-44 bg-[#2d2d2d] border border-[#1b1b1b] rounded shadow-xl py-1 text-[11px] text-[#e6e6e6]">
              <button
                type="button"
                onClick={() => {
                  handleRefreshLocalFonts();
                  setMenuOpen(false);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[#444] flex items-center justify-between"
              >
                <span>Detect System Fonts</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  fileInputRef.current?.click();
                  setMenuOpen(false);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[#444] flex items-center justify-between"
              >
                <span>Upload Font (.ttf/.otf)...</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onOpenWarpText();
                  setMenuOpen(false);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[#444]"
              >
                Warp Text...
              </button>
              <div className="my-1 border-t border-[#444]" />
              <button
                type="button"
                onClick={() => {
                  resetCharacter();
                  setMenuOpen(false);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[#444]"
              >
                Reset Character
              </button>
            </div>
          )}
        </div>
      </div>

      {activeTab === 'character' ? (
        <div className="p-2.5 space-y-2">
          {/* Font search + quick script filter */}
          <div className="grid grid-cols-[1fr_76px] gap-1">
            <input
              type="text"
              aria-label="Search Fonts"
              placeholder="Search Bengali / Hindi / English..."
              value={fontSearch}
              onChange={(e) => setFontSearch(e.target.value)}
              className="h-[20px] bg-[#2a2a2a] border border-[#4b4b4b] rounded-[2px] px-1.5 text-[10.5px] text-white outline-none focus:border-[#5c8df6]"
            />
            <select
              aria-label="Font Script Category"
              value={fontFilter}
              onChange={(e) => setFontFilter(e.target.value as 'all' | 'bengali' | 'hindi' | 'english' | 'custom')}
              className="h-[20px] bg-[#2a2a2a] border border-[#4b4b4b] rounded-[2px] px-1 text-[10px] text-[#e5e7eb] outline-none"
            >
              <option value="all">All</option>
              <option value="bengali">বাংলা</option>
              <option value="hindi">हिन्दी</option>
              <option value="english">English</option>
              <option value="custom">Custom/PC</option>
            </select>
          </div>

          {/* Row 1: Font Family & Style */}
          <div className="grid grid-cols-[1.35fr_1fr] gap-1.5">
            <select
              aria-label="Font Family"
              title="Set the font family"
              value={curText.fontFamily}
              onChange={(e) => {
                ensureFontLoaded(e.target.value);
                onChangeTextStyle({ fontFamily: e.target.value }, 'Font Family');
              }}
              className="h-[22px] bg-[#2a2a2a] border border-[#525252] rounded-[2px] px-1.5 text-[11px] text-white outline-none focus:border-[#5c8df6]"
            >
              {allFontFamilies.map((f) => (
                <option key={f} value={f} className="bg-[#2a2a2a]">
                  {f}
                </option>
              ))}
            </select>
            <select
              aria-label="Font Style"
              title="Set the font style"
              value={resolveFontStyleValue(curText)}
              onChange={(e) => applyFontStyle(e.target.value)}
              className="h-[22px] bg-[#2a2a2a] border border-[#525252] rounded-[2px] px-1.5 text-[11px] text-white outline-none focus:border-[#5c8df6]"
            >
              <option value="regular" className="bg-[#2a2a2a]">Regular</option>
              <option value="medium" className="bg-[#2a2a2a]">Medium</option>
              <option value="semibold" className="bg-[#2a2a2a]">SemiBold</option>
              <option value="bold" className="bg-[#2a2a2a]">Bold</option>
              <option value="italic" className="bg-[#2a2a2a]">Italic</option>
              <option value="bold-italic" className="bg-[#2a2a2a]">Bold Italic</option>
            </select>
          </div>

          {/* Row 2: Font Size & Leading */}
          <div className="grid grid-cols-2 gap-2">
            {/* Font Size */}
            <div className="relative flex items-center gap-1.5" title="Set the font size">
              <span className="text-[#cfcfcf] w-5 text-center font-serif font-bold text-[12px] leading-none shrink-0">
                <span className="text-[8px] align-baseline mr-[1px]">T</span>T
              </span>
              <div className="flex-1 flex items-center h-[22px] bg-[#2a2a2a] border border-[#525252] rounded-[2px] focus-within:border-[#5c8df6]">
                <input
                  type="number"
                  aria-label="Font Size"
                  min={6}
                  max={2000}
                  value={curText.fontSize}
                  onChange={(e) => {
                    const nextSize = Math.max(6, Math.min(2000, Number(e.target.value) || 6));
                    onChangeTextStyle({ fontSize: nextSize });
                  }}
                  className="w-full min-w-0 bg-transparent px-1.5 text-[11px] text-white font-mono tabular-nums outline-none"
                />
                <span className="text-[10px] text-[#9c9c9c] pr-1">pt</span>
                <button
                  type="button"
                  aria-label="Font Size Presets"
                  onClick={() => {
                    setSizeDropdownOpen((v) => !v);
                    setLeadingDropdownOpen(false);
                    setTrackingDropdownOpen(false);
                  }}
                  className="h-full px-1 border-l border-[#454545] text-[9px] text-[#bdbdbd] hover:bg-[#424242]"
                >
                  ▾
                </button>
              </div>
              {sizeDropdownOpen && (
                <div className="absolute left-6 top-6 z-40 w-24 max-h-44 overflow-y-auto bg-[#2b2b2b] border border-[#191919] rounded shadow-xl py-0.5 text-[11px]">
                  {FONT_SIZE_PRESETS.map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => {
                        onChangeTextStyle({ fontSize: sz }, 'Font Size');
                        setSizeDropdownOpen(false);
                      }}
                      className="w-full px-2 py-0.5 text-left hover:bg-[#4a4a4a] flex justify-between"
                    >
                      <span>{sz} pt</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Leading */}
            <div className="relative flex items-center gap-1.5" title="Set the leading">
              <svg viewBox="0 0 18 18" className="w-5 h-4 text-[#cfcfcf] shrink-0" fill="none" stroke="currentColor" strokeWidth="1.2">
                <path d="M3 4v10M1.5 5.5L3 4l1.5 1.5M1.5 12.5L3 14l1.5-1.5" />
                <text x="8" y="8" fill="currentColor" stroke="none" fontSize="7" fontFamily="serif" fontWeight="bold">A</text>
                <line x1="7" y1="9.5" x2="16" y2="9.5" strokeWidth="0.9" />
                <text x="8" y="16" fill="currentColor" stroke="none" fontSize="7" fontFamily="serif" fontWeight="bold">A</text>
              </svg>
              <div className="flex-1 flex items-center h-[22px] bg-[#2a2a2a] border border-[#525252] rounded-[2px] focus-within:border-[#5c8df6]">
                <input
                  type="text"
                  aria-label="Leading"
                  value={isAutoLeading ? '(Auto)' : `${leadingPt} pt`}
                  onChange={(e) => {
                    const raw = e.target.value.replace(/[^0-9.]/g, '');
                    if (!raw) {
                      onChangeTextStyle({ leadingAuto: true, lineHeight: 1.2 });
                      return;
                    }
                    const px = Math.max(6, Math.min(2000, Number(raw) || curText.fontSize * 1.2));
                    onChangeTextStyle({
                      leadingAuto: false,
                      lineHeight: Math.max(0.5, Number((px / Math.max(6, curText.fontSize)).toFixed(3))),
                    });
                  }}
                  className="w-full min-w-0 bg-transparent px-1.5 text-[11px] text-white outline-none"
                />
                <button
                  type="button"
                  aria-label="Leading Presets"
                  onClick={() => {
                    setLeadingDropdownOpen((v) => !v);
                    setSizeDropdownOpen(false);
                    setTrackingDropdownOpen(false);
                  }}
                  className="h-full px-1 border-l border-[#454545] text-[9px] text-[#bdbdbd] hover:bg-[#424242]"
                >
                  ▾
                </button>
              </div>
              {leadingDropdownOpen && (
                <div className="absolute left-6 top-6 z-40 w-24 max-h-44 overflow-y-auto bg-[#2b2b2b] border border-[#191919] rounded shadow-xl py-0.5 text-[11px]">
                  {LEADING_PRESETS.map((ld) => (
                    <button
                      key={String(ld)}
                      type="button"
                      onClick={() => {
                        if (ld === 'auto') {
                          onChangeTextStyle({ leadingAuto: true, lineHeight: 1.2 }, 'Auto Leading');
                        } else {
                          onChangeTextStyle(
                            {
                              leadingAuto: false,
                              lineHeight: Math.max(0.5, Number((ld / Math.max(6, curText.fontSize)).toFixed(3))),
                            },
                            'Set Leading'
                          );
                        }
                        setLeadingDropdownOpen(false);
                      }}
                      className="w-full px-2 py-0.5 text-left hover:bg-[#4a4a4a]"
                    >
                      {ld === 'auto' ? '(Auto)' : `${ld} pt`}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Row 3: Kerning & Tracking */}
          <div className="grid grid-cols-2 gap-2">
            {/* Kerning */}
            <label className="flex items-center gap-1.5" title="Set the kerning between two characters">
              <span className="text-[#cfcfcf] w-5 text-center text-[10px] font-serif leading-none shrink-0">
                V<span className="text-[9px] opacity-80">/</span>A
              </span>
              <select
                aria-label="Kerning"
                value={kerningSelection}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === 'metrics' || val === 'optical') {
                    onChangeTextStyle({ kerningMode: val, kerning: 0 }, 'Kerning Mode');
                  } else {
                    onChangeTextStyle({ kerning: Number(val) || 0 }, 'Kerning');
                  }
                }}
                className="flex-1 min-w-0 h-[22px] bg-[#2a2a2a] border border-[#525252] rounded-[2px] px-1.5 text-[11px] text-white outline-none focus:border-[#5c8df6]"
              >
                <option value="metrics" className="bg-[#2a2a2a]">Metrics</option>
                <option value="optical" className="bg-[#2a2a2a]">Optical</option>
                {[-100, -50, -25, -10, 0, 10, 25, 50, 100].map((k) => (
                  <option key={k} value={String(k)} className="bg-[#2a2a2a]">
                    {k}
                  </option>
                ))}
              </select>
            </label>

            {/* Tracking */}
            <div className="relative flex items-center gap-1.5" title="Set the tracking for the selected characters">
              <svg viewBox="0 0 18 18" className="w-5 h-4 text-[#cfcfcf] shrink-0" fill="none" stroke="currentColor" strokeWidth="1.1">
                <rect x="2.5" y="2.5" width="13" height="9" strokeWidth="0.9" />
                <text x="4" y="9.5" fill="currentColor" stroke="none" fontSize="6.5" fontFamily="sans-serif" fontWeight="bold">VA</text>
                <path d="M3 14.5h12M4.5 13l-1.5 1.5 1.5 1.5M13.5 13l1.5 1.5-1.5 1.5" />
              </svg>
              <div className="flex-1 flex items-center h-[22px] bg-[#2a2a2a] border border-[#525252] rounded-[2px] focus-within:border-[#5c8df6]">
                <input
                  type="number"
                  aria-label="Tracking"
                  min={-200}
                  max={1000}
                  value={trackingVal}
                  onChange={(e) => onChangeTextStyle({ letterSpacing: Number(e.target.value) || 0 })}
                  className="w-full min-w-0 bg-transparent px-1.5 text-[11px] text-white font-mono tabular-nums outline-none"
                />
                <button
                  type="button"
                  aria-label="Tracking Presets"
                  onClick={() => {
                    setTrackingDropdownOpen((v) => !v);
                    setSizeDropdownOpen(false);
                    setLeadingDropdownOpen(false);
                  }}
                  className="h-full px-1 border-l border-[#454545] text-[9px] text-[#bdbdbd] hover:bg-[#424242]"
                >
                  ▾
                </button>
              </div>
              {trackingDropdownOpen && (
                <div className="absolute left-6 top-6 z-40 w-24 max-h-44 overflow-y-auto bg-[#2b2b2b] border border-[#191919] rounded shadow-xl py-0.5 text-[11px]">
                  {TRACKING_PRESETS.map((tr) => (
                    <button
                      key={tr}
                      type="button"
                      onClick={() => {
                        onChangeTextStyle({ letterSpacing: tr }, 'Tracking');
                        setTrackingDropdownOpen(false);
                      }}
                      className="w-full px-2 py-0.5 text-left hover:bg-[#4a4a4a]"
                    >
                      {tr}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Row 4: Vertical Scale & Horizontal Scale */}
          <div className="grid grid-cols-2 gap-2">
            <label className="flex items-center gap-1.5" title="Vertically scale">
              <svg viewBox="0 0 18 18" className="w-5 h-4 text-[#cfcfcf] shrink-0" fill="none" stroke="currentColor" strokeWidth="1.2">
                <path d="M3.5 3.5v11M2 5l1.5-1.5L5 5M2 13l1.5 1.5L5 13" />
                <text x="7.5" y="13.5" fill="currentColor" stroke="none" fontSize="12" fontFamily="serif" fontWeight="bold">T</text>
              </svg>
              <div className="flex-1 flex items-center h-[22px] bg-[#2a2a2a] border border-[#525252] rounded-[2px] focus-within:border-[#5c8df6]">
                <input
                  type="number"
                  aria-label="Vertical Scale"
                  min={25}
                  max={400}
                  value={curText.scaleY ?? 100}
                  onChange={(e) =>
                    onChangeTextStyle({ scaleY: Math.max(25, Math.min(400, Number(e.target.value) || 100)) })
                  }
                  className="w-full min-w-0 bg-transparent px-1.5 text-[11px] text-white font-mono tabular-nums outline-none"
                />
                <span className="text-[10px] text-[#9c9c9c] pr-1.5">%</span>
              </div>
            </label>

            <label className="flex items-center gap-1.5" title="Horizontally scale">
              <svg viewBox="0 0 18 18" className="w-5 h-4 text-[#cfcfcf] shrink-0" fill="none" stroke="currentColor" strokeWidth="1.2">
                <text x="5.5" y="11" fill="currentColor" stroke="none" fontSize="11" fontFamily="serif" fontWeight="bold">T</text>
                <path d="M2.5 14.5h13M4 13l-1.5 1.5L4 16M14 13l1.5 1.5-1.5 1.5" />
              </svg>
              <div className="flex-1 flex items-center h-[22px] bg-[#2a2a2a] border border-[#525252] rounded-[2px] focus-within:border-[#5c8df6]">
                <input
                  type="number"
                  aria-label="Horizontal Scale"
                  min={25}
                  max={400}
                  value={curText.scaleX ?? 100}
                  onChange={(e) =>
                    onChangeTextStyle({ scaleX: Math.max(25, Math.min(400, Number(e.target.value) || 100)) })
                  }
                  className="w-full min-w-0 bg-transparent px-1.5 text-[11px] text-white font-mono tabular-nums outline-none"
                />
                <span className="text-[10px] text-[#9c9c9c] pr-1.5">%</span>
              </div>
            </label>
          </div>

          {/* Row 5: Baseline Shift & Text Color */}
          <div className="grid grid-cols-2 gap-2 items-center">
            <label className="flex items-center gap-1.5" title="Set the baseline shift">
              <span className="text-[#cfcfcf] w-5 text-center text-[11px] font-serif leading-none shrink-0">
                <span className="underline">A</span>
                <sup className="text-[8px]">a</sup>
              </span>
              <div className="flex-1 flex items-center h-[22px] bg-[#2a2a2a] border border-[#525252] rounded-[2px] focus-within:border-[#5c8df6]">
                <input
                  type="number"
                  aria-label="Baseline Shift"
                  min={-1000}
                  max={1000}
                  value={curText.baselineShift ?? 0}
                  onChange={(e) => onChangeTextStyle({ baselineShift: Number(e.target.value) || 0 })}
                  className="w-full min-w-0 bg-transparent px-1.5 text-[11px] text-white font-mono tabular-nums outline-none"
                />
                <span className="text-[10px] text-[#9c9c9c] pr-1.5">pt</span>
              </div>
            </label>

            <label className="flex items-center justify-end gap-2 cursor-pointer" title="Set the text color">
              <span className="text-[#cfcfcf] text-[11px]">Color:</span>
              <input
                type="color"
                aria-label="Text Color"
                value={curText.color}
                onChange={(e) => onChangeTextStyle({ color: e.target.value })}
                className="w-[62px] h-[22px] bg-[#2a2a2a] border border-[#525252] rounded-[2px] p-0.5 cursor-pointer"
              />
            </label>
          </div>

          {/* Row 6: Faux Bold, Faux Italic, All Caps, Small Caps, Superscript, Subscript, Underline, Strikethrough */}
          <div className="grid grid-cols-8 gap-1 pt-1">
            {[
              {
                key: 'bold',
                label: 'T',
                title: 'Faux Bold',
                active: curText.fontWeight >= 700,
                cls: 'font-serif font-extrabold text-[13px]',
                onClick: () => onChangeTextStyle({ fontWeight: curText.fontWeight >= 700 ? 400 : 700 }, 'Faux Bold'),
              },
              {
                key: 'italic',
                label: 'T',
                title: 'Faux Italic',
                active: curText.italic,
                cls: 'font-serif italic text-[13px]',
                onClick: () => onChangeTextStyle({ italic: !curText.italic }, 'Faux Italic'),
              },
              {
                key: 'allCaps',
                label: 'TT',
                title: 'All Caps',
                active: Boolean(curText.allCaps),
                cls: 'font-serif text-[11px] tracking-tighter',
                onClick: () => onChangeTextStyle({ allCaps: !curText.allCaps, smallCaps: false }, 'All Caps'),
              },
              {
                key: 'smallCaps',
                label: 'Tᴛ',
                title: 'Small Caps',
                active: Boolean(curText.smallCaps),
                cls: 'font-serif text-[11px]',
                onClick: () => onChangeTextStyle({ smallCaps: !curText.smallCaps, allCaps: false }, 'Small Caps'),
              },
              {
                key: 'superscript',
                label: 'T¹',
                title: 'Superscript',
                active: Boolean(curText.superscript),
                cls: 'font-serif text-[12px]',
                onClick: () => onChangeTextStyle({ superscript: !curText.superscript, subscript: false }, 'Superscript'),
              },
              {
                key: 'subscript',
                label: 'T₁',
                title: 'Subscript',
                active: Boolean(curText.subscript),
                cls: 'font-serif text-[12px]',
                onClick: () => onChangeTextStyle({ subscript: !curText.subscript, superscript: false }, 'Subscript'),
              },
              {
                key: 'underline',
                label: 'T',
                title: 'Underline',
                active: curText.underline,
                cls: 'font-serif underline text-[13px]',
                onClick: () => onChangeTextStyle({ underline: !curText.underline }, 'Underline'),
              },
              {
                key: 'strikethrough',
                label: 'T',
                title: 'Strikethrough',
                active: Boolean(curText.strikethrough),
                cls: 'font-serif line-through text-[13px]',
                onClick: () => onChangeTextStyle({ strikethrough: !curText.strikethrough }, 'Strikethrough'),
              },
            ].map((item) => (
              <button
                key={item.key}
                type="button"
                title={item.title}
                aria-label={item.title}
                aria-pressed={item.active}
                onClick={item.onClick}
                className={`h-[24px] rounded-[2px] flex items-center justify-center transition-colors ${item.cls} ${
                  item.active
                    ? 'bg-[#262626] border border-[#5c8df6] text-white shadow-inner'
                    : 'border border-transparent text-[#d4d4d4] hover:bg-[#474747] hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {/* Row 7: OpenType Features Strip (matching Photoshop reference) */}
          <div className="grid grid-cols-8 gap-1 pb-0.5">
            {[
              {
                key: 'otLigatures',
                label: 'fi',
                title: 'Standard Ligatures',
                active: Boolean(curText.otLigatures),
                onClick: () => onChangeTextStyle({ otLigatures: !curText.otLigatures }, 'Standard Ligatures'),
              },
              {
                key: 'otContextual',
                label: 'o',
                title: 'Contextual Alternates',
                active: Boolean(curText.otContextual),
                onClick: () => onChangeTextStyle({ otContextual: !curText.otContextual }, 'Contextual Alternates'),
              },
              {
                key: 'otDiscretionary',
                label: 'st',
                title: 'Discretionary Ligatures',
                active: Boolean(curText.otDiscretionary),
                onClick: () => onChangeTextStyle({ otDiscretionary: !curText.otDiscretionary }, 'Discretionary Ligatures'),
              },
              {
                key: 'otSwash',
                label: '𝒜',
                title: 'Swash',
                active: Boolean(curText.otSwash),
                onClick: () => onChangeTextStyle({ otSwash: !curText.otSwash }, 'Swash'),
              },
              {
                key: 'otStylistic',
                label: 'aa',
                title: 'Stylistic Alternates',
                active: Boolean(curText.otStylistic),
                onClick: () => onChangeTextStyle({ otStylistic: !curText.otStylistic }, 'Stylistic Alternates'),
              },
              {
                key: 'otTitling',
                label: '𝕋',
                title: 'Titling Alternates',
                active: Boolean(curText.otTitling),
                onClick: () => onChangeTextStyle({ otTitling: !curText.otTitling }, 'Titling Alternates'),
              },
              {
                key: 'otOrdinals',
                label: '1ˢᵗ',
                title: 'Ordinals (1st, 2nd, 3rd)',
                active: Boolean(curText.otOrdinals),
                onClick: () => onChangeTextStyle({ otOrdinals: !curText.otOrdinals }, 'Ordinals'),
              },
              {
                key: 'otFractions',
                label: '½',
                title: 'Fractions (1/2, 1/4, 3/4)',
                active: Boolean(curText.otFractions),
                onClick: () => onChangeTextStyle({ otFractions: !curText.otFractions }, 'Fractions'),
              },
            ].map((item) => (
              <button
                key={item.key}
                type="button"
                title={item.title}
                aria-label={item.title}
                aria-pressed={item.active}
                onClick={item.onClick}
                className={`h-[22px] rounded-[2px] font-serif text-[12px] flex items-center justify-center transition-colors ${
                  item.active
                    ? 'bg-[#262626] border border-[#5c8df6] text-white'
                    : 'border border-transparent text-[#8c8c8c] hover:bg-[#474747] hover:text-[#e6e6e6]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {/* Row 8: Language & Anti-Aliasing */}
          <div className="grid grid-cols-[1.2fr_auto_1fr] gap-1.5 items-center pt-0.5">
            <select
              aria-label="Language"
              title="Set language for hyphenation and typography"
              value={curText.language ?? 'English: USA'}
              onChange={(e) => onChangeTextStyle({ language: e.target.value }, 'Text Language')}
              className="h-[22px] bg-[#2a2a2a] border border-[#525252] rounded-[2px] px-1.5 text-[11px] text-white outline-none focus:border-[#5c8df6]"
            >
              {LANGUAGES.map((lang) => (
                <option key={lang} value={lang} className="bg-[#2a2a2a]">
                  {lang}
                </option>
              ))}
            </select>

            <span className="text-[#cfcfcf] font-serif text-[12px] px-0.5" title="Anti-Aliasing Method">
              <sup className="text-[9px]">a</sup>a
            </span>

            <select
              aria-label="Anti-Aliasing"
              title="Set the anti-aliasing method"
              value={curText.antiAlias ?? 'sharp'}
              onChange={(e) => onChangeTextStyle({ antiAlias: e.target.value as TextData['antiAlias'] }, 'Anti-Aliasing')}
              className="h-[22px] bg-[#2a2a2a] border border-[#525252] rounded-[2px] px-1.5 text-[11px] text-white outline-none focus:border-[#5c8df6]"
            >
              <option value="none" className="bg-[#2a2a2a]">None</option>
              <option value="sharp" className="bg-[#2a2a2a]">Sharp</option>
              <option value="crisp" className="bg-[#2a2a2a]">Crisp</option>
              <option value="strong" className="bg-[#2a2a2a]">Strong</option>
              <option value="smooth" className="bg-[#2a2a2a]">Smooth</option>
            </select>
          </div>

          {/* Compact Footer: Orientation & Warp Text */}
          <div className="flex items-center justify-between gap-1.5 pt-1 border-t border-[#454545]">
            <button
              type="button"
              onClick={() =>
                onChangeTextStyle(
                  { orientation: curText.orientation === 'vertical' ? 'horizontal' : 'vertical' },
                  'Text Orientation'
                )
              }
              className="px-2 py-0.5 rounded-[2px] bg-[#2a2a2a] border border-[#525252] hover:border-[#787878] text-[#e0e0e0] text-[10.5px]"
            >
              {curText.orientation === 'vertical' ? 'Vertical' : 'Horizontal'}
            </button>
            <button
              type="button"
              onClick={onOpenWarpText}
              className="flex-1 px-2 py-0.5 rounded-[2px] bg-[#2a2a2a] hover:bg-[#333] border border-[#525252] text-white flex items-center justify-between text-[10.5px]"
            >
              <span>Warp Text...</span>
              <span className="text-[#60a5fa] font-mono text-[10px]">
                {TEXT_WARP_STYLES.find((w) => w.id === (curText.warp ?? 'none'))?.label ?? 'None'}
              </span>
            </button>
          </div>
        </div>
      ) : (
        /* Paragraph Tab (matches Photoshop CC Paragraph tab) */
        <div className="p-2.5 space-y-2.5">
          {/* Alignment & Justify Strip */}
          <div className="grid grid-cols-7 gap-1 pb-1.5 border-b border-[#454545]">
            {[
              {
                key: 'left',
                title: 'Left align text',
                active: curText.align === 'left' && (!curText.paragraphJustify || curText.paragraphJustify === 'none'),
                onClick: () => onChangeTextStyle({ align: 'left', paragraphJustify: 'none' }, 'Align Left'),
                bars: [12, 8, 11, 7],
                align: 'left' as const,
              },
              {
                key: 'center',
                title: 'Center text',
                active: curText.align === 'center' && (!curText.paragraphJustify || curText.paragraphJustify === 'none'),
                onClick: () => onChangeTextStyle({ align: 'center', paragraphJustify: 'none' }, 'Align Center'),
                bars: [12, 8, 11, 7],
                align: 'center' as const,
              },
              {
                key: 'right',
                title: 'Right align text',
                active: curText.align === 'right' && (!curText.paragraphJustify || curText.paragraphJustify === 'none'),
                onClick: () => onChangeTextStyle({ align: 'right', paragraphJustify: 'none' }, 'Align Right'),
                bars: [12, 8, 11, 7],
                align: 'right' as const,
              },
              {
                key: 'just-left',
                title: 'Justify last left',
                active: curText.paragraphJustify === 'last-left',
                onClick: () => onChangeTextStyle({ align: 'left', paragraphJustify: 'last-left' }, 'Justify Last Left'),
                bars: [12, 12, 12, 7],
                align: 'left' as const,
              },
              {
                key: 'just-center',
                title: 'Justify last centered',
                active: curText.paragraphJustify === 'last-center',
                onClick: () => onChangeTextStyle({ align: 'center', paragraphJustify: 'last-center' }, 'Justify Last Center'),
                bars: [12, 12, 12, 7],
                align: 'center' as const,
              },
              {
                key: 'just-right',
                title: 'Justify last right',
                active: curText.paragraphJustify === 'last-right',
                onClick: () => onChangeTextStyle({ align: 'right', paragraphJustify: 'last-right' }, 'Justify Last Right'),
                bars: [12, 12, 12, 7],
                align: 'right' as const,
              },
              {
                key: 'just-all',
                title: 'Justify all',
                active: curText.paragraphJustify === 'all',
                onClick: () => onChangeTextStyle({ align: 'left', paragraphJustify: 'all' }, 'Justify All'),
                bars: [12, 12, 12, 12],
                align: 'left' as const,
              },
            ].map((btn) => (
              <button
                key={btn.key}
                type="button"
                title={btn.title}
                aria-label={btn.title}
                aria-pressed={btn.active}
                onClick={btn.onClick}
                className={`h-[24px] rounded-[2px] flex items-center justify-center transition-colors ${
                  btn.active
                    ? 'bg-[#262626] border border-[#5c8df6] text-white'
                    : 'border border-transparent text-[#cfcfcf] hover:bg-[#474747]'
                }`}
              >
                <svg viewBox="0 0 16 14" className="w-3.5 h-3" fill="currentColor">
                  {btn.bars.map((w, idx) => {
                    const x = btn.align === 'center' ? (16 - w) / 2 : btn.align === 'right' ? 14 - w : 2;
                    return <rect key={idx} x={x} y={1.5 + idx * 3} width={w} height="1.5" rx="0.3" />;
                  })}
                </svg>
              </button>
            ))}
          </div>

          {/* Indentation Grid */}
          <div className="grid grid-cols-2 gap-2">
            <label className="flex items-center gap-1.5" title="Indent left margin">
              <span className="text-[#cfcfcf] text-[10px] w-9 shrink-0">Left</span>
              <div className="flex-1 flex items-center h-[22px] bg-[#2a2a2a] border border-[#525252] rounded-[2px]">
                <input
                  type="number"
                  aria-label="Left Indent"
                  min={-200}
                  max={400}
                  value={curText.indentLeft ?? 0}
                  onChange={(e) => onChangeTextStyle({ indentLeft: Number(e.target.value) || 0 })}
                  className="w-full min-w-0 bg-transparent px-1.5 text-[11px] text-white font-mono tabular-nums outline-none"
                />
                <span className="text-[10px] text-[#9c9c9c] pr-1">pt</span>
              </div>
            </label>

            <label className="flex items-center gap-1.5" title="Indent right margin">
              <span className="text-[#cfcfcf] text-[10px] w-9 shrink-0">Right</span>
              <div className="flex-1 flex items-center h-[22px] bg-[#2a2a2a] border border-[#525252] rounded-[2px]">
                <input
                  type="number"
                  aria-label="Right Indent"
                  min={-200}
                  max={400}
                  value={curText.indentRight ?? 0}
                  onChange={(e) => onChangeTextStyle({ indentRight: Number(e.target.value) || 0 })}
                  className="w-full min-w-0 bg-transparent px-1.5 text-[11px] text-white font-mono tabular-nums outline-none"
                />
                <span className="text-[10px] text-[#9c9c9c] pr-1">pt</span>
              </div>
            </label>

            <label className="flex items-center gap-1.5 col-span-2" title="Indent first line">
              <span className="text-[#cfcfcf] text-[10px] w-16 shrink-0">First Line</span>
              <div className="flex-1 flex items-center h-[22px] bg-[#2a2a2a] border border-[#525252] rounded-[2px]">
                <input
                  type="number"
                  aria-label="First Line Indent"
                  min={-200}
                  max={400}
                  value={curText.firstLineIndent ?? 0}
                  onChange={(e) => onChangeTextStyle({ firstLineIndent: Number(e.target.value) || 0 })}
                  className="w-full min-w-0 bg-transparent px-1.5 text-[11px] text-white font-mono tabular-nums outline-none"
                />
                <span className="text-[10px] text-[#9c9c9c] pr-1.5">pt</span>
              </div>
            </label>
          </div>

          {/* Paragraph Spacing */}
          <div className="grid grid-cols-2 gap-2 pt-0.5">
            <label className="flex items-center gap-1.5" title="Add space before paragraph">
              <span className="text-[#cfcfcf] text-[10px] w-9 shrink-0">Before</span>
              <div className="flex-1 flex items-center h-[22px] bg-[#2a2a2a] border border-[#525252] rounded-[2px]">
                <input
                  type="number"
                  aria-label="Space Before Paragraph"
                  min={0}
                  max={200}
                  value={curText.paragraphSpacingBefore ?? 0}
                  onChange={(e) => onChangeTextStyle({ paragraphSpacingBefore: Math.max(0, Number(e.target.value) || 0) })}
                  className="w-full min-w-0 bg-transparent px-1.5 text-[11px] text-white font-mono tabular-nums outline-none"
                />
                <span className="text-[10px] text-[#9c9c9c] pr-1">pt</span>
              </div>
            </label>

            <label className="flex items-center gap-1.5" title="Add space after paragraph">
              <span className="text-[#cfcfcf] text-[10px] w-9 shrink-0">After</span>
              <div className="flex-1 flex items-center h-[22px] bg-[#2a2a2a] border border-[#525252] rounded-[2px]">
                <input
                  type="number"
                  aria-label="Space After Paragraph"
                  min={0}
                  max={200}
                  value={curText.paragraphSpacingAfter ?? 0}
                  onChange={(e) => onChangeTextStyle({ paragraphSpacingAfter: Math.max(0, Number(e.target.value) || 0) })}
                  className="w-full min-w-0 bg-transparent px-1.5 text-[11px] text-white font-mono tabular-nums outline-none"
                />
                <span className="text-[10px] text-[#9c9c9c] pr-1">pt</span>
              </div>
            </label>
          </div>

          {/* Hyphenate */}
          <label className="flex items-center gap-2 pt-1 border-t border-[#454545] cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(curText.hyphenate)}
              onChange={(e) => onChangeTextStyle({ hyphenate: e.target.checked }, 'Hyphenate')}
              className="accent-[#5c8df6]"
            />
            <span className="text-[#e0e0e0]">Hyphenate</span>
          </label>
        </div>
      )}
    </div>
  );
};
