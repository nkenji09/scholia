// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { render } from 'preact';
import { mountApp, resetBrowserState, waitFor } from './testing/renderHarness';
import type { Mounted } from './testing/renderHarness';
import { installScaleServer, makeCorpus } from './testing/scaleHarness';
import type { Corpus } from './testing/scaleHarness';
import { anchorAt, indexAt, itemHeights, positionOf, prefixOffsets, rangeFor } from './components/shared/virtualRange';
import { decodeSaved, encodeSaved, useScrollRestore } from './scrollRestore';
import type { ScrollAnchors } from './scrollRestore';
import { CardUiStateProvider, useCardUiState } from './components/shared/cardUiState';
import type { CardUiStore } from './components/shared/cardUiState';

// ===========================================================================
// 見えている範囲だけを描く一覧の歯止め
// 正本: decision 01M9PKN9S7JQPNHHHNG76VGME2（描く要素の数を件数に比例させない・
// 開閉を保つ・描かれていないカードへも移れる）と 01M9PKN9ZZRR2QP7X79E0KMP7B（位置は
// 画面の上端にかかるカードとずれで覚える）。
// ===========================================================================
//
// ## 何に対して落ちるか
//
//  1. 範囲・位置の計算（virtualRange.ts）と、保存の文字列（scrollRestore.ts）を、
//     入力と出力の対で検査する。
//  2. 3つの一覧（#/spec・#/browse・#/vocab）を製品の合成ルートで起こし、レコードを
//     12 倍にしても DOM のカードの枚数が変わらないことを**数えて**確かめる。
//     一覧が全件を描く形に戻れば落ちる。
//  3. 画面の外のカードへの移動（焦点のルート・目次の行）で、そのカードが描かれること。
//     描かれているカードだけを相手にする移動に戻れば落ちる。
//  4. カードの中の欄の開閉が、カードが描画から外れて戻った後も保たれること
//     （語彙の一覧で実際に開き、遠くへ移って戻る）。
//
// ## 射程（落とさないもの）
//
//  - 実際のブラウザでの配置。happy-dom は配置を計算しない（要素の高さは 0、
//    スクロールしても要素の位置は動かない）。そのため「スクロールに範囲が追いつくか」
//    「高さが変わったときに読んでいる所が動かないか」はここでは見ていない。前者は
//    rangeFor の値の検査が、後者は実機での確認が受け持つ。
//  - 開閉を保つ検査は、語彙カードの意思決定の行（DecisionList）で行う。同じ表を使う
//    ほかの欄（置き換え済みの履歴・WholeRules・TombstoneCard）は、表の振る舞いを
//    直接検査する（下の useCardUiState の検査）ところまでで、各欄が表を使っていることは
//    画面からは確かめていない。

describe('virtualRange（範囲と位置の計算）', () => {
  const offsets = prefixOffsets([100, 200, 50, 150]); // 0,100,300,350,500

  it('累積の位置', () => {
    expect(offsets).toEqual([0, 100, 300, 350, 500]);
  });

  it('測れていないカードは、測れたカードの平均で仮に置く', () => {
    const measured = new Map([
      ['a', 100],
      ['b', 300],
      ['c', 0], // 0 は測れていない扱い
    ]);
    expect(itemHeights(['a', 'b', 'c', 'd'], measured, 999)).toEqual([100, 300, 200, 200]);
    expect(itemHeights(['x'], new Map(), 480)).toEqual([480]);
  });

  it('y を含むカードの番号', () => {
    expect(indexAt(offsets, -50)).toBe(0);
    expect(indexAt(offsets, 0)).toBe(0);
    expect(indexAt(offsets, 99)).toBe(0);
    expect(indexAt(offsets, 100)).toBe(1);
    expect(indexAt(offsets, 349)).toBe(2);
    expect(indexAt(offsets, 9999)).toBe(3);
  });

  it('縦の範囲にかかるカードだけを返す', () => {
    expect(rangeFor(offsets, 0, 100)).toEqual({ start: 0, end: 1 });
    expect(rangeFor(offsets, 150, 320)).toEqual({ start: 1, end: 3 });
    expect(rangeFor(offsets, -500, 50)).toEqual({ start: 0, end: 1 });
    expect(rangeFor(offsets, 400, 2000)).toEqual({ start: 3, end: 4 });
    expect(rangeFor(offsets, 600, 900)).toEqual({ start: 0, end: 0 });
    expect(rangeFor(offsets, -300, -10)).toEqual({ start: 0, end: 0 });
    expect(rangeFor(prefixOffsets([]), 0, 100)).toEqual({ start: 0, end: 0 });
  });

  it('描く枚数は件数ではなく範囲の高さで決まる', () => {
    const many = prefixOffsets(new Array(100000).fill(300));
    const r = rangeFor(many, 3_000_000, 3_000_000 + 3 * 768);
    expect(r.end - r.start).toBeLessThanOrEqual(9);
  });

  it('位置 ⇔ カードとずれ（往復で同じ位置に戻る）', () => {
    const ids = ['a', 'b', 'c', 'd'];
    const index = new Map(ids.map((id, i) => [id, i]));
    expect(anchorAt(ids, offsets, 120)).toEqual({ id: 'b', offset: 20 });
    expect(anchorAt(ids, offsets, -40)).toEqual({ id: 'a', offset: -40 });
    expect(anchorAt([], prefixOffsets([]), 10)).toBeNull();
    expect(positionOf(index, offsets, { id: 'c', offset: 10 })).toBe(310);
    expect(positionOf(index, offsets, { id: 'zz', offset: 0 })).toBeNull();
    for (const y of [0, 37, 100, 333, 499]) {
      expect(positionOf(index, offsets, anchorAt(ids, offsets, y)!)).toBe(y);
    }
  });

  it('上のカードの高さが変わっても、カードで覚えた位置は同じカードを指す', () => {
    const ids = ['a', 'b', 'c', 'd'];
    const index = new Map(ids.map((id, i) => [id, i]));
    const a = anchorAt(ids, offsets, 320)!; // c の中
    const grown = prefixOffsets([400, 200, 50, 150]);
    expect(anchorAt(ids, grown, positionOf(index, grown, a)!)).toEqual(a);
  });
});

