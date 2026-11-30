// D1（SQLite）のテーブル定義。SQL は Postgres に移せる普通の書き方にする（DEC-008）。
// ユーザーの持ち物は group_id で持つ（1人でも必ずグループに入る。DEC-004）。
import { sql } from "drizzle-orm";
import {
  blob,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

const now = sql`(unixepoch() * 1000)`;
const createdAt = () =>
  integer("created_at", { mode: "timestamp_ms" }).notNull().default(now);
const updatedAt = () =>
  integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(now)
    .$onUpdate(() => new Date());

// ---- Better Auth（テーブル名・列名は Better Auth の既定に合わせる）
export const user = sqliteTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" })
    .notNull()
    .default(false),
  image: text("image"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const session = sqliteTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    token: text("token").notNull().unique(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (t) => [index("session_user_idx").on(t.userId)],
);

export const account = sqliteTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: integer("access_token_expires_at", {
      mode: "timestamp_ms",
    }),
    refreshTokenExpiresAt: integer("refresh_token_expires_at", {
      mode: "timestamp_ms",
    }),
    scope: text("scope"),
    password: text("password"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("account_user_idx").on(t.userId)],
);

export const verification = sqliteTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

// ---- グループ（共有の単位。M5 で招待を足す）
export const groups = sqliteTable("groups", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  /** ふだん作る人数。買い物リストはこの人数に合わせて分量を換算する */
  servings: integer("servings").notNull().default(2),
  /** 買い物リストの売り場の並び（JSON の配列）。null ならおすすめの並び（DEC-032） */
  shopOrder: text("shop_order", { mode: "json" }).$type<string[]>(),
  /** 冷蔵庫の室の順番（常温を除く5つ）。null ならおすすめの順（DEC-034） */
  fridgeZones: text("fridge_zones", { mode: "json" }).$type<string[]>(),
  /** 冷蔵庫の室の中の並べ方（FRIDGE_SORTS）。null は期限が近い順 */
  fridgeSort: text("fridge_sort"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const groupMembers = sqliteTable(
  "group_members",
  {
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["owner", "member"] })
      .notNull()
      .default("owner"),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.userId] }),
    index("group_members_user_idx").on(t.userId),
  ],
);

// ---- レシピ（中身は版ごとに recipe_versions に持つ）
export const recipes = sqliteTable(
  "recipes",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    authorId: text("author_id").references(() => user.id, {
      onDelete: "set null",
    }),
    /** 最新版の見出し（一覧で毎回版を読まないための写し） */
    title: text("title").notNull(),
    category: text("category").notNull(),
    genre: text("genre").notNull(),
    timeLabel: text("time_label").notNull().default(""),
    /** 出典。取り込んだレシピは消せない（DEC-011） */
    sourceUrl: text("source_url"),
    videoUrl: text("video_url"),
    origin: text("origin", { enum: ["import", "own", "ai"] })
      .notNull()
      .default("import"),
    /** 将来の SNS 用。今は常に private */
    visibility: text("visibility", { enum: ["private", "public"] })
      .notNull()
      .default("private"),
    hasImage: integer("has_image", { mode: "boolean" })
      .notNull()
      .default(false),
    /**
     * 出典の画像の URL（DEC-023）。画像はこちらに保存せず、元の場所から表示する。
     * null はまだ探していない、"" は探したが無かった
     */
    coverUrl: text("cover_url"),
    /** 版の通し番号のカウンタ。版を消しても戻さない（番号を詰めない） */
    lastSeq: integer("last_seq").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("recipes_group_idx").on(t.groupId, t.updatedAt)],
);

export const recipeVersions = sqliteTable(
  "recipe_versions",
  {
    id: text("id").primaryKey(),
    recipeId: text("recipe_id")
      .notNull()
      .references(() => recipes.id, { onDelete: "cascade" }),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    /** 1 始まりの通し番号。消しても詰めない */
    seq: integer("seq").notNull(),
    kind: text("kind", { enum: ["original", "memo", "manual"] }).notNull(),
    title: text("title").notNull(),
    category: text("category").notNull(),
    genre: text("genre").notNull(),
    timeLabel: text("time_label").notNull().default(""),
    /** 何人分の分量か。分からなければ null */
    servings: integer("servings"),
    /** JSON: {name, amount}[] */
    ingredients: text("ingredients", { mode: "json" })
      .notNull()
      .$type<{ name: string; amount: string }[]>(),
    /** JSON: string[] */
    steps: text("steps", { mode: "json" }).notNull().$type<string[]>(),
    /** JSON: {step, text}[]。コツ・ポイント（DEC-024。グループの中だけで見る） */
    tips: text("tips", { mode: "json" })
      .notNull()
      .default(sql`'[]'`)
      .$type<{ step: number | null; text: string }[]>(),
    /** JSON: (number|null)[]。手順ごとの、動画の中の開始の秒（動画を見て読んだときだけ） */
    stepTimes: text("step_times", { mode: "json" })
      .notNull()
      .default(sql`'[]'`)
      .$type<(number | null)[]>(),
    /** JSON: string[]（前の版との差分を人が読める形で） */
    changes: text("changes", { mode: "json" }).notNull().$type<string[]>(),
    createdBy: text("created_by").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("recipe_versions_seq_uq").on(t.recipeId, t.seq),
    index("recipe_versions_group_idx").on(t.groupId),
  ],
);

