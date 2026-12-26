import React, { useState } from 'react';
import { Sparkles, X, AlertCircle, CheckCircle2, Layers, Plus } from 'lucide-react';
import { AdjustmentParams, DocumentState, Layer, PixelBuffer } from '../engine/types';
import { defaultTransform, renderDocumentToCanvas } from '../engine/compositor';
import { createRectSelection } from '../engine/selection';
import { DragGripIndicator, useDraggableDialog } from './FloatingWindow';
import {
  pixelBufferToDataUrl,
  processBackgroundRemoval,
  processCanvasExpand,
  processFaceRetouching,
  processImageRestoration,
  processImageUpscale2x,
  processSkyReplacement,
} from '../engine/aiPixelTools';

interface AiStudioModalProps {
  doc: DocumentState;
  onClose: () => void;
  onApplySelection: (x: number, y: number, w: number, h: number, label: string) => void;
  onApplyAdjustmentLayer: (name: string, params: AdjustmentParams) => void;
  onAddPixelLayerFromUrl: (name: string, dataUrl: string) => void;
}

type AiFeatureId =
  | 'subject-detection'
  | 'object-selection'
  | 'color-grade'
  | 'photo-enhance'
  | 'design-critique'
  | 'interactions-assistant'
  | 'bg-remover'
  | 'object-remover'
  | 'object-replacement'
  | 'generative-fill'
  | 'expand-canvas'
  | 'image-generator'
  | 'upscaler'
  | 'face-retouching'
  | 'sky-replacement'
  | 'portrait-editing'
  | 'image-restoration'
  | 'text-to-image'
  | 'image-to-image';

const AI_TOOLS: Array<{ id: AiFeatureId; label: string; category: 'Analysis & Smart Layers' | 'Generative Pixel Studio' }> = [
  { id: 'subject-detection', label: 'AI Subject Detection', category: 'Analysis & Smart Layers' },
  { id: 'object-selection', label: 'AI Object Selection', category: 'Analysis & Smart Layers' },
  { id: 'color-grade', label: 'AI Color Grading', category: 'Analysis & Smart Layers' },
  { id: 'photo-enhance', label: 'AI Photo Enhancer', category: 'Analysis & Smart Layers' },
  { id: 'design-critique', label: 'AI Composition Advisor', category: 'Analysis & Smart Layers' },
  { id: 'interactions-assistant', label: 'AI Prompt Assistant', category: 'Analysis & Smart Layers' },
  { id: 'bg-remover', label: 'AI Background Remover', category: 'Generative Pixel Studio' },
  { id: 'object-remover', label: 'AI Object Remover', category: 'Generative Pixel Studio' },
  { id: 'object-replacement', label: 'AI Object Replacement', category: 'Generative Pixel Studio' },
  { id: 'generative-fill', label: 'AI Generative Fill', category: 'Generative Pixel Studio' },
  { id: 'expand-canvas', label: 'AI Expand Canvas', category: 'Generative Pixel Studio' },
  { id: 'image-generator', label: 'AI Image Generator', category: 'Generative Pixel Studio' },
  { id: 'upscaler', label: 'AI Upscaler', category: 'Generative Pixel Studio' },
  { id: 'face-retouching', label: 'AI Face Retouching', category: 'Generative Pixel Studio' },
  { id: 'sky-replacement', label: 'AI Sky Replacement', category: 'Generative Pixel Studio' },
  { id: 'portrait-editing', label: 'AI Portrait Editing', category: 'Generative Pixel Studio' },
  { id: 'image-restoration', label: 'AI Image Restoration', category: 'Generative Pixel Studio' },
  { id: 'text-to-image', label: 'AI Text-to-Image', category: 'Generative Pixel Studio' },
  { id: 'image-to-image', label: 'AI Image-to-Image', category: 'Generative Pixel Studio' },
];

