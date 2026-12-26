import express from "express";
import fs from "fs";
import http from "http";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import { GoogleGenAI } from "@google/genai";
import { processingQueue, ServerJobPriority, ServerJobType } from "./server/jobQueue";
import {
  cloudStorage,
  CloudDeltaOp,
  getOwnerNamespacePaths,
  QuotaExceededError,
  sanitizeOwnerId,
  STORAGE_NAMESPACES,
} from "./server/cloudStorage";
import { CloudSyncServer } from "./server/cloudSync";

dotenv.config();

// Load non-secret Firebase project identifiers cleanly (no private keys or service accounts)
let publicFirebaseMeta: {
  projectId: string | null;
  firestoreDatabaseId: string | null;
  authDomain: string | null;
  storageBucket: string | null;
} = { projectId: null, firestoreDatabaseId: null, authDomain: null, storageBucket: null };
try {
  const fbCfgPath = path.resolve(process.cwd(), "firebase-applet-config.json");
  if (fs.existsSync(fbCfgPath)) {
    const parsed = JSON.parse(fs.readFileSync(fbCfgPath, "utf8")) as Record<string, string>;
    publicFirebaseMeta = {
      projectId: parsed.projectId || null,
      firestoreDatabaseId: parsed.firestoreDatabaseId || null,
      authDomain: parsed.authDomain || null,
      storageBucket: parsed.storageBucket || null,
    };
  }
} catch {
  // leave null if missing
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;
let cloudSyncRef: CloudSyncServer | null = null;

app.set("trust proxy", true);
app.use(express.json({ limit: "50mb" }));
app.use("/api/cloud/uploads", express.raw({ type: "application/octet-stream", limit: "10mb" }));

// Lightweight per-IP rate limiter for cloud and job endpoints
const rateBuckets = new Map<string, { start: number; count: number }>();
function rateLimit(maxPerMin: number): express.RequestHandler {
  return (req, res, next) => {
    const key = `${req.ip || "local"}:${req.baseUrl}`;
    const now = Date.now();
    const cur = rateBuckets.get(key);
    if (!cur || now - cur.start >= 60_000) {
      rateBuckets.set(key, { start: now, count: 1 });
      next();
      return;
    }
    cur.count++;
    if (cur.count > maxPerMin) {
      res.status(429).json({ error: "RATE_LIMITED", message: "Too many requests. Please slow down briefly." });
      return;
    }
    next();
  };
}

function getOwnerFromReq(req: express.Request): string {
  const headerOwner = req.headers["x-cloud-owner"];
  const raw = Array.isArray(headerOwner) ? headerOwner[0] : headerOwner;
  return sanitizeOwnerId(raw);
}

const DEFAULT_INTERACTIONS_MODEL = "gemini-4-hydrogen";

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: "v1beta",
    httpOptions: { headers: { "User-Agent": "aistudio-build" } },
  });
}

type InteractionCreateParams = Parameters<GoogleGenAI["interactions"]["create"]>[0] & { stream?: false };

async function createInteractionWithRetry(
  ai: GoogleGenAI,
  params: InteractionCreateParams,
  maxAttempts = 3
) {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await ai.interactions.create({ ...params, stream: false });
    } catch (err: unknown) {
      lastErr = err;
      const status = (err as { status?: number })?.status;
      const retryable = status === 429 || status === 503 || status === 502 || status === 504;
      if (!retryable || attempt === maxAttempts) {
        throw err;
      }
      const delayMs = 450 * Math.pow(2, attempt - 1);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastErr;
}

