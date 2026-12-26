import { PixelBuffer, TextData, TextWarpType, VectorPath } from './types';

export interface WarpStyleOption {
  id: TextWarpType;
  label: string;
}

export const TEXT_WARP_STYLES: WarpStyleOption[] = [
  { id: 'none', label: 'None' },
  { id: 'arc', label: 'Arc' },
  { id: 'arc-lower', label: 'Arc Lower' },
  { id: 'arc-upper', label: 'Arc Upper' },
  { id: 'arch', label: 'Arch' },
  { id: 'bulge', label: 'Bulge' },
  { id: 'shell-lower', label: 'Shell Lower' },
  { id: 'shell-upper', label: 'Shell Upper' },
  { id: 'flag', label: 'Flag' },
  { id: 'wave', label: 'Wave' },
  { id: 'fish', label: 'Fish' },
  { id: 'rise', label: 'Rise' },
  { id: 'fisheye', label: 'Fisheye' },
  { id: 'inflate', label: 'Inflate' },
  { id: 'squeeze', label: 'Squeeze' },
  { id: 'twist', label: 'Twist' },
  { id: 'custom', label: 'Custom Warp' },
];

export type FontCategory =
  | 'english-sans'
  | 'english-serif'
  | 'english-script'
  | 'english-display'
  | 'english-mono'
  | 'bengali'
  | 'hindi'
  | 'unicode';

export interface FontEntry {
  family: string;
  category: FontCategory;
  sample: string;
  google?: boolean;
  weights?: string;
  source?: 'custom' | 'local' | 'builtin';
  isVariable?: boolean;
  axes?: string[];
  availableStyles?: string[];
}

export interface StoredCustomFont {
  family: string;
  data: ArrayBuffer;
  category: FontCategory;
  sample: string;
  addedAt: number;
  isVariable?: boolean;
  axes?: string[];
}

export interface FontDownloadSite {
  name: string;
  url: string;
  language: 'English' | 'Bengali' | 'Hindi' | 'Both';
  note: string;
}

export const FONT_DOWNLOAD_SITES: FontDownloadSite[] = [
  { name: 'Google Fonts (English, বাংলা & हिन्दी)', url: 'https://fonts.google.com/?subset=bengali', language: 'Both', note: 'Free open-source fonts (Bengali, Hindi, English)' },
  { name: 'Lipighor (লিপিঘর)', url: 'https://lipighor.com/', language: 'Bengali', note: 'Stylish Bangla Unicode & ANSI fonts' },
  { name: 'FontBD (ফন্টবিডি)', url: 'https://fontbd.com/', language: 'Bengali', note: 'Popular Bengali stylish & poster fonts' },
  { name: 'FreeBanglaFont', url: 'https://www.freebanglafont.com/', language: 'Bengali', note: 'Large Bangla font collection' },
  { name: 'OmicronLab Bengali Fonts', url: 'https://www.omicronlab.com/bangla-fonts.html', language: 'Bengali', note: 'Kalpurush, Siyam Rupali & Nikosh' },
  { name: 'Ekushey Fonts', url: 'https://ekushey.org/fonts/', language: 'Bengali', note: 'Classic Unicode Bengali fonts' },
  { name: 'Google Fonts Devanagari (हिन्दी)', url: 'https://fonts.google.com/?subset=devanagari', language: 'Hindi', note: 'Noto Sans Devanagari, Hind, Kalam & Teko' },
  { name: 'DaFont', url: 'https://www.dafont.com/', language: 'English', note: 'Script, calligraphy, display & retro' },
  { name: 'FontSpace', url: 'https://www.fontspace.com/', language: 'English', note: 'Free stylish & decorative fonts' },
  { name: 'Font Squirrel', url: 'https://www.fontsquirrel.com/', language: 'English', note: 'Commercial-free pro fonts' },
];

