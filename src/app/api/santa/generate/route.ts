import { NextResponse } from "next/server";
import {
  decodeDataUrl,
  generateSantaVideo,
  readOrder,
  storeVideo,
  verifyPortonePayment,
  writeOrder,
} from "@/lib/santaVideo";

export const maxDuration = 300;

// POST { paymentId, image: dataURL, aspect } -> { url } (one AI video per paid order)
export async function POST(req: Request) {
  let body: { paymentId?: string; image?: string; aspect?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, reason: "bad-request" }, { status: 400 });
  }
  const paymentId = String(body.paymentId || "");
  if (!/^santa-[A-Za-z0-9-]{6,80}$/.test(paymentId)) {
    return NextResponse.json({ ok: false, reason: "invalid-payment-id" }, { status: 400 });
  }
  const image = decodeDataUrl(String(body.image || ""));
  if (!image) return NextResponse.json({ ok: false, reason: "invalid-image" }, { status: 400 });
  const aspect = body.aspect === "9:16" ? "9:16" : "16:9";

  // AI generation costs money: never run it without a server-verified payment.
  if (!process.env.PORTONE_API_SECRET) {
    return NextResponse.json({ ok: false, reason: "payment-verification-not-configured" }, { status: 503 });
  }
  const pay = await verifyPortonePayment(paymentId);
  if (!pay.ok || !pay.verified) {
    return NextResponse.json({ ok: false, reason: pay.reason || "not-paid" }, { status: 402 });
  }

  const existing = await readOrder(paymentId);
  if (existing?.status === "done" && existing.url) {
    return NextResponse.json({ ok: true, url: existing.url });
  }
  if (existing?.status === "processing" && Date.now() - existing.at < 6 * 60 * 1000) {
    return NextResponse.json({ ok: false, reason: "processing" }, { status: 409 });
  }
  if (existing?.status === "failed" && (existing as { tries?: number }).tries! >= 2) {
    return NextResponse.json({ ok: false, reason: "failed-contact-support" }, { status: 500 });
  }
  const tries = ((existing as { tries?: number } | null)?.tries || 0) + 1;
  await writeOrder(paymentId, { status: "processing", at: Date.now(), tries } as never);

  try {
    const video = await generateSantaVideo({ image, aspect });
    const url = await storeVideo(paymentId, video.data, video.mediaType);
    await writeOrder(paymentId, { status: "done", url, at: Date.now(), tries } as never);
    return NextResponse.json({ ok: true, url });
  } catch (e) {
    const msg = (e as Error)?.message || String(e);
    console.error("santa generate failed", paymentId, msg);
    await writeOrder(paymentId, { status: "failed", at: Date.now(), error: msg.slice(0, 300), tries } as never);
    return NextResponse.json({ ok: false, reason: "generation-failed" }, { status: 500 });
  }
}
