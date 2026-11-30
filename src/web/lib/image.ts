// 写真は保存前にブラウザで縮める（長辺1600px・JPEG）。API は中身を触らない（DEC-008）。
const MAX_SIDE = 1600;
const MAX_BYTES = 1_000_000;

export async function shrinkImage(file: File): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    // HEIC など、この端末で開けない形式
    throw new Error(
      "この形式の写真は読めません。JPEG か PNG の写真を選んでください",
    );
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("画像を処理できませんでした");
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  for (const q of [0.8, 0.65, 0.5]) {
    const blob = await new Promise<Blob | null>((r) =>
      canvas.toBlob(r, "image/jpeg", q),
    );
    if (blob && blob.size <= MAX_BYTES) return blob;
  }
  throw new Error("画像が大きすぎます。別の写真を選んでください");
}

/** 縮めた JPEG を base64 の文字にする（"data:image/jpeg;base64," を外す） */
export async function toBase64(blob: Blob): Promise<string> {
  const url = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error("写真を読めませんでした"));
    r.readAsDataURL(blob);
  });
  return url.slice(url.indexOf(",") + 1);
}
