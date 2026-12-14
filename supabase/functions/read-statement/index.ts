// 거래명세서 읽기 (관리자 전용): 이미지·PDF·엑셀(CSV 글자)을 Claude 로 읽어 품목 줄과 제품 구성 제안을 JSON 으로 돌려준다.
// 비밀값: ANTHROPIC_API_KEY (Supabase → Edge Functions → Secrets)
import Anthropic from "npm:@anthropic-ai/sdk";
import { zodOutputFormat } from "npm:@anthropic-ai/sdk/helpers/zod";
import { z } from "npm:zod";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const Part = z.object({ item: z.string(), count: z.number() });
const Statement = z.object({
  supplier: z.string(),
  supplierAsWritten: z.string(),
  date: z.string(),
  lines: z.array(z.object({
    item: z.string(), qty: z.number(), unitPrice: z.number(), supply: z.number(), vat: z.number(), isShipping: z.boolean(),
  })),
  docVat: z.number(),
  printedTotal: z.number().nullable(),
  mapping: z.array(z.object({ product: z.string(), parts: z.array(Part) })),
  notes: z.string(),
});

const PROMPT = `You are reading a Korean supplier invoice (거래명세서 / 견적서 / 청구서) sent to our company, 주식회사 미성상회 (the buyer).
Extract it exactly as printed. Do not fix the supplier's arithmetic: we are checking it.

Fields:
- supplierAsWritten: the supplier's company name (공급자 상호), never 미성상회.
- supplier: pick the matching name from OUR SUPPLIER LIST below, or "" if none matches.
- date: the document date as YYYY-MM-DD if shown, else "".
- lines: one entry per product line. item = 품명 plus 규격 if there is one (e.g. "들깨장어탕 500g"). qty = 수량 (number of units billed). unitPrice = 단가 as printed (0 if absent). supply = the line amount as printed (공급가액, 금액, or 공급대가; 0 if absent). vat = the line's 세액 if a per-line tax column exists, else 0. isShipping = true for delivery-fee lines (택배비, 배송비, 운임).
  Skip lines whose quantity and amount are both empty (price-list rows with nothing ordered).
  If the document is a per-order list (one row per recipient), merge rows of the same item into one line, summing qty and amounts; a per-row 택배비 column becomes one shipping line with qty = number of rows that have a fee and supply = the sum.
  If the document has no prices at all, still list items and quantities with unitPrice, supply and vat = 0.
- docVat: the document-level 세액/부가세 total if printed, else 0.
- printedTotal: the grand total the supplier asks to be paid (합계금액 / 총액 / 청구금액, including tax), or null if not printed.
- mapping: for every product of the chosen supplier in OUR SUPPLIER LIST, the composition of ONE unit of our product in terms of this document's line items: parts = [{item, count}] where item is copied exactly from lines[].item. Our product names describe sets, e.g. "들깨(2), 얼큰들깨(1), 곰탕 (1) - (4팩)" = 들깨장어탕*2 + 얼큰들깨장어탕*1 + 장어곰탕*1; "500g x 2" = that item*2; "8팩 - 김치3, 톳3, 해물2" = 김치볶음밥*3 + 톳영양밥*3 + 해물볶음밥*2. If a product does not appear on this document, give parts = []. Never include shipping lines in parts.
- notes: anything unusual in Korean (one or two short sentences), else "".`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    });
    const { data: isAdmin } = await sb.rpc("is_admin");
    if (!isAdmin) return json({ error: "관리자만 쓸 수 있습니다." }, 403);
    if (!Deno.env.get("ANTHROPIC_API_KEY")) return json({ error: "서버에 ANTHROPIC_API_KEY 가 없습니다." }, 500);

    const { mediaType, data, text, suppliers } = await req.json();
    const doc: Anthropic.ContentBlockParam =
      text != null ? { type: "text", text: `INVOICE (spreadsheet as CSV):\n${text}` }
      : mediaType === "application/pdf" ? { type: "document", source: { type: "base64", media_type: "application/pdf", data } }
      : { type: "image", source: { type: "base64", media_type: mediaType, data } };

    const client = new Anthropic();
    const res = await client.messages.parse({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      messages: [{
        role: "user",
        content: [doc, { type: "text", text: `${PROMPT}\n\nOUR SUPPLIER LIST (supplier: our product names):\n${JSON.stringify(suppliers)}` }],
      }],
      output_config: { format: zodOutputFormat(Statement) },
    });
    if (res.stop_reason === "refusal") return json({ error: "AI가 이 파일을 읽지 않았습니다." }, 422);
    if (!res.parsed_output) return json({ error: `읽기 실패 (${res.stop_reason})` }, 422);
    return json(res.parsed_output);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
