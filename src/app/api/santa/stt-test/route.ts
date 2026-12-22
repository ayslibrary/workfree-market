import { NextResponse } from "next/server";
import { del, list, put } from "@vercel/blob";

export const maxDuration = 120;

// Owner-only, preview-only: transcribe a narration recording for Shorts editing.
// Upload:     GET ?token=...&up=<name>&i=<k>&d=<base64url chunk>
// Transcribe: GET ?token=...&stt=<name>   (deletes the uploaded chunks afterwards)
export async function GET(req: Request) {
  const url = new URL(req.url);
  const token = process.env.SANTA_ADMIN_TOKEN;
  if (!token || url.searchParams.get("token") !== token || process.env.VERCEL_ENV === "production") {
    return NextResponse.json({ ok: false }, { status: 404 });
  }
  const safe = (s: string | null) => (s || "").replace(/[^a-zA-Z0-9_-]/g, "");

  const up = safe(url.searchParams.get("up"));
  if (up) {
    const i = Number(url.searchParams.get("i") || 0);
    await put(`shorts/stt/${up}/${String(i).padStart(4, "0")}.txt`, url.searchParams.get("d") || "", {
      access: "public",
      contentType: "text/plain",
      addRandomSuffix: false,
      allowOverwrite: true,
    });
    return NextResponse.json({ ok: true, i });
  }

  const name = safe(url.searchParams.get("stt"));
  if (!name) return NextResponse.json({ ok: false, error: "missing" }, { status: 400 });
  const r = await list({ prefix: `shorts/stt/${name}/`, limit: 1000 });
  const blobs = r.blobs.sort((a, b) => a.pathname.localeCompare(b.pathname));
  const parts = await Promise.all(blobs.map((b) => fetch(b.url, { cache: "no-store" }).then((x) => x.text())));
  const audio = Buffer.from(parts.join(""), "base64url");

  const prompt =
    url.searchParams.get("prompt") ||
    "This is a Korean YouTube Shorts narration that also contains short Japanese phrases. " +
      "Transcribe it verbatim, one utterance per line, each line prefixed with its start and end time as [ss.s-ss.s] in seconds. " +
      "Write Japanese in Japanese script and Korean in Hangul. Do not add anything else.";
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${url.searchParams.get("model") || "gemini-2.5-flash"}:generateContent`,
    {
      method: "POST",
      headers: { "x-goog-api-key": process.env.GEMINI_API_KEY || "", "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { inlineData: { mimeType: url.searchParams.get("mime") || "audio/ogg", data: audio.toString("base64") } },
              { text: prompt },
            ],
          },
        ],
      }),
    },
  );
  const j = await res.json();
  const text = j?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text || "").join("") || "";
  if (res.ok && url.searchParams.get("keep") !== "1") await del(blobs.map((b) => b.url));
  return NextResponse.json({ ok: res.ok, bytes: audio.length, chunks: blobs.length, text, error: res.ok ? undefined : j });
}

// Direct variant without Blob storage: POST ?token=...&model=...&prompt=...  (body = raw audio bytes)
export async function POST(req: Request) {
  const url = new URL(req.url);
  const token = process.env.SANTA_ADMIN_TOKEN;
  if (!token || url.searchParams.get("token") !== token || process.env.VERCEL_ENV === "production") {
    return NextResponse.json({ ok: false }, { status: 404 });
  }
  const audio = Buffer.from(await req.arrayBuffer());
  const prompt =
    url.searchParams.get("prompt") ||
    "Transcribe this audio verbatim. Write Korean in Hangul and Japanese in Japanese script. Output only the text.";
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${url.searchParams.get("model") || "gemini-3.5-flash"}:generateContent`,
    {
      method: "POST",
      headers: { "x-goog-api-key": process.env.GEMINI_API_KEY || "", "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { inlineData: { mimeType: url.searchParams.get("mime") || "audio/ogg", data: audio.toString("base64") } },
              { text: prompt },
            ],
          },
        ],
      }),
    },
  );
  const j = await res.json();
  const text = j?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text || "").join("") || "";
  return NextResponse.json({ ok: res.ok, bytes: audio.length, text, error: res.ok ? undefined : j });
}
