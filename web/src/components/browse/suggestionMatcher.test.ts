import { describe, expect, it } from 'vitest';
import { specMatchesFilters, specSuggestionMatcher, tagMatchesFilters, tagSuggestionMatcher } from './filters';
import type { FilterCondition } from './filters';
import type { FacetTreeNode, Tag, TransitionDetail, VocabEntry } from '../../types';

// 絞り込み候補の判定を速い形に置き換えても、答えが「候補を1つ足した条件で
// tagMatchesFilters / specMatchesFilters に聞き直す」素朴な判定と同じであることを、
// 入力と出力の対で確かめる。違えば、残る結果が 0 件になる候補が出る／出るべき候補が消える。

const tag = (id: string, parentIds: string[] = []): Tag => ({ id, name: id, parentIds }) as Tag;
const node = (t: Tag, children: FacetTreeNode[] = []): FacetTreeNode => ({ tag: t, children });

// DAG：c は a と b の両方の子なので、木には2回現れる。z は木に現れない。
const a = tag('a');
const b = tag('b');
const c = tag('c', ['a', 'b']);
const d = tag('d', ['c']);
const e = tag('e', ['b']);
const z = tag('z');
const tags = [a, b, c, d, e, z];
const roots = [node(a, [node(c, [node(d)])]), node(b, [node(c, [node(d)]), node(e)])];

const vocab = new Map<string, VocabEntry>([
  ['v.act', { id: 'v.act', owner: 'o1' } as VocabEntry],
  ['v.g', { id: 'v.g', owner: 'o2' } as VocabEntry],
  ['v.t', { id: 'v.t' } as VocabEntry],
  // ownerKind を宣言したプロジェクトでは owner の値がタグの id になる
  ['v.x', { id: 'v.x', owner: 'e' } as VocabEntry],
]);
const detail = (id: string, action: string, given: string[], then: string[], eff: string[]): TransitionDetail =>
  ({ id, action, given, then, effectiveTags: eff.map((x) => ({ id: x, sources: ['own'] })) }) as unknown as TransitionDetail;
const details = [detail('t1', 'v.act', ['v.g'], [], ['a', 'c']), detail('t2', 'v.act', [], ['v.t'], ['b', 'e']), detail('t3', 'v.x', [], [], [])];

const candidates: FilterCondition[] = [
  ...tags.map((t) => ({ type: 'tag', id: t.id }) as FilterCondition),
  { type: 'tag', id: 'missing' },
  ...['v.act', 'v.g', 'v.t', 'v.x', 'v.none'].map((id) => ({ type: 'vocab', id }) as FilterCondition),
  ...['o1', 'o2', 'o3', ...tags.map((t) => t.id)].map((id) => ({ type: 'owner', id }) as FilterCondition),
];
const filterSets: FilterCondition[][] = [
  [],
  [{ type: 'tag', id: 'a' }],
  [{ type: 'tag', id: 'b' }],
  [{ type: 'tag', id: 'e' }],
  [{ type: 'tag', id: 'z' }],
  [{ type: 'tag', id: 'a' }, { type: 'tag', id: 'e' }],
  [{ type: 'vocab', id: 'v.g' }],
  [{ type: 'owner', id: 'o1' }],
  [{ type: 'owner', id: 'e' }],
  [{ type: 'vocab', id: 'v.none' }],
];

describe('tagSuggestionMatcher', () => {
  it.each(filterSets.map((f) => [JSON.stringify(f), f] as const))('素朴な判定と同じ答え（条件 %s）', (_, filters) => {
    const matcher = tagSuggestionMatcher(tags, filters, roots);
    for (const cand of candidates) {
      const naive = tags.some((t) => tagMatchesFilters(t, [...filters, cand], roots));
      expect(matcher(cand), JSON.stringify(cand)).toBe(naive);
    }
  });
});

describe('specSuggestionMatcher', () => {
  it.each(filterSets.map((f) => [JSON.stringify(f), f] as const))('素朴な判定と同じ答え（条件 %s）', (_, filters) => {
    const matcher = specSuggestionMatcher(details, filters, vocab);
    for (const cand of candidates) {
      const naive = details.some((d) => specMatchesFilters(d, [...filters, cand], vocab));
      expect(matcher(cand), JSON.stringify(cand)).toBe(naive);
    }
  });
});