function sendGeminiError(res: express.Response, err: unknown, fallbackMessage: string) {
  const status = (err as { status?: number })?.status;
  const rawMessage = err instanceof Error ? err.message : fallbackMessage;

  if (status === 400 && /API_KEY_INVALID|API key not valid/i.test(rawMessage)) {
    res.status(400).json({
      error: "API_KEY_INVALID",
      message: "The configured Gemini API key is invalid. Please verify GEMINI_API_KEY in Settings > Secrets.",
    });
    return;
  }
  if (status === 403 || /PERMISSION_DENIED/i.test(rawMessage)) {
    res.status(403).json({
      error: "PERMISSION_DENIED",
      message: "Permission denied by Gemini API. Please check GEMINI_API_KEY in Settings > Secrets.",
    });
    return;
  }
  if (status === 429 || /RESOURCE_EXHAUSTED/i.test(rawMessage)) {
    res.status(429).json({
      error: "RESOURCE_EXHAUSTED",
      message: "Gemini API quota exhausted. Please wait briefly or select a billing-enabled key in Settings > Secrets.",
    });
    return;
  }
  if (status === 503) {
    res.status(503).json({
      error: "SERVICE_UNAVAILABLE",
      message: rawMessage || "gemini-4-hydrogen is temporarily busy. Please try again in a moment.",
    });
    return;
  }

  res.status(typeof status === "number" && status >= 400 && status < 600 ? status : 500).json({
    error: "AI_SERVICE_ERROR",
    message: rawMessage || fallbackMessage,
  });
}

// Health check
app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    aiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim() && process.env.GEMINI_API_KEY !== "MY_GEMINI_API_KEY"),
    interactionsModel: DEFAULT_INTERACTIONS_MODEL,
    paidImageAiEnabled: process.env.ENABLE_PAID_IMAGE_AI === "true",
    jobQueue: processingQueue.getQueueStatus(),
    ws: cloudSyncRef?.getStats() ?? { activeConnections: 0, activeRooms: 0, totalOpsBroadcast: 0, avgRttMs: 0 },
  });
});

// Unified real Cloud Server & Free-Tier Infrastructure status (zero simulated GPU/Redis/Storage metrics)
app.get("/api/cloud/status", rateLimit(180), (req, res) => {
  const queue = processingQueue.getQueueStatus();
  const storage = cloudStorage.getStorageStats();
  const ws = cloudSyncRef?.getStats() ?? { activeConnections: 0, activeRooms: 0, totalOpsBroadcast: 0, avgRttMs: 0 };
  const ownerId = getOwnerFromReq(req);
  const hostingProvider =
    process.env.GOOGLE_RUNTIME || process.env.CLOUD_RUN_TIMEOUT_SECONDS
      ? "Google AI Studio (Cloud Run Runtime)"
      : "Node.js Express Server";
  const paidImageAiEnabled = process.env.ENABLE_PAID_IMAGE_AI === "true";

  res.json({
    ok: true,
    timestamp: Date.now(),
    queue,
    storage,
    ws,
    recentJobs: processingQueue.listRecent(10),
    infrastructure: {
      hostingProvider,
      nodeEnv: process.env.NODE_ENV || "development",
      firebase: {
        connected: Boolean(publicFirebaseMeta.projectId && publicFirebaseMeta.firestoreDatabaseId),
        projectId: publicFirebaseMeta.projectId,
        firestoreDatabaseId: publicFirebaseMeta.firestoreDatabaseId,
        authDomain: publicFirebaseMeta.authDomain,
        storageBucket: publicFirebaseMeta.storageBucket,
        firestoreStatus: publicFirebaseMeta.firestoreDatabaseId ? "provisioned-enterprise-free" : "not-configured",
        firebaseStorageStatus: publicFirebaseMeta.storageBucket ? "configured-verify-console" : "not-configured",
        storageFallbackActive: true,
        storageNote:
          "Server-side chunked object storage is active right now within free-tier quota. Firebase Cloud Storage bucket is listed in config; verify Spark/Blaze eligibility in Firebase Console before switching.",
      },
      gpu: {
        cloudGpuAvailable: queue.gpuWorkerConfigured,
        provider: queue.gpuWorkerConfigured ? "external-worker-url" : "none",
        status: queue.gpuWorkerConfigured ? "configured-unverified" : "unavailable-free-tier",
        reason: queue.gpuWorkerConfigured
          ? "CLOUD_GPU_WORKER_URL is set."
          : "No free cloud GPU is available in this runtime. Local WebGL2/WebGPU and CPU fallback are active; paid GPU instances are blocked.",
      },
      billingProtection: {
        freeTierFirst: true,
        autoPaidBilling: false,
        paidGpuBlocked: true,
        paidImageAiEnabled,
        storageWarnPct: storage.warnThresholdPct,
        storageWarningActive: storage.warningActive,
        storageHardStopActive: storage.hardStopActive,
      },
      freeTierTargets: {
        serverRam: {
          targetMinGb: 16,
          targetPreferredGb: 32,
          actualTotalMb: queue.totalMemMb,
          actualFreeMb: queue.freeMemMb,
          actualProcessRssMb: queue.memoryRssMb,
          meetsTarget: queue.totalMemMb >= 16 * 1024,
          note:
            queue.totalMemMb >= 16 * 1024
              ? "Shared host RAM reported by OS meets 16 GB+ (shared container limits still apply)."
              : `No free dedicated 16–32 GB VM is available. Actual runtime reports ${queue.totalMemMb} MB total OS RAM (free tier).`,
        },
        storage: {
          targetTb: 5,
          actualQuotaMb: storage.quotaMb,
          actualUsedMb: storage.usedMb,
          firestoreFreeTierNote: "Firestore Spark/free quota active for metadata only (no pixel blobs).",
          meetsTarget: false,
          note: "5 TB free SSD storage is not available without paid plans. App uses a strict free-tier local chunked quota with 80% warning and 100% hard stop.",
        },
        gpu: {
          target: "Free Cloud GPU",
          available: queue.gpuWorkerConfigured,
          note: queue.gpuWorkerConfigured
            ? "External GPU worker URL configured (verify billing independently)."
            : "No free cloud GPU is available on the free tier. Local WebGL2/WebGPU + CPU fallback active.",
        },
      },
      storageNamespaces: STORAGE_NAMESPACES,
      ownerNamespacePaths: getOwnerNamespacePaths(ownerId),
    },
    capabilities: {
      websocketSync: true,
      chunkedUploads: true,
      incrementalSaving: true,
      firestoreMetadata: Boolean(publicFirebaseMeta.firestoreDatabaseId),
      remoteCpuProcessing: true,
      remoteGpuWorker: queue.gpuWorkerConfigured,
      redisQueue: queue.redisConfigured,
      postgresDb: queue.postgresConfigured,
      sharpNative: queue.sharpInstalled,
      notes: [
        queue.gpuWorkerConfigured
          ? "External GPU worker configured"
          : "Free-tier CPU processing active (paid cloud GPU blocked)",
        queue.redisConfigured
          ? "REDIS_URL detected (local worker active)"
          : "In-process priority queue active (set REDIS_URL for distributed Redis/BullMQ)",
        storage.warningActive
          ? `Storage quota warning: ${storage.usedPercent}% of ${storage.quotaMb} MB used`
          : `Storage quota protection active (${storage.usedMb} / ${storage.quotaMb} MB)`,
      ],
    },
  });
});

