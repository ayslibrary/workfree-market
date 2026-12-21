"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import * as PortOne from "@portone/browser-sdk/v2";
import {
  DEFAULT_CONFIG,
  GiftColor,
  SantaConfig,
  SantaRenderer,
  recordVideo,
} from "./santaEngine";

const PRICE = 990;
const STORE_ID = "store-f7c52ad9-3899-4b5b-87b4-cc5cdcdbb5d4";
const CHANNEL_KEY = "channel-key-9a6add1a-15df-43ab-8242-e8df711d7a9a";
const DRAFT_KEY = "santa_draft_v1";
const CREDIT_KEY = "santa_credits_v1";
const KAKAO_CHAT = "http://pf.kakao.com/_qvNxnX/chat";

type Credit = { paymentId: string; at: number };

function loadCredits(): Credit[] {
  try {
    return JSON.parse(localStorage.getItem(CREDIT_KEY) || "[]");
  } catch {
    return [];
  }
}
function saveCredits(c: Credit[]) {
  localStorage.setItem(CREDIT_KEY, JSON.stringify(c));
}

async function fileToDataUrl(file: File, maxSide = 1920): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = rej;
      i.src = url;
    });
    const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * k);
    c.height = Math.round(img.naturalHeight * k);
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.88);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = rej;
    i.src = src;
  });
}

const GIFTS: { id: GiftColor; label: string; sw: string }[] = [
  { id: "red", label: "빨강", sw: "#c41e3a" },
  { id: "green", label: "초록", sw: "#1f7a3e" },
  { id: "blue", label: "파랑", sw: "#2459b8" },
  { id: "gold", label: "금색", sw: "#d9a93a" },
];

function Snow() {
  const flakes = Array.from({ length: 36 });
  return (
    <div className="pointer-events-none fixed inset-0 overflow-hidden z-0" aria-hidden>
      {flakes.map((_, i) => (
        <span
          key={i}
          className="santa-flake"
          style={{
            left: `${(i * 137) % 100}%`,
            animationDuration: `${8 + ((i * 7) % 10)}s`,
            animationDelay: `${-((i * 3) % 12)}s`,
            fontSize: `${8 + ((i * 5) % 10)}px`,
            opacity: 0.35 + ((i * 11) % 50) / 100,
          }}
        >
          ❄
        </span>
      ))}
    </div>
  );
}

function DemoPlayer() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    const r = new SantaRenderer(ref.current);
    r.setConfig({ ...DEFAULT_CONFIG, watermark: false, endingCaption: true, childName: "서윤", camLabel: "서윤이네 거실" });
    let raf = 0;
    const t0 = performance.now();
    const loop = () => {
      const t = ((performance.now() - t0) / 1000) % r.duration;
      r.render(t);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  return <canvas ref={ref} className="w-full h-auto rounded-xl bg-black block" />;
}