export const FONT_CATALOG: FontEntry[] = [
  // Bengali Stylish Fonts (Google Fonts + Classic Downloadable Fallbacks)
  { family: 'Hind Siliguri', category: 'bengali', sample: 'বাংলা সুন্দর', google: true, weights: '400;500;600;700' },
  { family: 'Noto Sans Bengali', category: 'bengali', sample: 'বাংলা ফন্ট', google: true, weights: '400;500;600;700' },
  { family: 'Noto Serif Bengali', category: 'bengali', sample: 'বাংলা সাহিত্য', google: true, weights: '400;600;700' },
  { family: 'Galada', category: 'bengali', sample: 'স্টাইলিশ বাংলা', google: true, weights: '400' },
  { family: 'Baloo Da 2', category: 'bengali', sample: 'বোল্ড বাংলা', google: true, weights: '400;600;700;800' },
  { family: 'Alkatra', category: 'bengali', sample: 'ডিজাইন বাংলা', google: true, weights: '400;600;700' },
  { family: 'Atma', category: 'bengali', sample: 'হাতে লেখা বাংলা', google: true, weights: '400;600;700' },
  { family: 'Mina', category: 'bengali', sample: 'আধুনিক বাংলা', google: true, weights: '400;700' },
  { family: 'Anek Bangla', category: 'bengali', sample: 'পোস্টার বাংলা', google: true, weights: '400;600;700' },
  { family: 'Tiro Bangla', category: 'bengali', sample: 'ক্লাসিক বাংলা', google: true, weights: '400' },
  { family: 'Kalpurush', category: 'bengali', sample: 'কালপুরুষ বাংলা' },
  { family: 'SolaimanLipi', category: 'bengali', sample: 'সোলাইমানলিপি' },
  { family: 'Siyam Rupali', category: 'bengali', sample: 'সিয়াম রূপালী' },
  { family: 'Nikosh', category: 'bengali', sample: 'নিকষ বাংলা' },
  { family: 'SutonnyMJ', category: 'bengali', sample: 'সুতন্নী এমজে' },
  { family: 'Li Ador Noirrit', category: 'bengali', sample: 'আদর নৈঋত' },
  { family: 'Bornomala', category: 'bengali', sample: 'বর্ণমালা বাংলা' },
  { family: 'Shonar Bangla', category: 'bengali', sample: 'সোনার বাংলা' },
  { family: 'Vrinda', category: 'bengali', sample: 'বৃন্দা বাংলা' },

  // Hindi / Devanagari Stylish & Editorial Fonts
  { family: 'Noto Sans Devanagari', category: 'hindi', sample: 'हिन्दी सुंदर', google: true, weights: '400;500;600;700', isVariable: true },
  { family: 'Noto Serif Devanagari', category: 'hindi', sample: 'हिन्दी साहित्य', google: true, weights: '400;600;700' },
  { family: 'Hind', category: 'hindi', sample: 'हिन्द क्लीन', google: true, weights: '400;500;600;700' },
  { family: 'Teko', category: 'hindi', sample: 'टेको पोस्टर', google: true, weights: '400;600;700' },
  { family: 'Rozha One', category: 'hindi', sample: 'रोज़ा हेडलाइन', google: true, weights: '400' },
  { family: 'Kalam', category: 'hindi', sample: 'कलम लिखावट', google: true, weights: '400;700' },
  { family: 'Tiro Devanagari Hindi', category: 'hindi', sample: 'तिरो देवनागरी', google: true, weights: '400' },
  { family: 'Mangal', category: 'hindi', sample: 'मंगल हिन्दी' },
  { family: 'Aparajita', category: 'hindi', sample: 'अपराजिता हिन्दी' },

  // Multi-script Unicode System Fonts
  { family: 'Noto Sans', category: 'unicode', sample: 'Unicode Aa বাংলা हिन्दी', google: true, weights: '400;500;600;700', isVariable: true },
  { family: 'Nirmala UI', category: 'unicode', sample: 'Nirmala বাংলা हिन्दी' },
  { family: 'Segoe UI', category: 'unicode', sample: 'Segoe UI Windows' },

  // English Sans / Modern
  { family: 'Plus Jakarta Sans', category: 'english-sans', sample: 'Modern Sans', google: true, weights: '400;500;600;700' },
  { family: 'Poppins', category: 'english-sans', sample: 'Poppins Aa', google: true, weights: '400;600;700' },
  { family: 'Montserrat', category: 'english-sans', sample: 'Montserrat', google: true, weights: '400;600;700' },
  { family: 'Inter', category: 'english-sans', sample: 'Inter Clean', google: true, weights: '400;600;700' },
  { family: 'Roboto', category: 'english-sans', sample: 'Roboto Aa', google: true, weights: '400;500;700' },
  { family: 'Open Sans', category: 'english-sans', sample: 'Open Sans', google: true, weights: '400;600;700' },
  { family: 'Lato', category: 'english-sans', sample: 'Lato Style', google: true, weights: '400;700' },
  { family: 'Raleway', category: 'english-sans', sample: 'Raleway Thin', google: true, weights: '400;600;700' },
  { family: 'DM Sans', category: 'english-sans', sample: 'DM Sans Aa', google: true, weights: '400;600;700' },
  { family: 'Outfit', category: 'english-sans', sample: 'Outfit Bold', google: true, weights: '400;600;700' },
  { family: 'Space Grotesk', category: 'english-sans', sample: 'Space Grotesk', google: true, weights: '400;600;700' },
  { family: 'Syne', category: 'english-sans', sample: 'Syne Studio', google: true, weights: '400;600;700' },
  { family: 'Sora', category: 'english-sans', sample: 'Sora Sharp', google: true, weights: '400;600;700' },
  { family: 'Nunito', category: 'english-sans', sample: 'Nunito Soft', google: true, weights: '400;600;700' },
  { family: 'Quicksand', category: 'english-sans', sample: 'Quicksand', google: true, weights: '400;600;700' },
  { family: 'Arial', category: 'english-sans', sample: 'Arial System' },
  { family: 'Helvetica', category: 'english-sans', sample: 'Helvetica' },
  { family: 'Verdana', category: 'english-sans', sample: 'Verdana' },
  { family: 'Trebuchet MS', category: 'english-sans', sample: 'Trebuchet' },

  // English Serif / Luxury Editorial
  { family: 'Playfair Display', category: 'english-serif', sample: 'Playfair Luxury', google: true, weights: '400;600;700' },
  { family: 'Cinzel', category: 'english-serif', sample: 'CINZEL ROYAL', google: true, weights: '400;600;700' },
  { family: 'Cormorant Garamond', category: 'english-serif', sample: 'Cormorant', google: true, weights: '400;600;700' },
  { family: 'Merriweather', category: 'english-serif', sample: 'Merriweather', google: true, weights: '400;700' },
  { family: 'Lora', category: 'english-serif', sample: 'Lora Editorial', google: true, weights: '400;600;700' },
  { family: 'DM Serif Display', category: 'english-serif', sample: 'DM Serif', google: true, weights: '400' },
  { family: 'Bodoni Moda', category: 'english-serif', sample: 'Bodoni Vogue', google: true, weights: '400;600;700' },
  { family: 'Abril Fatface', category: 'english-serif', sample: 'Abril Poster', google: true, weights: '400' },
  { family: 'EB Garamond', category: 'english-serif', sample: 'EB Garamond', google: true, weights: '400;600;700' },
  { family: 'Georgia', category: 'english-serif', sample: 'Georgia Classic' },
  { family: 'Times New Roman', category: 'english-serif', sample: 'Times Classic' },
  { family: 'Palatino Linotype', category: 'english-serif', sample: 'Palatino' },

  // English Stylish Script / Calligraphy / Handwriting
  { family: 'Great Vibes', category: 'english-script', sample: 'Great Vibes', google: true, weights: '400' },
  { family: 'Dancing Script', category: 'english-script', sample: 'Dancing Script', google: true, weights: '400;600;700' },
  { family: 'Pacifico', category: 'english-script', sample: 'Pacifico Wave', google: true, weights: '400' },
  { family: 'Lobster', category: 'english-script', sample: 'Lobster Bold', google: true, weights: '400' },
  { family: 'Allura', category: 'english-script', sample: 'Allura Script', google: true, weights: '400' },
  { family: 'Alex Brush', category: 'english-script', sample: 'Alex Brush', google: true, weights: '400' },
  { family: 'Sacramento', category: 'english-script', sample: 'Sacramento', google: true, weights: '400' },
  { family: 'Caveat', category: 'english-script', sample: 'Caveat Hand', google: true, weights: '400;600;700' },
  { family: 'Satisfy', category: 'english-script', sample: 'Satisfy Flow', google: true, weights: '400' },
  { family: 'Kaushan Script', category: 'english-script', sample: 'Kaushan', google: true, weights: '400' },
  { family: 'Courgette', category: 'english-script', sample: 'Courgette', google: true, weights: '400' },
  { family: 'Parisienne', category: 'english-script', sample: 'Parisienne', google: true, weights: '400' },
  { family: 'Pinyon Script', category: 'english-script', sample: 'Pinyon Royal', google: true, weights: '400' },
  { family: 'Yellowtail', category: 'english-script', sample: 'Yellowtail', google: true, weights: '400' },
  { family: 'Cookie', category: 'english-script', sample: 'Cookie Sweet', google: true, weights: '400' },
  { family: 'Tangerine', category: 'english-script', sample: 'Tangerine', google: true, weights: '400;700' },

  // English Display / Bold / Poster / Retro
  { family: 'Anton', category: 'english-display', sample: 'ANTON IMPACT', google: true, weights: '400' },
  { family: 'Bebas Neue', category: 'english-display', sample: 'BEBAS POSTER', google: true, weights: '400' },
  { family: 'Oswald', category: 'english-display', sample: 'OSWALD HEADLINE', google: true, weights: '400;600;700' },
  { family: 'Archivo Black', category: 'english-display', sample: 'ARCHIVO', google: true, weights: '400' },
  { family: 'Righteous', category: 'english-display', sample: 'Righteous', google: true, weights: '400' },
  { family: 'Permanent Marker', category: 'english-display', sample: 'Marker Bold', google: true, weights: '400' },
  { family: 'Bangers', category: 'english-display', sample: 'BANGERS!', google: true, weights: '400' },
  { family: 'Fredoka', category: 'english-display', sample: 'Fredoka Fun', google: true, weights: '400;600;700' },
  { family: 'Alfa Slab One', category: 'english-display', sample: 'Alfa Slab', google: true, weights: '400' },
  { family: 'Bungee', category: 'english-display', sample: 'BUNGEE', google: true, weights: '400' },
  { family: 'Orbitron', category: 'english-display', sample: 'ORBITRON', google: true, weights: '400;600;700' },
  { family: 'Russo One', category: 'english-display', sample: 'RUSSO ONE', google: true, weights: '400' },
  { family: 'Cinzel Decorative', category: 'english-display', sample: 'DECORATIVE', google: true, weights: '400;700' },
  { family: 'Impact', category: 'english-display', sample: 'IMPACT' },
  { family: 'Arial Black', category: 'english-display', sample: 'Arial Black' },
  { family: 'Comic Sans MS', category: 'english-display', sample: 'Comic Sans' },

  // Monospace / Tech
  { family: 'JetBrains Mono', category: 'english-mono', sample: 'Mono 0123', google: true, weights: '400;500;600' },
  { family: 'Fira Code', category: 'english-mono', sample: 'Fira Code', google: true, weights: '400;600;700' },
  { family: 'Space Mono', category: 'english-mono', sample: 'Space Mono', google: true, weights: '400;700' },
  { family: 'IBM Plex Mono', category: 'english-mono', sample: 'IBM Mono', google: true, weights: '400;600;700' },
  { family: 'Courier New', category: 'english-mono', sample: 'Courier' },
];