// Cloud Projects CRUD & Incremental Ops
app.get("/api/cloud/projects", rateLimit(120), (req, res) => {
  try {
    res.json({ projects: cloudStorage.listProjects(getOwnerFromReq(req)) });
  } catch (err) {
    res.status(400).json({ error: "CLOUD_LIST_ERROR", message: err instanceof Error ? err.message : "Failed to list projects" });
  }
});

app.post("/api/cloud/projects", rateLimit(60), (req, res) => {
  try {
    const body = req.body as {
      id?: string;
      name?: string;
      width?: number;
      height?: number;
      dpi?: number;
      colorMode?: string;
      layers?: unknown[];
      thumbnailAssetId?: string | null;
      summary?: string;
    };
    const record = cloudStorage.saveProject(getOwnerFromReq(req), {
      id: body?.id,
      name: String(body?.name || "Untitled Project"),
      width: Number(body?.width) || 1920,
      height: Number(body?.height) || 1080,
      dpi: Number(body?.dpi) || 72,
      colorMode: String(body?.colorMode || "RGB"),
      layers: Array.isArray(body?.layers) ? (body.layers as never[]) : [],
      thumbnailAssetId: body?.thumbnailAssetId ?? null,
      summary: body?.summary,
    });
    res.status(201).json(record);
  } catch (err) {
    const code = err instanceof QuotaExceededError ? 507 : 400;
    const errorKey = err instanceof QuotaExceededError ? "QUOTA_EXCEEDED" : "CLOUD_SAVE_ERROR";
    res.status(code).json({ error: errorKey, message: err instanceof Error ? err.message : "Failed to save project" });
  }
});

