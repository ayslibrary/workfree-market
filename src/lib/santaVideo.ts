import { experimental_generateVideo as generateVideo } from "ai";
import { createGoogle } from "@ai-sdk/google";
import { head, put } from "@vercel/blob";

export const SANTA_PRICE = 990;

export const SANTA_PROMPT = [
  "This image is a still frame from a fixed home security camera inside a family home at night.",
  "The camera stays completely static: no zoom, no pan, no cuts. Keep the room, furniture and lighting exactly as in the image.",
  "A real person dressed as Santa Claus enters the room from the side of the frame: a plump older man with a full natural white beard,",
  "a red velvet suit with white fur trim, black belt, black boots and a red hat, carrying a big cloth sack over his shoulder.",
  "He tiptoes quietly to the open floor, crouches down and gently places a gift box wrapped in red paper with a gold ribbon on the floor,",
  "stands up, looks up at the camera, smiles and waves, then walks out of the frame.",
  "Photorealistic, natural human motion, grainy low-light security camera footage.",
].join(" ");

export const SANTA_NEGATIVE =
  "cartoon, animation, 3D render, CGI, illustration, camera movement, zoom, cut, text, subtitles, watermark, distorted face, extra limbs, morphing furniture";

// Model ids with a "/" (e.g. google/veo-3.1-lite-generate-001) go through Vercel AI Gateway
// (auth is automatic on Vercel). Bare ids (e.g. veo-3.1-fast-generate-preview) use GEMINI_API_KEY directly.
const DEFAULT_MODEL = "google/veo-3.1-lite-generate-001";

function videoModel(modelId?: string) {
  const id = modelId || process.env.SANTA_VIDEO_MODEL || DEFAULT_MODEL;
  if (id.includes("/")) return id;
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY is not configured");
  return createGoogle({ apiKey }).video(id);
}

export async function generateSantaVideo(opts: {
  image?: Uint8Array | null;
  aspect: "16:9" | "9:16";
  prompt?: string;
  modelId?: string;
}): Promise<{ data: Uint8Array; mediaType: string }> {
  const text = opts.prompt || SANTA_PROMPT;
  const { video } = await generateVideo({
    model: videoModel(opts.modelId),
    prompt: opts.image ? { image: opts.image, text } : text,
    aspectRatio: opts.aspect,
    duration: 8,
    maxRetries: 1,
    poll: { intervalMs: 5000, timeoutMs: 280000 },
    providerOptions: {
      google: {
        personGeneration: "allow_adult",
        negativePrompt: SANTA_NEGATIVE,
        pollIntervalMs: 5000,
        pollTimeoutMs: 280000,
      },
      vertex: { personGeneration: "allow_adult", negativePrompt: SANTA_NEGATIVE },
      bytedance: { watermark: false },
    },
  });
  return { data: video.uint8Array, mediaType: video.mediaType || "video/mp4" };
}

// ---- order bookkeeping in Vercel Blob (one generation per paid order) ----
export type SantaOrder = { status: "processing" | "done" | "failed"; url?: string; at: number; error?: string };

const orderPath = (paymentId: string) => `santa/orders/${paymentId}.json`;

export async function readOrder(paymentId: string): Promise<SantaOrder | null> {
  try {
    const meta = await head(orderPath(paymentId));
    const res = await fetch(`${meta.url}?t=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) return null;
    return (await res.json()) as SantaOrder;
  } catch {
    return null;
  }
}

export async function writeOrder(paymentId: string, order: SantaOrder) {
  await put(orderPath(paymentId), JSON.stringify(order), {
    access: "public",
    contentType: "application/json",
    addRandomSuffix: false,
    allowOverwrite: true,
    cacheControlMaxAge: 60,
  });
}

export async function storeVideo(name: string, data: Uint8Array, mediaType: string) {
  const blob = await put(`santa/videos/${name}.mp4`, Buffer.from(data), {
    access: "public",
    contentType: mediaType,
    addRandomSuffix: true,
  });
  return blob.url;
}

export async function verifyPortonePayment(paymentId: string): Promise<{ ok: boolean; verified: boolean; reason?: string }> {
  const secret = process.env.PORTONE_API_SECRET;
  if (!secret) return { ok: true, verified: false };
  const res = await fetch(`https://api.portone.io/payments/${encodeURIComponent(paymentId)}`, {
    headers: { Authorization: `PortOne ${secret}` },
    cache: "no-store",
  });
  if (!res.ok) return { ok: false, verified: false, reason: `portone-${res.status}` };
  const p = await res.json();
  const paid = p?.status === "PAID" && Number(p?.amount?.total) === SANTA_PRICE;
  return paid ? { ok: true, verified: true } : { ok: false, verified: false, reason: "not-paid" };
}

export function decodeDataUrl(dataUrl: string): Uint8Array | null {
  const m = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(dataUrl || "");
  if (!m) return null;
  return new Uint8Array(Buffer.from(m[2], "base64"));
}