export const PHOTOSHOP_FONT_FAMILIES = FONT_CATALOG.map((f) => f.family);

const loadedGoogleFonts = new Set<string>();

export function ensureFontLoaded(family: string): void {
  if (typeof document === 'undefined' || loadedGoogleFonts.has(family)) return;
  const entry = FONT_CATALOG.find((f) => f.family.toLowerCase() === family.toLowerCase());
  if (!entry || !entry.google) return;
  loadedGoogleFonts.add(family);
  const spec = entry.weights ? `${entry.family.replace(/ /g, '+')}:wght@${entry.weights}` : entry.family.replace(/ /g, '+');
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = `https://fonts.googleapis.com/css2?family=${spec}&display=swap`;
  document.head.appendChild(link);
}

const FONTS_DB_NAME = 'photoshop_d_fonts_db';
const FONTS_STORE_NAME = 'fonts';

const BENGALI_NAME_PATTERN =
  /[\u0980-\u09FF]|bangla|bengali|\bbeng\b|lipi|kalpurush|solaiman|nikosh|siyam|sutonny|bijoy|bornomala|siliguri|galada|baloo da|atma|mina|anek bangla|alkatra|tiro bangla|ador|noirrit|mukti|vrinda|ekushey|shonar|charu|chandan|pondit|ruposhi|lohit bengali|kongsho|boshonto|mayabi|dhansiri|shurjo|kotha|kobita|akshar|amar|desh|shree|taka|chitra|bangladesh|kolkata|dhaka|^li\s/i;

