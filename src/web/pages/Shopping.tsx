import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Check } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiClient, type ShopItem } from "@/api/client";
import {
  Chip,
  Empty,
  ErrorState,
  Loading,
  PageTitle,
  PrimaryButton,
} from "@/components/common";
import { Toast, useToast } from "@/components/Toast";
import { apiErrorMessage, cn } from "@/lib/utils";
import { SHOP_SECTIONS, type ShopSection } from "../../shared/constants";
import { moveSection } from "../../shared/shop-order";
import { labelDate } from "../../shared/dates";

/** いつも家にある扱いの調味料か（古いサーバーの答えには staple が無いので売り場で見る） */
const isStaple = (i: ShopItem) => i.staple ?? i.section === "調味料";

const RANGES = [
  { days: 1, label: "今日" },
  { days: 2, label: "明日まで" },
  { days: 3, label: "3日分" },
  { days: 7, label: "1週間" },
];

export function Shopping() {
  const [days, setDays] = useState(3);
  const [showHave, setShowHave] = useState(false);
  const [ordering, setOrdering] = useState(false);
  const orderButton = useRef<HTMLButtonElement>(null);
  const closeOrdering = useCallback(() => {
    setOrdering(false);
    // 閉じたら、開いたボタンに戻す
    requestAnimationFrame(() => orderButton.current?.focus());
  }, []);
  const qc = useQueryClient();
  const { toast, show: setToast } = useToast();
  const q = useQuery({
    queryKey: ["shopping", days],
    queryFn: () => apiClient.shopping(days),
  });

  const check = useMutation({
    mutationFn: (p: { name: string; value: boolean; staple: boolean }) =>
      apiClient.setHave(p.name, p.value),
    onMutate: async (p) => {
      await qc.cancelQueries({ queryKey: ["shopping", days] });
      const prev = qc.getQueryData<
        Awaited<ReturnType<typeof apiClient.shopping>>
      >(["shopping", days]);
      if (prev) {
        qc.setQueryData(["shopping", days], {
          ...prev,
          items: prev.items.map((i) =>
            i.name === p.name ? { ...i, have: p.value } : i,
          ),
        });
      }
      return { prev };
    },
    onSuccess: (_d, p) => {
      if (p.staple) {
        setToast(
          p.value
            ? `「${p.name}」は家にある扱いに戻しました`
            : `「${p.name}」を買うものに入れました`,
        );
      } else {
        setToast(
          p.value
            ? `「${p.name}」を冷蔵庫に入れました`
            : `「${p.name}」を冷蔵庫から戻しました`,
        );
      }
    },
    onError: (e, _p, ctx) => {
      if (ctx?.prev) qc.setQueryData(["shopping", days], ctx.prev);
      setToast(apiErrorMessage(e));
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["shopping"] });
      qc.invalidateQueries({ queryKey: ["pantry"] });
    },
  });

  const items = q.data?.items ?? [];
  // 冷蔵庫にある食材だけ数える（調味料はいつも家にある扱いなので数えない）
  const hiddenCount = items.filter((i) => i.have && !isStaple(i)).length;
  const toBuy = items.filter((i) => !i.have);
  const shown = showHave ? items : toBuy;

  return (
    <>
      <PageTitle
        aside={
          q.data && (
            <span className="text-[13px] text-sub">残り {toBuy.length}品</span>
          )
        }
      >
        買い物リスト
      </PageTitle>
      <div className="flex flex-col gap-2 px-5 pb-2">
        <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
          {RANGES.map((r) => (
            <Chip
              key={r.days}
              on={days === r.days}
              onClick={() => setDays(r.days)}
            >
              {r.label}
            </Chip>
          ))}
        </div>
        {q.data && (
          <p className="text-xs leading-6 text-[#4a433c]">
            {q.data.from === q.data.to
              ? `${labelDate(q.data.from).md}（今日）`
              : `${labelDate(q.data.from).md}〜${labelDate(q.data.to).md}`}{" "}
            の献立 {q.data.recipeCount}
            品（各レシピの最新版）から作成。分量は、ふだんは{q.data.people}
            人分、献立で人数を決めた品はその人数に換算しています。過ぎた日は入りません。
          </p>
        )}
        {q.data && (q.data.unscaled?.length ?? 0) > 0 && (
          <p className="rounded-xl bg-memo px-3 py-2 text-xs leading-6 text-memo-ink">
            何人分か分からないレシピは、元の分量のまま入れています：
            {q.data.unscaled!.join("・")}
            。レシピの「材料・作り方を編集」で人数を入れると換算されます。
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={showHave}
            onClick={() => setShowHave(!showHave)}
            className={cn(
              "flex h-11 items-center gap-2 rounded-full border border-field px-3 text-xs",
              showHave ? "bg-[#f4f8f4]" : "bg-card",
            )}
          >
            <span
              className={cn(
                "relative inline-block h-4 w-7 rounded-full",
                showHave ? "bg-herb-mid" : "bg-[#cfc5b8]",
              )}
            >
              <span
                className={cn(
                  "absolute top-0.5 size-3 rounded-full bg-white",
                  showHave ? "left-3.5" : "left-0.5",
                )}
              />
            </span>
            冷蔵庫にあるものも表示（{hiddenCount}件）
          </button>
          {q.data && (
            <button
              ref={orderButton}
              type="button"
              onClick={() => setOrdering(true)}
              className="flex h-11 items-center rounded-full border border-field bg-card px-3 text-xs"
            >
              売り場の順番を変える
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-4 px-5 pt-1 pb-8">
        {q.isPending && <Loading />}
        {q.isError && <ErrorState error={q.error} retry={() => q.refetch()} />}
        {q.data && items.length === 0 && (
          <Empty>
            この期間に買うものはありません。
            <br />
            献立にレシピを入れるか、期間を広げてください。
          </Empty>
        )}
        {q.data && items.length > 0 && toBuy.length === 0 && !showHave && (
          <Empty>全部そろっています。冷蔵庫に入っています。</Empty>
        )}
        {(q.data?.sections ?? SHOP_SECTIONS).map((section) => {
          const list = shown.filter((i) => i.section === section);
          if (!list.length) return null;
          return (
            <section key={section} className="flex flex-col gap-1.5">
              <h2 className="text-[13px] font-bold text-sub">{section}</h2>
              <ul className="overflow-hidden rounded-2xl border border-line-soft bg-card">
                {list.map((i) => (
                  <ShopRow
                    key={i.key}
                    i={i}
                    onToggle={(value) =>
                      check.mutate({ name: i.name, value, staple: isStaple(i) })
                    }
                  />
                ))}
              </ul>
            </section>
          );
        })}
      </div>
      {ordering && q.data && (
        <ShopOrderSheet
          current={q.data.sections}
          onClose={closeOrdering}
          onSaved={(msg) => {
            closeOrdering();
            setToast(msg);
          }}
        />
      )}
      <Toast message={toast} />
    </>
  );
}

/**
 * 売り場の並び替え（DEC-032）。自分がスーパーを回る順にする。家の2人で同じ並び。
 * ドラッグではなく ↑↓ のボタン（片手で確実に押せる・読み上げでも使える）
 */
function ShopOrderSheet({
  current,
  onClose,
  onSaved,
}: {
  current: ShopSection[];
  onClose: () => void;
  onSaved: (msg: string) => void;
}) {
  const qc = useQueryClient();
  const [order, setOrder] = useState<ShopSection[]>(current);
  const save = useMutation({
    mutationFn: (o: ShopSection[] | null) => apiClient.setShopOrder(o),
    onSuccess: (_d, o) => {
      void qc.invalidateQueries({ queryKey: ["shopping"] });
      onSaved(o ? "売り場の順番を保存しました" : "おすすめの順番に戻しました");
    },
  });
  const isDefault = order.every((s, i) => s === SHOP_SECTIONS[i]);
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => dialog.current?.focus(), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-20 flex flex-col justify-end bg-ink/45"
      onClick={onClose}
    >
      <div
        ref={dialog}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="売り場の順番"
        className="mx-auto flex max-h-[90dvh] w-full max-w-xl flex-col gap-3 overflow-y-auto rounded-t-3xl bg-card px-5 outline-none pt-5 pb-[max(env(safe-area-inset-bottom),20px)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div>
          <h2 className="text-[17px] font-bold">売り場の順番</h2>
          <p className="text-xs leading-6 text-sub">
            いつものスーパーを回る順に並べると、買い物リストがその順になります。いっしょに使う人とも同じ順番です。
          </p>
        </div>
        <ol className="overflow-hidden rounded-2xl border border-line-soft">
          {order.map((s, i) => (
            <li
              key={s}
              className="flex items-center gap-2 border-b border-[#f3eee7] bg-card pl-3.5 last:border-b-0"
            >
              <span className="w-5 text-xs text-sub tabular-nums">{i + 1}</span>
              <span className="flex-1 text-[15px]">{s}</span>
              <button
                type="button"
                aria-label={`${s}を上へ`}
                disabled={i === 0}
                onClick={() => setOrder(moveSection(order, s, -1))}
                className="flex size-11 items-center justify-center text-sub disabled:opacity-25"
              >
                <ArrowUp className="size-4" />
              </button>
              <button
                type="button"
                aria-label={`${s}を下へ`}
                disabled={i === order.length - 1}
                onClick={() => setOrder(moveSection(order, s, 1))}
                className="flex size-11 items-center justify-center text-sub disabled:opacity-25"
              >
                <ArrowDown className="size-4" />
              </button>
            </li>
          ))}
        </ol>
        {save.isError && (
          <p role="alert" className="text-sm text-danger">
            {apiErrorMessage(save.error)}
          </p>
        )}
        <PrimaryButton
          type="button"
          disabled={save.isPending}
          onClick={() => save.mutate(isDefault ? null : order)}
          className="h-12"
        >
          {save.isPending ? "保存しています…" : "この順番にする"}
        </PrimaryButton>
        <button
          type="button"
          disabled={save.isPending || isDefault}
          onClick={() => setOrder([...SHOP_SECTIONS])}
          className="min-h-11 text-sm text-sub underline disabled:opacity-40"
        >
          おすすめの順番に戻す（野菜 → 魚 → 肉 → …）
        </button>
        <button
          type="button"
          onClick={onClose}
          className="min-h-11 text-sm text-sub"
        >
          やめる
        </button>
      </div>
    </div>
  );
}

function ShopRow({
  i,
  onToggle,
}: {
  i: ShopItem;
  onToggle: (value: boolean) => void;
}) {
  return (
    <li
      className={cn(
        "flex items-center border-b border-[#f3eee7] last:border-b-0",
        i.have ? "bg-paper" : "bg-card",
      )}
    >
      <button
        type="button"
        aria-pressed={i.have}
        aria-label={`${i.name}を買った・ある`}
        onClick={() => onToggle(!i.have)}
        className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pr-3.5 pl-3.5 text-left"
      >
        <span
          className={cn(
            "flex size-[22px] shrink-0 items-center justify-center rounded-[7px] border-2",
            i.have ? "border-herb-mid bg-herb-mid" : "border-[#cfc5b8] bg-card",
          )}
        >
          {i.have && <Check className="size-3.5 text-white" strokeWidth={3} />}
        </span>
        <span
          className={cn(
            "flex min-w-0 flex-1 flex-col gap-0.5",
            i.have && "opacity-50",
          )}
        >
          <span
            className={cn(
              "flex justify-between gap-2 text-[15px]",
              i.have && "line-through",
            )}
          >
            <span>{i.name}</span>
            <span className="shrink-0 font-bold">{i.amount}</span>
          </span>
          {i.deal && !i.have && (
            <span className="self-start rounded-full bg-herb-soft px-2 py-0.5 text-[11px] font-bold text-herb">
              今日 {i.deal.store || "安い"}
              {i.deal.price !== null && ` ${i.deal.price}円`}
              {i.deal.detail && `（${i.deal.detail}）`}
            </span>
          )}
          <span className="text-[11px] text-sub">
            {i.recipes.join("・")}
            {i.merged.length > 0 && `（${i.merged.join("・")} もまとめました）`}
          </span>
        </span>
      </button>
    </li>
  );
}
