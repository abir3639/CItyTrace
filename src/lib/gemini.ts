import { GoogleGenAI } from "@google/genai";

const DEFAULT_MODEL_CHAIN = [
  "gemini-3.5-flash-lite",
  "gemini-4-hydrogen",
] as const;

export function getGeminiApiKey(): string | null {
  const raw = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  const trimmed = raw?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
}

export function getGeminiModelChain(): string[] {
  const preferred = process.env.GEMINI_MODEL?.trim();
  const list = preferred
    ? [preferred, ...DEFAULT_MODEL_CHAIN]
    : [...DEFAULT_MODEL_CHAIN];
  return [...new Set(list)];
}

function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const match = /^```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```$/i.exec(trimmed);
  return match ? match[1].trim() : trimmed;
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`${label} timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function runStructuredGemini<T>({
  systemInstruction,
  input,
  schema,
  timeoutMs = 12_000,
}: {
  systemInstruction: string;
  input: string;
  schema: Record<string, unknown>;
  timeoutMs?: number;
}): Promise<{ data: T; model: string } | null> {
  const apiKey = getGeminiApiKey();
  if (!apiKey) return null;

  const ai = new GoogleGenAI({ apiKey });
  const models = getGeminiModelChain();

  for (const model of models) {
    try {
      const interaction = await withTimeout(
        ai.interactions.create({
          model,
          system_instruction: systemInstruction,
          input,
          store: false,
          ...(model.startsWith("gemini-4-")
            ? { generation_config: { thinking_level: "low" as const } }
            : {}),
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema,
          },
        }),
        timeoutMs,
        `Gemini (${model})`
      );

      const rawText = interaction.output_text;
      if (!rawText) {
        console.warn(`Gemini (${model}) returned empty output_text, trying next model.`);
        continue;
      }

      const parsed = JSON.parse(stripJsonFences(rawText)) as T;
      return { data: parsed, model };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`Gemini (${model}) failed, falling back:`, message);
    }
  }

  return null;
}