const HINDI_NAME_PATTERN =
  /[\u0900-\u097F]|hindi|devanagari|mangal|aparajita|kokila|utsaah|kruti|chanakya|rozha|kalam|teko|\bhind\b|lohit devanagari|tiro devanagari/i;

const UNICODE_NAME_PATTERN =
  /unicode|nirmala|segoe ui|noto sans(?! bengali| devanagari)|arial unicode|kohinoor/i;

const SCRIPT_NAME_PATTERN =
  /script|hand|brush|callig|signature|cursive|pacifico|lobster|vibes|dancing|italic/i;

export function detectFontCategory(name: string): { category: FontCategory; sample: string } {
  if (BENGALI_NAME_PATTERN.test(name)) {
    return { category: 'bengali', sample: 'বাংলা যুক্তাক্ষর সুন্দর' };
  }
  if (HINDI_NAME_PATTERN.test(name)) {
    return { category: 'hindi', sample: 'हिन्दी संयुक्त अक्षर' };
  }
  if (UNICODE_NAME_PATTERN.test(name)) {
    return { category: 'unicode', sample: 'Unicode বাংলা हिन्दी' };
  }
  if (SCRIPT_NAME_PATTERN.test(name)) {
    return { category: 'english-script', sample: 'Stylish Aa' };
  }
  return { category: 'english-display', sample: 'Stylish Aa' };
}

/**
 * Inspect OpenType/TrueType binary tables for the 'fvar' Variable Font axis table.
 */
export function detectVariableFontAxes(buffer: ArrayBuffer): { isVariable: boolean; axes: string[] } {
  if (buffer.byteLength < 12) return { isVariable: false, axes: [] };
  try {
    const view = new DataView(buffer);
    const sfntTag = view.getUint32(0, false);
    const isSfnt = sfntTag === 0x00010000 || sfntTag === 0x4f54544f || sfntTag === 0x74727565;
    if (!isSfnt) return { isVariable: false, axes: [] };
    const numTables = view.getUint16(4, false);
    const maxTables = Math.min(numTables, Math.floor((buffer.byteLength - 12) / 16));
    let fvarOffset = 0;
    let fvarLength = 0;
    for (let i = 0; i < maxTables; i++) {
      const recOff = 12 + i * 16;
      const tag =
        String.fromCharCode(view.getUint8(recOff), view.getUint8(recOff + 1), view.getUint8(recOff + 2), view.getUint8(recOff + 3));
      if (tag === 'fvar') {
        fvarOffset = view.getUint32(recOff + 8, false);
        fvarLength = view.getUint32(recOff + 12, false);
        break;
      }
    }
    if (!fvarOffset || fvarOffset + 16 > buffer.byteLength || fvarLength < 16) {
      return { isVariable: false, axes: [] };
    }
    const axesArrayOffset = fvarOffset + view.getUint16(fvarOffset + 4, false);
    const axisCount = view.getUint16(fvarOffset + 8, false);
    const axisSize = view.getUint16(fvarOffset + 10, false);
    const axes: string[] = [];
    for (let a = 0; a < axisCount; a++) {
      const aOff = axesArrayOffset + a * axisSize;
      if (aOff + 4 > buffer.byteLength) break;
      axes.push(
        String.fromCharCode(view.getUint8(aOff), view.getUint8(aOff + 1), view.getUint8(aOff + 2), view.getUint8(aOff + 3))
      );
    }
    return { isVariable: axes.length > 0, axes };
  } catch {
    return { isVariable: false, axes: [] };
  }
}

function openFontsDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(FONTS_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(FONTS_STORE_NAME)) {
        db.createObjectStore(FONTS_STORE_NAME, { keyPath: 'family' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open fonts DB'));
  });
}

async function saveCustomFontToDB(record: StoredCustomFont): Promise<void> {
  const db = await openFontsDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(FONTS_STORE_NAME, 'readwrite');
    tx.objectStore(FONTS_STORE_NAME).put(record);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Failed to save font'));
    };
  });
}

async function loadCustomFontsFromDB(): Promise<StoredCustomFont[]> {
  const db = await openFontsDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(FONTS_STORE_NAME, 'readonly');
    const req = tx.objectStore(FONTS_STORE_NAME).getAll();
    req.onsuccess = () => {
      db.close();
      resolve((req.result as StoredCustomFont[]) || []);
    };
    req.onerror = () => {
      db.close();
      reject(req.error || new Error('Failed to load fonts'));
    };
  });
}

