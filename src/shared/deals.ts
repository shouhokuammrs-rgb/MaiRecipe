// 今日の安いもの（DEC-040）。チラシのスクショや店頭の値札の写真から、AI が品名と値段を読む。
// 読んだ結果は、作れるレシピを探す言葉と、買い物リストの値段の印に使う。
import { canonicalName } from "./ingredients";
import { foodForCanonical } from "./nutrition";

export const DEAL_ITEMS_MAX = 80;
export const DEAL_PRICE_MAX = 99_999;
export const DEAL_NAME_MAX = 40;
export const DEAL_STORE_MAX = 30;
/** 新しいレシピを探すときに使う食材の数（多いと、どれにも合わない動画ばかりになる） */
export const DEAL_SEARCH_TERMS_MAX = 3;

export type DealItem = {
  /** 料理の材料としての名前（鶏もも肉）。レシピを探す・買い物リストに当てるのに使う */
  name: string;
  /** チラシに書いてある名前（国産若どりもも肉） */
  label: string;
  /** 量・単位（1袋、100gあたり） */
  detail: string;
  /** 税込の円。「30%引き」のように値段が無い品は null */
  price: number | null;
  /** この値段で買える期間（両端を含む） */
  from: string;
  until: string;
  /** 料理の材料になる品か（即席めん・お酒・日用品は false） */
  ingredient: boolean;
};

/** チラシ・値札の写真を見て、安い品を読むときの指示 */
export function buildDealsPrompt(today: string): string {
  return [
    "この写真は、スーパーのチラシか、店頭の値札・特売の棚の写真です。写っている品と値段を全部読んでください。",
    `今日は ${today} です。`,
    "必ず次の JSON だけを返してください。前後に説明や ``` を付けないでください。",
    '{"store":"店の名前（写っていなければ空文字）","items":[{"name":"鶏もも肉","label":"国産若どりもも肉","detail":"100gあたり","price":116,"from":"2026-11-27","until":"2026-11-30","ingredient":true}]}',
    "決まり：",
    "- name は料理の材料としての一般的な名前（国産若どりもも肉 → 鶏もも肉、サンふじりんご → りんご、茨城県産ピーマン → ピーマン）。産地・ブランド・「国産」は付けない",
    "- label はチラシに書いてあるとおりの名前",
    "- detail は量や単位（1袋、1パック(2切入)、100gあたり、3コ）。無ければ空文字",
    "- price は税込の円（整数）。税込が書いていなければ本体価格。「30%引き」「ポイント10倍」のように値段が無い品は null",
    "- from と until は、その値段で買える最初の日と最後の日（YYYY-MM-DD）。「11/30(月)限り」なら両方その日。チラシの年は今日の日付から決める。日付が分からなければ両方 null",
    "- ingredient は、料理の材料になる生鮮・食品なら true。即席めん・パン・菓子・飲み物・お酒・惣菜・弁当・日用品は false",
    "- 読めない品は入れない。値段や品名を作らない",
    "- チラシや値札の写真でなければ items を空にする",
  ].join("\n");
}

const isDay = (x: unknown): x is string =>
  typeof x === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(x) &&
  !Number.isNaN(Date.parse(`${x}T00:00:00Z`)) &&
  new Date(`${x}T00:00:00Z`).toISOString().slice(0, 10) === x;

const text = (x: unknown, max: number) =>
  typeof x === "string" ? x.replace(/\s+/g, " ").trim().slice(0, max) : "";

function price(x: unknown): number | null | undefined {
  if (x === null || x === undefined || x === "") return null;
  const n = typeof x === "string" ? Number(x.replace(/[,，円¥￥\s]/g, "")) : x;
  if (typeof n !== "number" || !Number.isFinite(n)) return null;
  // 0 円・けた違いは読み違いなので、その行ごと捨てる
  if (n <= 0 || n > DEAL_PRICE_MAX) return undefined;
  return Math.round(n);
}

/** AI の返事から、店の名前と品を読む。品が 1 つも無ければ null */
export function parseDeals(
  raw: string,
  today: string,
): { store: string; items: DealItem[] } | null {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let json: unknown;
  try {
    json = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
  const o = (json ?? {}) as { store?: unknown; items?: unknown };
  if (!Array.isArray(o.items)) return null;
  const seen = new Set<string>();
  const items: DealItem[] = [];
  for (const x of o.items) {
    if (typeof x !== "object" || x === null) continue;
    const r = x as Record<string, unknown>;
    const name = text(r.name, DEAL_NAME_MAX);
    const p = price(r.price);
    if (!name || p === undefined) continue;
    // 日付がそろって正しいときだけ使う。分からないものは、読んだ日だけ（古い値段をいつまでも出さない）
    const ok = isDay(r.from) && isDay(r.until) && r.from <= r.until;
    const item: DealItem = {
      name,
      label: text(r.label, DEAL_NAME_MAX) || name,
      detail: text(r.detail, DEAL_NAME_MAX),
      price: p,
      from: ok ? (r.from as string) : today,
      until: ok ? (r.until as string) : today,
      ingredient: r.ingredient !== false,
    };
    const key = `${item.name}|${item.detail}|${item.price}|${item.from}|${item.until}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(item);
    if (items.length >= DEAL_ITEMS_MAX) break;
  }
  if (items.length === 0) return null;
  return { store: text(o.store, DEAL_STORE_MAX), items };
}

/** その値段で今日買えるか */
export function isLive(d: { from: string; until: string }, today: string) {
  return d.from <= today && today <= d.until;
}

/** 同じ食材かを比べるための名前（成分表の食材に当たればそれ。たまねぎ → 玉ねぎ、とりもも肉 → 鶏もも肉） */
export function dealKey(name: string): string {
  const c = canonicalName(name);
  return foodForCanonical(c)?.key ?? c;
}

export type DealHit = {
  price: number | null;
  detail: string;
  store: string;
};

/** 買い物リストの品に当たる、今日の安い品（複数あれば安い方）。無ければ null */
export function dealFor<
  T extends {
    name: string;
    detail: string;
    price: number | null;
    store: string;
    ingredient: boolean;
  },
>(name: string, deals: T[]): DealHit | null {
  const key = dealKey(name);
  const hits = deals
    .filter((d) => d.ingredient && dealKey(d.name) === key)
    .sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity));
  const d = hits[0];
  return d ? { price: d.price, detail: d.detail, store: d.store } : null;
}

/** 新しいレシピを探す言葉（選んだ食材を名寄せして 3 つまで + 「レシピ」）。食材が無ければ空文字 */
export function dealSearchQuery(names: string[]): string {
  const terms = [
    ...new Set(names.map((n) => canonicalName(n)).filter(Boolean)),
  ].slice(0, DEAL_SEARCH_TERMS_MAX);
  return terms.length ? `${terms.join(" ")} レシピ` : "";
}
