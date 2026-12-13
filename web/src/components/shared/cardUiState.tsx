import { createContext } from 'preact';
import type { ComponentChildren } from 'preact';
import { useContext, useState } from 'preact/hooks';

// カードの中の欄の開閉を、カードが描画から外れても保つための対応表
// （decision 01M9PKN9S7JQPNHHHNG76VGME2 条項2）。
//
// 見えている範囲だけを描く一覧では、画面の外へ出たカードはマウントが外れ、部品の
// 中の useState は消える。そこで値の持ち主を「一覧の画面」に移す。画面がこの表を
// 1つ持って Provider で配り、カードの中の部品は useCardUiState で読み書きする。
// 画面を離れると表ごと消える（今までの局所状態と同じ寿命）。アプリ全体には置かない。
//
// Provider の外（一覧以外の面）で使われたときは、ふつうの useState と同じに振る舞う。

export type CardUiStore = Map<string, unknown>;

const CardUiStateContext = createContext<CardUiStore | null>(null);

export function CardUiStateProvider({ store, children }: { store: CardUiStore; children: ComponentChildren }) {
  return <CardUiStateContext.Provider value={store}>{children}</CardUiStateContext.Provider>;
}

/** key はその画面の中で一意にする（レコードの id と欄の名前を含める）。 */
export function useCardUiState<T>(key: string, initial: T): [T, (next: T) => void] {
  const store = useContext(CardUiStateContext);
  const [value, setValue] = useState<T>(() => (store && store.has(key) ? (store.get(key) as T) : initial));
  const set = (next: T) => {
    // 非同期の処理の後（カードが既に外れていても）表には残るので、戻ったときに反映される。
    store?.set(key, next);
    setValue(next);
  };
  return [value, set];
}