export async function deleteCustomFontFromDB(family: string): Promise<void> {
  try {
    const db = await openFontsDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(FONTS_STORE_NAME, 'readwrite');
      tx.objectStore(FONTS_STORE_NAME).delete(family);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error || new Error('Failed to delete font'));
      };
    });
  } catch {
    // Ignore storage errors
  }
  if (typeof document !== 'undefined' && document.fonts) {
    document.fonts.forEach((face) => {
      if (face.family.replace(/^["']|["']$/g, '') === family) {
        document.fonts.delete(face);
      }
    });
  }
}

export async function registerCustomFontFile(file: File): Promise<FontEntry> {
  const rawName = file.name.replace(/\.(ttf|otf|woff2?|eot)$/i, '').replace(/[_-]+/g, ' ').trim();
  const familyName = rawName || `CustomFont${Date.now()}`;
  const buffer = await file.arrayBuffer();
  const varInfo = detectVariableFontAxes(buffer);
  const face = new FontFace(familyName, buffer.slice(0));
  const loaded = await face.load();
  document.fonts.add(loaded);
  const { category, sample } = detectFontCategory(familyName);
  try {
    await saveCustomFontToDB({
      family: familyName,
      data: buffer.slice(0),
      category,
      sample,
      addedAt: Date.now(),
      isVariable: varInfo.isVariable,
      axes: varInfo.axes,
    });
  } catch {
    // Font still works in the current session if storage quota is blocked
  }
  return {
    family: familyName,
    category,
    sample,
    source: 'custom',
    isVariable: varInfo.isVariable,
    axes: varInfo.axes,
  };
}

export async function hydrateStoredCustomFonts(): Promise<FontEntry[]> {
  if (typeof document === 'undefined') return [];
  try {
    const records = await loadCustomFontsFromDB();
    records.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
    const loadedEntries: FontEntry[] = [];
    for (const rec of records) {
      try {
        const face = new FontFace(rec.family, rec.data.slice(0));
        const loaded = await face.load();
        document.fonts.add(loaded);
        loadedEntries.push({
          family: rec.family,
          category: rec.category,
          sample: rec.sample,
          source: 'custom',
          isVariable: rec.isVariable,
          axes: rec.axes,
        });
      } catch {
        // Skip corrupted stored font records
      }
    }
    return loadedEntries;
  } catch {
    return [];
  }
}

export interface DesktopFontBridge {
  listSystemFonts?: () => Promise<Array<{ family: string; style?: string; fullName?: string }>>;
}

export async function queryInstalledLocalFonts(): Promise<{
  fonts: FontEntry[];
  status: 'ok' | 'unsupported' | 'denied';
  sourceType: 'bridge' | 'browser-api' | 'none';
}> {
  if (typeof window === 'undefined') return { fonts: [], status: 'unsupported', sourceType: 'none' };
  const win = window as unknown as {
    __PHOTOSHOP_D_BRIDGE__?: DesktopFontBridge;
    queryLocalFonts?: () => Promise<Array<{ family: string; style?: string; fullName?: string }>>;
  };

  let raw: Array<{ family: string; style?: string; fullName?: string }> = [];
  let sourceType: 'bridge' | 'browser-api' | 'none' = 'none';

  if (typeof win.__PHOTOSHOP_D_BRIDGE__?.listSystemFonts === 'function') {
    try {
      raw = await win.__PHOTOSHOP_D_BRIDGE__.listSystemFonts();
      sourceType = 'bridge';
    } catch {
      raw = [];
    }
  }

  if (sourceType === 'none') {
    if (typeof win.queryLocalFonts !== 'function') {
      return { fonts: [], status: 'unsupported', sourceType: 'none' };
    }
    try {
      raw = await win.queryLocalFonts();
      sourceType = 'browser-api';
    } catch {
      return { fonts: [], status: 'denied', sourceType: 'none' };
    }
  }

  const builtinSet = new Set<string>(FONT_CATALOG.map((f) => f.family.toLowerCase()));
  const grouped = new Map<string, { family: string; styles: Set<string>; isVar: boolean }>();
  for (const item of raw) {
    const fam = (item.family || '').trim();
    if (!fam) continue;
    const key = fam.toLowerCase();
    const existing = grouped.get(key) ?? { family: fam, styles: new Set<string>(), isVar: false };
    if (item.style) {
      existing.styles.add(item.style);
      if (/var/i.test(item.style) || /var/i.test(item.fullName || '')) {
        existing.isVar = true;
      }
    }
    grouped.set(key, existing);
  }

  const result: FontEntry[] = [];
  for (const [key, info] of grouped.entries()) {
    if (builtinSet.has(key)) continue;
    const { category, sample } = detectFontCategory(info.family);
    result.push({
      family: info.family,
      category,
      sample,
      source: 'local',
      isVariable: info.isVar,
      availableStyles: Array.from(info.styles),
    });
  }
  result.sort((a, b) => a.family.localeCompare(b.family));
  return { fonts: result, status: 'ok', sourceType };
}

const FRACTION_MAP: Record<string, string> = {
  '1/2': '½',
  '1/3': '⅓',
  '2/3': '⅔',
  '1/4': '¼',
  '3/4': '¾',
  '1/5': '⅕',
  '2/5': '⅖',
  '3/5': '⅗',
  '4/5': '⅘',
  '1/6': '⅙',
  '5/6': '⅚',
  '1/8': '⅛',
  '3/8': '⅜',
  '5/8': '⅝',
  '7/8': '⅞',
};

export function formatTextForRender(
  rawText: string,
  textData: Pick<TextData, 'allCaps' | 'smallCaps' | 'otFractions' | 'otOrdinals' | 'otLigatures'>
): string {
  let out = rawText;
  if (textData.otFractions) {
    out = out.replace(/\b(\d+\/\d+)\b/g, (m) => FRACTION_MAP[m] ?? m);
  }
  if (textData.otOrdinals) {
    out = out
      .replace(/\b(\d+)st\b/gi, '$1ˢᵗ')
      .replace(/\b(\d+)nd\b/gi, '$1ⁿᵈ')
      .replace(/\b(\d+)rd\b/gi, '$1ʳᵈ')
      .replace(/\b(\d+)th\b/gi, '$1ᵗʰ');
  }
  if (textData.otLigatures) {
    out = out.replace(/ffi/g, 'ﬃ').replace(/ffl/g, 'ﬄ').replace(/fi/g, 'ﬁ').replace(/fl/g, 'ﬂ');
  }
  if (textData.allCaps || textData.smallCaps) {
    out = out.toUpperCase();
  }
  return out;
}

export function buildFontString(
  textData: Pick<TextData, 'italic' | 'fontWeight' | 'fontSize' | 'fontFamily' | 'smallCaps' | 'superscript' | 'subscript'>
): string {
  const scale = textData.superscript || textData.subscript ? 0.583 : textData.smallCaps ? 0.82 : 1;
  const effectiveSize = Math.max(6, Math.round(textData.fontSize * scale));
  return `${textData.italic ? 'italic ' : ''}${textData.fontWeight} ${effectiveSize}px "${textData.fontFamily}", "Hind Siliguri", "Noto Sans Bengali", "Noto Sans Devanagari", "Nirmala UI", "Plus Jakarta Sans", sans-serif`;
}

function evalInverseWarpInto(
  warp: TextWarpType,
  bendPct: number,
  hDistortPct: number,
  vDistortPct: number,
  axis: 'horizontal' | 'vertical',
  uIn: number,
  vIn: number,
  halfW: number,
  halfH: number,
  outPair: Float64Array
): void {
  const k = Math.max(-1, Math.min(1, bendPct / 100));
  const h = Math.max(-1, Math.min(1, hDistortPct / 100));
  const vDist = Math.max(-1, Math.min(1, vDistortPct / 100));

  const u = axis === 'vertical' ? vIn : uIn;
  const v = axis === 'vertical' ? uIn : vIn;
  const hw = Math.max(8, axis === 'vertical' ? halfH : halfW);
  const hh = Math.max(8, axis === 'vertical' ? halfW : halfH);

  let su = u;
  let sv = v;

  switch (warp) {
    case 'none':
      break;

    case 'arc': {
      if (Math.abs(k) > 0.005) {
        const theta = k * Math.PI * 0.78;
        const R = hw / Math.max(0.05, Math.abs(theta / 2));
        const sign = k >= 0 ? 1 : -1;
        const sag = R - Math.sqrt(Math.max(0, R * R - hw * hw));
        const centerOffsetY = -sign * sag * 0.35;
        const dx = u * hw;
        const dy = v * hh - centerOffsetY;
        const cy = sign * R;
        const r = Math.hypot(dx, dy - cy);
        const alpha = Math.atan2(dx, sign > 0 ? cy - dy : dy - cy);
        su = (alpha * R) / hw;
        sv = (sign > 0 ? R - r : r - R) / hh;
      }
      break;
    }

    case 'arc-lower': {
      const drop = k * (1 - u * u) * 0.9;
      const vTop = -1;
      const vBot = 1 + drop;
      sv = -1 + (2 * (v - vTop)) / Math.max(0.18, vBot - vTop);
      break;
    }

    case 'arc-upper': {
      const lift = k * (1 - u * u) * 0.9;
      const vTop = -1 - lift;
      const vBot = 1;
      sv = -1 + (2 * (v - vTop)) / Math.max(0.18, vBot - vTop);
      break;
    }

    case 'arch': {
      sv = v + k * (1 - u * u) * 0.85;
      break;
    }

    case 'bulge': {
      const scale = Math.max(0.2, 1 + k * (1 - u * u) * 0.78);
      sv = v / scale;
      break;
    }

    case 'shell-lower': {
      const uScale = Math.max(0.25, 1 + (v + 1) * 0.5 * k * 0.34);
      const vTop = -1;
      const vBot = 1 + k * (1 - u * u) * 0.92;
      su = u / uScale;
      sv = -1 + (2 * (v - vTop)) / Math.max(0.2, vBot - vTop);
      break;
    }

    case 'shell-upper': {
      const uScale = Math.max(0.25, 1 + (1 - v) * 0.5 * k * 0.34);
      const vTop = -1 - k * (1 - u * u) * 0.92;
      const vBot = 1;
      su = u / uScale;
      sv = -1 + (2 * (v - vTop)) / Math.max(0.2, vBot - vTop);
      break;
    }

    case 'flag': {
      sv = v + k * Math.sin(u * Math.PI) * 0.75;
      break;
    }

    case 'wave': {
      sv = v + k * Math.sin(u * Math.PI * 1.15) * 0.72;
      su = u - k * 0.12 * Math.sin(v * Math.PI * 0.5);
      break;
    }

    case 'fish': {
      const profile = 0.65 * Math.cos((u + 0.25) * 1.7) - 0.26 * u + 0.38 * Math.pow(Math.max(0, u - 0.5), 1.4);
      const scale = Math.max(0.18, 1 + k * profile);
      sv = v / scale;
      break;
    }

    case 'rise': {
      // Photoshop Rise: smooth rising cubic S-curve from bottom-left to top-right
      // keeping vertical letter strokes upright and clamping edges to avoid curl-back.
      const uc = Math.max(-1, Math.min(1, u));
      const curve = 1.42 * uc - 0.42 * uc * uc * uc;
      const ampPx = Math.max(hh * 0.95, Math.min(hw * 0.38, hh * 4.5));
      sv = v + k * curve * (ampPx / hh);
      break;
    }

    case 'fisheye': {
      const r = Math.hypot(u, v);
      if (r < 1.4) {
        const factor = Math.max(0.25, 1 - k * 0.52 * Math.max(0, 1 - (r / 1.4) * (r / 1.4)));
        su = u * factor;
        sv = v * factor;
      }
      break;
    }

    case 'inflate': {
      const sx = Math.max(0.2, 1 + k * 0.42 * (1 - v * v));
      const sy = Math.max(0.2, 1 + k * 0.58 * (1 - u * u));
      su = u / sx;
      sv = v / sy;
      break;
    }

    case 'squeeze': {
      const sx = Math.max(0.2, 1 - k * 0.42 * (1 - v * v));
      const sy = Math.max(0.2, 1 - k * 0.54 * (1 - u * u));
      su = u / sx;
      sv = v / sy;
      break;
    }

    case 'twist': {
      const r = Math.hypot(u, v);
      const angle = k * 1.15 * Math.max(0, 1 - r * 0.3);
      const cosA = Math.cos(-angle);
      const sinA = Math.sin(-angle);
      su = u * cosA - v * sinA;
      sv = u * sinA + v * cosA;
      break;
    }

    case 'custom': {
      // Photoshop Custom Warp: Dual harmonic asymmetric envelope with cubic swell & curvature
      const uc = Math.max(-1.5, Math.min(1.5, u));
      const vc = Math.max(-1.5, Math.min(1.5, v));
      const wave1 = Math.sin(uc * Math.PI * 0.95);
      const wave2 = Math.cos(vc * Math.PI * 0.85);
      const swell = 1 + k * 0.45 * (1 - uc * uc * 0.5);
      sv = (v + k * (wave1 * 0.65 + wave2 * 0.25 * uc)) / Math.max(0.2, swell);
      su = (u - k * 0.18 * wave2) / Math.max(0.25, 1 + k * 0.22 * vc);
      break;
    }
  }

  // Apply Photoshop Horizontal & Vertical Perspective Distortions
  if (Math.abs(h) > 0.005) {
    const hTaper = Math.max(0.32, 1 + h * 0.45 * u);
    sv = sv / hTaper;
    su = su / Math.max(0.35, 1 + h * 0.28 * su);
  }
  if (Math.abs(vDist) > 0.005) {
    const vTaper = Math.max(0.32, 1 + vDist * 0.45 * v);
    su = su / vTaper;
    sv = sv / Math.max(0.35, 1 + vDist * 0.28 * sv);
  }

  if (axis === 'vertical') {
    outPair[0] = sv;
    outPair[1] = su;
  } else {
    outPair[0] = su;
    outPair[1] = sv;
  }
}

const _warpPair = new Float64Array(2);

/**
 * Evaluate inverse warp coordinates (su, sv) in [-1, 1] space from destination (u, v).
 * Pure function usable in both Canvas rendering and Node unit tests.
 */
export function evalInverseWarp(
  warp: TextWarpType,
  bendPct: number,
  hDistortPct: number,
  vDistortPct: number,
  axis: 'horizontal' | 'vertical',
  uIn: number,
  vIn: number,
  halfW: number,
  halfH: number
): { su: number; sv: number } {
  evalInverseWarpInto(warp, bendPct, hDistortPct, vDistortPct, axis, uIn, vIn, halfW, halfH, _warpPair);
  return { su: _warpPair[0], sv: _warpPair[1] };
}

/**
 * Bilinearly warp a rendered text PixelBuffer inside padded canvas dimensions.
 */
export function warpTextBuffer(
  src: PixelBuffer,
  boxCenterX: number,
  boxCenterY: number,
  halfW: number,
  halfH: number,
  warp: TextWarpType,
  bendPct: number,
  hDistortPct: number,
  vDistortPct: number,
  axis: 'horizontal' | 'vertical'
): PixelBuffer {
  const { width, height, data } = src;
  const out = new Uint8ClampedArray(width * height * 4);
  const safeHW = Math.max(8, halfW);
  const safeHH = Math.max(8, halfH);

  // Tight non-transparent source alpha bounds to skip all empty source padding
  let srcMinX = width;
  let srcMinY = height;
  let srcMaxX = -1;
  let srcMaxY = -1;
  for (let y = 0; y < height; y++) {
    const rowOff = y * width * 4;
    for (let x = 0; x < width; x++) {
      if (data[rowOff + x * 4 + 3] > 0) {
        if (x < srcMinX) srcMinX = x;
        if (x > srcMaxX) srcMaxX = x;
        if (y < srcMinY) srcMinY = y;
        if (y > srcMaxY) srcMaxY = y;
      }
    }
  }
  if (srcMaxX < srcMinX || srcMaxY < srcMinY) {
    return { width, height, data: out };
  }

  const boundMinX = Math.max(0, srcMinX - 1);
  const boundMaxX = Math.min(width - 1.0001, srcMaxX + 1);
  const boundMinY = Math.max(0, srcMinY - 1);
  const boundMaxY = Math.min(height - 1.0001, srcMaxY + 1);
  const invHW = 1 / safeHW;
  const invHH = 1 / safeHH;
  const pair = new Float64Array(2);
  const rowStrideBytes = width * 4;

  const vLimit = Math.max(2.6, Math.max(boxCenterY, height - boxCenterY) * invHH + 0.1);
  const uLimit = Math.max(2.3, Math.max(boxCenterX, width - boxCenterX) * invHW + 0.1);

  for (let y = 0; y < height; y++) {
    const vIn = (y - boxCenterY) * invHH;
    if (vIn > vLimit || vIn < -vLimit) continue;
    const dstRow = y * rowStrideBytes;

    for (let x = 0; x < width; x++) {
      const uIn = (x - boxCenterX) * invHW;
      if (uIn > uLimit || uIn < -uLimit) continue;

      evalInverseWarpInto(warp, bendPct, hDistortPct, vDistortPct, axis, uIn, vIn, safeHW, safeHH, pair);
      const sx = boxCenterX + pair[0] * safeHW;
      const sy = boxCenterY + pair[1] * safeHH;

      if (sx < boundMinX || sx >= boundMaxX || sy < boundMinY || sy >= boundMaxY) continue;

      const x0 = sx | 0;
      const y0 = sy | 0;
      const fx = sx - x0;
      const fy = sy - y0;

      const idx00 = y0 * rowStrideBytes + x0 * 4;
      const idx10 = idx00 + 4;
      const idx01 = idx00 + rowStrideBytes;
      const idx11 = idx01 + 4;

      const a00 = data[idx00 + 3];
      const a10 = data[idx10 + 3];
      const a01 = data[idx01 + 3];
      const a11 = data[idx11 + 3];
      if ((a00 | a10 | a01 | a11) === 0) continue;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const outA = a00 * w00 + a10 * w10 + a01 * w01 + a11 * w11;
      if (outA < 0.5) continue;

      const aw00 = a00 * w00;
      const aw10 = a10 * w10;
      const aw01 = a01 * w01;
      const aw11 = a11 * w11;
      const invOutA = 1 / outA;

      const dstIdx = dstRow + x * 4;
      out[dstIdx] = Math.min(255, Math.round((data[idx00] * aw00 + data[idx10] * aw10 + data[idx01] * aw01 + data[idx11] * aw11) * invOutA));
      out[dstIdx + 1] = Math.min(255, Math.round((data[idx00 + 1] * aw00 + data[idx10 + 1] * aw10 + data[idx01 + 1] * aw01 + data[idx11 + 1] * aw11) * invOutA));
      out[dstIdx + 2] = Math.min(255, Math.round((data[idx00 + 2] * aw00 + data[idx10 + 2] * aw10 + data[idx01 + 2] * aw01 + data[idx11 + 2] * aw11) * invOutA));
      out[dstIdx + 3] = Math.min(255, Math.round(outA));
    }
  }

  return { width, height, data: out };
}

/**
 * Sample points along a VectorPath's cubic Bezier segments to place Text on Path evenly.
 */
export function sampleVectorPathArcLength(path: VectorPath, samplesPerSeg = 24): Array<{ x: number; y: number; angle: number; dist: number }> {
  const pts = path.points;
  if (pts.length < 2) return [];
  const segCount = path.closed ? pts.length : pts.length - 1;
  const result: Array<{ x: number; y: number; angle: number; dist: number }> = [];
  let totalDist = 0;
  let prevX = pts[0].x;
  let prevY = pts[0].y;

  for (let s = 0; s < segCount; s++) {
    const p0 = pts[s];
    const p1 = pts[(s + 1) % pts.length];
    for (let k = s === 0 ? 0 : 1; k <= samplesPerSeg; k++) {
      const t = k / samplesPerSeg;
      const mt = 1 - t;
      const x = mt * mt * mt * p0.x + 3 * mt * mt * t * p0.outX + 3 * mt * t * t * p1.inX + t * t * t * p1.x;
      const y = mt * mt * mt * p0.y + 3 * mt * mt * t * p0.outY + 3 * mt * t * t * p1.inY + t * t * t * p1.y;
      const dtx = 3 * mt * mt * (p0.outX - p0.x) + 6 * mt * t * (p1.inX - p0.outX) + 3 * t * t * (p1.x - p1.inX);
      const dty = 3 * mt * mt * (p0.outY - p0.y) + 6 * mt * t * (p1.inY - p0.outY) + 3 * t * t * (p1.y - p1.inY);
      const angle = Math.hypot(dtx, dty) > 1e-4 ? Math.atan2(dty, dtx) : Math.atan2(p1.y - p0.y, p1.x - p0.x);
      totalDist += Math.hypot(x - prevX, y - prevY);
      result.push({ x, y, angle, dist: totalDist });
      prevX = x;
      prevY = y;
    }
  }
  return result;
}
