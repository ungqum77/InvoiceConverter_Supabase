// 키토(K2) Turso DB 에서 미성상회의 회차별 확정 판매량을 읽어 오늘 기록으로 저장한다.
// 부르는 곳: 판매·수익 보고 화면(관리자), 매일 밤 자동 실행(x-cron-secret).
// 절대 규칙: 키토 DB 에는 아래 고정된 SELECT 하나만 보낸다. 수정·삽입·삭제는 어떤 경우에도 넣지 않는다. 저장은 우리 Supabase 에만 한다.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// 17회차까지는 송장.com 정산 기록이 있다. 회차는 rounds.round_no (id 는 순서가 아니다), 단가는 products.supply_price (line_total 은 포인트)
const SQL = `SELECT r.round_no, r.status AS round_status, oi.product_code AS sku, MAX(oi.product_name) AS name,
  SUM(oi.quantity) AS qty, MAX(p.supply_price) AS unit_price, MAX(p.tax_type) AS tax_type
FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN rounds r ON r.id = o.round_id
JOIN members m ON m.id = o.member_id LEFT JOIN products p ON p.id = oi.product_id
WHERE oi.supplier_id = 1 AND o.status = 'confirmed' AND m.is_test = 0 AND r.round_no >= 18
GROUP BY r.round_no, r.status, oi.product_code`;

const VAT: Record<string, string> = { "과세": "taxable", "면세": "exempt" };

async function readSales() {
  const url = Deno.env.get("TURSO_DATABASE_URL")?.trim(), token = Deno.env.get("TURSO_AUTH_TOKEN")?.trim();
  if (!url || !token) throw new Error("서버에 키토 DB 접속 정보(TURSO_DATABASE_URL, TURSO_AUTH_TOKEN)가 없습니다.");
  const res = await fetch(`${url.replace(/^libsql:/, "https:").replace(/\/$/, "")}/v2/pipeline`, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ requests: [{ type: "execute", stmt: { sql: SQL } }, { type: "close" }] }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(res.status === 401 ? "키토 DB 토큰이 만료됐거나 틀렸습니다." : `키토 DB 응답 오류 (${res.status})`);
  const r = (await res.json()).results[0];
  if (r.type !== "ok") throw new Error(`키토 DB 조회 오류: ${r.error?.message}`);
  const { cols, rows } = r.response.result;
  return rows.map((row: { value?: unknown }[]) => {
    const o = Object.fromEntries(row.map((c, i) => [cols[i].name, c.value ?? null])) as Record<string, any>;
    const vat_type = VAT[o.tax_type];
    if (!vat_type || !(Number(o.unit_price) > 0)) throw new Error(`${o.sku} ${o.name}: 키토 DB 에 공급가 또는 과세 구분이 없습니다.`);
    return { round_no: Number(o.round_no), round_status: o.round_status, sku: o.sku, name: o.name, qty: Number(o.qty), unit_price: Number(o.unit_price), vat_type };
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const service = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const secret = req.headers.get("x-cron-secret");
    const { data: allowed } = secret
      ? await service.rpc("is_sync_cron", { p_secret: secret })
      : await createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } }).rpc("is_admin");
    if (allowed !== true) return json({ error: "관리자만 쓸 수 있습니다." }, 403);

    const { data, error } = await service.rpc("save_round_daily", { p_rows: await readSales() });
    if (error) throw new Error(`저장 실패: ${error.message}`);
    return json({ saved: data });
  } catch (e) {
    console.error((e as Error).message);
    return json({ error: (e as Error).message }, 500);
  }
});