app.get("/api/cloud/projects/:id", rateLimit(120), (req, res) => {
  try {
    const proj = cloudStorage.getProject(getOwnerFromReq(req), String(req.params.id));
    if (!proj) {
      res.status(404).json({ error: "PROJECT_NOT_FOUND", message: "Cloud project not found." });
      return;
    }
    res.json(proj);
  } catch (err) {
    res.status(400).json({ error: "INVALID_PROJECT_ID", message: err instanceof Error ? err.message : "Invalid project ID" });
  }
});

app.delete("/api/cloud/projects/:id", rateLimit(60), (req, res) => {
  try {
    const ok = cloudStorage.deleteProject(getOwnerFromReq(req), String(req.params.id));
    if (!ok) {
      res.status(404).json({ error: "PROJECT_NOT_FOUND", message: "Cloud project not found." });
      return;
    }
    res.json({ deleted: true });
  } catch (err) {
    res.status(400).json({ error: "INVALID_PROJECT_ID", message: err instanceof Error ? err.message : "Invalid project ID" });
  }
});

app.get("/api/cloud/projects/:id/versions", rateLimit(120), (req, res) => {
  try {
    res.json({ versions: cloudStorage.listProjectVersions(getOwnerFromReq(req), String(req.params.id)) });
  } catch (err) {
    res.status(400).json({ error: "INVALID_PROJECT_ID", message: err instanceof Error ? err.message : "Invalid project ID" });
  }
});

app.post("/api/cloud/projects/:id/ops", rateLimit(180), (req, res) => {
  try {
    const body = req.body as { ops?: CloudDeltaOp[] };
    const ops = Array.isArray(body?.ops) ? body.ops : [];
    const result = cloudStorage.appendProjectOps(getOwnerFromReq(req), String(req.params.id), ops);
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to apply ops";
    res.status(msg === "Project not found" ? 404 : 400).json({ error: "CLOUD_OPS_ERROR", message: msg });
  }
});

// Resumable Chunked Asset Uploads
app.post("/api/cloud/uploads/init", rateLimit(60), (req, res) => {
  try {
    const body = req.body as {
      name?: string;
      mimeType?: string;
      totalChunks?: number;
      totalBytes?: number;
      width?: number;
      height?: number;
    };
    const session = cloudStorage.initUpload(getOwnerFromReq(req), {
      name: String(body?.name || "asset.bin"),
      mimeType: String(body?.mimeType || "application/octet-stream"),
      totalChunks: Number(body?.totalChunks),
      totalBytes: Number(body?.totalBytes),
      width: body?.width ? Number(body.width) : undefined,
      height: body?.height ? Number(body.height) : undefined,
    });
    res.status(201).json(session);
  } catch (err) {
    const code = err instanceof QuotaExceededError ? 507 : 400;
    const errorKey = err instanceof QuotaExceededError ? "QUOTA_EXCEEDED" : "UPLOAD_INIT_ERROR";
    res.status(code).json({ error: errorKey, message: err instanceof Error ? err.message : "Upload init failed" });
  }
});

app.put("/api/cloud/uploads/:uploadId/chunk/:index", rateLimit(300), (req, res) => {
  try {
    const chunkBuf = Buffer.isBuffer(req.body)
      ? req.body
      : typeof (req.body as { dataBase64?: string })?.dataBase64 === "string"
        ? Buffer.from((req.body as { dataBase64: string }).dataBase64, "base64")
        : Buffer.alloc(0);
    const result = cloudStorage.putUploadChunk(
      getOwnerFromReq(req),
      String(req.params.uploadId),
      Number(req.params.index),
      chunkBuf
    );
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: "UPLOAD_CHUNK_ERROR", message: err instanceof Error ? err.message : "Chunk upload failed" });
  }
});

app.post("/api/cloud/uploads/:uploadId/complete", rateLimit(60), (req, res) => {
  try {
    const meta = cloudStorage.completeUpload(getOwnerFromReq(req), String(req.params.uploadId));
    res.status(201).json(meta);
  } catch (err) {
    res.status(400).json({ error: "UPLOAD_COMPLETE_ERROR", message: err instanceof Error ? err.message : "Upload completion failed" });
  }
});

// Cloud Asset Library
app.get("/api/cloud/assets", rateLimit(120), (req, res) => {
  res.json({ assets: cloudStorage.listAssets(getOwnerFromReq(req)) });
});

