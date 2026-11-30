import { describe, expect, it } from "vitest";
import {
  DEAL_ITEMS_MAX,
  buildDealsPrompt,
  dealFor,
  dealSearchQuery,
  isLive,
  parseDeals,
} from "../../src/shared/deals";

const today = "2026-11-30";
const raw = (items: unknown[], store = "マルエツ") =>
  "```json\n" + JSON.stringify({ store, items }) + "\n```";

describe("チラシ・値札の読み取り結果を読む", () => {
  it("品名・量・値段・日付・食材かどうかを読む", () => {
    const out = parseDeals(
      raw([
        {
          name: "鶏もも肉",
          label: "国産若どりもも肉",
          detail: "100gあたり",
          price: 116,
          from: "2026-11-27",
          until: "2026-11-30",
          ingredient: true,
        },
        {
          name: "サッポロ一番",
          detail: "5袋入",
          price: 409,
          from: "2026-11-30",
          until: "2026-11-30",
          ingredient: false,
        },
      ]),
      today,
    );
    expect(out).toEqual({
      store: "マルエツ",
      items: [
        {
          name: "鶏もも肉",
          label: "国産若どりもも肉",
          detail: "100gあたり",
          price: 116,
          from: "2026-11-27",
          until: "2026-11-30",
          ingredient: true,
        },
        {
          name: "サッポロ一番",
          label: "サッポロ一番",
          detail: "5袋入",
          price: 409,
          from: "2026-11-30",
          until: "2026-11-30",
          ingredient: false,
        },
      ],
    });
  });

  it("日付の無い品は、読んだ日だけ有効にする（古い値段をいつまでも出さない）", () => {
    const out = parseDeals(raw([{ name: "小松菜", price: 98 }]), today)!;
    expect(out.items[0]).toMatchObject({
      from: today,
      until: today,
      detail: "",
      label: "小松菜",
      ingredient: true,
    });
  });

  it("値段は整数の円にそろえ、おかしい値段・名前の無い行は捨てる", () => {
    const out = parseDeals(
      raw([
        { name: "鶏もも肉", detail: "100gあたり", price: "116円" },
        { name: "", price: 100 },
        { name: "ただ", price: 0 },
        { name: "高すぎ", price: 1000000 },
        { name: "30%引き", price: null },
        "こわれた行",
      ]),
      today,
    )!;
    expect(out.items.map((i) => [i.name, i.price])).toEqual([
      ["鶏もも肉", 116],
      ["30%引き", null],
    ]);
  });

  it("日付がおかしい・逆さまのときは、読んだ日だけにする", () => {
    const out = parseDeals(
      raw([
        { name: "白菜", price: 171, from: "11/27", until: "2026-13-40" },
        { name: "大根", price: 106, from: "2026-12-02", until: "2026-12-01" },
      ]),
      today,
    )!;
    expect(out.items.map((i) => [i.from, i.until])).toEqual([
      [today, today],
      [today, today],
    ]);
  });

  it("日付が片方だけなら、その 1 日だけ（明日からの品を今日の値段として出さない）", () => {
    const out = parseDeals(
      raw([
        { name: "白菜", price: 171, from: "2026-12-05" },
        { name: "大根", price: 106, until: "2026-12-02" },
      ]),
      today,
    )!;
    expect(out.items.map((i) => [i.from, i.until])).toEqual([
      ["2026-12-05", "2026-12-05"],
      ["2026-12-02", "2026-12-02"],
    ]);
    expect(isLive(out.items[0]!, today)).toBe(false);
  });

  it("遠すぎる終わりの日は、今日から 14 日先までにする", () => {
    const out = parseDeals(
      raw([
        { name: "卵", price: 258, from: "2026-11-01", until: "2099-12-31" },
        { name: "先の品", price: 100, from: "2027-06-01", until: "2027-06-30" },
      ]),
      today,
    )!;
    expect(out.items[0]).toMatchObject({
      from: "2026-11-01",
      until: "2026-12-14",
    });
    expect(out.items[1]).toMatchObject({
      from: "2026-12-14",
      until: "2026-12-14",
    });
  });

  it("値段のいろいろな書き方：税込を優先し、数字だけを拾う", () => {
    const p = (price: unknown) =>
      parseDeals(raw([{ name: "品", price }]), today)?.items[0]?.price;
    expect(p("本体129円(税込139円)")).toBe(139);
    expect(p("１３９")).toBe(139);
    expect(p("98円/100g")).toBe(98);
    expect(p("1,280円")).toBe(1280);
    expect(p("30%引き")).toBeNull();
    expect(p("2割引")).toBeNull();
    expect(p("半額")).toBeNull();
    // 丸めて 0 円・数字でない形は行ごと捨てる
    expect(p(0.4)).toBeUndefined();
    expect(p(true)).toBeUndefined();
    expect(p(-5)).toBeUndefined();
  });

  it("食材でないと言われた品は、文字や 0 でも外す", () => {
    const out = parseDeals(
      raw([
        { name: "ビール", price: 200, ingredient: "false" },
        { name: "洗剤", price: 300, ingredient: 0 },
        { name: "卵", price: 258, ingredient: "true" },
      ]),
      today,
    )!;
    expect(out.items.map((i) => i.ingredient)).toEqual([false, false, true]);
  });

  it("制御文字を落とし、絵文字や珍しい漢字の途中で切らない", () => {
    const out = parseDeals(
      raw([
        {
          name: "卵\u0000\u202eたまご",
          price: 258,
          detail: "a" + "𩸽".repeat(60),
        },
      ]),
      today,
    )!;
    expect(out.items[0]!.name).toBe("卵 たまご");
    expect(Array.from(out.items[0]!.detail)).toHaveLength(40);
    expect(out.items[0]!.detail).not.toContain("\ufffd");
  });

  it("同じ品・同じ値段は 1 つにまとめ、多すぎる分は切る", () => {
    const many = Array.from({ length: DEAL_ITEMS_MAX + 20 }, (_, k) => ({
      name: `品${k}`,
      price: 100,
    }));
    expect(
      parseDeals(
        raw([{ name: "卵", price: 258 }, { name: "卵", price: 258 }, ...many]),
        today,
      )!.items,
    ).toHaveLength(DEAL_ITEMS_MAX);
  });

  it("JSON でない・品が 1 つも無いときは null", () => {
    expect(parseDeals("読めませんでした", today)).toBeNull();
    expect(parseDeals(raw([]), today)).toBeNull();
    expect(parseDeals('{"items":"x"}', today)).toBeNull();
  });

  it("指示文に、今日の日付と JSON の形が入っている", () => {
    const p = buildDealsPrompt(today);
    expect(p).toContain(today);
    expect(p).toContain('"items"');
  });
});

