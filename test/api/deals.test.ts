import { env } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { todayJst, addDays } from "../../src/shared/dates";
import { stopAt } from "../../src/shared/ai-usage";
import { api, sampleRecipe, signUp } from "./helpers";

// 今日の安いもの（DEC-040）。本物の AI・YouTube は呼ばない
const E = env as unknown as {
  GEMINI_API_KEY?: string;
  YOUTUBE_API_KEY?: string;
};
afterEach(() => {
  delete E.GEMINI_API_KEY;
  delete E.YOUTUBE_API_KEY;
  vi.restoreAllMocks();
});

const today = todayJst();
const JPEG = "/9j/" + "A".repeat(2000);
const flyer = (items: unknown[], store = "") =>
  JSON.stringify({ store, items });
const TODAY_ITEMS = [
  {
    name: "ピーマン",
    label: "茨城県産ピーマン",
    detail: "1袋",
    price: 139,
    from: today,
    until: today,
    ingredient: true,
  },
  {
    name: "塩さば",
    label: "昆布塩さば",
    detail: "1パック(2切入)",
    price: 495,
    from: today,
    until: today,
    ingredient: true,
  },
  {
    name: "サッポロ一番",
    label: "サッポロ一番",
    detail: "5袋入",
    price: 409,
    from: today,
    until: today,
    ingredient: false,
  },
  {
    name: "鶏もも肉",
    label: "国産若どりもも肉",
    detail: "100gあたり",
    price: 116,
    from: addDays(today, -3),
    until: addDays(today, -1),
    ingredient: true,
  },
  {
    name: "白菜",
    label: "はくさい",
    detail: "1/4切",
    price: 171,
    from: addDays(today, 1),
    until: addDays(today, 3),
    ingredient: true,
  },
];

function mockGemini(text: string) {
  E.GEMINI_API_KEY = "k";
  const calls: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const u = String(input instanceof Request ? input.url : input);
    calls.push(u);
    if (u.includes("generativelanguage.googleapis.com")) {
      await new Response(init?.body).text();
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }),
      );
    }
    return new Response("not found", { status: 404 });
  });
  return calls;
}
const read = (me: string, store = "マルエツ 中原店") =>
  api(me, `/deals/photo?store=${encodeURIComponent(store)}`, {
    method: "POST",
    raw: JPEG,
    headers: { "content-type": "text/plain" },
  });
type Deal = {
  id: string;
  store: string;
  name: string;
  label: string;
  detail: string;
  price: number | null;
  from: string;
  until: string;
  ingredient: boolean;
};
const list = async (me: string) =>
  ((await (await api(me, "/deals")).json()) as { today: string; deals: Deal[] })
    .deals;

describe("POST /api/deals/photo", () => {
  it("写真から読んだ品のうち、今日買えるものだけを返す（昨日まで・明日からは出さない）", async () => {
    mockGemini(flyer(TODAY_ITEMS, "マルエツ"));
    const me = await signUp();
    const res = await read(me);
    expect(res.status).toBe(200);
    const j = (await res.json()) as {
      deals: Deal[];
      read: number;
      added: number;
      notToday: number;
      today: string;
    };
    expect(j.today).toBe(today);
    expect(j.read).toBe(5);
    expect(j.notToday).toBe(2);
    // 昨日までの品は残さない。明日からの品は残す（明日には出る）
    expect(j.added).toBe(4);
    expect(j.deals.map((d) => d.name).sort()).toEqual([
      "サッポロ一番",
      "ピーマン",
      "塩さば",
    ]);
    const p = j.deals.find((d) => d.name === "ピーマン")!;
    expect(p).toMatchObject({
      store: "マルエツ 中原店",
      label: "茨城県産ピーマン",
      detail: "1袋",
      price: 139,
      ingredient: true,
    });
    expect((await list(me)).length).toBe(3);
  });

  it("同じチラシを 2 回読んでも増えない。店の名前を入れなければ、写真から読めた名前を使う", async () => {
    mockGemini(flyer(TODAY_ITEMS.slice(0, 2), "なかはら生鮮市場"));
    const me = await signUp();
    await read(me, "");
    const again = (await (await read(me, "")).json()) as {
      added: number;
      deals: Deal[];
    };
    expect(again.added).toBe(0);
    expect(again.deals).toHaveLength(2);
    expect(again.deals[0]!.store).toBe("なかはら生鮮市場");
  });

  it("品が読めなければ 422（何も足さない）", async () => {
    mockGemini(flyer([]));
    const me = await signUp();
    expect((await read(me)).status).toBe(422);
    expect(await list(me)).toEqual([]);
  });

  it("AI の鍵が無ければ 503、JPEG でなければ 400、大きすぎれば 413", async () => {
    const me = await signUp();
    expect((await read(me)).status).toBe(503);
    mockGemini(flyer(TODAY_ITEMS));
    const bad = await api(me, "/deals/photo", {
      method: "POST",
      raw: "iVBORw0KGgo" + "A".repeat(500),
      headers: { "content-type": "text/plain" },
    });
    expect(bad.status).toBe(400);
    const big = await api(me, "/deals/photo", {
      method: "POST",
      raw: "/9j/" + "A".repeat(1_400_001),
      headers: { "content-type": "text/plain" },
    });
    expect(big.status).toBe(413);
  });

  it("ログインしていなければ 401", async () => {
    expect((await read("")).status).toBe(401);
    expect((await api("", "/deals")).status).toBe(401);
  });
});

