// 見えている範囲だけを描く一覧（VirtualList）の計算を、画面から切り離した純関数に置く。
// 正本: decision 01M9PKN9S7JQPNHHHNG76VGME2（描く要素の数を件数に比例させない）と
// 01M9PKN9ZZRR2QP7X79E0KMP7B（位置は画面の上端にかかるカードとそのずれで覚える）。
//
// 座標はすべて「一覧の上端を 0 とした縦の位置（px）」で表す。window のスクロール量や
// 一覧より上にある見出しの高さは、呼び出し側（VirtualList）が足し引きする。

/** 画面の上端にかかっているカードと、画面の上端がそのカードの上端から何 px 下にあるか。
    一覧より上を見ているときは先頭のカードで、offset が負になる。 */
export interface ScrollAnchor {
  id: string;
  offset: number;
}

/** 各カードの高さ。測れていないカード（未描画・0 と測れたもの）は、測れたカードの平均で、
    1枚も測れていなければ estimate で仮に置く。 */
export function itemHeights(ids: readonly string[], measured: ReadonlyMap<string, number>, estimate: number): number[] {
  let sum = 0;
  let n = 0;
  for (const h of measured.values()) {
    if (h > 0) {
      sum += h;
      n++;
    }
  }
  const fallback = n > 0 ? sum / n : estimate;
  return ids.map((id) => {
    const h = measured.get(id);
    return h !== undefined && h > 0 ? h : fallback;
  });
}

/** 累積の位置。offsets[i] は i 枚目の上端、offsets[n] は一覧全体の高さ。 */
export function prefixOffsets(heights: readonly number[]): number[] {
  const out = new Array<number>(heights.length + 1);
  out[0] = 0;
  for (let i = 0; i < heights.length; i++) out[i + 1] = out[i] + heights[i];
  return out;
}

/** y を含むカードの番号（二分探索）。y が先頭より上なら 0、末尾より下なら最後の番号。 */
export function indexAt(offsets: readonly number[], y: number): number {
  const n = offsets.length - 1;
  if (n <= 0) return 0;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (offsets[mid] <= y) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** [top, bottom) の縦の範囲に少しでもかかるカードの番号の範囲 [start, end)。
    範囲が一覧の外なら空（start === end）。 */
export function rangeFor(offsets: readonly number[], top: number, bottom: number): { start: number; end: number } {
  const n = offsets.length - 1;
  if (n <= 0 || bottom <= 0 || top >= offsets[n] || bottom <= top) return { start: 0, end: 0 };
  const start = indexAt(offsets, Math.max(top, 0));
  let end = indexAt(offsets, bottom) + 1;
  // bottom がちょうどカードの上端に当たったら、そのカードは範囲に入らない。
  if (end - 1 > start && offsets[end - 1] >= bottom) end--;
  return { start, end: Math.min(end, n) };
}

/** 縦の位置 y（画面の上端）が、どのカードのどこにあるか。 */
export function anchorAt(ids: readonly string[], offsets: readonly number[], y: number): ScrollAnchor | null {
  if (ids.length === 0) return null;
  const i = indexAt(offsets, y);
  return { id: ids[i], offset: y - offsets[i] };
}

/** anchorAt の逆。カードが一覧に無ければ null。 */
export function positionOf(index: ReadonlyMap<string, number>, offsets: readonly number[], anchor: ScrollAnchor): number | null {
  const i = index.get(anchor.id);
  if (i === undefined) return null;
  return offsets[i] + anchor.offset;
}
