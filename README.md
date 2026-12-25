# PHOTOSHOP D — Desktop Photo Editing & Graphic Design Studio

## Architecture
- **Frontend**: React 19 + TypeScript + Tailwind CSS (`src/App.tsx`, `src/components/`)
- **Image Processing Engine**: Pure TypeScript pixel-buffer & Canvas 2D engine (`src/engine/`)
  - `compositor.ts`: Multi-layer rendering, blend modes, independent masks, clipping masks, layer styles, vector shapes, text warp/path
  - `adjustments.ts`: 18 non-destructive adjustments (Levels, Spline Curves, Exposure, Vibrance, HSL, Color Balance, LUTs, Camera RAW) + Auto Tone/Contrast/Color
  - `filters.ts`: 23 real DSP filters (Gaussian/Motion/Radial/Lens/Surface Blur, Smart Sharpen, Unsharp Mask, Median, High Pass, Lens/Perspective Correction, Wave, Ripple, Twirl, Pinch, Oil Paint, Emboss, Posterize, Pixelate, Vignette, Film Grain, Liquify)
  - `retouching.ts`: Spot Healing, Content-Aware Harmonic Fill, Red Eye Removal, Clone Stamp, Dodge/Burn/Sponge, Pore-Safe Portrait Retouching
  - `selection.ts`: Marquee, Lasso, Magnetic Edge-Snap Lasso, Magic Wand, Color Range, Feather, Expand/Contract
  - `fileFormats.ts`: PNG, JPG, WebP, BMP, TIFF, SVG, PDF, PSD (with unsupported feature reporting via `ag-psd`), and native `.psd_d` layered projects
  - `storage.ts`: IndexedDB autosave, crash recovery, recent projects, preferences, brushes, swatches, actions
- **Backend (`server.ts`)**: Express + Vite middleware + `@google/genai` Interactions API (`/api/ai/analyze`, `/api/ai/pixel-studio`).

## Running Locally
```bash
npm install
npm run dev
```

## Automated Tests
```bash
npx tsx --test tests/engine.test.ts
```

## Building Windows 10/11 Desktop Installer (Electron)
1. Build the production frontend bundle:
   ```bash
   npm run build
   ```
2. Install Electron packaging tools on a Windows or cross-build machine:
   ```bash
   npm install --save-dev electron electron-builder
   ```
3. Package the Windows `.exe` NSIS installer using the included `electron-builder.json`:
   ```bash
   npx electron-builder --config electron-builder.json --win
   ```
   The Windows installer will be generated in `release/PHOTOSHOP-D-Setup-0.0.0.exe`.
