// 今日の安いもの（DEC-040）：チラシ・値札の写真から読む → 今日買える品 → 新しいレシピの候補
import { Hono, type Context } from "hono";
import { z } from "zod";
import { todayJst } from "../../shared/dates";
import {
  DEAL_NAME_MAX,
  DEAL_STORE_MAX,
  dealSearchQuery,
  isLive,
} from "../../shared/deals";
import {
  AiBadOutput,
  AiDailyStop,
  AiQuotaExceeded,
  AiUnavailable,
  canWatchVideo,
  PhotoInvalid,
  readDealsWithAi,
} from "../ai";
import type { AppEnv } from "../app-env";
import { aiMeter } from "../data/usage";
import { canSearchYoutube, youtubeSearch } from "../platform/fetch-page";

export const deals = new Hono<AppEnv>();

/** 縮めた JPEG を base64 にした文字の上限（取り込みの写真と同じ） */
const PHOTO_BASE64_MAX = 1_400_000;

const list = async (c: Context<AppEnv>) => {
  const today = todayJst();
  return { today, deals: await c.var.repo.liveDeals(today) };
};

/** 今日その値段で買える品 */
deals.get("/", async (c) => c.json(await list(c)));

/**
 * チラシのスクショ・店頭の値札の写真から読む。写真は画面で縮めた JPEG を base64 の文字で受け取り、
 * 中身を触らずに AI に渡す（DEC-008）。写真は保存しない。読んだ品は、期間が過ぎるまで残す
 */
deals.post("/photo", async (c) => {
  const store = (c.req.query("store") ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, DEAL_STORE_MAX);
  const length = Number(c.req.header("content-length"));
  if (!Number.isInteger(length) || length < 4)
    return c.json({ error: "写真を受け取れませんでした" }, 411);
  if (length > PHOTO_BASE64_MAX)
    return c.json({ error: "写真が大きすぎます。撮り直してください" }, 413);
  const body = c.req.raw.body;
  if (!body) return c.json({ error: "写真を受け取れませんでした" }, 411);
  if (!canWatchVideo(c.env))
    return c.json({ error: "今は写真を読む AI を使えない設定です。" }, 503);
  const today = todayJst();
  let read: Awaited<ReturnType<typeof readDealsWithAi>>;
  try {
    read = await readDealsWithAi(c.env, { body, length }, today);
  } catch (e) {
    if (e instanceof PhotoInvalid)
      return c.json({ error: "JPEG の写真だけ読めます" }, 400);
    if (e instanceof AiDailyStop)
      return c.json(
        {
          error:
            "今日の AI の無料分の9割を使ったので、止めています。明日また使えます。",
        },
        429,
      );
    if (e instanceof AiQuotaExceeded)
      return c.json(
        {
          error:
            "AI の無料分の上限に当たりました。少し待ってから試してください。",
        },
        429,
      );
    if (e instanceof AiUnavailable)
      return c.json(
        { error: "今は AI を使えません。少し待ってから試してください。" },
        503,
      );
    if (e instanceof AiBadOutput)
      return c.json(
        {
          error:
            "写真から品と値段を読み取れませんでした。文字がはっきり写るように、チラシを拡大して撮り直してください。",
        },
        422,
      );
    throw e;
  }
  // 店の名前は、人が入れたものを優先する（無ければ写真から読めた名前）
  const added = await c.var.repo.addDeals(
    store || read.store,
    read.items,
    today,
  );
  const live = read.items.filter((i) => isLive(i, today));
  return c.json({
    ...(await list(c)),
    read: read.items.length,
    added,
    // 読めたが今日は対象でない品の数（「昨日まで」「明日から」）
    notToday: read.items.length - live.length,
  });
});

deals.delete("/:id", async (c) => {
  await c.var.repo.deleteDeal(c.req.param("id"));
  return c.json(await list(c));
});

deals.delete("/", async (c) => {
  await c.var.repo.clearDeals();
  return c.json(await list(c));
});

const videosSchema = z.object({
  names: z.array(z.string().trim().min(1).max(DEAL_NAME_MAX)).min(1).max(10),
});

/**
 * 選んだ食材で作れる、まだ持っていないレシピの候補を YouTube から探す（押したときだけ）。
 * - 探せるのは、今日の安いものに載っている食材だけ（好きな言葉で YouTube を引く口にしない）
 * - 1 日の回数を数える（YouTube の枠は取り込みと共用なので、使い切らない）
 * - 保存済みの動画は外す。題名とチャンネル名だけを返し、取り込むかどうかは人が決める
 */
deals.post("/videos", async (c) => {
  const parsed = videosSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success)
    return c.json({ error: "食材を 1 つ以上選んでください" }, 400);
  const live = new Set(
    (await c.var.repo.liveDeals(todayJst()))
      .filter((d) => d.ingredient)
      .map((d) => d.name),
  );
  const names = parsed.data.names.filter((n) => live.has(n));
  const query = dealSearchQuery(names);
  if (!query)
    return c.json({ error: "今日の安いものから、食材を選んでください" }, 400);
  if (!canSearchYoutube(c.env))
    return c.json({ available: false, query, videos: [] });
  if (!(await aiMeter(c.env).take("youtube:search")))
    return c.json(
      {
        error:
          "今日は、新しいレシピを探せる回数を使い切りました。明日また探せます。",
      },
      429,
    );
  const hits = await youtubeSearch(c.env, query);
  if (hits === null) return c.json({ available: false, query, videos: [] });
  if (hits === "error")
    return c.json(
      { error: "今は動画を探せませんでした。少し待ってから試してください。" },
      502,
    );
  const videos = [];
  for (const h of hits) {
    const url = `https://www.youtube.com/watch?v=${h.videoId}`;
    if (await c.var.repo.findBySource(url)) continue;
    videos.push({ ...h, url });
  }
  return c.json({ available: true, query, videos });
});