export const recipeMemos = sqliteTable(
  "recipe_memos",
  {
    id: text("id").primaryKey(),
    recipeId: text("recipe_id")
      .notNull()
      .references(() => recipes.id, { onDelete: "cascade" }),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    /** このメモを反映して作った版（版を消したら null に戻る） */
    appliedVersionId: text("applied_version_id").references(
      () => recipeVersions.id,
      {
        onDelete: "set null",
      },
    ),
    createdBy: text("created_by").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
  },
  (t) => [index("recipe_memos_recipe_idx").on(t.recipeId)],
);

/** 写真は当面 D1 に置く（1枚 1MB 以下に縮めてから。R2 は公開時。DEC-008） */
export const recipeImages = sqliteTable("recipe_images", {
  recipeId: text("recipe_id")
    .primaryKey()
    .references(() => recipes.id, { onDelete: "cascade" }),
  groupId: text("group_id")
    .notNull()
    .references(() => groups.id, { onDelete: "cascade" }),
  mime: text("mime").notNull(),
  data: blob("data", { mode: "buffer" }).notNull(),
  createdAt: createdAt(),
});

// ---- 献立（日付 × 朝昼晩 × 並び順つきの複数レシピ。同じ枠に同じレシピは1回まで）
export const mealPlans = sqliteTable(
  "meal_plans",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    date: text("date").notNull(),
    meal: text("meal", { enum: ["breakfast", "lunch", "dinner"] }).notNull(),
    recipeId: text("recipe_id")
      .notNull()
      .references(() => recipes.id, { onDelete: "cascade" }),
    /** 枠の中の並び順（小さいほど上）。移行前の行は 0 */
    position: integer("position").notNull().default(0),
    /** この献立で何人分作るか（作り置きなど）。null はふだん作る人数 */
    servings: integer("servings"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("meal_plans_item_uq").on(t.groupId, t.date, t.meal, t.recipeId),
    index("meal_plans_slot_idx").on(t.groupId, t.date, t.meal),
  ],
);

// ---- 作った記録（DEC-030）。共有。どのレシピのどの版を、何人分、誰が作ったか
export const cookLogs = sqliteTable(
  "cook_logs",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    recipeId: text("recipe_id")
      .notNull()
      .references(() => recipes.id, { onDelete: "cascade" }),
    /** 版を消しても記録は残す（seq の写しで分かる） */
    versionId: text("version_id").references(() => recipeVersions.id, {
      onDelete: "set null",
    }),
    versionSeq: integer("version_seq"),
    /** 何人分作ったか */
    servings: integer("servings").notNull(),
    /** 作った日 YYYY-MM-DD（JST） */
    cookedOn: text("cooked_on").notNull(),
    cookedBy: text("cooked_by").references(() => user.id, {
      onDelete: "set null",
    }),
    note: text("note").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [
    index("cook_logs_recipe_idx").on(t.recipeId, t.cookedOn),
    index("cook_logs_group_idx").on(t.groupId, t.cookedOn),
  ],
);

/** 評価は人ごと（2人で割れることがある） */
export const cookRatings = sqliteTable(
  "cook_ratings",
  {
    cookLogId: text("cook_log_id")
      .notNull()
      .references(() => cookLogs.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    rating: text("rating", { enum: ["again", "ok", "meh"] }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.cookLogId, t.userId] })],
);

// ---- 食べた記録（DEC-030）。本人だけのもの。forGroup ではなく forUser で触る
export const mealLogs = sqliteTable(
  "meal_logs",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** 食べた日 YYYY-MM-DD（JST） */
    date: text("date").notNull(),
    kind: text("kind", { enum: ["cooked", "outside"] }).notNull(),
    /** 自分たちで作ったものなら、その記録（消えたら食べた記録も消す） */
    cookLogId: text("cook_log_id").references(() => cookLogs.id, {
      onDelete: "cascade",
    }),
    title: text("title").notNull(),
    /** 何人前（0.5 刻み） */
    portion: real("portion").notNull().default(1),
    /** 朝・昼・夜（分からなければ null） */
    meal: text("meal", { enum: ["breakfast", "lunch", "dinner"] }),
    /** 1人前のカロリー（概算。分からなければ null） */
    kcal: integer("kcal"),
    createdAt: createdAt(),
  },
  (t) => [index("meal_logs_user_idx").on(t.userId, t.date)],
);

// ---- 買い物の印。今は調味料の「家にない」だけ（key＝名寄せ後の名前、kind="home"、value=false）。#38 で「買った」「家にある」は冷蔵庫へ移した
export const shoppingMarks = sqliteTable(
  "shopping_marks",
  {
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    kind: text("kind", { enum: ["home", "bought"] }).notNull(),
    value: integer("value", { mode: "boolean" }).notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.groupId, t.key, t.kind] })],
);

