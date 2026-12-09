/* 06_Hometax_Denglu/src/lib/hometax 에서 가져온 홈택스 일괄발급 양식 로직. 고칠 때는 원본과 같이 고친다. */
/** 홈택스 길이 제한용 바이트 계산: 한글 등 비ASCII 2byte, 영문·숫자·기호 1byte (명세 4.3) */

export function byteLength(text: string): number {
  let n = 0;
  for (const ch of text ?? "") n += ch.codePointAt(0)! <= 0x7f ? 1 : 2;
  return n;
}

/** 최대 바이트를 넘으면 글자 단위로 잘라낸다. */
export function truncateBytes(text: string, maxBytes: number): { value: string; truncated: boolean } {
  const s = text ?? "";
  if (byteLength(s) <= maxBytes) return { value: s, truncated: false };
  let n = 0;
  let out = "";
  for (const ch of s) {
    const b = ch.codePointAt(0)! <= 0x7f ? 1 : 2;
    if (n + b > maxBytes) break;
    out += ch;
    n += b;
  }
  return { value: out, truncated: true };
}

/** 숫자만 남긴다. 예: "551-87-02467" → "5518702467" (06_Hometax_Denglu src/lib/bizno.ts 에서 가져옴) */
export function digitsOnly(value: string): string {
  return (value ?? "").replace(/\D/g, "");
}