describe("消す", () => {
  it("1 つ消す・全部消す", async () => {
    mockGemini(flyer(TODAY_ITEMS.slice(0, 3)));
    const me = await signUp();
    await read(me);
    const all = await list(me);
    const res = await api(me, `/deals/${all[0]!.id}`, { method: "DELETE" });
    expect(((await res.json()) as { deals: Deal[] }).deals).toHaveLength(2);
    await api(me, "/deals", { method: "DELETE" });
    expect(await list(me)).toEqual([]);
  });
});

describe("買い物リストに値段の印が付く", () => {
  it("献立の材料が今日の安い品に当たれば、値段と店を添える", async () => {
    mockGemini(flyer(TODAY_ITEMS));
    const me = await signUp();
    await read(me);
    const id = (
      (await (
        await api(me, "/recipes", {
          method: "POST",
          body: {
            ...sampleRecipe,
            title: "ピーマンの肉詰め",
            ingredients: [
              { name: "ピーマン", amount: "4個" },
              { name: "合いびき肉", amount: "200g" },
            ],
          },
        })
      ).json()) as { id: string }
    ).id;
    await api(me, "/plans", {
      method: "PUT",
      body: { date: today, meal: "dinner", recipeId: id },
    });
    const j = (await (await api(me, "/shopping")).json()) as {
      items: {
        name: string;
        deal: { price: number; store: string; detail: string } | null;
      }[];
    };
    expect(j.items.find((i) => i.name === "ピーマン")?.deal).toEqual({
      price: 139,
      store: "マルエツ 中原店",
      detail: "1袋",
    });
    expect(j.items.find((i) => i.name === "合いびき肉")?.deal).toBeNull();
  });
});

