import { NextResponse } from "next/server";

const SANTA_PRICE = 990;

// Verifies a PortOne V2 payment server-side when PORTONE_API_SECRET is configured.
export async function POST(req: Request) {
  let paymentId = "";
  try {
    const body = await req.json();
    paymentId = String(body?.paymentId || "");
  } catch {
    return NextResponse.json({ ok: false, reason: "bad-request" }, { status: 400 });
  }
  if (!/^santa-[A-Za-z0-9-]{6,80}$/.test(paymentId)) {
    return NextResponse.json({ ok: false, reason: "invalid-payment-id" }, { status: 400 });
  }

  const secret = process.env.PORTONE_API_SECRET;
  if (!secret) {
    // Secret not configured yet: accept the client result but flag it as unverified.
    return NextResponse.json({ ok: true, verified: false });
  }

  try {
    const res = await fetch(`https://api.portone.io/payments/${encodeURIComponent(paymentId)}`, {
      headers: { Authorization: `PortOne ${secret}` },
      cache: "no-store",
    });
    if (!res.ok) {
      return NextResponse.json({ ok: false, reason: `portone-${res.status}` }, { status: 402 });
    }
    const payment = await res.json();
    const paid = payment?.status === "PAID" && Number(payment?.amount?.total) === SANTA_PRICE;
    if (!paid) {
      return NextResponse.json({ ok: false, reason: "not-paid" }, { status: 402 });
    }
    return NextResponse.json({ ok: true, verified: true });
  } catch {
    return NextResponse.json({ ok: false, reason: "verify-error" }, { status: 502 });
  }
}
