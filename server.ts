import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import { GoogleGenAI } from "@google/genai";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;

app.use(express.json({ limit: "50mb" }));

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
  });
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

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`PHOTOSHOP D server running at http://localhost:${PORT}`);
  });
}

startServer();