app.post("/api/cloud/assets", rateLimit(60), (req, res) => {
  try {
    const body = req.body as { name?: string; mimeType?: string; dataBase64?: string; width?: number; height?: number };
    const clean = typeof body?.dataBase64 === "string" ? body.dataBase64.replace(/^data:[^;]+;base64,/, "") : "";
    const buf = Buffer.from(clean, "base64");
    const meta = cloudStorage.saveAsset(getOwnerFromReq(req), {
      name: String(body?.name || "asset.bin"),
      mimeType: String(body?.mimeType || "application/octet-stream"),
      data: buf,
      width: body?.width ? Number(body.width) : undefined,
      height: body?.height ? Number(body.height) : undefined,
    });
    res.status(201).json(meta);
  } catch (err) {
    const code = err instanceof QuotaExceededError ? 507 : 400;
    const errorKey = err instanceof QuotaExceededError ? "QUOTA_EXCEEDED" : "ASSET_UPLOAD_ERROR";
    res.status(code).json({ error: errorKey, message: err instanceof Error ? err.message : "Asset upload failed" });
  }
});

app.get("/api/cloud/assets/:id", rateLimit(240), (req, res) => {
  try {
    const item = cloudStorage.getAsset(getOwnerFromReq(req), String(req.params.id));
    if (!item) {
      res.status(404).json({ error: "ASSET_NOT_FOUND", message: "Cloud asset not found." });
      return;
    }
    res.setHeader("Content-Type", item.meta.mimeType || "application/octet-stream");
    res.setHeader("ETag", `"${item.meta.checksum}"`);
    res.setHeader("Cache-Control", "private, max-age=3600");
    if (req.headers["if-none-match"] === `"${item.meta.checksum}"`) {
      res.status(304).end();
      return;
    }
    res.send(item.data);
  } catch (err) {
    res.status(400).json({ error: "INVALID_ASSET_ID", message: err instanceof Error ? err.message : "Invalid asset ID" });
  }
});

app.delete("/api/cloud/assets/:id", rateLimit(60), (req, res) => {
  try {
    const deleted = cloudStorage.deleteAsset(getOwnerFromReq(req), String(req.params.id));
    if (!deleted) {
      res.status(404).json({ error: "ASSET_NOT_FOUND", message: "Cloud asset not found." });
      return;
    }
    res.json({ deleted: true });
  } catch (err) {
    res.status(400).json({ error: "INVALID_ASSET_ID", message: err instanceof Error ? err.message : "Invalid asset ID" });
  }
});

// Backend Hybrid Processing Job Queue API
const ALLOWED_JOB_TYPES = new Set<ServerJobType>([
  "metadata",
  "thumbnail",
  "compress",
  "batch-stats",
  "resize",
  "filter",
  "export-stats",
]);
const ALLOWED_JOB_PRIORITIES = new Set<ServerJobPriority>(["high", "normal", "low"]);

app.get("/api/jobs/status", rateLimit(180), (_req, res) => {
  res.json(processingQueue.getQueueStatus());
});

app.post("/api/jobs", rateLimit(90), (req, res) => {
  const storage = cloudStorage.getStorageStats();
  if (storage.hardStopActive) {
    res.status(507).json({
      error: "FREE_QUOTA_EXHAUSTED",
      message: "Optional cloud background job paused because the free-tier storage quota is full. Local editing remains unaffected.",
    });
    return;
  }
  const body = req.body as {
    type?: string;
    priority?: string;
    payload?: Record<string, unknown>;
  };
  if (!body || typeof body.type !== "string" || !ALLOWED_JOB_TYPES.has(body.type as ServerJobType)) {
    res.status(400).json({ error: "INVALID_JOB_TYPE", message: "Unsupported job type." });
    return;
  }
  const priority: ServerJobPriority =
    typeof body.priority === "string" && ALLOWED_JOB_PRIORITIES.has(body.priority as ServerJobPriority)
      ? (body.priority as ServerJobPriority)
      : "normal";
  const payload = body.payload && typeof body.payload === "object" && !Array.isArray(body.payload)
    ? body.payload
    : {};
  const job = processingQueue.enqueue(body.type as ServerJobType, payload, priority);
  res.status(202).json(job);
});

