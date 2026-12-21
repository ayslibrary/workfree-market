import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "우리 집 홈캠에 산타가 찍혔다! 산타 CCTV 합성 영상 990원 | WorkFree Market",
  description:
    "거실 사진 한 장이면 산타 할아버지가 선물을 두고 가는 CCTV 영상을 바로 만들어 드려요. 사진은 서버에 올라가지 않고 내 기기에서만 합성됩니다. 한 편 990원.",
  openGraph: {
    title: "🎅 우리 집 홈캠에 산타가 찍혔다! — 990원",
    description: "거실 사진 한 장으로 만드는 산타 CCTV 합성 영상. 아이에게 크리스마스 아침 최고의 선물을.",
    type: "website",
  },
};

export default function SantaLayout({ children }: { children: React.ReactNode }) {
  return children;
}
