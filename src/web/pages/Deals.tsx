import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Camera, Check, Image as ImageIcon, Trash2 } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { apiClient, type Deal, type DealsResponse } from "@/api/client";
import {
  Empty,
  ErrorState,
  Loading,
  PrimaryButton,
  SecondaryButton,
  SubHeader,
} from "@/components/common";
import { shrinkImage, toBase64 } from "@/lib/image";
import { cn } from "@/lib/utils";
import { DEAL_SEARCH_TERMS_MAX, DEAL_STORE_MAX } from "../../shared/deals";

// 今日の安いものから決める（DEC-040）：写真から読む → 食材を選ぶ → 作れるレシピ → 献立へ
const STORE_KEY = "mairecipe:deal-store";
/** URL の use に食材の名前を並べるときの区切り（名前に出てこない文字） */
const USE_SEP = "\u001f";
const lastStore = () => {
  try {
    return localStorage.getItem(STORE_KEY) ?? "";
  } catch {
    return "";
  }
};
const yen = (d: Deal) =>
  d.price === null ? "値引き" : `${d.price.toLocaleString("ja-JP")}円`;

export function Deals() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const list = useQuery({ queryKey: ["deals"], queryFn: apiClient.deals });
  const setList = (d: DealsResponse) => qc.setQueryData(["deals"], d);

  // ---- 1. 読む
  const [store, setStore] = useState(lastStore);
  const cameraRef = useRef<HTMLInputElement>(null);
  const pickRef = useRef<HTMLInputElement>(null);
  const read = useMutation({
    mutationFn: async (file: File) => {
      const blob = await shrinkImage(file);
      return apiClient.readDeals(await toBase64(blob), store.trim());
    },
    onSuccess: (r) => {
      setList({ today: r.today, deals: r.deals });
      try {
        localStorage.setItem(STORE_KEY, store.trim());
      } catch {
        // 覚えられなくても困らない
      }
      void qc.invalidateQueries({ queryKey: ["shopping"] });
    },
  });
  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (f) read.mutate(f);
  };
  const remove = useMutation({
    mutationFn: (id: string) => apiClient.deleteDeal(id),
    onSuccess: setList,
  });
  const [sure, setSure] = useState(false);
  const clear = useMutation({
    mutationFn: apiClient.clearDeals,
    onSuccess: (d) => {
      setList(d);
      setSure(false);
      setParams({}, { replace: true });
    },
  });

  // ---- 2. 使う食材（URL に置く。取り込みから戻っても同じ選び方）
  const deals = useMemo(() => list.data?.deals ?? [], [list.data]);
  const foods = deals.filter((d) => d.ingredient);
  const others = deals.filter((d) => !d.ingredient);
  const picked = useMemo(() => {
    const live = new Set(deals.filter((d) => d.ingredient).map((d) => d.name));
    return (params.get("use") ?? "")
      .split(USE_SEP)
      .filter((n) => n && live.has(n));
  }, [params, deals]);
  // 新しいレシピを探すのは、押したときだけ（URL には置かない。開いただけ・読み直しただけで探さない）。
  // 食材を変えたら押し直し。前に探した結果が手元に残っていれば、押さなくても出す
  const [pressedFor, setPressedFor] = useState<string | null>(null);
  const pickedKey = picked.join(USE_SEP);
  const videosKey = ["deals", "videos", picked];
  const asked =
    picked.length > 0 &&
    (pressedFor === pickedKey || qc.getQueryData(videosKey) !== undefined);
  const setPicked = (names: string[]) => {
    setParams(names.length ? { use: names.join(USE_SEP) } : {}, {
      replace: true,
    });
    setChosen(new Set());
    setAdded(null);
  };
  const toggle = (name: string) =>
    setPicked(
      picked.includes(name)
        ? picked.filter((n) => n !== name)
        : [...picked, name],
    );

  // ---- 3. 作れるレシピ
  const mine = useQuery({
    queryKey: ["recipes", "find", picked],
    queryFn: () => apiClient.find(picked),
    enabled: picked.length > 0,
  });
  const videos = useQuery({
    queryKey: videosKey,
    queryFn: () => apiClient.dealVideos(picked),
    enabled: asked,
    staleTime: Infinity,
    gcTime: 30 * 60_000,
    retry: false,
  });
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [added, setAdded] = useState<number | null>(null);
  const plan = useMutation({
    mutationFn: async (ids: string[]) => {
      const today = list.data!.today;
      for (const id of ids) await apiClient.addPlan(today, "dinner", id);
      return ids.length;
    },
    onSuccess: (n) => {
      setAdded(n);
      setChosen(new Set());
      void qc.invalidateQueries({ queryKey: ["plans"] });
      void qc.invalidateQueries({ queryKey: ["shopping"] });
    },
  });

  return (
    <>
      <SubHeader title="今日の安いものから決める" back="/" />
      <div className="flex flex-col gap-6 px-5 pt-4 pb-10">
        {/* 1. 読む */}
        <section className="flex flex-col gap-3" aria-labelledby="deals-read">
          <h2 id="deals-read" className="text-[15px] font-bold">
            1. 安いものを読む
          </h2>
          <p className="text-sm leading-7 text-ink">
            チラシのスクショや、店頭の値札の写真から、AI（無料）が品と値段を読み取ります。チラシは、文字が読める大きさに拡大して撮ってください。
          </p>
          <label className="flex flex-col gap-1.5 text-[13px] font-bold">
            店の名前（任意）
            <input
              value={store}
              onChange={(e) => setStore(e.target.value)}
              maxLength={DEAL_STORE_MAX}
              list="deal-stores"
              placeholder="例：マルエツ 中原店"
              className="h-12 rounded-xl border border-field bg-card px-3.5 text-[15px] font-normal"
            />
            <datalist id="deal-stores">
              {[...new Set(deals.map((d) => d.store).filter(Boolean))].map(
                (s) => (
                  <option key={s} value={s} />
                ),
              )}
            </datalist>
          </label>
          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            tabIndex={-1}
            aria-label="値札・チラシの写真を撮る"
            onChange={onFile}
          />
          <input
            ref={pickRef}
            type="file"
            accept="image/*"
            className="sr-only"
            tabIndex={-1}
            aria-label="値札・チラシの写真を選ぶ"
            onChange={onFile}
          />
          <div className="grid grid-cols-2 gap-2.5">
            <PrimaryButton
              disabled={read.isPending}
              onClick={() => cameraRef.current?.click()}
            >
              <Camera className="size-4" />
              写真を撮る
            </PrimaryButton>
            <SecondaryButton
              disabled={read.isPending}
              onClick={() => pickRef.current?.click()}
            >
              <ImageIcon className="size-4" />
              スクショを選ぶ
            </SecondaryButton>
          </div>
          <div aria-live="polite" className="flex flex-col gap-2">
            {read.isPending && (
              <Loading label="写真を読んでいます…（10〜30秒）" />
            )}
            {read.isError && <ErrorState error={read.error} />}
            {read.isSuccess && (
              <p className="rounded-xl bg-herb-soft px-3 py-2 text-[13px] leading-6 text-ink">
                {read.data.read} 品を読みました。
                {read.data.notToday > 0 &&
                  `そのうち ${read.data.notToday} 品は今日の値段ではないので、下には出していません。`}
                {read.data.read === read.data.notToday
                  ? "今日の値段の品は、写っていませんでした。"
                  : read.data.added === 0 && "（前に読んだものと同じでした）"}
                値段は読み違えることがあるので、買う前に店で確かめてください。
              </p>
            )}
          </div>
        </section>

        {/* 2. 今日安いもの */}
        <section className="flex flex-col gap-3" aria-labelledby="deals-list">
          <h2 id="deals-list" className="text-[15px] font-bold">
            2. 使う食材を選ぶ
          </h2>
          {list.isPending && <Loading />}
          {list.isError && <ErrorState error={list.error} />}
          {list.data && deals.length === 0 && (
            <Empty>
              今日の安いものは、まだ読んでいません。上から写真を読むと、ここに並びます。
            </Empty>
          )}
          {foods.length > 0 && (
            <ul className="flex flex-col overflow-hidden rounded-2xl border border-line-soft bg-card">
              {foods.map((d) => {
                const on = picked.includes(d.name);
                return (
                  <li
                    key={d.id}
                    className="flex items-center border-b border-line-soft last:border-b-0"
                  >
                    <button
                      type="button"
                      aria-pressed={on}
                      aria-label={`${d.name}を使う（${yen(d)}${d.detail ? `・${d.detail}` : ""}）`}
                      onClick={() => toggle(d.name)}
                      className="flex min-h-12 min-w-0 flex-1 items-center gap-3 py-2 pr-2 pl-3.5 text-left"
                    >
                      <span
                        className={cn(
                          "flex size-[22px] shrink-0 items-center justify-center rounded-[7px] border-2",
                          on
                            ? "border-herb-mid bg-herb-mid"
                            : "border-field bg-card",
                        )}
                      >
                        {on && (
                          <Check
                            className="size-3.5 text-white"
                            strokeWidth={3}
                          />
                        )}
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="flex justify-between gap-2 text-[15px]">
                          <span className="font-bold">{d.name}</span>
                          <span className="shrink-0 font-bold">{yen(d)}</span>
                        </span>
                        <span className="text-[11px] text-sub">
                          {[
                            d.label !== d.name && d.label,
                            d.detail,
                            d.store,
                            d.until > list.data!.today &&
                              `${d.until.slice(5).replace("-", "/")} まで`,
                          ]
                            .filter(Boolean)
                            .join("・")}
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={`${d.name}を一覧から消す`}
                      disabled={remove.isPending}
                      onClick={() => remove.mutate(d.id)}
                      className="flex size-11 shrink-0 items-center justify-center text-sub disabled:opacity-40"
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {others.length > 0 && (
            <details className="rounded-2xl border border-line-soft bg-card px-3.5 py-2.5">
              <summary className="flex min-h-11 cursor-pointer items-center text-[13px] font-bold">
                食材でないもの（{others.length} 品）
              </summary>
              <ul className="mt-1 flex flex-col">
                {others.map((d) => (
                  <li
                    key={d.id}
                    className="flex justify-between gap-2 border-t border-line-soft py-2 text-[13px] first:border-t-0"
                  >
                    <span>
                      {d.label}
                      {d.detail && (
                        <span className="text-sub">（{d.detail}）</span>
                      )}
                    </span>
                    <span className="shrink-0">{yen(d)}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {remove.isError && <ErrorState error={remove.error} />}
          {clear.isError && <ErrorState error={clear.error} />}
          {deals.length > 0 &&
            (sure ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={clear.isPending}
                  onClick={() => clear.mutate()}
                  className="h-11 rounded-full bg-accent px-4 text-[13px] font-bold text-white disabled:opacity-50"
                >
                  本当に全部消す
                </button>
                <button
                  type="button"
                  onClick={() => setSure(false)}
                  className="h-11 px-3 text-[13px] text-sub underline"
                >
                  やめる
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setSure(true)}
                className="h-11 self-start text-[13px] text-sub underline"
              >
                読んだものを全部消す
              </button>
            ))}
        </section>

        {/* 3. 作れるレシピ */}
        {picked.length > 0 && (
          <section className="flex flex-col gap-3" aria-labelledby="deals-cook">
            <h2 id="deals-cook" className="text-[15px] font-bold">
              3. 作るものを決める
            </h2>
            <p className="text-[13px] text-sub">
              {picked.join("・")} を使うレシピ
            </p>

            <h3 className="text-[13px] font-bold">手持ちのレシピ</h3>
            {mine.isPending && <Loading />}
            {mine.isError && <ErrorState error={mine.error} />}
            {mine.data && mine.data.length === 0 && (
              <Empty>
                手持ちには、この食材を使うレシピがありません。下から新しいレシピを探せます。
              </Empty>
            )}
            {mine.data && mine.data.length > 0 && (
              <ul className="flex flex-col gap-2">
                {mine.data.slice(0, 12).map((r) => {
                  const on = chosen.has(r.id);
                  return (
                    <li
                      key={r.id}
                      className={cn(
                        "flex items-stretch rounded-2xl border bg-card",
                        on ? "border-herb-mid" : "border-line-soft",
                      )}
                    >
                      <button
                        type="button"
                        aria-pressed={on}
                        aria-label={`${r.title}を選ぶ`}
                        onClick={() => {
                          const next = new Set(chosen);
                          if (on) next.delete(r.id);
                          else next.add(r.id);
                          setChosen(next);
                          setAdded(null);
                        }}
                        className="flex min-h-12 min-w-0 flex-1 items-center gap-3 p-3 text-left"
                      >
                        <span
                          className={cn(
                            "flex size-[22px] shrink-0 items-center justify-center rounded-[7px] border-2",
                            on
                              ? "border-herb-mid bg-herb-mid"
                              : "border-field bg-card",
                          )}
                        >
                          {on && (
                            <Check
                              className="size-3.5 text-white"
                              strokeWidth={3}
                            />
                          )}
                        </span>
                        <span className="flex min-w-0 flex-col gap-0.5">
                          <span className="text-[15px] font-bold">
                            {r.title}
                          </span>
                          <span className="text-[11px] text-sub">
                            {r.missing.length > 0
                              ? `あと要るもの：${r.missing.slice(0, 5).join("・")}${r.missing.length > 5 ? " ほか" : ""}`
                              : "選んだ食材と調味料で作れます"}
                          </span>
                        </span>
                      </button>
                      <Link
                        to={`/recipes/${r.id}`}
                        aria-label={`${r.title}のレシピを見る`}
                        className="flex min-w-11 shrink-0 items-center justify-center px-3 text-[13px] text-sub underline"
                      >
                        見る
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
            {chosen.size > 0 && (
              <PrimaryButton
                disabled={plan.isPending}
                onClick={() => plan.mutate([...chosen])}
              >
                選んだ {chosen.size} 品を今日の夕食に入れる
              </PrimaryButton>
            )}
            <div aria-live="polite">
              {plan.isError && <ErrorState error={plan.error} />}
              {added !== null && (
                <p className="rounded-xl bg-herb-soft px-3 py-2.5 text-[13px] leading-6 text-ink">
                  {added} 品を今日の夕食に入れました。
                  <Link
                    to="/shopping"
                    className="font-bold text-herb underline"
                  >
                    買い物リストを見る
                  </Link>
                </p>
              )}
            </div>

            <h3 className="mt-2 text-[13px] font-bold">
              まだ持っていないレシピ
            </h3>
            {!asked && (
              <>
                <p className="text-[13px] leading-6 text-sub">
                  YouTube から、この食材を使うレシピの動画を探します
                  {picked.length > DEAL_SEARCH_TERMS_MAX &&
                    `（探すのは、はじめの ${DEAL_SEARCH_TERMS_MAX} つの食材で）`}
                  。
                </p>
                <SecondaryButton onClick={() => setPressedFor(pickedKey)}>
                  新しいレシピを探す
                </SecondaryButton>
              </>
            )}
            {asked && videos.isPending && <Loading label="探しています…" />}
            {asked && videos.isError && (
              <>
                <ErrorState error={videos.error} />
                <SecondaryButton onClick={() => void videos.refetch()}>
                  もう一度探す
                </SecondaryButton>
              </>
            )}
            {asked && videos.data && !videos.data.available && (
              <Empty>
                今は動画を探せない設定です。レシピの URL
                が分かるときは、取り込みの画面から入れてください。
              </Empty>
            )}
            {asked &&
              videos.data?.available &&
              videos.data.videos.length === 0 && (
                <Empty>
                  新しいレシピは見つかりませんでした。食材を減らして、もう一度探してみてください。
                </Empty>
              )}
            {asked && videos.data && videos.data.videos.length > 0 && (
              <>
                <ul className="flex flex-col gap-2">
                  {videos.data.videos.map((v) => (
                    <li
                      key={v.videoId}
                      className="flex flex-col gap-2 rounded-2xl border border-line-soft bg-card p-3"
                    >
                      <span className="text-[15px] font-bold">{v.title}</span>
                      <span className="text-[11px] text-sub">
                        出典：{v.channel || "YouTube"}
                      </span>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            nav("/import", { state: { importUrl: v.url } })
                          }
                          className="h-11 rounded-full bg-ink px-4 text-[13px] font-bold text-white"
                        >
                          このレシピを取り込む
                        </button>
                        <a
                          href={v.url}
                          target="_blank"
                          rel="noreferrer"
                          className="flex h-11 items-center px-2 text-[13px] text-sub underline"
                        >
                          動画を見る
                        </a>
                      </div>
                    </li>
                  ))}
                </ul>
                <p className="text-[11px] leading-5 text-sub">
                  「{videos.data.query}
                  」で探した結果です。取り込むと、材料と作り方を読んで確かめる画面に進みます。保存すると手持ちのレシピに入り、上の一覧から選べます。
                </p>
              </>
            )}
          </section>
        )}
      </div>
    </>
  );
}
