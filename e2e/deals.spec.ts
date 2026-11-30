import { expect, test, type Page } from "@playwright/test";

// 今日の安いものから決める（DEC-040）：写真から読む → 食材を選ぶ → 手持ち・新しいレシピ → 献立 → 買い物リスト
// AI と YouTube は呼ばない（読み取りと動画の検索は代役）。品と値段はダミー
async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByPlaceholder("you@example.test").fill(email);
  await page.getByPlaceholder("パスワード（8文字以上）").fill("password-1234");
  await page.getByRole("button", { name: "ログイン" }).click();
  await expect(page.getByRole("heading", { name: /レシピ/ })).toBeVisible();
}

// 画面で縮める処理を通すための、単色のダミーの写真
const DUMMY_JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAeACgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDt6KKK886wooooAKKKKACiiigAooooAKKKKAP/2Q==",
  "base64",
);

test("写真から安い食材を読み、手持ちのレシピを今日の夕食に入れて、買い物リストまで進む", async ({
  page,
}) => {
  await login(page, `e2e-deals-${Date.now()}@example.test`);
  // 手持ちのレシピを 1 つ（ピーマンを使う）
  await page.getByRole("button", { name: "レシピを追加" }).click();
  await page.getByRole("button", { name: /ゼロから自分で作る/ }).click();
  await page.locator("#recipe-title").fill("ピーマンの肉詰め");
  await page.getByLabel("材料1の名前").fill("ピーマン");
  await page.getByLabel("材料1の分量").fill("4個");
  await page.getByLabel("手順1").fill("詰めて焼く");
  await page.getByRole("button", { name: "保存" }).click();
  await expect(
    page.getByRole("heading", { name: "ピーマンの肉詰め" }),
  ).toBeVisible();

  const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
  const deal = (
    id: string,
    name: string,
    price: number,
    ingredient = true,
  ) => ({
    id,
    store: "ダミーマート",
    name,
    label: name,
    detail: "1袋",
    price,
    from: today,
    until: today,
    ingredient,
  });
  let sentStore = "";
  await page.route("**/api/deals/photo**", async (r) => {
    sentStore = new URL(r.request().url()).searchParams.get("store") ?? "";
    await r.fulfill({
      json: {
        today,
        deals: [
          deal("d1", "ピーマン", 139),
          deal("d2", "塩さば", 495),
          deal("d3", "即席めん", 409, false),
        ],
        read: 5,
        added: 3,
        notToday: 2,
      },
    });
  });
  await page.route("**/api/deals/videos", (r) =>
    r.fulfill({
      json: {
        available: true,
        query: "ピーマン レシピ",
        videos: [
          {
            videoId: "abcDEF12345",
            title: "ダミーの無限ピーマン",
            channel: "ダミーキッチン",
            url: "https://www.youtube.com/watch?v=abcDEF12345",
          },
        ],
      },
    }),
  );

  await page.goto("/");
  await page.getByRole("link", { name: "今日の安いものから決める" }).click();
  await expect(
    page.getByText("今日の安いものは、まだ読んでいません。"),
  ).toBeVisible();

  // 1. 読む
  await page.getByLabel("店の名前（任意）").fill("ダミーマート");
  await page.getByLabel("値札・チラシの写真を選ぶ").setInputFiles({
    name: "flyer.jpg",
    mimeType: "image/jpeg",
    buffer: DUMMY_JPEG,
  });
  await expect(page.getByText(/5 品を読みました。/)).toBeVisible();
  await expect(page.getByText(/2 品は今日の値段ではない/)).toBeVisible();
  expect(sentStore).toBe("ダミーマート");

  // 2. 食材を選ぶ（食材でないものは畳んである）
  await expect(page.getByText("食材でないもの（1 品）")).toBeVisible();
  await expect(page.getByText("139円")).toBeVisible();
  await page.getByRole("button", { name: "ピーマンを使う" }).click();
  await expect(page).toHaveURL(/use=/);

  // 3. 手持ちのレシピを選んで、今日の夕食に入れる
  await page.getByRole("button", { name: "ピーマンの肉詰めを選ぶ" }).click();
  await page
    .getByRole("button", { name: "選んだ 1 品を今日の夕食に入れる" })
    .click();
  await expect(page.getByText("1 品を今日の夕食に入れました。")).toBeVisible();

  // まだ持っていないレシピ：押したときだけ探す。取り込みの画面へ URL を渡す
  await expect(page.getByText("ダミーの無限ピーマン")).toHaveCount(0);
  await page.getByRole("button", { name: "新しいレシピを探す" }).click();
  await expect(page.getByText("ダミーの無限ピーマン")).toBeVisible();
  await expect(page.getByText("出典：ダミーキッチン")).toBeVisible();
  let started = "";
  await page.route("**/api/recipes/by-source**", (r) =>
    r.fulfill({ json: { recipe: null } }),
  );
  await page.route("**/api/import/jobs", async (r) => {
    if (r.request().method() !== "POST") return r.fallback();
    started = (r.request().postDataJSON() as { url: string }).url;
    await r.fulfill({ json: { id: "job-dummy" } });
  });
  await page.getByRole("button", { name: "このレシピを取り込む" }).click();
  await expect(page).toHaveURL(/\/import$/);
  await expect
    .poll(() => started)
    .toBe("https://www.youtube.com/watch?v=abcDEF12345");

  // 買い物リストに、献立に入れたレシピの材料が出る
  await page.goto("/shopping");
  await expect(page.getByText("ピーマン").first()).toBeVisible();
});
