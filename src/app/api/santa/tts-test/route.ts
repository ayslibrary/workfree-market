import { NextResponse } from "next/server";
import { put } from "@vercel/blob";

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

// Owner-only, preview-only: generate narration clips for Shorts and store them in Blob.
// GET /api/santa/tts-test?token=...&segs=<base64url JSON [{id,text,voice,style}]>
export async function GET(req: Request) {
  const url = new URL(req.url);
  const token = process.env.SANTA_ADMIN_TOKEN;
  if (!token || url.searchParams.get("token") !== token || process.env.VERCEL_ENV === "production") {
    return NextResponse.json({ ok: false }, { status: 404 });
  }
  let segs: Seg[];
  try {
    segs = JSON.parse(Buffer.from(url.searchParams.get("segs") || "", "base64url").toString("utf8"));
  } catch {
    return NextResponse.json({ ok: false, error: "bad segs" }, { status: 400 });
  }
  const out: Record<string, string> = {};
  const errors: Record<string, string> = {};
  await Promise.all(
    segs.map(async (s) => {
      try {
        const audio = await openaiTts(s);
        const b = await put(`shorts/tts/${s.id}.mp3`, Buffer.from(audio), { access: "public", contentType: "audio/mpeg", addRandomSuffix: true });
        out[s.id] = b.url;
      } catch (e) {
        errors[s.id] = (e as Error).message;
      }
    })
  );
  return NextResponse.json({ ok: Object.keys(errors).length === 0, urls: out, errors });
}
