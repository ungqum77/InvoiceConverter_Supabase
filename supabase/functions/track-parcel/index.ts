// 택배 배송 조회 (관리자 전용): CJ대한통운·롯데·로젠·우체국·한진의 홈페이지 배송조회가 쓰는 주소를 그대로 부른다 (키 없음).
// 조회 방식은 shlee322/delivery-tracker (Elastic License 2.0) 의 택배사 코드를 참고했다.
// shortcut: 택배사가 조회 화면을 바꾸면 그 택배사 부분이 깨진다. 그때 같은 저장소의 최신 코드를 보고 고친다.
import * as cheerio from "npm:cheerio@1";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

type Stage = "pickup" | "transit" | "delivered" | null;
type Ev = { time: string; location: string; status: string; description: string; stage: Stage };
const clean = (s: string | null | undefined) => String(s ?? "").replace(/\s+/g, " ").trim();
const UA = { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36" };

async function cj(no: string): Promise<Ev[]> {
  const main = await fetch("https://www.cjlogistics.com/ko/tool/parcel/tracking", { headers: UA });
  const cookie = main.headers.getSetCookie().map(c => c.split(";")[0]).join("; ");
  const csrf = cheerio.load(await main.text())("input[name=_csrf]").val() as string;
  const res = await fetch(`https://www.cjlogistics.com/ko/tool/parcel/tracking-detail?${new URLSearchParams({ paramInvcNo: no, _csrf: csrf })}`,
    { method: "POST", headers: { ...UA, cookie } });
  const body = await res.json();
  const stage: Record<string, Stage> = { "11": "pickup", "21": "transit", "41": "transit", "42": "transit", "44": "transit", "82": "transit", "91": "delivered" };
  return (body?.parcelDetailResultMap?.resultList ?? []).map((e: any) => ({
    time: clean(e.dTime), location: clean(e.regBranNm), status: clean(e.scanNm), description: clean(e.crgNm), stage: stage[e.crgSt] ?? null,
  }));
}

async function lotte(no: string): Promise<Ev[]> {
  const res = await fetch(`https://ftr.alps.llogis.com:18260/openapi/ftr/getCustomerInvTracking?${new URLSearchParams({ invNo: no })}`, { headers: UA });
  const body = await res.json();
  const stage: Record<string, Stage> = { "10": "pickup", "20": "transit", "21": "transit", "24": "transit", "25": "transit", "40": "transit", "41": "delivered", "45": "delivered" };
  return (body?.tracking ?? []).map((e: any) => ({
    time: `${clean(e.SCAN_YMD).replace(/(\d{4})(\d{2})(\d{2})/, "$1-$2-$3")} ${/^\d{4}/.test(clean(e.SCAN_TME)) ? clean(e.SCAN_TME).replace(/^(\d{2})(\d{2}).*/, "$1:$2") : ""}`.trim(),
    location: clean(e.BRNSHP_NM), status: clean(e.GODS_STAT_NM), description: clean(e.STATUS), stage: stage[e.GODS_STAT_CD] ?? null,
  }));
}

async function logen(no: string): Promise<Ev[]> {
  const $ = cheerio.load(await (await fetch(`https://www.ilogen.com/web/personal/trace/${encodeURIComponent(no)}`, { headers: UA })).text());
  if ($("tr.empty").length) return [];
  const stage = (s: string): Stage => (s.startsWith("배송완료") ? "delivered" : s === "집하완료" || s === "집하출고" ? "pickup" : s ? "transit" : null);
  return $("table.data tbody > tr").toArray().map(tr => {
    const td = $(tr).find("td").toArray().map(x => clean($(x).text()));
    return { time: td[0] ?? "", location: td[1] ?? "", status: td[2] ?? "", description: td[3] ?? "", stage: stage(td[2] ?? "") };
  });
}

async function epost(no: string): Promise<Ev[]> {
  const $ = cheerio.load(await (await fetch(`https://service.epost.go.kr/trace.RetrieveDomRigiTraceList.comm?${new URLSearchParams({ sid1: no })}`, { headers: UA })).text());
  const stage = (s: string): Stage => (s.includes("배달완료") ? "delivered" : /접수|인수완료|집하완료|운송장출력/.test(s) ? "pickup" : /발송|도착|배달준비/.test(s) ? "transit" : null);
  return $("#processTable > tbody > tr").toArray().map(tr => {
    const td = $(tr).find("td").toArray().map(x => clean($(x).text()));
    const status = (td[3] ?? "").startsWith("접수 소포 물품 사진") ? "접수" : td[3] ?? "";
    return { time: `${td[0] ?? ""} ${td[1] ?? ""}`.trim(), location: td[2] ?? "", status, description: status, stage: stage(status) };
  });
}

async function hanjin(no: string): Promise<Ev[]> {
  const res = await fetch("https://www.hanjin.com/kor/CMS/DeliveryMgr/WaybillResult.do", {
    method: "POST", headers: { ...UA, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ wblnum: no, mCode: "MN038", schLang: "KR" }).toString(),
  });
  const html = await res.text();
  if (html.includes("운송장이 등록되지 않")) return [];
  const $ = cheerio.load(html);
  const stage = (s: string): Stage => (s.includes("배송완료") ? "delivered" : s.includes("접수") ? "pickup" : /이동중|도착|입고|배송준비|배송을 준비|배송출발/.test(s) ? "transit" : null);
  // 첫 표는 보낸·받는 분, 둘째 표가 배송 기록 (날짜·시간·위치·내용)
  return $("table").eq(1).find("tr").toArray().flatMap(tr => {
    const td = $(tr).find("td").toArray().map(x => clean($(x).text()));
    if (td.length < 4 || !/^\d/.test(td[0])) return []; // 제목 줄 건너뜀
    return [{ time: `${td[0]} ${td[1]}`, location: td[2], status: td[3], description: td[3], stage: stage(td[3]) }];
  });
}

const CARRIERS: Record<string, (no: string) => Promise<Ev[]>> = { cj, lotte, logen, epost, hanjin };
const LABEL = { pickup: "집하", transit: "배송중", delivered: "배송완료" } as const;
const RANK = { pickup: 1, transit: 2, delivered: 3 } as const;

/** 가장 많이 나아간 단계 (기록 순서가 택배사마다 달라 순서에 기대지 않는다) */
const summary = (events: Ev[]) => {
  const best = events.reduce<Stage>((a, e) => (e.stage && (!a || RANK[e.stage] > RANK[a]) ? e.stage : a), null);
  return best ? LABEL[best] : "정보없음";
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    });
    const { data: isAdmin } = await sb.rpc("is_admin");
    if (!isAdmin) return json({ error: "관리자만 쓸 수 있습니다." }, 403);

    const { items } = await req.json() as { items: { carrier: string; tracking: string }[] };
    if (!Array.isArray(items) || items.length > 20) return json({ error: "한 번에 20건까지 조회합니다." }, 400);
    const out = [];
    // 택배사 사이트에 몰리지 않게 하나씩 조회한다
    for (const it of items) {
      const run = CARRIERS[it.carrier];
      const no = String(it.tracking ?? "").replace(/\D/g, "");
      if (!run) { out.push({ tracking: it.tracking, status: "정보없음", events: [], error: "지원하지 않는 택배사" }); continue; }
      try {
        const events = await run(no);
        out.push({ tracking: it.tracking, status: summary(events), events });
      } catch (e) {
        out.push({ tracking: it.tracking, status: "정보없음", events: [], error: `조회 실패: ${(e as Error).message}` });
      }
    }
    return json({ results: out });
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
