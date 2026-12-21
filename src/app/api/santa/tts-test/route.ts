import { NextResponse } from "next/server";
import { list, put } from "@vercel/blob";

export const maxDuration = 120;

type Seg = { id: string; text: string; voice?: string; style?: string };

async function openaiTts(seg: Seg): Promise<Uint8Array> {
  const res = await fetch("https://api.openai.com/v1/audio/speech", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "gpt-4o-mini-tts",
      voice: seg.voice || "coral",
      input: seg.text,
      instructions: seg.style || "",
      response_format: "mp3",
    }),
  });
  if (!res.ok) throw new Error(`openai ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return new Uint8Array(await res.arrayBuffer());
}

function pcmToWav(pcm: Uint8Array, rate = 24000): Uint8Array {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVE", 8); h.write("fmt ", 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(pcm.length, 40);
  return new Uint8Array(Buffer.concat([h, Buffer.from(pcm)]));
}

async function geminiTts(seg: Seg, model: string): Promise<Uint8Array> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": process.env.GEMINI_API_KEY || "", "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: seg.style ? `${seg.style}\n\n${seg.text}` : seg.text }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: seg.voice || "Zephyr" } } },
        },
      }),
    });
    if (res.status === 429 && attempt < 3) {
      await new Promise((r) => setTimeout(r, 8000));
      continue;
    }
    if (!res.ok) throw new Error(`gemini ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const j = await res.json();
    const b64 = j?.candidates?.[0]?.content?.parts?.find((p: { inlineData?: { data: string } }) => p.inlineData)?.inlineData?.data;
    if (!b64) throw new Error("gemini: no audio");
    return pcmToWav(new Uint8Array(Buffer.from(b64, "base64")));
  }
  throw new Error("gemini: rate limited");
}

// Owner-only, preview-only: generate narration clips for Shorts and store them in Blob.
// GET /api/santa/tts-test?token=...&segs=<base64url JSON [{id,text,voice,style}]>
export async function GET(req: Request) {
  const url = new URL(req.url);
  const token = process.env.SANTA_ADMIN_TOKEN;
  if (!token || url.searchParams.get("token") !== token || process.env.VERCEL_ENV === "production") {
    return NextResponse.json({ ok: false }, { status: 404 });
  }
  if (url.searchParams.get("list")) {
    const r = await list({ prefix: url.searchParams.get("list") || "shorts/", limit: 500 });
    return NextResponse.json(r.blobs.map((b) => [b.pathname, b.url, b.uploadedAt]));
  }
  let segs: Seg[];
  try {
    segs = JSON.parse(Buffer.from(url.searchParams.get("segs") || "", "base64url").toString("utf8"));
  } catch {
    return NextResponse.json({ ok: false, error: "bad segs" }, { status: 400 });
  }
  const out: Record<string, string> = {};
  const errors: Record<string, string> = {};
  const provider = url.searchParams.get("provider") || "gemini";
  const model = url.searchParams.get("model") || "gemini-2.5-flash-preview-tts";
  const t0 = Date.now();
  for (const s of segs) {
    if (Date.now() - t0 > 45_000) {
      errors[s.id] = "time budget";
      continue;
    }
    try {
      const audio = provider === "openai" ? await openaiTts(s) : await geminiTts(s, model);
      const ext = provider === "openai" ? "mp3" : "wav";
      const b = await put(`shorts/tts/${s.id}.${ext}`, Buffer.from(audio), {
        access: "public",
        contentType: provider === "openai" ? "audio/mpeg" : "audio/wav",
        addRandomSuffix: true,
      });
      out[s.id] = b.url;
    } catch (e) {
      errors[s.id] = (e as Error).message;
    }
  }
  return NextResponse.json({ ok: Object.keys(errors).length === 0, urls: out, errors });
}
