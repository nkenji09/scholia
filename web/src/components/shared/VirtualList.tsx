import { useEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { anchorAt, itemHeights, positionOf, prefixOffsets, rangeFor } from './virtualRange';
import type { ScrollAnchor } from './virtualRange';

// タグ・仕様・語彙の一覧で共有する、見えている範囲だけを描く一覧
// （decision 01M9PKN9S7JQPNHHHNG76VGME2）。面ごとに作らず、3つの一覧はこれを配線する
// （01KYH2533234PGSN4MDQ6ZXJHA）。
//
// - スクロールの根は window（scrollRestore.ts と同じ）。見えている範囲の前後1画面ずつを
//   描き、上下は空の要素で高さを保つ。
// - カードの高さは描いた後に ResizeObserver で測って覚える。測れていないカードは
//   測れたカードの平均で仮に置く（virtualRange.itemHeights）。
// - 画面より上のカードの高さが変わったら、画面の上端にかかっているカードが動かない
//   ようにスクロール量を補正する。
// - 外への口は handleRef：描かれていないカードへも移れる scrollToId、一覧のデータで
//   答える has、位置の保存に使う anchor。DOM に描かれているかで判定する口は出さない
//   （画面外のカードで誤るため）。
//
// 自作する理由: 外部の UI 依存を増やさず、preact/compat の上で動く部品の不具合を
// 2層にまたがって追う事態を避けるため。

export interface VirtualListHandle {
  /** そのカードの上端から offset px 下を画面の上端に合わせる。一覧に無ければ false。 */
  scrollToId(id: string, offset?: number): boolean;
  /** そのカードが（絞り込み後の）一覧に入っているか。描かれているかは問わない。 */
  has(id: string): boolean;
  /** 画面の上端にかかっているカードとずれ。一覧が空なら null。 */
  anchor(): ScrollAnchor | null;
}

interface Props {
  ids: readonly string[];
  renderItem: (id: string) => ComponentChildren;
  handleRef: { current: VirtualListHandle | null };
  /** 1枚も測れていないときのカードの仮の高さ（px）。 */
  estimate?: number;
}

/** カードの上端の上に空ける余白（旧 `.card { scroll-margin-top }` と同じ見た目）。 */
export const FOCUS_MARGIN = 16;

const DEFAULT_ESTIMATE = 480;
/** 見えている範囲の上下に、画面の高さの何倍ぶんを余分に描くか。 */
const OVERSCAN_SCREENS = 1;
/** 移動先へ合わせ直す回数の上限（測るたびに位置がずれるので数回かかる）。 */
const MAX_ALIGN_TRIES = 30;

interface View {
  /** 画面の上端の位置（一覧の上端が 0）。 */
  top: number;
  height: number;
}

interface Pending {
  id: string;
  offset: number;
  tries: number;
}

function viewportHeight(): number {
  return typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 800;
}

export function VirtualList({ ids, renderItem, handleRef, estimate = DEFAULT_ESTIMATE }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const measured = useRef(new Map<string, number>());
  const observer = useRef<ResizeObserver | null>(null);
  const view = useRef<View>({ top: 0, height: viewportHeight() });
  const pending = useRef<Pending | null>(null);
  const rendered = useRef({ start: 0, end: 0 });
  const [, setTick] = useState(0);
  const rerender = () => setTick((n) => n + 1);

  const heights = itemHeights(ids, measured.current, estimate);
  const offsets = prefixOffsets(heights);
  const index = new Map<string, number>();
  ids.forEach((id, i) => index.set(id, i));
  const total = offsets[ids.length];

  // 描画中に読む最新の値（イベントの中から使う）。
  const live = useRef({ ids, offsets, index });
  live.current = { ids, offsets, index };

  const rangeOf = (v: View) => {
    const extra = v.height * OVERSCAN_SCREENS;
    return rangeFor(live.current.offsets, v.top - extra, v.top + v.height + extra);
  };

  /** 画面と一覧の位置関係を DOM から読み直す。 */
  const readView = (): View => {
    const el = containerRef.current;
    if (!el) return view.current;
    return { top: -el.getBoundingClientRect().top, height: viewportHeight() };
  };
  /** 一覧の上端の文書内での位置。 */
  const listTop = (): number => {
    const el = containerRef.current;
    return el ? el.getBoundingClientRect().top + window.scrollY : 0;
  };

  const setView = (v: View) => {
    view.current = v;
    const r = rangeOf(v);
    if (r.start !== rendered.current.start || r.end !== rendered.current.end) rerender();
  };

  /** 移動の途中なら、測り直した高さで移動先へ合わせ直す。合っていれば移動を終える。 */
  const align = () => {
    const p = pending.current;
    if (!p) return;
    const { index: idx, offsets: offs } = live.current;
    const pos = positionOf(idx, offs, p);
    if (pos === null || p.tries >= MAX_ALIGN_TRIES) {
      pending.current = null;
      return;
    }
    const target = listTop() + pos;
    if (Math.abs(window.scrollY - target) <= 1 && Math.abs(view.current.top - pos) <= 1) {
      pending.current = null;
      return;
    }
    p.tries++;
    window.scrollTo(0, target);
    setView({ top: pos, height: viewportHeight() });
  };

  const onMeasure = (entries: ResizeObserverEntry[]) => {
    const before = readView();
    const { ids: curIds, offsets: oldOffsets } = live.current;
    const anchor = anchorAt(curIds, oldOffsets, before.top);
    let changed = false;
    for (const e of entries) {
      const id = (e.target as HTMLElement).dataset.vkey;
      if (!id) continue;
      const h = e.borderBoxSize?.[0]?.blockSize ?? (e.target as HTMLElement).getBoundingClientRect().height;
      if (h > 0 && measured.current.get(id) !== h) {
        measured.current.set(id, h);
        changed = true;
      }
    }
    if (!changed) return;
    const newOffsets = prefixOffsets(itemHeights(curIds, measured.current, estimate));
    live.current = { ...live.current, offsets: newOffsets };
    if (pending.current) {
      align();
    } else if (anchor) {
      // 画面の上端にかかっているカードを動かさない（上のカードが伸び縮みしても読んでいる所を保つ）。
      const pos = positionOf(live.current.index, newOffsets, anchor);
      if (pos !== null && Math.abs(pos - before.top) > 0.5) {
        window.scrollBy(0, pos - before.top);
        view.current = { top: pos, height: before.height };
      }
    }
    rerender();
  };

  // カードごとの ref は id ごとに1つに固定する（描画のたびに作り直すと、毎回
  // 観測を外して付け直すことになる）。描画から外れたカードは観測をやめる。
  const els = useRef(new Map<string, HTMLElement>());
  const refCallbacks = useRef(new Map<string, (el: HTMLElement | null) => void>());
  const refFor = (id: string) => {
    let cb = refCallbacks.current.get(id);
    if (!cb) {
      cb = (el: HTMLElement | null) => {
        const prev = els.current.get(id);
        if (prev && prev !== el) observer.current?.unobserve(prev);
        if (!el) {
          els.current.delete(id);
          return;
        }
        els.current.set(id, el);
        if (typeof ResizeObserver === 'undefined') return;
        if (!observer.current) observer.current = new ResizeObserver((entries) => onMeasureRef.current(entries));
        el.dataset.vkey = id;
        observer.current.observe(el);
      };
      refCallbacks.current.set(id, cb);
    }
    return cb;
  };
  // ResizeObserver は最初に作った関数を持ち続けるので、最新の onMeasure へ橋渡しする。
  const onMeasureRef = useRef<(entries: ResizeObserverEntry[]) => void>(() => {});
  onMeasureRef.current = onMeasure;

  useEffect(() => {
    const onScroll = () => setView(readView());
    // 利用者が自分でスクロールしたら、移動先への合わせ直しをやめる。
    const cancel = () => {
      pending.current = null;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    window.addEventListener('wheel', cancel, { passive: true });
    window.addEventListener('touchstart', cancel, { passive: true });
    window.addEventListener('keydown', cancel);
    setView(readView());
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      window.removeEventListener('wheel', cancel);
      window.removeEventListener('touchstart', cancel);
      window.removeEventListener('keydown', cancel);
      observer.current?.disconnect();
      observer.current = null;
      handleRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 描画のたびに、移動の途中なら合わせ直す（描いた直後に初めて測れるカードがあるため）。
  // 移動中でなければ、一覧より上の要素（新規作成のフォーム等）の伸縮で一覧の位置が
  // ずれていないかを読み直す（スクロールが起きなくても描く範囲を追いつかせる）。
  useEffect(() => {
    if (pending.current) align();
    else setView(readView());
  });

  handleRef.current = {
    scrollToId(id, offset = 0) {
      const { index: idx, offsets: offs } = live.current;
      const pos = positionOf(idx, offs, { id, offset });
      if (pos === null) return false;
      pending.current = { id, offset, tries: 0 };
      window.scrollTo(0, listTop() + pos);
      setView({ top: pos, height: viewportHeight() });
      return true;
    },
    has(id) {
      return live.current.index.has(id);
    },
    anchor() {
      const { ids: curIds, offsets: offs } = live.current;
      return anchorAt(curIds, offs, readView().top);
    },
  };

  const { start, end } = rangeOf(view.current);
  rendered.current = { start, end };

  return (
    <div ref={containerRef} class="virtual-list">
      <div class="virtual-list-spacer" style={{ height: `${offsets[start]}px` }} aria-hidden="true" />
      {ids.slice(start, end).map((id) => (
        <div key={id} class="virtual-list-item" ref={refFor(id)}>
          {renderItem(id)}
        </div>
      ))}
      <div class="virtual-list-spacer" style={{ height: `${total - offsets[end]}px` }} aria-hidden="true" />
    </div>
  );
}