describe("今日使える値段か", () => {
  const d = (from: string, until: string) => ({ from, until });
  it("期間の中の日だけ有効", () => {
    expect(isLive(d("2026-11-27", "2026-11-30"), today)).toBe(true);
    expect(isLive(d("2026-11-30", "2026-11-30"), today)).toBe(true);
    expect(isLive(d("2026-11-27", "2026-11-29"), today)).toBe(false);
    expect(isLive(d("2026-12-01", "2026-12-03"), today)).toBe(false);
  });
});

describe("買い物リストの品に、安い品を当てる", () => {
  // 新しく読んだ順
  const deals = [
    {
      name: "ピーマン",
      detail: "1袋",
      price: 139,
      store: "マルエツ 中原店",
      ingredient: true,
    },
    {
      name: "たまねぎ",
      detail: "1個",
      price: 62,
      store: "なかはら生鮮市場",
      ingredient: true,
    },
    {
      name: "玉ねぎ",
      detail: "1個",
      price: 48,
      store: "マルエツ 中原店",
      ingredient: true,
    },
    {
      name: "玉ねぎ",
      detail: "3個",
      price: 30,
      store: "ダミー",
      ingredient: true,
    },
    {
      name: "豚もも肉",
      detail: "100gあたり",
      price: 128,
      store: "マルエツ 中原店",
      ingredient: true,
    },
    {
      name: "オリーブオイル",
      detail: "1本",
      price: 598,
      store: "マルエツ 中原店",
      ingredient: true,
    },
    {
      name: "鶏もも肉",
      detail: "100gあたり",
      price: 116,
      store: "マルエツ 中原店",
      ingredient: true,
    },
    {
      name: "白菜キムチ",
      detail: "1パック",
      price: 198,
      store: "マルエツ 中原店",
      ingredient: true,
    },
    {
      name: "サッポロ一番",
      detail: "5袋",
      price: 409,
      store: "マルエツ 中原店",
      ingredient: false,
    },
  ];
  it("名寄せした名前が同じ品に当てる（玉ねぎ ← たまねぎ）", () => {
    expect(dealFor("ピーマン", deals)).toMatchObject({ price: 139 });
    expect(dealFor("玉ねぎ", deals)).not.toBeNull();
  });
  it("同じ量の書き方の中でだけ、安い方を選ぶ（3個 30円 とは比べない）", () => {
    expect(dealFor("玉ねぎ", deals)).toEqual({
      price: 48,
      detail: "1個",
      store: "マルエツ 中原店",
    });
  });
  it.each([
    ["豚こま切れ肉", "豚もも肉"],
    ["豚肉", "豚もも肉"],
    ["サラダ油", "オリーブオイル"],
    ["ごま油", "オリーブオイル"],
    ["鶏むね肉", "鶏もも肉"],
    ["鶏肉", "鶏もも肉"],
    ["白菜", "白菜キムチ"],
    ["なす", "（無い）"],
  ])("近いが別の品の値段は付けない：%s に %s", (name) => {
    expect(dealFor(name, deals)).toBeNull();
  });
  it("食材でない品・品が無いときは付けない", () => {
    expect(dealFor("サッポロ一番", deals)).toBeNull();
    expect(dealFor("ピーマン", [])).toBeNull();
  });
});

describe("新しいレシピを探す言葉", () => {
  it("選んだ食材を名寄せして並べ、「レシピ」を付ける（3 つまで）", () => {
    expect(dealSearchQuery(["たまねぎ", "ピーマン", "ピーマン"])).toBe(
      "玉ねぎ ピーマン レシピ",
    );
    expect(dealSearchQuery(["a", "b", "c", "d"])).toBe("a b c レシピ");
    expect(dealSearchQuery([" ", ""])).toBe("");
  });
});
