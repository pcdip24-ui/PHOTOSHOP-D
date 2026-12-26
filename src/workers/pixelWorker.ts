import { applyFilterToBuffer, FilterParams } from '../engine/filters';
import { applyCameraRaw, CameraRawParams, computeHistogram } from '../engine/adjustments';
import { applyPortraitRetouch, PortraitRetouchParams } from '../engine/retouching';
import { PixelBuffer } from '../engine/types';

export type PixelWorkerRequest =
  | { jobId: number; kind: 'filter'; width: number; height: number; buffer: ArrayBuffer; params: FilterParams }
  | { jobId: number; kind: 'camera-raw'; width: number; height: number; buffer: ArrayBuffer; params: CameraRawParams }
  | { jobId: number; kind: 'portrait-retouch'; width: number; height: number; buffer: ArrayBuffer; params: PortraitRetouchParams }
  | { jobId: number; kind: 'histogram'; width: number; height: number; buffer: ArrayBuffer };

export type PixelWorkerResponse =
  | { jobId: number; ok: true; kind: 'pixels'; width: number; height: number; buffer: ArrayBuffer }
  | { jobId: number; ok: true; kind: 'histogram'; r: Uint32Array; g: Uint32Array; b: Uint32Array; l: Uint32Array; maxCount: number }
  | { jobId: number; ok: false; error: string };

self.onmessage = (ev: MessageEvent<PixelWorkerRequest>) => {
  const req = ev.data;
  try {
    const src: PixelBuffer = {
      width: req.width,
      height: req.height,
      data: new Uint8ClampedArray(req.buffer),
    };
    if (req.kind === 'histogram') {
      const hist = computeHistogram(src);
      (self as unknown as Worker).postMessage(
        {
          jobId: req.jobId,
          ok: true,
          kind: 'histogram',
          r: hist.r,
          g: hist.g,
          b: hist.b,
          l: hist.l,
          maxCount: hist.maxCount,
        } satisfies PixelWorkerResponse,
        [hist.r.buffer, hist.g.buffer, hist.b.buffer, hist.l.buffer]
      );
      return;
    }

    let res: PixelBuffer;
    if (req.kind === 'filter') {
      res = applyFilterToBuffer(src, req.params);
    } else if (req.kind === 'camera-raw') {
      res = applyCameraRaw(src, req.params);
    } else {
      res = applyPortraitRetouch(src, req.params);
    }
    const outArr = res.data;
    const outBuf =
      outArr.byteOffset === 0 && outArr.byteLength === outArr.buffer.byteLength
        ? (outArr.buffer as ArrayBuffer)
        : outArr.slice().buffer;
    (self as unknown as Worker).postMessage(
      { jobId: req.jobId, ok: true, kind: 'pixels', width: res.width, height: res.height, buffer: outBuf } satisfies PixelWorkerResponse,
      [outBuf]
    );
  } catch (err) {
    (self as unknown as Worker).postMessage({
      jobId: req.jobId,
      ok: false,
      error: err instanceof Error ? err.message : 'Worker processing error',
    } satisfies PixelWorkerResponse);
  }
};
