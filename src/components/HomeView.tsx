import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronDown,
  Cloud,
  FileText,
  FolderOpen,
  Gift,
  Home,
  ImagePlus,
  Info,
  Lightbulb,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Shield,
  Sparkles,
  Trash2,
  User,
  Users,
  X,
} from 'lucide-react';
import { DocumentState, ToolId } from '../engine/types';
import { RecentProjectRecord } from '../engine/storage';
import { DESIGN_TEMPLATES, DesignTemplate } from '../engine/templates';
import { PdLogo } from './PdLogo';
import { loadAndResizeAvatarFile } from '../utils/avatar';

type HomeNavSection = 'home' | 'learn' | 'your-files' | 'shared' | 'lightroom' | 'deleted';

interface SuggestionSlide {
  id: string;
  kicker: string;
  title: string;
  subtitle: string;
  primaryActionLabel: string;
  onPrimary: () => void;
  palette: [string, string, string];
}

interface HomeViewProps {
  documents: DocumentState[];
  activeDocId: string;
  recentProjects: RecentProjectRecord[];
  deletedDocuments: DocumentState[];
  userEmail?: string;
  onEnterWorkspace: (docId?: string) => void;
  onNewFile: (tab?: 'custom' | 'templates') => void;
  onOpenFilePicker: () => void;
  onDropFiles: (files: FileList) => void;
  onOpenRecent: (rec: RecentProjectRecord) => void;
  onSelectTemplate: (tpl: DesignTemplate) => void;
  onCreateLightroomSample: (kind: 'editorial-dusk' | 'studio-cobalt' | 'warm-monochrome') => void;
  onRestoreDeleted: (docId: string) => void;
  onEmptyDeleted: () => void;
  onOpenPreferences: () => void;
  onOpenAiStudio: () => void;
  onSelectToolAndEnter: (tool: ToolId) => void;
  onOpenAdmin?: () => void;
  profileAvatar?: string | null;
  onUpdateProfileAvatar?: (dataUrl: string | null) => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  documents,
  activeDocId,
  recentProjects,
  deletedDocuments,
  userEmail = 'Studio Account',
  onEnterWorkspace,
  onNewFile,
  onOpenFilePicker,
  onDropFiles,
  onOpenRecent,
  onSelectTemplate,
  onCreateLightroomSample,
  onRestoreDeleted,
  onEmptyDeleted,
  onOpenPreferences,
  onOpenAiStudio,
  onSelectToolAndEnter,
  onOpenAdmin,
  profileAvatar,
  onUpdateProfileAvatar,
}) => {
  const [nav, setNav] = useState<HomeNavSection>('home');
  const [showSuggestions, setShowSuggestions] = useState(true);
  const [showSuggestionInfo, setShowSuggestionInfo] = useState(false);
  const [slideIdx, setSlideIdx] = useState(0);
  const [isDragOver, setIsDragOver] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [articleModal, setArticleModal] = useState<SuggestionSlide | null>(null);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const dropInputRef = useRef<HTMLInputElement>(null);
  const profileInputRef = useRef<HTMLInputElement>(null);
  const profileMenuRef = useRef<HTMLDivElement>(null);
  const profileButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!profileMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (profileButtonRef.current?.contains(target)) return;
      if (profileMenuRef.current && !profileMenuRef.current.contains(target)) {
        setProfileMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setProfileMenuOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [profileMenuOpen]);

  const slides: SuggestionSlide[] = useMemo(
    () => [
      {
        id: 'feature-summary',
        kicker: 'Recently viewed',
        title: 'Feature summary | Photoshop D Desktop Studio',
        subtitle: 'Full layer styles (fx), smart selection tools, Pen & Bezier paths, and non-destructive adjustments.',
        primaryActionLabel: 'View article',
        onPrimary: () => setArticleModal(slides[0]),
        palette: ['#f5e6d8', '#b91c1c', '#ef4444'],
      },
      {
        id: 'layer-fx',
        kicker: 'Creative workflow',
        title: 'Layer Styles & FX | Bevel, Glow, Gradient & Blend If',
        subtitle: 'Double-click any layer or click fx in the Layers panel to preview real-time non-destructive effects.',
        primaryActionLabel: 'Open Studio',
        onPrimary: () => onEnterWorkspace(),
        palette: ['#93c5fd', '#1d4ed8', '#38bdf8'],
      },
      {
        id: 'retouch-tools',
        kicker: 'Tools & Precision',
        title: 'Retouching Suite | Spot Heal, Healing Brush & Object Select',
        subtitle: 'Press and hold any left toolbar icon to reveal sub-tools with live previews and pixel-accurate cursors.',
        primaryActionLabel: 'Try Brush Tool',
        onPrimary: () => onSelectToolAndEnter('brush'),
        palette: ['#fde68a', '#d97706', '#fb7185'],
      },
      {
        id: 'ai-neural',
        kicker: 'Smart Assistance',
        title: 'AI Studio | Subject Selection & Neural Color Grading',
        subtitle: 'Analyze your composition and apply calibrated Camera RAW grades or instant subject selections.',
        primaryActionLabel: 'Launch AI Studio',
        onPrimary: onOpenAiStudio,
        palette: ['#c4b5fd', '#4338ca', '#818cf8'],
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [onEnterWorkspace, onOpenAiStudio, onSelectToolAndEnter]
  );

  const activeSlide = slides[slideIdx % slides.length];
  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredTemplates = useMemo(() => {
    if (!normalizedQuery) return DESIGN_TEMPLATES;
    return DESIGN_TEMPLATES.filter(
      (t) => t.name.toLowerCase().includes(normalizedQuery) || t.category.toLowerCase().includes(normalizedQuery)
    );
  }, [normalizedQuery]);

  const filteredRecent = useMemo(() => {
    if (!normalizedQuery) return recentProjects;
    return recentProjects.filter((r) => r.name.toLowerCase().includes(normalizedQuery));
  }, [normalizedQuery, recentProjects]);

  const filteredOpenDocs = useMemo(() => {
    if (!normalizedQuery) return documents;
    return documents.filter((d) => d.name.toLowerCase().includes(normalizedQuery));
  }, [documents, normalizedQuery]);

  const learnTutorials = [
    {
      title: 'Layer Styles (fx) & Blending Options',
      duration: '3 min workflow',
      description: 'Apply Drop Shadow, Bevel & Emboss, Stroke, and Blend If sliders to shapes and text.',
      tool: 'move' as ToolId,
    },
    {
      title: 'Pen Tool & Bezier Vector Paths',
      duration: '4 min workflow',
      description: 'Plot anchor points, pull smooth Bezier handles, convert paths to selections, or stroke paths.',
      tool: 'pen' as ToolId,
    },
    {
      title: 'Smart Object Selection & Healing',
      duration: '2 min workflow',
      description: 'Isolate foreground objects with Object Selection or remove blemishes using Spot Healing & Patch.',
      tool: 'object-select' as ToolId,
    },
    {
      title: 'Color Grading & Adjustment Layers',
      duration: '3 min workflow',
      description: 'Stack non-destructive Levels, Curves, Hue/Saturation, and Brightness/Contrast layers with masks.',
      tool: 'brush' as ToolId,
    },
  ];

  const lightroomSamples = [
    {
      id: 'editorial-dusk' as const,
      title: 'Dusk Horizon Ridge',
      dimensions: '1600 × 1067 px · 300 ppi',
      gradient: 'from-[#1e293b] via-[#3b4d7a] to-[#f59e0b]',
    },
    {
      id: 'studio-cobalt' as const,
      title: 'Cobalt Minimalist Backdrop',
      dimensions: '1440 × 960 px · 300 ppi',
      gradient: 'from-[#0f172a] via-[#1d4ed8] to-[#38bdf8]',
    },
    {
      id: 'warm-monochrome' as const,
      title: 'Architectural Silver Gelatin',
      dimensions: '1200 × 1500 px · 300 ppi',
      gradient: 'from-[#18181b] via-[#52525b] to-[#e4e4e7]',
    },
  ];

  const renderGraphicArtwork = (palette: [string, string, string]) => (
    <svg
      viewBox="0 0 380 220"
      className="w-full h-full object-cover select-none"
      preserveAspectRatio="xMidYMid slice"
    >
      <defs>
        <linearGradient id={`bg_${slideIdx}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#818cf8" />
          <stop offset="48%" stopColor="#c084fc" />
          <stop offset="100%" stopColor="#f5f3ef" />
        </linearGradient>
        <linearGradient id={`card1_${slideIdx}`} x1="0" y1="0" x2="0.8" y2="1">
          <stop offset="0%" stopColor={palette[0]} />
          <stop offset="100%" stopColor="#d6c5b3" />
        </linearGradient>
        <linearGradient id={`card2_${slideIdx}`} x1="0" y1="0" x2="0.6" y2="1">
          <stop offset="0%" stopColor={palette[1]} />
          <stop offset="100%" stopColor="#1e1b4b" />
        </linearGradient>
        <linearGradient id={`card3_${slideIdx}`} x1="0" y1="0" x2="0.9" y2="1">
          <stop offset="0%" stopColor={palette[2]} />
          <stop offset="100%" stopColor="#fca5a5" />
        </linearGradient>
      </defs>
      <rect width="380" height="220" fill={`url(#bg_${slideIdx})`} />
      {/* Back tabbed block */}
      <path
        d="M68,26 h22 v-10 h16 v10 h16 v-10 h16 v10 h20 v92 h-90 z"
        fill={`url(#card1_${slideIdx})`}
        opacity="0.95"
      />
      {/* Middle tabbed block */}
      <path
        d="M142,58 h22 v-11 h18 v11 h18 v-11 h18 v11 h20 v98 h-96 z"
        fill={`url(#card2_${slideIdx})`}
      />
      {/* Front tabbed block */}
      <path
        d="M214,92 h24 v-11 h18 v11 h18 v-11 h18 v11 h22 v96 h-100 z"
        fill={`url(#card3_${slideIdx})`}
        opacity="0.96"
      />
    </svg>
  );

  return (
    <div className="h-screen w-screen flex flex-col bg-[#1e1e1e] text-[#e5e7eb] select-none overflow-hidden">
      {/* Hidden drop-zone file input */}
      <input
        ref={dropInputRef}
        type="file"
        multiple
        accept=".png,.jpg,.jpeg,.webp,.bmp,.tif,.tiff,.gif,.svg,.psd,.psd_d"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onDropFiles(e.target.files);
          }
        }}
      />

      {/* Photoshop Home Top Bar */}
      <header className="h-11 bg-[#1e1e1e] border-b border-[#2b2b2e] px-3 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => onEnterWorkspace()}
            title="Switch to Editor Workspace"
            className="flex items-center gap-2 group rounded px-1.5 py-1 hover:bg-[#2a2b2f] transition-colors"
          >
            <PdLogo size={24} />
            <span className="text-[12px] font-medium text-[#cbd5e1] group-hover:text-white whitespace-nowrap">
              Workspace
            </span>
          </button>
        </div>

        <span className="text-[12px] font-medium text-[#9ca3af] tracking-wide hidden sm:inline whitespace-nowrap">
          PHOTOSHOP D Studio
        </span>

        <div className="flex items-center gap-1.5">
          {searchOpen && (
            <div className="flex items-center bg-[#2a2b2f] border border-[#3e3f45] rounded-full px-2.5 py-1 mr-1">
              <Search className="w-3.5 h-3.5 text-[#9ca3af] mr-1.5" />
              <input
                autoFocus
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search files & templates..."
                className="bg-transparent text-[12px] text-white outline-none w-44"
              />
              {searchQuery && (
                <button type="button" onClick={() => setSearchQuery('')} className="text-[#9ca3af] hover:text-white">
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          )}
          <button
            type="button"
            onClick={() => setNav('your-files')}
            title="Local Cloud & Autosave Files"
            className="w-8 h-8 rounded-full flex items-center justify-center text-[#cbd5e1] hover:bg-[#2d2e33] hover:text-white transition-colors"
          >
            <Cloud className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setSearchOpen((v) => !v)}
            title="Search Documents & Templates"
            className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
              searchOpen ? 'bg-[#32343a] text-white' : 'text-[#cbd5e1] hover:bg-[#2d2e33] hover:text-white'
            }`}
          >
            <Search className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => onNewFile('templates')}
            title="What's New & Starter Templates"
            className="w-8 h-8 rounded-full flex items-center justify-center text-[#cbd5e1] hover:bg-[#2d2e33] hover:text-white transition-colors cursor-pointer"
          >
            <Gift className="w-4 h-4" />
          </button>
          {onOpenAdmin && (
            <button
              type="button"
              onClick={onOpenAdmin}
              title="Admin & License Studio"
              className="px-2.5 py-1 rounded-full bg-emerald-950/80 hover:bg-emerald-900 border border-emerald-700/60 text-[11px] font-medium text-emerald-300 flex items-center gap-1 transition-colors cursor-pointer"
            >
              <Shield className="w-3.5 h-3.5" />
              <span>Admin</span>
            </button>
          )}
          <button
            ref={profileButtonRef}
            type="button"
            onClick={() => setProfileMenuOpen((v) => !v)}
            title={`Profile Picture & Preferences (${userEmail})`}
            aria-label="Profile Picture & Account Menu"
            className="w-7 h-7 ml-1 rounded-full overflow-hidden bg-[#334155] border border-[#475569] flex items-center justify-center text-[11px] font-semibold text-white hover:border-[#3b82f6] hover:ring-2 hover:ring-blue-500/40 transition-all cursor-pointer shrink-0"
          >
            {profileAvatar ? (
              <img src={profileAvatar} alt="Profile" className="w-full h-full object-cover" />
            ) : (
              <User className="w-3.5 h-3.5" />
            )}
          </button>

          <div ref={profileMenuRef} className="relative">
            <input
              ref={profileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file || !onUpdateProfileAvatar) return;
                void loadAndResizeAvatarFile(file)
                  .then((dataUrl) => {
                    onUpdateProfileAvatar(dataUrl);
                    setProfileMenuOpen(false);
                  })
                  .catch(() => {
                    // ignore invalid image
                  });
              }}
            />
            {profileMenuOpen && (
              <div
                role="menu"
                aria-label="Profile Options"
                className="absolute right-0 top-5 z-[160] w-60 rounded-xl bg-[#1e2026] border border-[#323640] shadow-2xl p-2 text-xs text-[#e2e8f0]"
              >
                <div className="flex items-center gap-2.5 p-2 mb-1.5 border-b border-[#2b2e38]">
                  <div className="w-10 h-10 rounded-full overflow-hidden bg-[#2563eb]/30 border border-[#3b82f6]/60 flex items-center justify-center shrink-0">
                    {profileAvatar ? (
                      <img src={profileAvatar} alt="Profile Preview" className="w-full h-full object-cover" />
                    ) : (
                      <User className="w-5 h-5 text-[#93c5fd]" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="font-semibold text-white truncate">Photoshop.D Profile</div>
                    <div className="text-[11px] text-[#94a3b8] truncate">{userEmail}</div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => profileInputRef.current?.click()}
                  className="w-full px-2.5 py-2 rounded-lg hover:bg-[#2563eb] hover:text-white flex items-center gap-2 text-left transition-colors cursor-pointer"
                >
                  <ImagePlus className="w-3.5 h-3.5 shrink-0" />
                  <span>{profileAvatar ? 'Change Photo from Gallery' : 'Add Photo from Gallery'}</span>
                </button>

                {profileAvatar && onUpdateProfileAvatar && (
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateProfileAvatar(null);
                      setProfileMenuOpen(false);
                    }}
                    className="w-full px-2.5 py-2 rounded-lg hover:bg-red-950/60 text-red-300 flex items-center gap-2 text-left transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Remove Profile Photo</span>
                  </button>
                )}

                <div className="my-1 border-t border-[#2b2e38]" />

                <button
                  type="button"
                  onClick={() => {
                    setProfileMenuOpen(false);
                    onOpenPreferences();
                  }}
                  className="w-full px-2.5 py-2 rounded-lg hover:bg-[#2a2d36] text-[#cbd5e1] hover:text-white flex items-center gap-2 text-left transition-colors cursor-pointer"
                >
                  <Settings className="w-3.5 h-3.5 shrink-0" />
                  <span>Preferences &amp; Cloud Backup</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Split: Left Navigation Rail + Content Canvas */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Navigation Sidebar */}
        <aside className="w-[220px] shrink-0 bg-[#1e1e1e] border-r border-[#2b2b2e] flex flex-col justify-between py-5 px-4 overflow-y-auto">
          <div className="space-y-6">
            {/* Primary Action Buttons */}
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => onNewFile('custom')}
                className="w-full py-2 px-4 rounded-full bg-[#1473e6] hover:bg-[#0d66d0] text-white text-[13px] font-semibold transition-colors whitespace-nowrap"
              >
                New file
              </button>
              <button
                type="button"
                onClick={onOpenFilePicker}
                className="w-full py-1.5 px-4 rounded-full text-left text-[#d1d5db] hover:text-white hover:bg-[#2a2b2f] text-[13px] font-medium transition-colors whitespace-nowrap"
              >
                Open
              </button>
            </div>

            {/* Primary Navigation */}
            <nav className="space-y-1">
              <button
                type="button"
                onClick={() => setNav('home')}
                className={`w-full flex items-center gap-3 px-3 py-2 rounded-md text-[13px] transition-colors whitespace-nowrap ${
                  nav === 'home' ? 'bg-[#323236] text-white font-medium' : 'text-[#b5b8c0] hover:bg-[#28282c] hover:text-white'
                }`}
              >
                <Home className="w-4 h-4 shrink-0" />
                <span>Home</span>
              </button>
              <button
                type="button"
                onClick={() => setNav('learn')}
                className={`w-full flex items-center gap-3 px-3 py-2 rounded-md text-[13px] transition-colors whitespace-nowrap ${
                  nav === 'learn' ? 'bg-[#323236] text-white font-medium' : 'text-[#b5b8c0] hover:bg-[#28282c] hover:text-white'
                }`}
              >
                <Lightbulb className="w-4 h-4 shrink-0" />
                <span>Learn</span>
              </button>
            </nav>

            {/* FILES Section */}
            <div className="space-y-1.5 pt-2 border-t border-[#2b2b2e]">
              <div className="px-3 pb-1 text-[11px] font-semibold tracking-wider text-[#8e9299]">
                FILES
              </div>
              <button
                type="button"
                onClick={() => setNav('your-files')}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-md text-[13px] transition-colors whitespace-nowrap ${
                  nav === 'your-files' ? 'bg-[#323236] text-white font-medium' : 'text-[#b5b8c0] hover:bg-[#28282c] hover:text-white'
                }`}
              >
                <span className="flex items-center gap-3">
                  <FileText className="w-4 h-4 shrink-0" />
                  <span>Your files</span>
                </span>
                <span className="text-[11px] text-[#8e9299] tabular-nums">{documents.length + recentProjects.length}</span>
              </button>
              <button
                type="button"
                onClick={() => setNav('shared')}
                className={`w-full flex items-center gap-3 px-3 py-2 rounded-md text-[13px] transition-colors whitespace-nowrap ${
                  nav === 'shared' ? 'bg-[#323236] text-white font-medium' : 'text-[#b5b8c0] hover:bg-[#28282c] hover:text-white'
                }`}
              >
                <Users className="w-4 h-4 shrink-0" />
                <span>Shared with you</span>
              </button>
              <button
                type="button"
                onClick={() => setNav('lightroom')}
                className={`w-full flex items-center gap-3 px-3 py-2 rounded-md text-[13px] transition-colors whitespace-nowrap ${
                  nav === 'lightroom' ? 'bg-[#323236] text-white font-medium' : 'text-[#b5b8c0] hover:bg-[#28282c] hover:text-white'
                }`}
              >
                <ImagePlus className="w-4 h-4 shrink-0" />
                <span>Lightroom photos</span>
              </button>
              <button
                type="button"
                onClick={() => setNav('deleted')}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-md text-[13px] transition-colors whitespace-nowrap ${
                  nav === 'deleted' ? 'bg-[#323236] text-white font-medium' : 'text-[#b5b8c0] hover:bg-[#28282c] hover:text-white'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Trash2 className="w-4 h-4 shrink-0" />
                  <span>Deleted</span>
                </span>
                {deletedDocuments.length > 0 && (
                  <span className="text-[11px] text-[#8e9299] tabular-nums">{deletedDocuments.length}</span>
                )}
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onEnterWorkspace()}
            className="w-full py-2 px-3 rounded-md bg-[#282a30] hover:bg-[#32353d] border border-[#3a3d45] text-[#e5e7eb] text-[12px] font-medium transition-colors whitespace-nowrap"
          >
            Continue to Editor
          </button>
        </aside>

        {/* Main Right Content Panel */}
        <main className="flex-1 bg-[#252526] overflow-y-auto px-8 py-7">
          <div className="max-w-[1160px] mx-auto space-y-7">
            {nav === 'home' && (
              <>
                {/* Suggestions Header */}
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <div className="relative flex items-center gap-2">
                      <h1 className="text-[16px] font-semibold text-white">Suggestions</h1>
                      <button
                        type="button"
                        onClick={() => setShowSuggestionInfo((v) => !v)}
                        title="About Suggestions"
                        className="text-[#8e9299] hover:text-white transition-colors"
                      >
                        <Info className="w-4 h-4" />
                      </button>
                      {showSuggestionInfo && (
                        <div className="absolute left-0 top-7 z-20 w-72 bg-[#1c1e24] border border-[#3a3d45] rounded-md p-2.5 text-[11px] text-[#cbd5e1] shadow-xl">
                          Curated Photoshop D feature highlights, retouching tools, and starter presets tailored to your workspace.
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => setShowSuggestions((v) => !v)}
                      className="flex items-center gap-1.5 text-[12px] text-[#b5b8c0] hover:text-white transition-colors"
                    >
                      {showSuggestions ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      <span>{showSuggestions ? 'Hide suggestions' : 'Show suggestions'}</span>
                    </button>
                  </div>

                  {/* Feature Spotlight Carousel Card */}
                  {showSuggestions && (
                    <div className="space-y-3">
                      <div className="relative bg-[#323235] border border-[#3e3e44] rounded-md overflow-hidden grid grid-cols-1 lg:grid-cols-12 min-h-[208px]">
                        <div className="lg:col-span-7 p-7 flex flex-col justify-between">
                          <div className="space-y-1.5">
                            <div className="text-[11px] text-[#9ca3af]">{activeSlide.kicker}</div>
                            <h2 className="text-[18px] font-semibold text-white leading-snug text-balance">
                              {activeSlide.title}
                            </h2>
                            <p className="text-[13px] text-[#b5b8c0] max-w-xl">
                              {activeSlide.subtitle}
                            </p>
                          </div>

                          <div className="flex items-center gap-4 pt-5">
                            <button
                              type="button"
                              onClick={activeSlide.onPrimary}
                              className="px-4 py-1.5 rounded-full border border-[#9ca3af] hover:border-white text-white text-[12px] font-medium transition-colors whitespace-nowrap"
                            >
                              {activeSlide.primaryActionLabel}
                            </button>
                            <button
                              type="button"
                              onClick={() => setNav('learn')}
                              className="text-[12px] font-medium text-[#d1d5db] hover:text-white transition-colors whitespace-nowrap"
                            >
                              Browse more
                            </button>
                          </div>
                        </div>

                        <div className="lg:col-span-5 relative min-h-[160px] bg-[#2a2a2e]">
                          {renderGraphicArtwork(activeSlide.palette)}
                        </div>

                        {/* Carousel Left / Right Buttons */}
                        <button
                          type="button"
                          onClick={() => setSlideIdx((i) => (i - 1 + slides.length) % slides.length)}
                          title="Previous suggestion"
                          className="absolute left-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-black/50 hover:bg-black/80 text-white flex items-center justify-center transition-colors"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setSlideIdx((i) => (i + 1) % slides.length)}
                          title="Next suggestion"
                          className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-black/50 hover:bg-black/80 text-white flex items-center justify-center transition-colors"
                        >
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {/* Carousel Pagination Dots */}
                      <div className="flex items-center justify-center gap-2">
                        {slides.map((s, idx) => (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => setSlideIdx(idx)}
                            aria-label={`Slide ${idx + 1}`}
                            className={`w-1.5 h-1.5 rounded-full transition-colors ${
                              idx === slideIdx ? 'bg-white' : 'bg-[#6b7280] hover:bg-[#9ca3af]'
                            }`}
                          />
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Large Drag & Drop Image Area (Matching Photoshop 2022 Screenshot) */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragOver(true);
                  }}
                  onDragLeave={() => setIsDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragOver(false);
                    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                      onDropFiles(e.dataTransfer.files);
                    }
                  }}
                  className={`border border-dashed rounded-md min-h-[218px] flex flex-col items-center justify-center p-8 text-center transition-colors ${
                    isDragOver
                      ? 'border-[#3b82f6] bg-[#1e3a8a]/20'
                      : 'border-[#52545a] bg-[#2a2a2d] hover:border-[#6e717a]'
                  }`}
                >
                  <svg
                    viewBox="0 0 64 56"
                    className="w-14 h-12 mb-3 text-[#b5b8c0]"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <rect x="6" y="10" width="44" height="32" rx="1.5" />
                    <path d="M12 6h42v30" strokeOpacity="0.55" />
                    <circle cx="40" cy="19" r="3" />
                    <path d="M10 37l11-11 9 8 7-6 9 9" />
                    <path d="M32 32v18M26 44l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  <p className="text-[15px] font-semibold text-white">
                    Drag and drop an image
                  </p>
                  <p className="text-[12px] text-[#b5b8c0] mt-1">
                    Or{' '}
                    <button
                      type="button"
                      onClick={() => dropInputRef.current?.click()}
                      className="text-[#4da3ff] hover:underline font-medium"
                    >
                      select one
                    </button>{' '}
                    from your computer to get started.
                  </p>
                </div>

                {/* Open & Recent Studio Documents */}
                <div className="space-y-3 pt-1">
                  <div className="flex items-center justify-between">
                    <h2 className="text-[14px] font-semibold text-white">Recent &amp; Open Documents</h2>
                    <button
                      type="button"
                      onClick={() => onNewFile('templates')}
                      className="text-[12px] text-[#4da3ff] hover:underline"
                    >
                      Browse all templates
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    {filteredOpenDocs.map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => onEnterWorkspace(d.id)}
                        className={`text-left p-3 rounded-md border transition-colors bg-[#2d2d30] hover:bg-[#35363a] ${
                          d.id === activeDocId ? 'border-[#3b82f6]/70' : 'border-[#3e3e44]'
                        }`}
                      >
                        <div className="h-24 rounded bg-[#181a1f] border border-[#323640] mb-2.5 flex items-center justify-center text-[11px] font-mono text-[#9ca3af] tabular-nums">
                          {d.width} × {d.height} px
                        </div>
                        <div className="text-[13px] font-medium text-white truncate">{d.name}</div>
                        <div className="text-[11px] text-[#9ca3af] mt-0.5 tabular-nums">
                          {d.layers.length} layers · {d.dpi} ppi
                        </div>
                      </button>
                    ))}
                    {filteredRecent.slice(0, Math.max(0, 4 - filteredOpenDocs.length)).map((rec) => (
                      <button
                        key={rec.id}
                        type="button"
                        onClick={() => onOpenRecent(rec)}
                        className="text-left p-3 rounded-md border border-[#3e3e44] bg-[#2d2d30] hover:bg-[#35363a] transition-colors"
                      >
                        <div className="h-24 rounded bg-[#181a1f] border border-[#323640] mb-2.5 flex items-center justify-center text-[11px] font-mono text-[#9ca3af] tabular-nums">
                          {rec.width} × {rec.height} px
                        </div>
                        <div className="text-[13px] font-medium text-white truncate">{rec.name}</div>
                        <div className="text-[11px] text-[#9ca3af] mt-0.5">
                          Saved {new Date(rec.updatedAt).toLocaleDateString()}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}

            {nav === 'learn' && (
              <div className="space-y-5">
                <div className="flex items-center justify-between">
                  <div>
                    <h1 className="text-[18px] font-semibold text-white">Learn Photoshop D</h1>
                    <p className="text-[13px] text-[#9ca3af] mt-0.5">
                      Launch any interactive workflow directly in the canvas workspace.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenAiStudio}
                    className="px-3.5 py-1.5 rounded-full bg-[#1473e6] hover:bg-[#0d66d0] text-white text-[12px] font-medium flex items-center gap-1.5"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    AI Studio Assistant
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {learnTutorials.map((item) => (
                    <div
                      key={item.title}
                      className="p-5 rounded-md bg-[#2d2d30] border border-[#3e3e44] flex flex-col justify-between gap-4"
                    >
                      <div>
                        <div className="text-[11px] text-[#9ca3af]">{item.duration}</div>
                        <h3 className="text-[15px] font-semibold text-white mt-1">{item.title}</h3>
                        <p className="text-[12px] text-[#b5b8c0] mt-1.5 leading-relaxed">{item.description}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onSelectToolAndEnter(item.tool)}
                        className="self-start px-3.5 py-1.5 rounded-full border border-[#9ca3af] hover:border-white text-[12px] text-white font-medium transition-colors"
                      >
                        Start tutorial in Editor
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {nav === 'your-files' && (
              <div className="space-y-5">
                <div className="flex items-center justify-between">
                  <div>
                    <h1 className="text-[18px] font-semibold text-white">Your files</h1>
                    <p className="text-[13px] text-[#9ca3af] mt-0.5">
                      Open studio tabs and saved projects stored locally in your browser.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={onOpenFilePicker}
                      className="px-3 py-1.5 rounded-full border border-[#4b5563] hover:border-white text-[12px] text-white flex items-center gap-1.5"
                    >
                      <FolderOpen className="w-3.5 h-3.5" /> Open from disk
                    </button>
                    <button
                      type="button"
                      onClick={() => onNewFile('custom')}
                      className="px-3 py-1.5 rounded-full bg-[#1473e6] hover:bg-[#0d66d0] text-white text-[12px] font-medium flex items-center gap-1.5"
                    >
                      <Plus className="w-3.5 h-3.5" /> New file
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {filteredOpenDocs.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => onEnterWorkspace(d.id)}
                      className="text-left p-4 rounded-md bg-[#2d2d30] border border-[#3e3e44] hover:border-[#3b82f6] transition-colors"
                    >
                      <div className="text-[14px] font-semibold text-white truncate">{d.name}</div>
                      <div className="text-[12px] text-[#9ca3af] font-mono tabular-nums mt-1">
                        {d.width} × {d.height} px · {d.dpi} ppi · {d.layers.length} layers
                      </div>
                    </button>
                  ))}
                  {filteredRecent.map((rec) => (
                    <button
                      key={rec.id}
                      type="button"
                      onClick={() => onOpenRecent(rec)}
                      className="text-left p-4 rounded-md bg-[#2d2d30] border border-[#3e3e44] hover:border-[#3b82f6] transition-colors"
                    >
                      <div className="text-[14px] font-semibold text-white truncate">{rec.name}</div>
                      <div className="text-[12px] text-[#9ca3af] font-mono tabular-nums mt-1">
                        {rec.width} × {rec.height} px · Saved {new Date(rec.updatedAt).toLocaleDateString()}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {nav === 'shared' && (
              <div className="space-y-5">
                <div>
                  <h1 className="text-[18px] font-semibold text-white">Shared with you &amp; Studio Templates</h1>
                  <p className="text-[13px] text-[#9ca3af] mt-0.5">
                    Ready-to-edit posters, social posts, business cards, banners, and brand templates.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {filteredTemplates.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => onSelectTemplate(tpl)}
                      className="text-left p-4 rounded-md bg-[#2d2d30] border border-[#3e3e44] hover:border-[#3b82f6] transition-colors"
                    >
                      <div className="text-[11px] text-[#9ca3af]">{tpl.category}</div>
                      <div className="text-[14px] font-semibold text-white mt-0.5">{tpl.name}</div>
                      <div className="text-[12px] text-[#b5b8c0] font-mono tabular-nums mt-2">
                        {tpl.width} × {tpl.height} px · {tpl.dpi} ppi
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {nav === 'lightroom' && (
              <div className="space-y-5">
                <div className="flex items-center justify-between">
                  <div>
                    <h1 className="text-[18px] font-semibold text-white">Lightroom photos</h1>
                    <p className="text-[13px] text-[#9ca3af] mt-0.5">
                      Open a studio backdrop photo or import photos directly from your computer.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenFilePicker}
                    className="px-3.5 py-1.5 rounded-full bg-[#1473e6] hover:bg-[#0d66d0] text-white text-[12px] font-medium"
                  >
                    Import Photo...
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {lightroomSamples.map((sample) => (
                    <button
                      key={sample.id}
                      type="button"
                      onClick={() => onCreateLightroomSample(sample.id)}
                      className="text-left rounded-md overflow-hidden bg-[#2d2d30] border border-[#3e3e44] hover:border-[#3b82f6] transition-colors"
                    >
                      <div className={`h-36 bg-gradient-to-br ${sample.gradient}`} />
                      <div className="p-3.5">
                        <div className="text-[13px] font-semibold text-white">{sample.title}</div>
                        <div className="text-[11px] text-[#9ca3af] font-mono tabular-nums mt-0.5">{sample.dimensions}</div>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {nav === 'deleted' && (
              <div className="space-y-5">
                <div className="flex items-center justify-between">
                  <div>
                    <h1 className="text-[18px] font-semibold text-white">Deleted</h1>
                    <p className="text-[13px] text-[#9ca3af] mt-0.5">
                      Recently closed or deleted documents from this session can be restored here.
                    </p>
                  </div>
                  {deletedDocuments.length > 0 && (
                    <button
                      type="button"
                      onClick={onEmptyDeleted}
                      className="px-3.5 py-1.5 rounded-full border border-red-500/60 text-red-300 hover:bg-red-950/40 text-[12px]"
                    >
                      Empty Deleted
                    </button>
                  )}
                </div>

                {deletedDocuments.length === 0 ? (
                  <div className="p-10 rounded-md border border-dashed border-[#4b5563] text-center text-[13px] text-[#9ca3af]">
                    No deleted files. Closed documents from the workspace tab bar appear here for recovery.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {deletedDocuments.map((doc) => (
                      <div
                        key={doc.id}
                        className="p-4 rounded-md bg-[#2d2d30] border border-[#3e3e44] flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="text-[14px] font-medium text-white truncate">{doc.name}</div>
                          <div className="text-[11px] text-[#9ca3af] font-mono tabular-nums mt-0.5">
                            {doc.width} × {doc.height} px
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onRestoreDeleted(doc.id)}
                          className="px-3 py-1 rounded-full bg-[#1473e6] hover:bg-[#0d66d0] text-white text-[12px] flex items-center gap-1 shrink-0"
                        >
                          <RotateCcw className="w-3 h-3" /> Restore
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </main>
      </div>

      {/* Suggestion Article Quick Modal */}
      {articleModal && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="bg-[#24262b] border border-[#3a3d45] rounded-lg max-w-lg w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="text-[11px] text-[#9ca3af]">{articleModal.kicker}</div>
                <h3 className="text-[17px] font-semibold text-white mt-0.5">{articleModal.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setArticleModal(null)}
                className="text-[#9ca3af] hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[13px] text-[#d1d5db] leading-relaxed">
              {articleModal.subtitle} Use the left toolbar flyouts (press and hold any tool icon) for selection, cropping, healing, clone stamping, Bezier pen paths, and shape drawing, or double-click any layer to open the Layer Styles (fx) studio.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setArticleModal(null)}
                className="px-4 py-1.5 rounded-full bg-[#32343a] text-[#d1d5db] hover:text-white text-[12px]"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  setArticleModal(null);
                  onEnterWorkspace();
                }}
                className="px-4 py-1.5 rounded-full bg-[#1473e6] hover:bg-[#0d66d0] text-white text-[12px] font-medium"
              >
                Open Workspace
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