app.get("/api/jobs/:id", (req, res) => {
  const id = String(req.params.id || "").trim();
  if (!/^job_[a-f0-9]{12}$/.test(id)) {
    res.status(400).json({ error: "INVALID_JOB_ID", message: "Malformed job ID." });
    return;
  }
  const job = processingQueue.getJob(id);
  if (!job) {
    res.status(404).json({ error: "JOB_NOT_FOUND", message: "Job not found or expired." });
    return;
  }
  res.json(job);
});

app.post("/api/jobs/:id/cancel", (req, res) => {
  const id = String(req.params.id || "").trim();
  if (!/^job_[a-f0-9]{12}$/.test(id)) {
    res.status(400).json({ error: "INVALID_JOB_ID", message: "Malformed job ID." });
    return;
  }
  const job = processingQueue.cancelJob(id);
  if (!job) {
    res.status(404).json({ error: "JOB_NOT_FOUND", message: "Job not found or expired." });
    return;
  }
  res.json(job);
});

app.post("/api/jobs/:id/retry", (req, res) => {
  const id = String(req.params.id || "").trim();
  if (!/^job_[a-f0-9]{12}$/.test(id)) {
    res.status(400).json({ error: "INVALID_JOB_ID", message: "Malformed job ID." });
    return;
  }
  const job = processingQueue.retryJob(id);
  if (!job) {
    res.status(409).json({ error: "JOB_NOT_RETRYABLE", message: "Job not found or not in a failed/cancelled state." });
    return;
  }
  res.json(job);
});

// Direct v1beta Interactions endpoint powered by gemini-4-hydrogen
app.post("/api/ai/interactions", async (req, res) => {
  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error: "GEMINI_API_KEY_MISSING",
      message: "Gemini API key is not configured in Settings > Secrets. Configure GEMINI_API_KEY to use Gemini Interactions.",
    });
    return;
  }

  try {
    const {
      input,
      imageBase64,
      mimeType = "image/png",
      systemInstruction,
      previousInteractionId,
    } = req.body as {
      input?: string;
      imageBase64?: string;
      mimeType?: string;
      systemInstruction?: string;
      previousInteractionId?: string;
    };

    const trimmedInput = typeof input === "string" ? input.trim() : "";
    if (!trimmedInput && !imageBase64) {
      res.status(400).json({ error: "INVALID_INPUT", message: "A prompt or image input is required." });
      return;
    }

    const cleanBase64 = imageBase64 ? imageBase64.replace(/^data:[^;]+;base64,/, "") : "";
    const interactionInput = cleanBase64
      ? [
          { type: "image" as const, mime_type: mimeType, data: cleanBase64 },
          { type: "text" as const, text: trimmedInput || "Analyze this image." },
        ]
      : trimmedInput;

    const interaction = await createInteractionWithRetry(ai, {
      model: DEFAULT_INTERACTIONS_MODEL,
      input: interactionInput,
      ...(systemInstruction ? { system_instruction: systemInstruction } : {}),
      ...(previousInteractionId ? { previous_interaction_id: previousInteractionId } : { store: false }),
    });

    res.json({
      id: interaction.id,
      model: DEFAULT_INTERACTIONS_MODEL,
      text: interaction.output_text || "",
    });
  } catch (err: unknown) {
    sendGeminiError(res, err, "Gemini interaction request failed.");
  }
});

