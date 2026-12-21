import { NextResponse } from "next/server";
import { generateSantaVideo, storeVideo } from "@/lib/santaVideo";
import { put } from "@vercel/blob";

export const maxDuration = 300;

// Owner-only quality test on preview deployments:
// GET /api/santa/test?token=...&q=living+room+christmas+night
export async function GET(req: Request) {
  const url = new URL(req.url);
  const token = process.env.SANTA_ADMIN_TOKEN;
  if (!token || url.searchParams.get("token") !== token || process.env.VERCEL_ENV === "production") {
    return NextResponse.json({ ok: false }, { status: 404 });
  }
  if (url.searchParams.get("list") === "1") {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=${process.env.GEMINI_API_KEY}`);
    const j = await r.json();
    return NextResponse.json((j.models || []).filter((m: { name: string }) => /veo/i.test(m.name)).map((m: { name: string; supportedGenerationMethods: string[] }) => [m.name, m.supportedGenerationMethods]));
  }
  try {
    let image: Uint8Array | null = null;
    let imageUrl: string | null = null;
    const q = url.searchParams.get("q") || "cozy living room christmas tree night";
    const pick = Number(url.searchParams.get("pick") || "0");
    if (process.env.PEXELS_API_KEY && url.searchParams.get("noimage") !== "1") {
      const r = await fetch(`https://api.pexels.com/v1/search?query=${encodeURIComponent(q)}&orientation=landscape&per_page=10`, {
        headers: { Authorization: process.env.PEXELS_API_KEY },
      });
      const j = await r.json();
      const photo = j?.photos?.[pick];
      if (photo) {
        const buf = new Uint8Array(await (await fetch(photo.src.large)).arrayBuffer());
        image = buf;
        const saved = await put(`santa/test/room.jpg`, Buffer.from(buf), { access: "public", contentType: "image/jpeg", addRandomSuffix: true });
        imageUrl = saved.url;
      }
    }
    const t0 = Date.now();
    const video = await generateSantaVideo({ image, aspect: "16:9", modelId: url.searchParams.get("model") || undefined });
    const videoUrl = await storeVideo(`test-${Date.now()}`, video.data, video.mediaType);
    return NextResponse.json({ ok: true, imageUrl, videoUrl, seconds: Math.round((Date.now() - t0) / 1000), bytes: video.data.length });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error)?.message || String(e) }, { status: 500 });
  }
}