// ---- 冷蔵庫の中身（グループ × 名寄せ後の名前で1行）。量と期限は任意
export const pantryItems = sqliteTable(
  "pantry_items",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    amount: text("amount"),
    /** 期限 YYYY-MM-DD（任意） */
    expiresOn: text("expires_on"),
    /** 入れた日 YYYY-MM-DD（JST） */
    addedOn: text("added_on").notNull(),
    /** この品だけの置き場所（冷凍した品など。DEC-034）。null なら名前ごとの置き場所か、名前から決める */
    zone: text("zone"),
    /** 手で並べた順（DEC-034）。null はまだ並べていない */
    position: integer("position"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("pantry_items_name_uq").on(t.groupId, t.name)],
);

// ---- 今日の安いもの（DEC-040）。チラシ・値札の写真から読んだ品。期間を過ぎた行は、次に読んだときに消す
export const deals = sqliteTable(
  "deals",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    /** どの店か（人が入れた名前。空でもよい） */
    store: text("store").notNull().default(""),
    /** 料理の材料としての名前（鶏もも肉） */
    name: text("name").notNull(),
    /** チラシに書いてあった名前（国産若どりもも肉） */
    label: text("label").notNull(),
    detail: text("detail").notNull().default(""),
    /** 税込の円。値段の無い品（30%引き）は null */
    price: integer("price"),
    /** この値段で買える期間 YYYY-MM-DD（両端を含む） */
    fromDay: text("from_day").notNull(),
    untilDay: text("until_day").notNull(),
    ingredient: integer("ingredient", { mode: "boolean" }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("deals_group_until_idx").on(t.groupId, t.untilDay)],
);

// ---- 冷蔵庫の置き場所を手で直した記録（DEC-033）。食材の名前ごと。使い切って消えても覚えておき、
// 次に同じ名前が入ったときもその室に出す。無ければ名前から決める（fridgeZone）
export const pantryZonePrefs = sqliteTable(
  "pantry_zone_prefs",
  {
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    /** 名寄せ済みの名前（pantry_items.name と同じ） */
    name: text("name").notNull(),
    zone: text("zone").notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.groupId, t.name] })],
);

// ---- 招待（相手の Google のメールアドレス宛て。参加・取り消しで行を消す）
export const groupInvites = sqliteTable(
  "group_invites",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    /** 小文字・前後の空白なしにそろえたアドレス */
    email: text("email").notNull(),
    invitedBy: text("invited_by").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("group_invites_email_uq").on(t.groupId, t.email),
    index("group_invites_email_idx").on(t.email),
  ],
);

// ---- 別々に使う人の招待（DEC-031）。グループには入れず、そのメールでアカウントを作れるようにするだけ
export const signupPasses = sqliteTable(
  "signup_passes",
  {
    /** 小文字・前後の空白なしにそろえたアドレス */
    email: text("email").notNull(),
    invitedBy: text("invited_by")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.invitedBy, t.email] }),
    index("signup_passes_email_idx").on(t.email),
  ],
);

// ---- 取り込みで読めなかった URL の報告（URL だけ。後で Issue にして読み取りを直す）
export const importReports = sqliteTable(
  "import_reports",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    createdBy: text("created_by").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("import_reports_url_uq").on(t.groupId, t.url)],
);

// ---- 裏で進める取り込み（DEC-022）。URL を入れたら作り、Workflow が読み終えたら結果を入れる。
// 結果は画面で確かめてから保存する下書き（保存したら消す）。読めた中身は材料と手順だけ（DEC-011）
export const importJobs = sqliteTable(
  "import_jobs",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    createdBy: text("created_by").references(() => user.id, {
      onDelete: "set null",
    }),
    url: text("url").notNull(),
    /** 保存済みのレシピを出典から読み直すとき、そのレシピ（結果は新しい版として保存する） */
    recipeId: text("recipe_id").references(() => recipes.id, {
      onDelete: "cascade",
    }),
    /** queued は、まとめて読み直すときの順番待ち（DEC-037） */
    status: text("status", {
      enum: ["queued", "running", "done", "failed"],
    }).notNull(),
    /** まとめて読み直した分（今までの版と同じ結果なら、確かめる一覧に出さずに消す） */
    bulk: integer("bulk", { mode: "boolean" }).notNull().default(false),
    /** 読み取りの結果（POST /api/import と同じ形の JSON）。done のときだけ */
    result: text("result"),
    error: text("error"),
    createdAt: createdAt(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [index("import_jobs_group_idx").on(t.groupId, t.createdAt)],
);

// ---- AI の使用量（#36 / DEC-025）。AI の鍵はアプリ全体で1つなので、グループごとではなく日ごとに数える。
// 中身は回数だけ（誰が・何を読んだかは持たない）
export const aiUsage = sqliteTable(
  "ai_usage",
  {
    /** 日本時間の日付（YYYY-MM-DD） */
    day: text("day").notNull(),
    /** "gemini:watch_video" など（src/shared/ai-usage.ts） */
    key: text("key").notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.day, t.key] })],
);