export default function SantaPage() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<SantaRenderer | null>(null);
  const recordingRef = useRef(false);
  const [cfg, setCfg] = useState<SantaConfig>({ ...DEFAULT_CONFIG });
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [credits, setCredits] = useState<Credit[]>([]);
  const [paying, setPaying] = useState(false);
  const [recording, setRecording] = useState(false);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<{ url: string; name: string; blob: Blob } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [buyerName, setBuyerName] = useState("");
  const [placeMode, setPlaceMode] = useState(true);

  const update = (patch: Partial<SantaConfig>) => setCfg((c) => ({ ...c, ...patch }));

  // init renderer + restore draft (after payment redirect) + handle payment result
  useEffect(() => {
    if (!canvasRef.current) return;
    const r = new SantaRenderer(canvasRef.current);
    rendererRef.current = r;
    if (process.env.NODE_ENV !== "production") (window as unknown as { __santa: SantaRenderer }).__santa = r;
    setCredits(loadCredits());

    (async () => {
      try {
        const raw = localStorage.getItem(DRAFT_KEY);
        if (raw) {
          const d = JSON.parse(raw);
          if (d.cfg) setCfg({ ...DEFAULT_CONFIG, ...d.cfg, watermark: true });
          if (d.photo) {
            setPhotoUrl(d.photo);
            r.setPhoto(await loadImage(d.photo));
          }
        }
      } catch {
        /* ignore */
      }

      const q = new URLSearchParams(window.location.search);
      const pid = q.get("paymentId");
      if (pid && pid.startsWith("santa-")) {
        const code = q.get("code");
        window.history.replaceState(null, "", window.location.pathname + "#make");
        if (code) {
          setNotice(`결제가 완료되지 않았어요: ${q.get("message") || code}`);
        } else {
          await grantCredit(pid);
        }
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // preview loop
  useEffect(() => {
    const r = rendererRef.current;
    if (!r) return;
    r.setConfig(cfg);
    let raf = 0;
    const t0 = performance.now();
    const loop = () => {
      if (!recordingRef.current) {
        const t = ((performance.now() - t0) / 1000) % r.duration;
        r.showGuide = placeMode && t < 1.3;
        r.render(t);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [cfg, photoUrl, placeMode]);

  // persist draft so it survives the mobile payment redirect
  useEffect(() => {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ cfg, photo: photoUrl }));
    } catch {
      try {
        localStorage.setItem(DRAFT_KEY, JSON.stringify({ cfg }));
      } catch {
        /* ignore */
      }
    }
  }, [cfg, photoUrl]);

  const grantCredit = async (paymentId: string) => {
    const existing = loadCredits();
    if (existing.some((c) => c.paymentId === paymentId)) return;
    try {
      const res = await fetch("/api/santa/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paymentId }),
      });
      const j = await res.json();
      if (!j.ok) {
        setNotice("결제 확인에 실패했어요. 카카오톡 채널로 결제 시간을 알려주시면 바로 처리해 드릴게요.");
        return;
      }
    } catch {
      setNotice("결제 확인 중 네트워크 오류가 발생했어요. 새로고침 후 다시 시도하거나 카카오톡 채널로 문의해 주세요.");
      return;
    }
    const next = [...existing, { paymentId, at: Date.now() }];
    saveCredits(next);
    setCredits(next);
    setNotice("🎉 결제 완료! 이제 [워터마크 없는 영상 만들기]를 눌러 주세요.");
  };

  const onPhoto = async (f: File | undefined) => {
    if (!f) return;
    try {
      const url = await fileToDataUrl(f);
      setPhotoUrl(url);
      await rendererRef.current?.setPhoto(await loadImage(url));
      setResult(null);
    } catch {
      setNotice("사진을 불러오지 못했어요. JPG/PNG 사진으로 다시 시도해 주세요.");
    }
  };

  const onCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!placeMode) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;
    update({ giftX: Math.min(0.92, Math.max(0.08, x)), floorY: Math.min(0.98, Math.max(0.45, y)) });
  };

  const pay = async () => {
    setPaying(true);
    setNotice(null);
    try {
      const paymentId = `santa-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const response = await PortOne.requestPayment({
        storeId: STORE_ID,
        channelKey: CHANNEL_KEY,
        paymentId,
        orderName: "산타 CCTV 합성 영상 1편",
        totalAmount: PRICE,
        currency: "CURRENCY_KRW",
        payMethod: "EASY_PAY",
        redirectUrl: `${window.location.origin}/santa`,
        customer: { fullName: buyerName.trim() || "고객" },
      });
      if (!response) return; // redirected (mobile)
      if (response.code != null) {
        setNotice(`결제가 완료되지 않았어요: ${response.message || "취소됨"}`);
      } else {
        await grantCredit(response.paymentId || paymentId);
      }
    } catch (err) {
      setNotice(`결제 요청 중 오류: ${(err as Error)?.message || err}`);
    } finally {
      setPaying(false);
    }
  };

  const makeVideo = useCallback(async () => {
    const r = rendererRef.current;
    const current = loadCredits();
    if (!r || current.length === 0) return;
    setRecording(true);
    recordingRef.current = true;
    setProgress(0);
    setResult(null);
    r.showGuide = false;
    r.setConfig({ ...cfg, watermark: false });
    try {
      const { blob, ext } = await recordVideo(r, setProgress);
      const used = current[0];
      const rest = current.slice(1);
      saveCredits(rest);
      setCredits(rest);
      const name = `산타CCTV_${(cfg.childName || "우리집").trim()}_${used.paymentId.slice(-6)}.${ext}`;
      setResult({ url: URL.createObjectURL(blob), name, blob });
      setNotice("✅ 영상이 완성됐어요! 아래 버튼으로 저장하세요. (이 창을 닫으면 다시 받을 수 없어요)");
    } catch (err) {
      setNotice(`영상 생성 실패: ${(err as Error)?.message || err} — 결제권은 차감되지 않았어요.`);
    } finally {
      recordingRef.current = false;
      setRecording(false);
      r.setConfig({ ...cfg, watermark: true });
    }
  }, [cfg]);

  const share = async () => {
    if (!result) return;
    const file = new File([result.blob], result.name, { type: result.blob.type });
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
    if (nav.canShare && nav.canShare({ files: [file] })) {
      try {
        await nav.share({ files: [file], title: "산타 CCTV 영상" });
      } catch {
        /* cancelled */
      }
    } else {
      setNotice("이 기기에서는 바로 공유가 안 돼요. [영상 저장하기]로 저장 후 보내 주세요.");
    }
  };

  const hasCredit = credits.length > 0;

  return (
    <div className="santa-root min-h-screen text-white relative">
      <Snow />
      <div className="relative z-10">
        {/* header */}
        <header className="max-w-6xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between">
          <a href="/" className="flex items-center gap-2 font-black tracking-tight">
            <span className="text-xl">🎄</span>
            <span>WorkFree Market</span>
          </a>
          <a href="#make" className="px-4 py-2 rounded-full bg-[#c8102e] hover:bg-[#e0153a] text-sm font-extrabold shadow-lg">
            990원에 만들기
          </a>
        </header>

        {/* hero */}
        <section className="max-w-6xl mx-auto px-4 sm:px-6 pt-6 pb-14 grid lg:grid-cols-2 gap-10 items-center">
          <div className="space-y-5">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 border border-white/20 text-xs font-bold">
              <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" /> 2026 크리스마스 한정 · 12/25까지
            </div>
            <h1 className="text-4xl sm:text-5xl font-black leading-tight">
              우리 집 홈캠에<br />
              <span className="text-[#ffd66b]">산타가 찍혔다?!</span>
            </h1>
            <p className="text-white/80 text-base sm:text-lg leading-relaxed">
              거실 사진 한 장이면 끝. 산타 할아버지가 몰래 들어와 <b>선물을 두고 손 흔들고 나가는</b> CCTV 영상을
              바로 만들어 드려요. 크리스마스 아침, 아이에게 보여주세요. 🎅
            </p>
            <div className="flex items-end gap-3">
              <span className="text-white/50 line-through text-lg">9,900원</span>
              <span className="text-5xl font-black text-white">990<span className="text-2xl">원</span></span>
              <span className="text-sm text-white/70 pb-2">/ 영상 1편</span>
            </div>
            <div className="flex flex-wrap gap-2 text-xs font-bold text-white/85">
              <span className="px-3 py-1.5 rounded-full bg-white/10">🔒 사진은 서버에 안 올라가요</span>
              <span className="px-3 py-1.5 rounded-full bg-white/10">⚡ 결제 후 30초 완성</span>
              <span className="px-3 py-1.5 rounded-full bg-white/10">📱 카톡 공유 가능</span>
            </div>
            <a href="#make" className="inline-block mt-2 px-7 py-4 rounded-2xl bg-[#c8102e] hover:bg-[#e0153a] font-black text-lg shadow-xl shadow-red-900/40">
              🎁 지금 우리 집 사진으로 만들기
            </a>
          </div>
          <div className="relative">
            <div className="absolute -inset-3 bg-gradient-to-br from-red-600/40 to-amber-400/30 blur-2xl rounded-3xl" />
            <div className="relative bg-black/60 p-2 rounded-2xl border border-white/15 shadow-2xl">
              <DemoPlayer />
              <p className="text-center text-xs text-white/60 pt-2">▲ 실제 결과물 예시 (샘플 거실)</p>
            </div>
          </div>
        </section>

        {/* steps */}
        <section className="max-w-6xl mx-auto px-4 sm:px-6 pb-14">
          <div className="grid sm:grid-cols-3 gap-4">
            {[
              { n: "1", t: "거실 사진 올리기", d: "홈캠처럼 높은 곳에서 바닥이 보이게 찍으면 가장 리얼해요." },
              { n: "2", t: "선물 위치 콕 찍기", d: "미리보기 화면에서 선물 놓을 바닥을 터치하면 산타가 그 자리에 와요." },
              { n: "3", t: "990원 결제 → 저장", d: "워터마크 없는 원본 영상이 바로 만들어져요. 카톡으로 공유하세요." },
            ].map((s) => (
              <div key={s.n} className="rounded-2xl bg-white/[0.06] border border-white/10 p-5">
                <div className="w-9 h-9 rounded-full bg-[#ffd66b] text-[#0b1530] font-black flex items-center justify-center mb-3">{s.n}</div>
                <div className="font-extrabold text-lg mb-1">{s.t}</div>
                <div className="text-sm text-white/70 leading-relaxed">{s.d}</div>
              </div>
            ))}
          </div>
        </section>

        {/* editor */}
        <section id="make" className="max-w-6xl mx-auto px-4 sm:px-6 pb-16 scroll-mt-4">
          <div className="rounded-3xl bg-white text-slate-900 shadow-2xl overflow-hidden">
            <div className="bg-[#0f5132] text-white px-5 sm:px-7 py-4 flex items-center justify-between">
              <h2 className="text-xl sm:text-2xl font-black">🎬 산타 CCTV 영상 만들기</h2>
              <span className={`text-xs font-extrabold px-3 py-1 rounded-full ${hasCredit ? "bg-[#ffd66b] text-slate-900" : "bg-white/15"}`}>
                {hasCredit ? `제작권 ${credits.length}개 보유` : "미리보기 무료"}
              </span>
            </div>

            <div className="grid lg:grid-cols-[1.35fr_1fr] gap-0">
              {/* preview */}
              <div className="p-4 sm:p-6 bg-slate-50 border-b lg:border-b-0 lg:border-r border-slate-200">
                <div className={`mx-auto ${cfg.aspect === "9:16" ? "max-w-[340px]" : ""}`}>
                  <canvas
                    ref={canvasRef}
                    onClick={onCanvasClick}
                    className={`w-full h-auto rounded-xl bg-black block shadow-lg ${placeMode ? "cursor-crosshair" : ""}`}
                  />
                </div>
                <div className="flex items-center justify-between mt-3 gap-3 flex-wrap">
                  <label className="flex items-center gap-2 text-sm font-bold text-slate-700">
                    <input type="checkbox" checked={placeMode} onChange={(e) => setPlaceMode(e.target.checked)} className="w-4 h-4 accent-[#c8102e]" />
                    화면 터치로 선물 위치 정하기
                  </label>
                  <span className="text-xs text-slate-500">노란 점선 = 산타 발이 닿는 바닥</span>
                </div>
                {recording && (
                  <div className="mt-4">
                    <div className="flex justify-between text-sm font-bold mb-1">
                      <span>🎥 영상 녹화 중... 화면을 끄지 마세요</span>
                      <span>{Math.round(progress * 100)}%</span>
                    </div>
                    <div className="h-3 rounded-full bg-slate-200 overflow-hidden">
                      <div className="h-full bg-[#c8102e] transition-all" style={{ width: `${progress * 100}%` }} />
                    </div>
                  </div>
                )}
              </div>

              {/* controls */}
              <div className="p-4 sm:p-6 space-y-5">
                <div>
                  <div className="font-extrabold mb-2">① 우리 집 사진</div>
                  <label className="flex items-center justify-center gap-2 w-full px-4 py-4 rounded-xl border-2 border-dashed border-slate-300 hover:border-[#c8102e] hover:bg-red-50 cursor-pointer font-bold text-slate-700">
                    📷 {photoUrl ? "다른 사진으로 바꾸기" : "거실·아이방 사진 올리기"}
                    <input type="file" accept="image/*" className="hidden" onChange={(e) => onPhoto(e.target.files?.[0])} />
                  </label>
                  <p className="text-xs text-slate-500 mt-1.5">
                    💡 불을 살짝 끄고, 높은 곳(냉장고·책장 위)에서 바닥이 넓게 나오게 찍으면 진짜 홈캠 같아요.
                    {!photoUrl && " 사진이 없으면 샘플 거실로 미리 볼 수 있어요."}
                  </p>
                </div>

                <div>
                  <div className="font-extrabold mb-2">② 화면 스타일</div>
                  <div className="grid grid-cols-2 gap-2">
                    {([
                      ["ir", "🌙 야간 흑백 (적외선)"],
                      ["color", "💡 컬러 홈캠"],
                    ] as const).map(([v, l]) => (
                      <button key={v} onClick={() => update({ mode: v })} className={`px-3 py-2.5 rounded-xl text-sm font-bold border ${cfg.mode === v ? "bg-slate-900 text-white border-slate-900" : "border-slate-300 hover:bg-slate-100"}`}>{l}</button>
                    ))}
                    {([
                      ["16:9", "🖥 가로 16:9"],
                      ["9:16", "📱 세로 9:16 (릴스·카톡)"],
                    ] as const).map(([v, l]) => (
                      <button key={v} onClick={() => update({ aspect: v })} className={`px-3 py-2.5 rounded-xl text-sm font-bold border ${cfg.aspect === v ? "bg-slate-900 text-white border-slate-900" : "border-slate-300 hover:bg-slate-100"}`}>{l}</button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="font-extrabold mb-2">③ 산타 연출</div>
                  <div className="grid grid-cols-2 gap-2 mb-3">
                    {([
                      ["gift_wave", "🎁 선물 + 손인사"],
                      ["gift", "🎁 선물만 두고 가기"],
                    ] as const).map(([v, l]) => (
                      <button key={v} onClick={() => update({ scenario: v })} className={`px-3 py-2.5 rounded-xl text-sm font-bold border ${cfg.scenario === v ? "bg-[#c8102e] text-white border-[#c8102e]" : "border-slate-300 hover:bg-slate-100"}`}>{l}</button>
                    ))}
                    {([
                      ["ltr", "왼쪽 → 오른쪽"],
                      ["rtl", "오른쪽 → 왼쪽"],
                    ] as const).map(([v, l]) => (
                      <button key={v} onClick={() => update({ direction: v })} className={`px-3 py-2.5 rounded-xl text-sm font-bold border ${cfg.direction === v ? "bg-[#c8102e] text-white border-[#c8102e]" : "border-slate-300 hover:bg-slate-100"}`}>{l}</button>
                    ))}
                  </div>
                  <label className="block text-sm font-bold text-slate-700">
                    산타 크기 <span className="text-slate-400 font-normal">(멀리 있을수록 작게)</span>
                    <input type="range" min={0.2} max={0.85} step={0.01} value={cfg.santaScale} onChange={(e) => update({ santaScale: +e.target.value })} className="w-full accent-[#c8102e]" />
                  </label>
                  <label className="block text-sm font-bold text-slate-700">
                    바닥 높이
                    <input type="range" min={0.45} max={0.98} step={0.005} value={cfg.floorY} onChange={(e) => update({ floorY: +e.target.value })} className="w-full accent-[#c8102e]" />
                  </label>
                  <label className="block text-sm font-bold text-slate-700">
                    선물 위치 (좌우)
                    <input type="range" min={0.08} max={0.92} step={0.005} value={cfg.giftX} onChange={(e) => update({ giftX: +e.target.value })} className="w-full accent-[#c8102e]" />
                  </label>
                  <div className="flex items-center gap-2 mt-1">
                    <span className="text-sm font-bold text-slate-700 mr-1">선물 포장</span>
                    {GIFTS.map((g) => (
                      <button key={g.id} title={g.label} onClick={() => update({ giftColor: g.id })} className={`w-8 h-8 rounded-lg border-2 ${cfg.giftColor === g.id ? "border-slate-900 scale-110" : "border-white shadow"}`} style={{ background: g.sw }} />
                    ))}
                  </div>
                </div>

                <div>
                  <div className="font-extrabold mb-2">④ 디테일</div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="text-xs font-bold text-slate-600">
                      아이 이름
                      <input value={cfg.childName} maxLength={8} onChange={(e) => update({ childName: e.target.value })} placeholder="예: 서윤" className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-medium" />
                    </label>
                    <label className="text-xs font-bold text-slate-600">
                      카메라 이름
                      <input value={cfg.camLabel} maxLength={16} onChange={(e) => update({ camLabel: e.target.value })} placeholder="거실" className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-medium" />
                    </label>
                    <label className="text-xs font-bold text-slate-600 col-span-2">
                      촬영 시각 (화면 시계)
                      <input type="datetime-local" value={cfg.startTime} onChange={(e) => update({ startTime: e.target.value })} className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-medium" />
                    </label>
                  </div>
                  <label className="flex items-center gap-2 text-sm font-bold text-slate-700 mt-2">
                    <input type="checkbox" checked={cfg.endingCaption} onChange={(e) => update({ endingCaption: e.target.checked })} className="w-4 h-4 accent-[#c8102e]" />
                    마지막에 “{cfg.childName || "○○"}야, 메리 크리스마스!” 자막 넣기
                  </label>
                </div>

                {/* purchase */}
                <div className="rounded-2xl bg-gradient-to-br from-[#0b1530] to-[#1d2b55] text-white p-4 space-y-3">
                  {!hasCredit ? (
                    <>
                      <div className="flex items-end justify-between">
                        <div>
                          <div className="text-xs text-white/60">워터마크 없는 원본 · 1편</div>
                          <div className="text-3xl font-black">990원</div>
                        </div>
                        <div className="text-right text-[11px] text-white/60 leading-tight">카카오페이·토스페이 등<br />간편결제</div>
                      </div>
                      <input value={buyerName} onChange={(e) => setBuyerName(e.target.value)} placeholder="입금자명 / 주문자 이름 (선택)" className="w-full px-3 py-2 rounded-lg bg-white/10 border border-white/20 text-sm placeholder:text-white/40" />
                      <button disabled={paying} onClick={pay} className="w-full py-4 rounded-xl bg-[#c8102e] hover:bg-[#e0153a] disabled:opacity-60 font-black text-lg shadow-lg">
                        {paying ? "결제창 여는 중..." : "💳 990원 결제하고 영상 받기"}
                      </button>
                      <p className="text-[11px] text-white/55 leading-relaxed">
                        결제 후 지금 미리보기 설정 그대로 영상이 만들어져요. 결제 전에 위치·크기를 꼭 맞춰 주세요.
                      </p>
                    </>
                  ) : (
                    <button disabled={recording} onClick={makeVideo} className="w-full py-4 rounded-xl bg-[#ffd66b] hover:bg-[#ffe08a] disabled:opacity-60 text-slate-900 font-black text-lg shadow-lg">
                      {recording ? `녹화 중 ${Math.round(progress * 100)}%` : "🎬 워터마크 없는 영상 만들기"}
                    </button>
                  )}
                  {result && (
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <a href={result.url} download={result.name} className="text-center py-3 rounded-xl bg-white text-slate-900 font-black">⬇️ 영상 저장하기</a>
                      <button onClick={share} className="py-3 rounded-xl bg-[#fee500] text-slate-900 font-black">💬 카톡·앨범 공유</button>
                      <video src={result.url} controls playsInline className="col-span-2 w-full rounded-lg mt-1 bg-black" />
                    </div>
                  )}
                </div>
                {notice && <div className="rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-sm font-bold p-3">{notice}</div>}
              </div>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section className="max-w-3xl mx-auto px-4 sm:px-6 pb-20 space-y-3">
          <h2 className="text-2xl font-black text-center mb-4">자주 묻는 질문</h2>
          {[
            ["제 사진이 어디 저장되나요?", "아니요, 저장되지 않아요. 합성은 전부 고객님 휴대폰/PC 브라우저 안에서 이루어지고 사진은 서버로 전송되지 않습니다."],
            ["아이에게 어떻게 보여주면 좋을까요?", "크리스마스 아침에 트리 아래 진짜 선물을 영상 속 위치에 놓아 두고, “어젯밤 홈캠에 뭐가 찍혔어!” 하며 휴대폰으로 보여 주세요. 야간 흑백 모드가 가장 실감 나요."],
            ["어떤 사진이 잘 나오나요?", "천장 가까이 높은 곳에서 아래를 내려다보며, 바닥이 화면 아래쪽에 넓게 보이는 사진이 가장 자연스러워요. 미리보기에서 산타 크기를 문틀·소파 높이에 맞춰 주세요."],
            ["영상 파일 형식은요?", "아이폰·최신 크롬에서는 MP4로, 일부 브라우저에서는 WEBM으로 저장돼요. 카카오톡으로 바로 보낼 수 있어요."],
            ["결제했는데 영상이 안 만들어졌어요.", "영상 생성에 실패하면 제작권이 차감되지 않아요. 그래도 문제가 있으면 카카오톡 채널로 결제 시간을 알려주시면 바로 도와드릴게요."],
          ].map(([q, a]) => (
            <details key={q} className="rounded-2xl bg-white/[0.07] border border-white/10 p-4 group">
              <summary className="font-extrabold cursor-pointer list-none flex justify-between">
                {q} <span className="text-white/50 group-open:rotate-45 transition-transform">＋</span>
              </summary>
              <p className="text-sm text-white/75 mt-2 leading-relaxed">{a}</p>
            </details>
          ))}
          <div className="text-center pt-6">
            <a href={KAKAO_CHAT} target="_blank" rel="noreferrer" className="inline-block px-5 py-3 rounded-full bg-[#fee500] text-slate-900 font-black text-sm">
              💬 카카오톡 채널로 문의하기
            </a>
          </div>
        </section>

        <footer className="border-t border-white/10 py-8 text-center text-xs text-white/50 space-y-1">
          <div>워크프리마켓 · 산타 CCTV 합성 영상 서비스</div>
          <div>본 영상은 재미를 위한 합성 콘텐츠입니다. 결제 금액 990원 (VAT 포함)</div>
        </footer>
      </div>
    </div>
  );
}