// AI Subject & Object Detection + Auto Color/Tone Analysis (uses gemini-4-hydrogen via v1beta Interactions API)
app.post("/api/ai/analyze", async (req, res) => {
  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error: "GEMINI_API_KEY_MISSING",
      message: "Gemini API key is not configured in Settings > Secrets. Configure GEMINI_API_KEY to use AI Studio analysis.",
    });
    return;
  }

  try {
    const { imageBase64, mimeType = "image/png", task = "subject-detection", prompt = "" } = req.body as {
      imageBase64?: string;
      mimeType?: string;
      task?: string;
      prompt?: string;
    };

    if (!imageBase64 && task !== "design-critique") {
      res.status(400).json({ error: "INVALID_INPUT", message: "An active canvas image is required for AI analysis." });
      return;
    }

    const cleanBase64 = imageBase64 ? imageBase64.replace(/^data:[^;]+;base64,/, "") : "";

    if (task === "subject-detection" || task === "object-selection") {
      const interaction = await createInteractionWithRetry(ai, {
        model: DEFAULT_INTERACTIONS_MODEL,
        input: [
          { type: "image", mime_type: mimeType, data: cleanBase64 },
          {
            type: "text",
            text: `Identify the primary subject and notable objects in this image${prompt ? ` matching "${prompt}"` : ""}. Return normalized bounding boxes in [0, 1] coordinates (x, y, width, height) and labels.`,
          },
        ],
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              summary: { type: "string" },
              detections: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    label: { type: "string" },
                    x: { type: "number" },
                    y: { type: "number" },
                    width: { type: "number" },
                    height: { type: "number" },
                    confidence: { type: "number" },
                  },
                  required: ["label", "x", "y", "width", "height"],
                },
              },
            },
            required: ["summary", "detections"],
          },
        },
        store: false,
      });

      const parsed = JSON.parse(interaction.output_text?.trim() || '{"summary":"","detections":[]}');
      res.json(parsed);
      return;
    }

    if (task === "color-grade" || task === "photo-enhance") {
      const interaction = await createInteractionWithRetry(ai, {
        model: DEFAULT_INTERACTIONS_MODEL,
        input: [
          { type: "image", mime_type: mimeType, data: cleanBase64 },
          {
            type: "text",
            text: `Analyze this photograph's exposure, contrast, white balance, shadows/highlights, and saturation${prompt ? ` for the style: "${prompt}"` : ""}. Recommend exact numeric photo-editor adjustments.`,
          },
        ],
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              rationale: { type: "string" },
              brightness: { type: "number" },
              contrast: { type: "number" },
              exposure: { type: "number" },
              vibrance: { type: "number" },
              saturation: { type: "number" },
              temperature: { type: "number" },
              tint: { type: "number" },
              shadows: { type: "number" },
              highlights: { type: "number" },
            },
            required: ["rationale", "brightness", "contrast", "exposure", "vibrance", "saturation", "temperature", "tint", "shadows", "highlights"],
          },
        },
        store: false,
      });

      const parsed = JSON.parse(interaction.output_text?.trim() || "{}");
      res.json(parsed);
      return;
    }

    // General design / retouching critique or prompt helper
    const interaction = await createInteractionWithRetry(ai, {
      model: DEFAULT_INTERACTIONS_MODEL,
      input: cleanBase64
        ? [
            { type: "image", mime_type: mimeType, data: cleanBase64 },
            {
              type: "text",
              text: prompt || "Provide concise, actionable graphic design, typography, and retouching recommendations for this composition.",
            },
          ]
        : prompt || "Provide concise graphic design tips.",
      store: false,
    });

    res.json({ text: interaction.output_text || "" });
  } catch (err: unknown) {
    sendGeminiError(res, err, "AI analysis request failed.");
  }
});

// AI Generative Pixel Operations (Text-to-Image, Generative Fill, Background Remover, Upscale, Sky Replacement, etc.)
app.post("/api/ai/pixel-studio", async (req, res) => {
  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error: "GEMINI_API_KEY_MISSING",
      message: "Gemini API key is not configured in Settings > Secrets. No synthetic or fake fallback results are generated.",
    });
    return;
  }

  // Paid Gemini image generation models require explicit paid API key authorization
  if (process.env.ENABLE_PAID_IMAGE_AI !== "true") {
    res.status(402).json({
      error: "PAID_IMAGE_MODEL_UNAVAILABLE",
      message:
        "Generative pixel synthesis (AI Image Generator, Generative Fill, AI Background Remover, AI Upscaler, AI Sky Replacement) requires a paid Gemini API key for image models. Use Subject/Color Analysis or local pixel tools (Magic Wand, Content-Aware Patch, Bilateral Skin Smoothing, Curves), or configure a paid key in Settings > Secrets.",
    });
    return;
  }

  res.status(501).json({
    error: "PAID_IMAGE_MODEL_UNAVAILABLE",
    message: "Paid image model integration was declined for this workspace.",
  });
});

async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  const httpServer = http.createServer(app);
  const cloudSync = new CloudSyncServer(httpServer);
  cloudSyncRef = cloudSync;
  processingQueue.setEventListener((job) => {
    cloudSync.broadcastJobEvent(job);
  });

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`PHOTOSHOP D cloud server + WebSocket running at http://localhost:${PORT} (ws:/ws)`);
  });
}

startServer();