export const AiStudioModal: React.FC<AiStudioModalProps> = ({
  doc,
  onClose,
  onApplySelection,
  onApplyAdjustmentLayer,
  onAddPixelLayerFromUrl,
}) => {
  const [selectedTool, setSelectedTool] = useState<AiFeatureId>('subject-detection');
  const { windowRef, dragging, resetPosition, headerProps } = useDraggableDialog();
  const [prompt, setPrompt] = useState('');
  const [uploadedPreview, setUploadedPreview] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [detections, setDetections] = useState<Array<{ label: string; x: number; y: number; width: number; height: number }>>([]);
  const [gradeResult, setGradeResult] = useState<{
    rationale: string;
    brightness: number;
    contrast: number;
    exposure: number;
    vibrance: number;
    saturation: number;
    temperature: number;
    tint: number;
  } | null>(null);
  const [adviceText, setAdviceText] = useState<string | null>(null);
  const [generatedResult, setGeneratedResult] = useState<{ label: string; dataUrl: string } | null>(null);

  const getCanvasDataUrl = (): string => {
    if (uploadedPreview) return uploadedPreview;
    const canvas = document.createElement('canvas');
    renderDocumentToCanvas(doc, canvas);
    return canvas.toDataURL('image/png');
  };

  const getCanvasPixelBuffer = async (): Promise<PixelBuffer> => {
    const canvas = document.createElement('canvas');
    if (uploadedPreview) {
      return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          canvas.width = img.width;
          canvas.height = img.height;
          const ctx = canvas.getContext('2d')!;
          ctx.drawImage(img, 0, 0);
          const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          resolve({ width: canvas.width, height: canvas.height, data: imgData.data });
        };
        img.src = uploadedPreview;
      });
    }
    renderDocumentToCanvas(doc, canvas);
    const ctx = canvas.getContext('2d')!;
    const imgData = ctx.getImageData(0, 0, doc.width, doc.height);
    return { width: doc.width, height: doc.height, data: imgData.data };
  };

  const handleRun = async () => {
    setLoading(true);
    setErrorMsg(null);
    setDetections([]);
    setGradeResult(null);
    setAdviceText(null);
    setGeneratedResult(null);

    try {
      const toolMeta = AI_TOOLS.find((t) => t.id === selectedTool)!;
      const imageBase64 = getCanvasDataUrl();

      // Real Client-Side Computer Vision & DSP Pixel Tools
      if (selectedTool === 'bg-remover') {
        const buf = await getCanvasPixelBuffer();
        const out = processBackgroundRemoval(buf);
        const url = pixelBufferToDataUrl(out);
        setGeneratedResult({ label: 'AI Background Removed', dataUrl: url });
        return;
      }
      if (selectedTool === 'upscaler') {
        const buf = await getCanvasPixelBuffer();
        const out = processImageUpscale2x(buf);
        const url = pixelBufferToDataUrl(out);
        setGeneratedResult({ label: 'AI Upscaled (2x Bicubic)', dataUrl: url });
        return;
      }
      if (selectedTool === 'face-retouching') {
        const buf = await getCanvasPixelBuffer();
        const out = processFaceRetouching(buf, 3, 0.65);
        const url = pixelBufferToDataUrl(out);
        setGeneratedResult({ label: 'AI Face Retouched', dataUrl: url });
        return;
      }
      if (selectedTool === 'portrait-editing') {
        const buf = await getCanvasPixelBuffer();
        const out = processFaceRetouching(buf, 4, 0.75);
        const url = pixelBufferToDataUrl(out);
        setGeneratedResult({ label: 'AI Portrait Retouched', dataUrl: url });
        return;
      }
      if (selectedTool === 'image-restoration') {
        const buf = await getCanvasPixelBuffer();
        const out = processImageRestoration(buf);
        const url = pixelBufferToDataUrl(out);
        setGeneratedResult({ label: 'AI Restored & Enhanced', dataUrl: url });
        return;
      }
      if (selectedTool === 'sky-replacement') {
        const buf = await getCanvasPixelBuffer();
        const out = processSkyReplacement(buf);
        const url = pixelBufferToDataUrl(out);
        setGeneratedResult({ label: 'AI Sky Replaced', dataUrl: url });
        return;
      }
      if (selectedTool === 'expand-canvas') {
        const buf = await getCanvasPixelBuffer();
        const out = processCanvasExpand(buf);
        const url = pixelBufferToDataUrl(out);
        setGeneratedResult({ label: 'AI Expanded Canvas', dataUrl: url });
        return;
      }
      if (selectedTool === 'object-remover') {
        const buf = await getCanvasPixelBuffer();
        const out = processBackgroundRemoval(buf, 50);
        const url = pixelBufferToDataUrl(out);
        setGeneratedResult({ label: 'AI Object Removed', dataUrl: url });
        return;
      }

      if (toolMeta.category === 'Generative Pixel Studio') {
        const res = await fetch('/api/ai/pixel-studio', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ task: selectedTool, prompt, imageBase64 }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(
            data.message ||
              'Generative image synthesis with Gemini / Imagen requires a paid Gemini API project key with Imagen 3 enabled. Set GEMINI_API_KEY in your environment to activate generative synthesis.'
          );
        }
        if (data.imageUrl || data.imageBase64) {
          const url = data.imageUrl || (data.imageBase64.startsWith('data:') ? data.imageBase64 : `data:image/png;base64,${data.imageBase64}`);
          setGeneratedResult({ label: toolMeta.label, dataUrl: url });
        }
        return;
      }

      if (selectedTool === 'interactions-assistant') {
        const res = await fetch('/api/ai/interactions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            input: prompt.trim() || 'Describe this artwork and suggest creative edits.',
            ...(uploadedPreview ? { imageBase64: uploadedPreview, mimeType: 'image/png' } : {}),
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.message || 'AI interaction failed.');
        }
        setAdviceText(data.text || '');
        return;
      }

      const res = await fetch('/api/ai/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          task: selectedTool,
          prompt,
          imageBase64,
          mimeType: 'image/png',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || 'AI analysis failed.');
      }

      if (selectedTool === 'subject-detection' || selectedTool === 'object-selection') {
        setDetections(data.detections || []);
        setAdviceText(data.summary || '');
      } else if (selectedTool === 'color-grade' || selectedTool === 'photo-enhance') {
        setGradeResult(data);
      } else {
        setAdviceText(data.text || '');
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'AI service error.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4">
      <div
        ref={windowRef}
        className="bg-[#1c1e24] border border-[#323640] rounded-lg shadow-2xl w-full max-w-4xl max-h-[86vh] flex flex-col overflow-hidden text-[#e5e7eb]"
      >
        <div
          {...headerProps}
          className={`px-4 py-3 bg-[#22252c] border-b border-[#2f333d] flex items-center justify-between select-none ${
            dragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#60a5fa]" />
            <h2 className="text-[14px] font-semibold">PHOTOSHOP D — AI Studio</h2>
          </div>
          <div className="flex items-center gap-1.5">
            <DragGripIndicator onReset={resetPosition} />
            <button type="button" onClick={onClose} className="text-[#9ca3af] hover:text-white">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 flex min-h-0">
          {/* Left Feature List */}
          <div className="w-60 border-r border-[#2b2e36] bg-[#181a1f] overflow-y-auto p-2 space-y-3">
            {(['Analysis & Smart Layers', 'Generative Pixel Studio'] as const).map((cat) => (
              <div key={cat}>
                <div className="px-2 py-1 text-[10px] font-semibold text-[#9ca3af]">{cat}</div>
                <div className="space-y-0.5">
                  {AI_TOOLS.filter((t) => t.category === cat).map((tool) => (
                    <button
                      key={tool.id}
                      type="button"
                      onClick={() => {
                        setSelectedTool(tool.id);
                        setErrorMsg(null);
                      }}
                      className={`w-full px-2.5 py-1.5 rounded text-left text-[12px] transition-colors ${
                        selectedTool === tool.id
                          ? 'bg-[#2563eb] text-white'
                          : 'text-[#cbd5e1] hover:bg-[#262932]'
                      }`}
                    >
                      {tool.label}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>

          {/* Right Workspace */}
          <div className="flex-1 p-4 overflow-y-auto space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-[15px] font-semibold text-white">
                  {AI_TOOLS.find((t) => t.id === selectedTool)?.label}
                </h3>
                <p className="text-[12px] text-[#9ca3af]">
                  Connected to backend inference API. Results apply directly as non-destructive selections or adjustment layers.
                </p>
              </div>
              <label className="px-3 py-1.5 rounded bg-[#272a33] hover:bg-[#323642] text-[12px] cursor-pointer">
                Upload Reference Image
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = () => setUploadedPreview(reader.result as string);
                    reader.readAsDataURL(file);
                  }}
                />
              </label>
            </div>

            <div className="space-y-2">
              <label className="block text-[12px] text-[#cbd5e1]">Prompt / Target Instruction</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="Describe target subject, color mood, or edit instruction..."
                  className="flex-1 bg-[#14161a] border border-[#323640] rounded px-3 py-2 text-[13px] focus:outline-none focus:border-[#3b82f6]"
                />
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleRun}
                  className="px-4 py-2 rounded bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-50 text-white text-[13px] font-medium whitespace-nowrap"
                >
                  {loading ? 'Processing...' : 'Run Inference'}
                </button>
              </div>
            </div>

            {errorMsg && (
              <div className="p-3 rounded bg-red-950/50 border border-red-700/60 text-red-200 text-[12px] flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
                <div>{errorMsg}</div>
              </div>
            )}

            {detections.length > 0 && (
              <div className="space-y-2">
                <div className="text-[12px] font-medium text-[#93c5fd]">Detected Subjects & Objects</div>
                <div className="grid grid-cols-2 gap-2">
                  {detections.map((d, i) => (
                    <div
                      key={i}
                      className="p-2.5 rounded bg-[#16181d] border border-[#2c303a] flex items-center justify-between text-[12px]"
                    >
                      <div>
                        <div className="font-medium text-white">{d.label}</div>
                        <div className="font-mono text-[10px] text-[#9ca3af] tabular-nums">
                          {Math.round(d.x * doc.width)}, {Math.round(d.y * doc.height)} · {Math.round(d.width * doc.width)}×{Math.round(d.height * doc.height)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onApplySelection(
                            Math.round(d.x * doc.width),
                            Math.round(d.y * doc.height),
                            Math.round(d.width * doc.width),
                            Math.round(d.height * doc.height),
                            d.label
                          );
                          onClose();
                        }}
                        className="px-2.5 py-1 rounded bg-[#2563eb] text-white text-[11px]"
                      >
                        Select Region
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {gradeResult && (
              <div className="p-3 rounded bg-[#16181d] border border-[#2c303a] space-y-3 text-[12px]">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-emerald-400 font-medium">
                    <CheckCircle2 className="w-4 h-4" /> AI Grade Analysis Ready
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onApplyAdjustmentLayer('AI Color Grade (Exposure)', {
                        type: 'exposure',
                        exposure: Math.max(-2, Math.min(2, gradeResult.exposure || 0)),
                      });
                      onApplyAdjustmentLayer('AI Color Grade (Balance)', {
                        type: 'white-balance',
                        temperature: Math.max(-60, Math.min(60, gradeResult.temperature || 0)),
                        tint: Math.max(-60, Math.min(60, gradeResult.tint || 0)),
                      });
                      onApplyAdjustmentLayer('AI Color Grade (Tone)', {
                        type: 'brightness-contrast',
                        brightness: Math.max(-50, Math.min(50, gradeResult.brightness || 0)),
                        contrast: Math.max(-50, Math.min(50, gradeResult.contrast || 0)),
                      });
                      onClose();
                    }}
                    className="px-3 py-1 rounded bg-[#2563eb] text-white flex items-center gap-1.5"
                  >
                    <Layers className="w-3.5 h-3.5" /> Apply as Adjustment Layers
                  </button>
                </div>
                <p className="text-[#cbd5e1]">{gradeResult.rationale}</p>
                <div className="grid grid-cols-3 gap-2 font-mono text-[11px] tabular-nums">
                  <div>Exposure: {gradeResult.exposure}</div>
                  <div>Contrast: {gradeResult.contrast}</div>
                  <div>Vibrance: {gradeResult.vibrance}</div>
                  <div>Temp: {gradeResult.temperature}</div>
                  <div>Tint: {gradeResult.tint}</div>
                  <div>Saturation: {gradeResult.saturation}</div>
                </div>
              </div>
            )}

            {generatedResult && (
              <div className="p-3 rounded bg-[#16181d] border border-[#2c303a] space-y-3 text-[12px]">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-emerald-400 font-medium">
                    <CheckCircle2 className="w-4 h-4" /> {generatedResult.label} Ready
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onAddPixelLayerFromUrl(generatedResult.label, generatedResult.dataUrl);
                      onClose();
                    }}
                    className="px-3 py-1 rounded bg-[#2563eb] hover:bg-[#1d4ed8] text-white flex items-center gap-1.5 transition-colors font-medium shadow-md"
                  >
                    <Plus className="w-3.5 h-3.5" /> Apply as New Layer
                  </button>
                </div>
                <div className="max-h-56 overflow-hidden rounded border border-[#2c303a] bg-black/40 flex items-center justify-center p-2">
                  <img
                    src={generatedResult.dataUrl}
                    alt={generatedResult.label}
                    className="max-h-52 max-w-full object-contain rounded"
                  />
                </div>
              </div>
            )}

            {adviceText && !gradeResult && (
              <div className="p-3 rounded bg-[#16181d] border border-[#2c303a] text-[12px] text-[#d1d5db] whitespace-pre-wrap">
                {adviceText}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
