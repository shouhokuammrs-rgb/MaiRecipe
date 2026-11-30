// 今日の安いもの（DEC-040）。チラシのスクショや店頭の値札の写真から、AI が品名と値段を読む。
// 読んだ結果は、作れるレシピを探す言葉と、買い物リストの値段の印に使う。
import { canonicalName } from "./ingredients";

export const DEAL_ITEMS_MAX = 80;
export const DEAL_PRICE_MAX = 99_999;
export const DEAL_NAME_MAX = 40;
export const DEAL_STORE_MAX = 30;
/** 値段を覚えておく日数の上限（チラシはふつう 1 週間ほど。読み違いの遠い日付を残さない） */
export const DEAL_DAYS_MAX = 14;
/** 1 つのグループで覚えておく品の上限 */
export const DEAL_ROWS_MAX = 300;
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

const plusDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000)
    .toISOString()
    .slice(0, 10);

/** 制御文字と、見えない・向きを変える文字か（AI の返事や写真の中の文字が、そのまま画面や DB に入らないように） */
function isHidden(ch: string): boolean {
  const c = ch.codePointAt(0)!;
  return (
    c <= 0x1f ||
    (c >= 0x7f && c <= 0x9f) ||
    (c >= 0x200b && c <= 0x200f) ||
    (c >= 0x202a && c <= 0x202e) ||
    (c >= 0x2066 && c <= 0x2069)
  );
}

/** 見えない文字を空白にし、空白をそろえ、文字（コードポイント）の数で切る */
const text = (x: unknown, max: number) =>
  typeof x === "string"
    ? Array.from(
        Array.from(x.normalize("NFKC"))
          .map((ch) => (isHidden(ch) ? " " : ch))
          .join("")
          .replace(/\s+/g, " ")
          .trim(),
      )
        .slice(0, max)
        .join("")
        .trim()
    : "";

/**
 * 値段を整数の円にする。null = 値段の無い品（30%引き）、undefined = 読み違いなので行ごと捨てる。
 * 文字なら「税込」の数字を優先し、無ければ最初の数字（"本体129円(税込139円)" → 139、"98円/100g" → 98）
 */
function price(x: unknown): number | null | undefined {
  if (x === null || x === undefined) return null;
  let n: number;
  if (typeof x === "number") n = x;
  else if (typeof x === "string") {
    const s = x.normalize("NFKC").replace(/[,\s]/g, "");
    // 「30%引き」「2割引」「半額」は値段ではない
    if (!/\d/.test(s) || /[%％割]|引き?$|半額/.test(s)) return null;
    const m = s.match(/税込(\d+)/) ?? s.match(/(\d+)/);
    n = Number(m![1]);
  } else return undefined;
  if (!Number.isFinite(n)) return undefined;
  n = Math.round(n);
  // 0 円・けた違いは読み違いなので、その行ごと捨てる
  return n <= 0 || n > DEAL_PRICE_MAX ? undefined : n;
}

/**
 * 買える期間を決める。分からないものは、読んだ日だけ（古い値段をいつまでも出さない）。
 * - 両方正しい → そのまま。片方だけ正しい → その 1 日だけ
 * - 終わりは、今日から DEAL_DAYS_MAX 日先まで（読み違いの「2099年まで」を残さない）
 */
function period(from: unknown, until: unknown, today: string) {
  const f = isDay(from) ? from : null;
  const u = isDay(until) ? until : null;
  let a = f ?? u ?? today;
  let b = u ?? f ?? today;
  if (a > b) a = b = today;
  const cap = plusDays(today, DEAL_DAYS_MAX);
  if (b > cap) b = cap;
  if (a > b) a = b;
  return { from: a, until: b };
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
    const item: DealItem = {
      name,
      label: text(r.label, DEAL_NAME_MAX) || name,
      detail: text(r.detail, DEAL_NAME_MAX),
      price: p,
      ...period(r.from, r.until, today),
      // はっきり「食材でない」と言われたときだけ外す（"false"・0 も）
      ingredient: ![false, "false", 0, "0"].includes(r.ingredient as never),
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

export type DealHit = {
  price: number | null;
  detail: string;
  store: string;
};

/**
 * 買い物リストの品に当たる、今日の安い品。無ければ null。
 * - 名寄せした名前が同じときだけ当てる（玉ねぎ ← たまねぎ）。「豚こま」に「豚もも」、
 *   「サラダ油」に「オリーブオイル」のような、近いが別の品の値段は付けない
 * - 当たる品がいくつもあるときは、新しく読んだ品。同じ量の書き方の中でだけ、安い方を選ぶ
 *   （「100gあたり 98円」と「1パック 398円」は比べられない）
 * deals は新しく読んだ順に渡す
 */
export function dealFor<
  T extends {
    name: string;
    detail: string;
    price: number | null;
    store: string;
    ingredient: boolean;
  },
>(name: string, deals: T[]): DealHit | null {
  const key = canonicalName(name);
  const hits = deals.filter(
    (d) => d.ingredient && canonicalName(d.name) === key,
  );
  const first = hits[0];
  if (!first) return null;
  const d = hits
    .filter((h) => h.detail === first.detail)
    .sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity))[0]!;
  return { price: d.price, detail: d.detail, store: d.store };
}

/** 新しいレシピを探す言葉（選んだ食材を名寄せして 3 つまで + 「レシピ」）。食材が無ければ空文字 */
export function dealSearchQuery(names: string[]): string {
  const terms = [
    ...new Set(names.map((n) => canonicalName(n)).filter(Boolean)),
  ].slice(0, DEAL_SEARCH_TERMS_MAX);
  return terms.length ? `${terms.join(" ")} レシピ` : "";
}