describe('スクロール位置の保存の文字列', () => {
  it('ピクセルは従来どおり数字だけ（既存の保存値を読める）', () => {
    expect(encodeSaved({ kind: 'px', y: 120.4 })).toBe('120');
    expect(decodeSaved('120')).toEqual({ kind: 'px', y: 120 });
  });
  it('カードとずれ', () => {
    const raw = encodeSaved({ kind: 'anchor', id: 'req.a:b', offset: -16.2 });
    expect(decodeSaved(raw)).toEqual({ kind: 'anchor', id: 'req.a:b', offset: -16 });
  });
  it('読めない値は保存が無いのと同じ', () => {
    expect(decodeSaved(null)).toBeNull();
    expect(decodeSaved('abc')).toBeNull();
    expect(decodeSaved('{"id":3}')).toBeNull();
    expect(decodeSaved('{broken')).toBeNull();
  });
});

describe('useScrollRestore: カードで覚える道筋（01M9PKN9ZZRR2QP7X79E0KMP7B・保存の規律 01KXFEJ8HZWGTE6D7FHA5W9PS0）', () => {
  const KEY = 'scholia-scroll-vtest';
  function Probe({ ready, skip, anchors }: { ready: boolean; skip: boolean; anchors: ScrollAnchors }) {
    useScrollRestore('vtest', ready, skip, anchors);
    return null;
  }
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  function setup(restoreResult: boolean, captured = { id: 'now', offset: 7 }) {
    const calls: Array<{ id: string; offset: number }> = [];
    const anchors: ScrollAnchors = {
      capture: () => captured,
      restore: (a) => {
        calls.push(a);
        return restoreResult;
      },
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const draw = (ready: boolean, skip = false) => render(<Probe ready={ready} skip={skip} anchors={anchors} />, host);
    return { calls, host, draw, done: () => { render(null, host); host.remove(); } };
  }

  it('復元が済むまで保存しない／済んだら覚えたカードへ戻し、以後はカードで保存する', async () => {
    sessionStorage.setItem(KEY, encodeSaved({ kind: 'anchor', id: 'saved', offset: 40 }));
    const t = setup(true);
    t.draw(false);
    await sleep(50); // 監視が付いてから scroll を起こす（付く前だと何も検査しない）
    window.dispatchEvent(new Event('scroll'));
    await sleep(150);
    expect(sessionStorage.getItem(KEY), '読み込み中の scroll は保存しない').toBe(encodeSaved({ kind: 'anchor', id: 'saved', offset: 40 }));
    t.draw(true);
    await sleep(50);
    expect(t.calls).toEqual([{ id: 'saved', offset: 40 }]);
    window.dispatchEvent(new Event('scroll'));
    await sleep(150);
    expect(decodeSaved(sessionStorage.getItem(KEY))).toEqual({ kind: 'anchor', id: 'now', offset: 7 });
    t.done();
  });

  it('焦点のルートがあるときは、覚えた位置へ戻さない', async () => {
    sessionStorage.setItem(KEY, encodeSaved({ kind: 'anchor', id: 'saved', offset: 40 }));
    const t = setup(true);
    t.draw(true, true);
    await sleep(50);
    expect(t.calls).toEqual([]);
    t.done();
  });

  it('覚えたカードが一覧から消えていたら先頭へ', async () => {
    sessionStorage.setItem(KEY, encodeSaved({ kind: 'anchor', id: 'gone', offset: 40 }));
    window.scrollTo(0, 500);
    const t = setup(false);
    t.draw(true);
    await sleep(50);
    expect(t.calls).toEqual([{ id: 'gone', offset: 40 }]);
    expect(window.scrollY).toBe(0);
    t.done();
  });
});

describe('useCardUiState（開閉の表）', () => {
  function Toggle({ k }: { k: string }) {
    const [open, setOpen] = useCardUiState(k, false);
    return (
      <button type="button" data-k={k} onClick={() => setOpen(!open)}>
        {open ? 'open' : 'closed'}
      </button>
    );
  }
  function Host({ store, show }: { store: CardUiStore | null; show: boolean }) {
    const inner = show ? <Toggle k="r1:sec" /> : null;
    return store ? <CardUiStateProvider store={store}>{inner}</CardUiStateProvider> : <>{inner}</>;
  }
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it('部品が外れて付き直しても、画面の表が値を保つ／表が無ければ消える', async () => {
    for (const withStore of [true, false]) {
      const host = document.createElement('div');
      document.body.appendChild(host);
      const store: CardUiStore | null = withStore ? new Map() : null;
      render(<Host store={store} show={true} />, host);
      (host.querySelector('button') as HTMLButtonElement).click();
      await flush();
      expect(host.textContent).toBe('open');
      render(<Host store={store} show={false} />, host);
      render(<Host store={store} show={true} />, host);
      await flush();
      expect(host.textContent, withStore ? '表があれば保つ' : '表が無ければ今までの局所状態と同じ').toBe(withStore ? 'open' : 'closed');
      render(null, host);
      host.remove();
    }
  });
});

// ---------------------------------------------------------------------------
// 3つの一覧を製品の合成ルートで起こす
// ---------------------------------------------------------------------------

const SMALL = 1;
const LARGE = 12;

/** 見えている範囲だけを描く3つの一覧。 */
const LISTS: Array<{ hash: string; label: string }> = [
  { hash: '#/spec', label: 'タグ' },
  { hash: '#/browse', label: '仕様' },
  { hash: '#/vocab', label: '語彙' },
];

async function open(hash: string, corpus: Corpus): Promise<{ mounted: Mounted; restore: () => void }> {
  const server = installScaleServer(corpus);
  const mounted = mountApp(hash);
  await waitFor(() => mounted.host.querySelectorAll('article.card').length > 0, `${hash} のカードが描かれる`, 60000);
  return {
    mounted,
    restore: () => {
      mounted.unmount();
      server.restore();
      resetBrowserState();
    },
  };
}

const cardIds = (host: HTMLElement) => Array.from(host.querySelectorAll('article.card')).map((el) => el.getAttribute('data-card-id'));
const flushRenders = () => new Promise((r) => setTimeout(r, 30));

afterEach(() => {
  resetBrowserState();
});

describe('3つの一覧は、見えている範囲だけを描く（01M9PKN9S7JQPNHHHNG76VGME2 条項1）', () => {
  for (const { hash, label } of LISTS) {
    it(
      `${label}（${hash}）: レコードを ${LARGE} 倍にしても、描くカードの枚数は変わらない`,
      async () => {
        const counts: number[] = [];
        for (const scale of [SMALL, LARGE]) {
          const corpus = makeCorpus(scale);
          const { mounted, restore } = await open(hash, corpus);
          try {
            await flushRenders();
            counts.push(mounted.host.querySelectorAll('article.card').length);
          } finally {
            restore();
          }
        }
        expect(counts[0], '小さい標本でもカードは描かれる').toBeGreaterThan(0);
        expect(counts[1], `${label}: ${SMALL}× で ${counts[0]} 枚、${LARGE}× で ${counts[1]} 枚（件数に比例して増えた）`).toBe(counts[0]);
        // 大きい標本の件数（タグ 1,008・遷移 864・語彙 2,016）より十分少ない。
        expect(counts[1]).toBeLessThan(50);
      },
      120000,
    );
  }
});

describe('描かれていないカードへも移れる（同 条項3）', () => {
  it(
    '焦点のルートで、一覧の末尾のカードが描かれる（仕様・語彙）',
    async () => {
      const corpus = makeCorpus(LARGE);
      const lastTx = corpus.transitions[corpus.transitions.length - 1].id;
      const lastVocab = [...corpus.vocab].sort((a, b) => a.id.localeCompare(b.id)).at(-1)!.id;
      for (const [hash, id] of [
        [`#/browse/tx/${encodeURIComponent(lastTx)}`, lastTx],
        [`#/vocab/${encodeURIComponent(lastVocab)}`, lastVocab],
      ] as const) {
        const { mounted, restore } = await open(hash, corpus);
        try {
          await waitFor(() => cardIds(mounted.host).includes(id), `${hash}: 焦点のカード ${id} が描かれる`, 10000);
          expect(mounted.host.querySelectorAll('article.card').length).toBeLessThan(50);
        } finally {
          restore();
        }
      }
    },
    120000,
  );

  it(
    '目次の行で、画面の外のタグのカードへ移る（タグ）',
    async () => {
      const corpus = makeCorpus(LARGE);
      const { mounted, restore } = await open('#/spec', corpus);
      try {
        const buttons = Array.from(mounted.host.querySelectorAll<HTMLButtonElement>('.browse-rail-index-item'));
        const last = buttons.at(-1)!;
        const name = last.querySelector('.browse-rail-index-label')!.textContent;
        const id = corpus.tags.find((t) => t.name === name)!.id;
        expect(cardIds(mounted.host), '前提: 押す前は描かれていない').not.toContain(id);
        last.click();
        await waitFor(() => cardIds(mounted.host).includes(id), `目次の行で ${id} のカードが描かれる`, 10000);
      } finally {
        restore();
      }
    },
    120000,
  );
});

describe('関連タグのリンク: 一覧に入っているかは、描かれているかではなくデータで決める（同 条項3・01KXG8QRCXMG70PBW32R9ETCA7）', () => {
  it(
    '画面の外にある子タグのカードへは、URL を変えずにその場で移る',
    async () => {
      const corpus = makeCorpus(LARGE);
      const { mounted, restore } = await open('#/spec', corpus);
      const host = mounted.host;
      try {
        // 描かれているカードの子チップのうち、いま描かれていない子を指すもの。
        const rendered = new Set(cardIds(host));
        const chip = Array.from(host.querySelectorAll<HTMLAnchorElement>('.tag-card-child-chip')).find((a) => {
          const id = decodeURIComponent((a.getAttribute('href') || '').replace(/^#\/spec\//, ''));
          return !rendered.has(id);
        });
        expect(chip, '前提: 画面の外の子を指すチップがある').toBeTruthy();
        const id = decodeURIComponent(chip!.getAttribute('href')!.replace(/^#\/spec\//, ''));
        chip!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
        await waitFor(() => cardIds(host).includes(id), `子タグ ${id} のカードが描かれる`, 10000);
        expect(window.location.hash, '一覧に入っているのでその場で移る（URL へ移ると絞り込みが変わる）').toBe('#/spec');
      } finally {
        restore();
      }
    },
    120000,
  );
});

describe('カードの中の欄の開閉は、描画から外れて戻っても保つ（同 条項2）', () => {
  it(
    '語彙の一覧: 先頭のカードの意思決定の全文を開き、遠くへ移って戻る',
    async () => {
      const corpus = makeCorpus(LARGE);
      const { mounted, restore } = await open('#/vocab', corpus);
      const host = mounted.host;
      try {
        const firstId = cardIds(host)[0]!;
        const firstCard = () => host.querySelector(`article.card[data-card-id="${CSS.escape(firstId)}"]`);
        const toggle = firstCard()?.querySelector<HTMLButtonElement>('.decision-row-toggle');
        expect(toggle, '前提: 先頭の語彙カードに意思決定の行がある').toBeTruthy();
        toggle!.click();
        await waitFor(() => !!firstCard()?.querySelector('.decision-row-full'), '全文が開く');

        const items = () => Array.from(host.querySelectorAll<HTMLButtonElement>('.browse-rail-index-item'));
        items().at(-1)!.click();
        await waitFor(() => !firstCard(), '遠くへ移ると先頭のカードは描画から外れる', 10000);

        const label = corpus.vocab.find((v) => v.id === firstId)!.label;
        // 同じ名前の行が見出し（フォルダ）にもあるので、カードへ移る行（葉）を選ぶ＝後ろのもの。
        const back = items().filter((b) => b.querySelector('.browse-rail-index-label')?.textContent === label).at(-1);
        expect(back, '前提: 目次に先頭のカードの行がある').toBeTruthy();
        back!.click();
        await waitFor(() => !!firstCard(), '戻ると先頭のカードが描かれる', 10000);
        expect(firstCard()!.querySelector('.decision-row-full'), '戻った後も全文が開いたまま').toBeTruthy();
      } finally {
        restore();
      }
    },
    120000,
  );
});