describe("POST /api/deals/videos", () => {
  /** チラシの読み取り（Gemini）と動画の検索（YouTube）の両方の代役 */
  const mockBoth = (search: () => Response) => {
    E.GEMINI_API_KEY = "k";
    E.YOUTUBE_API_KEY = "yk";
    const seen: { url: string; key: string | null }[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const u = String(input instanceof Request ? input.url : input);
      if (u.includes("generativelanguage.googleapis.com")) {
        await new Response(init?.body).text();
        return new Response(
          JSON.stringify({
            candidates: [
              { content: { parts: [{ text: flyer(TODAY_ITEMS) }] } },
            ],
          }),
        );
      }
      seen.push({
        url: u,
        key: new Headers(init?.headers).get("x-goog-api-key"),
      });
      if (u.includes("/youtube/v3/search")) return search();
      return new Response("not found", { status: 404 });
    });
    return seen;
  };
  const found = (items: unknown[]) => () =>
    new Response(JSON.stringify({ items }));
  const hit = (videoId: string, title: string) => ({
    id: { videoId },
    snippet: { title, channelTitle: "ダミーキッチン" },
  });
  const find = (me: string, names: unknown) =>
    api(me, "/deals/videos", { method: "POST", body: { names } });
  const ready = async () => {
    const me = await signUp();
    await read(me);
    return me;
  };

  it("選んだ食材で探し、題名とチャンネル名と URL を返す。鍵は URL に載せない", async () => {
    const seen = mockBoth(
      found([
        hit("abcDEF12345", "塩さばとピーマンの甘酢あん &amp; 副菜"),
        hit("bad", "id がおかしい"),
      ]),
    );
    const me = await ready();
    const res = await find(me, ["塩さば", "ピーマン"]);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      available: true,
      query: "塩さば ピーマン レシピ",
      videos: [
        {
          videoId: "abcDEF12345",
          title: "塩さばとピーマンの甘酢あん & 副菜",
          channel: "ダミーキッチン",
          url: "https://www.youtube.com/watch?v=abcDEF12345",
        },
      ],
    });
    const call = seen.find((s) => s.url.includes("/search"))!;
    expect(new URL(call.url).searchParams.get("q")).toBe(
      "塩さば ピーマン レシピ",
    );
    expect(call.url).not.toContain("yk");
    expect(call.key).toBe("yk");
  });

  it("探せるのは、今日の安いものに載っている食材だけ（好きな言葉では探せない）", async () => {
    const seen = mockBoth(found([hit("abcDEF12345", "x")]));
    const me = await ready();
    // 載っていない言葉・食材でない品・昨日までの品は外す
    const res = await find(me, [
      "なんでも -レシピ",
      "サッポロ一番",
      "鶏もも肉",
      "ピーマン",
    ]);
    expect(((await res.json()) as { query: string }).query).toBe(
      "ピーマン レシピ",
    );
    expect((await find(me, ["なんでも"])).status).toBe(400);
    expect(seen.filter((s) => s.url.includes("/search"))).toHaveLength(1);
  });

  it("もう取り込んである動画は出さない", async () => {
    mockBoth(
      found([hit("abcDEF12345", "保存済み"), hit("zzzZZZ99999", "まだ無い")]),
    );
    const me = await ready();
    await api(me, "/recipes", {
      method: "POST",
      body: {
        ...sampleRecipe,
        sourceUrl: null,
        videoUrl: "https://youtu.be/abcDEF12345",
      },
    });
    const j = (await (await find(me, ["ピーマン"])).json()) as {
      videos: { videoId: string }[];
    };
    expect(j.videos.map((v) => v.videoId)).toEqual(["zzzZZZ99999"]);
  });

  it("YouTube が失敗（枠切れなど）のときは 502。0 件とは区別する", async () => {
    mockBoth(() => new Response("quota", { status: 403 }));
    const me = await ready();
    expect((await find(me, ["ピーマン"])).status).toBe(502);
  });

  it("1 日の回数に上限がある（YouTube の枠を使い切らない）", async () => {
    const seen = mockBoth(found([]));
    const me = await ready();
    let last = 200;
    for (let k = 0; k < stopAt("youtube:search") + 2; k++)
      last = (await find(me, ["ピーマン"])).status;
    expect(last).toBe(429);
    expect(
      seen.filter((s) => s.url.includes("/search")).length,
    ).toBeLessThanOrEqual(stopAt("youtube:search"));
  });

  it("鍵が無ければ available: false", async () => {
    mockBoth(found([]));
    const me = await ready();
    delete E.YOUTUBE_API_KEY;
    expect(await (await find(me, ["ピーマン"])).json()).toEqual({
      available: false,
      query: "ピーマン レシピ",
      videos: [],
    });
  });

  it("食材が無い・多すぎる・形が違うときは 400", async () => {
    const me = await signUp();
    for (const bad of [
      [],
      [" "],
      "ピーマン",
      Array.from({ length: 11 }, () => "a"),
    ])
      expect((await find(me, bad)).status).toBe(400);
  });
});

describe("グループをまたいだ漏れがない", () => {
  it("他人の安い品は見えない・消せない・買い物リストにも出ない", async () => {
    mockGemini(flyer(TODAY_ITEMS));
    const owner = await signUp();
    await read(owner);
    const mine = await list(owner);
    expect(mine).toHaveLength(3);
    const other = await signUp();
    expect(await list(other)).toEqual([]);
    await api(other, `/deals/${mine[0]!.id}`, { method: "DELETE" });
    await api(other, "/deals", { method: "DELETE" });
    expect(await list(owner)).toHaveLength(3);
    const id = (
      (await (
        await api(other, "/recipes", {
          method: "POST",
          body: {
            ...sampleRecipe,
            title: "他人のピーマン料理",
            ingredients: [{ name: "ピーマン", amount: "4個" }],
          },
        })
      ).json()) as { id: string }
    ).id;
    await api(other, "/plans", {
      method: "PUT",
      body: { date: today, meal: "dinner", recipeId: id },
    });
    const j = (await (await api(other, "/shopping")).json()) as {
      items: { name: string; deal: unknown }[];
    };
    expect(j.items.find((i) => i.name === "ピーマン")?.deal).toBeNull();
    // 重複の判定はグループの中だけ：他人が同じチラシを読んでも、自分の分として足される
    const mineToo = (await (await read(other)).json()) as {
      added: number;
      deals: Deal[];
    };
    expect(mineToo.added).toBe(4);
    expect(mineToo.deals).toHaveLength(3);
    expect(await list(owner)).toHaveLength(3);
  });
});
