import type { FacetTreeNode, Tag, Transition, TransitionDetail, VocabEntry } from '../../types';

// Pure, presentation-only helpers for BrowseView's AND-filter chips (design
// §A-2 "検索レール＋タグ/仕様カード"). Every membership test here runs
// against fields the Go backend already resolved (FacetTreeNode's nesting,
// TransitionDetail.effectiveTags/rules) — nothing here re-derives gap,
// satisfied-by, effective-tag, or ancestor/descendant relationships from
// scratch (DESIGN §7/§9 single source of truth). The one exception is
// walking the already-nested FacetTreeNode forest to answer "is B a
// descendant of A", which is a tree traversal over data Go already built,
// not a new derivation — the same pattern the pre-refactor
// TagsView.tsx/TagHierarchyTree.tsx already used.
//
// `roots` is the single kind-agnostic forest from GET /api/facets
// (FacetsResponse.roots, §3.8 unified tree) — one tree covering every tag by
// parentIds, so "descendant/parent/child" is answered over the whole
// hierarchy (including cross-kind nesting) rather than per-kind subtrees.

// 'owner' (vocab-owner-tag): VocabEntry.owner is a plain string field, not a
// tag record, so it carries its own condition shape rather than being
// shoehorned into 'tag'/'vocab' — `id` holds the raw owner string itself.
export type FilterCondition = { type: 'tag' | 'vocab'; id: string } | { type: 'owner'; id: string };

/** {each startId} ∪ its transitive parentIds ancestors, cycle-safe
    (viewer-search-consistency). Works off a flat id→parentIds map (built from
    the tags list) rather than the facet forest — used by the #/decisions and
    #/flow tag filters to expand a record's own tags to the effective set
    (ancestor rollup), matching the 'ancestor' source in the backend's
    EffectiveTag model. */
export function ancestorClosure(startIds: string[], parents: Map<string, string[]>): Set<string> {
  const seen = new Set<string>();
  const stack = [...startIds];
  while (stack.length) {
    const cur = stack.pop()!;
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const p of parents.get(cur) || []) if (!seen.has(p)) stack.push(p);
  }
  return seen;
}

/** A transition's own tags plus the tags of every vocab entry it references
    (action/given/then) — the pre-ancestor-rollup seed for DESIGN §3.7's
    "effective tag" formula (own ∪ vocab tags). Feed the result through
    ancestorClosure() to get the full effective set. Needs only the already
    bulk-loaded vocab list (no per-transition detail fetch) — req.comfortable-
    viewer.decision-browse/.flow-browse amend (vocab-derived tags brought back
    into the #/decisions and #/flow tag-filter comboboxes). */
export function transitionVocabTagIds(tx: Transition, vocabById: Map<string, VocabEntry>): string[] {
  const ids = tx.tags ? [...tx.tags] : [];
  for (const vid of [tx.action, ...tx.given, ...tx.then]) {
    const v = vocabById.get(vid);
    if (v?.tags) ids.push(...v.tags);
  }
  return ids;
}

// Unified free-text search relevance (req.comfortable-viewer.faceted-nav
// amend): every faceted-nav screen (タグ/語彙/仕様/フロー/意思決定) ranks a
// query match by how directly it hit the row, lower tier = more relevant.
// 1=own identity (id/name/label/description — the row's own content), 2=the
// row's own tag classification (name/description only — never id, since a
// tag's id is an internal identifier like req.x.1-1, not something a human
// types when searching by topic — plus ancestor tags), 3=one hop further via
// a referenced record's tag classification (only transitions/decisions-on-
// transitions have this hop — what a transition references, and what THAT
// references, is tagged). Each screen composes these primitives into its own
// tier function since what "own identity" and "referenced record" mean
// differs per row type (Tag/VocabEntry/Transition/Decision).
export const MATCH_TIER_OWN = 1;
export const MATCH_TIER_TAGS = 2;
export const MATCH_TIER_REF_TAGS = 3;

/** Case-insensitive substring test against `q` (already lowercased by the
    caller) — true if any given part contains it. */
export function textMatches(q: string, ...parts: Array<string | undefined>): boolean {
  return parts.some((p) => !!p && p.toLowerCase().includes(q));
}

/** True if `q` matches the name/description of any tag in `tagIds` or their
    ancestors (id is deliberately excluded — see MATCH_TIER_* doc above). */
export function tagTextMatches(tagIds: Iterable<string>, tagById: Map<string, Tag>, parents: Map<string, string[]>, q: string): boolean {
  for (const id of ancestorClosure(Array.from(tagIds), parents)) {
    const tg = tagById.get(id);
    if (tg && textMatches(q, tg.name, tg.description)) return true;
  }
  return false;
}

/** Own-identity match text for a vocab entry (id/label/description/altLabels
    — the fields a referenced vocab entry contributes at MATCH_TIER_OWN). */
export function vocabOwnMatches(v: VocabEntry | undefined, q: string): boolean {
  return !!v && textMatches(q, v.id, v.label, v.description, ...(v.altLabels || []));
}

/** All tag ids in the subtree rooted at `rootId` (inclusive of rootId itself). */
export function descendantIds(roots: FacetTreeNode[], rootId: string): Set<string> {
  const out = new Set<string>();
  const collect = (nodes: FacetTreeNode[]) => {
    for (const n of nodes) {
      out.add(n.tag.id);
      if (n.children) collect(n.children);
    }
  };
  const findAndCollect = (nodes: FacetTreeNode[]): boolean => {
    for (const n of nodes) {
      if (n.tag.id === rootId) {
        out.add(n.tag.id);
        if (n.children) collect(n.children);
        return true;
      }
      if (n.children && findAndCollect(n.children)) return true;
    }
    return false;
  };
  if (findAndCollect(roots)) return out;
  // rootId isn't in the forest at all (shouldn't happen — the unified tree
  // nests every tag) — it has no visible descendants, so it's just itself.
  out.add(rootId);
  return out;
}

/** A tag's parent tags, read directly off the unified facet forest (all
    parents across the DAG, including cross-kind parents). */
export function parentsOf(roots: FacetTreeNode[], tagId: string, tagById: Map<string, Tag>): Tag[] {
  const parents: Tag[] = [];
  const seen = new Set<string>();
  const walk = (nodes: FacetTreeNode[], parent: Tag | null) => {
    for (const n of nodes) {
      if (n.tag.id === tagId && parent && !seen.has(parent.id)) {
        seen.add(parent.id);
        parents.push(parent);
      }
      if (n.children) walk(n.children, n.tag);
    }
  };
  walk(roots, null);
  if (parents.length === 0) {
    // Fallback for a tag not reached in the forest: parentIds is already on
    // the flat Tag record itself (no relationship computed here, just read
    // straight off the record).
    const self = tagById.get(tagId);
    for (const pid of self?.parentIds || []) {
      const p = tagById.get(pid);
      if (p) parents.push(p);
    }
  }
  return parents;
}

/** 祖先の連なり（遠い祖先 → 直接の親 の順・自分自身は含まない）。
 *
 * 01KYHW4NBNVN9BFXYZMBX8MPF8 条項4「直接の親だけでなく、祖先の連なり全体が
 * 辿れること」。`parentsOf` は直接の親1階層しか返さないため、祖父に書かれた
 * 規則へはカードから辿れなかった——実測で継承した効いている規則 82件のうち
 * 4件が祖父由来（`req.design-principles` → `req.atoms-derive.no-spec-file` /
 * `req.git-native.one-record-one-file`）で、カードのどこにもリンクが無かった。
 *
 * タグ id のドットは階層ではない（`req.no-partition-burden` の親が
 * `req.design-principles`）ので、必ず parentIds を辿る。DAG なので同じ祖先に
 * 複数経路で着くことがあり、**深いほうの深さが後から見つかることもある**——
 * その場合は先へも伝播させないと並び順が狂うので、深さが増えたときだけ再訪する
 * （単純な訪問済み枝刈りだと、複数経路で着く祖先が期待より手前に並ぶ）。
 * 循環は「深さが増えたときだけ再訪」が単調増加の上限（タグ数）で止まることで
 * 終わる。 */
export function ancestorsOf(tagId: string, tagById: Map<string, Tag>): Tag[] {
  const depth = new Map<string, number>();
  const walk = (id: string, d: number) => {
    for (const pid of tagById.get(id)?.parentIds || []) {
      if (!tagById.has(pid) || pid === tagId) continue; // 自分自身は祖先に含めない
      const prev = depth.get(pid);
      if (prev !== undefined && prev >= d) continue; // より深い経路を既に知っている
      depth.set(pid, d);
      walk(pid, d + 1);
    }
  };
  walk(tagId, 1);
  return [...depth.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([id]) => tagById.get(id)!)
    .filter(Boolean);
}

/** A tag's direct children, read directly off the unified facet forest. */
export function childrenOf(roots: FacetTreeNode[], tagId: string, tagById: Map<string, Tag>): Tag[] {
  const findNode = (nodes: FacetTreeNode[]): FacetTreeNode | null => {
    for (const n of nodes) {
      if (n.tag.id === tagId) return n;
      const found = n.children ? findNode(n.children) : null;
      if (found) return found;
    }
    return null;
  };
  const node = findNode(roots);
  if (node) return (node.children || []).map((c) => c.tag);
  // Fallback: same as parentsOf, read straight off the flat records.
  return Array.from(tagById.values()).filter((t) => (t.parentIds || []).includes(tagId));
}

// Wire format for BrowseView's URL sync (router.ts's Route.searchFilters):
// "<type>:<encodeURIComponent(id)>" joined by ",". Only the id is percent-
// encoded — `type` is always one of the three literals below, so it can
// never itself contain the ':'/',' delimiters; encoding the id is what
// keeps a raw ':' or ',' inside an id (e.g. a vocab id with a colon) from
// being mistaken for a delimiter when decoding. The outer hash query string
// (router.ts's URLSearchParams) percent-encodes this whole value again for
// the wire, transparently — this codec only has to defend its own
// delimiters, not URL-safety in general.
export function encodeFilters(filters: FilterCondition[]): string {
  return filters.map((f) => `${f.type}:${encodeURIComponent(f.id)}`).join(',');
}

export function decodeFilters(encoded: string): FilterCondition[] {
  if (!encoded) return [];
  const out: FilterCondition[] = [];
  for (const part of encoded.split(',')) {
    const i = part.indexOf(':');
    if (i < 0) continue;
    const type = part.slice(0, i);
    const id = decodeURIComponent(part.slice(i + 1));
    if (type === 'tag' || type === 'vocab' || type === 'owner') out.push({ type, id } as FilterCondition);
  }
  return out;
}

/** descendantIds を rootId ごとに1回だけ求めて使い回す。多数のタグ・候補を
    一度に判定するとき、1件ごとに木全体をたどり直すと件数の2乗で遅くなるため。
    木（roots）が変わったら作り直すこと。 */
export function descendantLookup(roots: FacetTreeNode[]): (rootId: string) => Set<string> {
  const cache = new Map<string, Set<string>>();
  return (rootId) => {
    let ids = cache.get(rootId);
    if (!ids) {
      ids = descendantIds(roots, rootId);
      cache.set(rootId, ids);
    }
    return ids;
  };
}

export function tagMatchesFilters(
  tag: Tag,
  filters: FilterCondition[],
  roots: FacetTreeNode[],
  descendants: (rootId: string) => Set<string> = (rootId) => descendantIds(roots, rootId),
): boolean {
  return filters.every((f) => {
    if (f.type !== 'tag') return true;
    return descendants(f.id).has(tag.id);
  });
}

/** 絞り込み候補の判定：「いまの条件に candidate を1つ足しても、タグが1件でも残るか」。
    `tags.some((t) => tagMatchesFilters(t, [...filters, candidate], roots))` と同じ値を返す。
    いまの条件で残るタグを1回だけ求め、候補ごとにはその集合と比べる（候補ごとに
    全タグ × 木全体をたどると、候補数 × タグ数 × 木の大きさで遅くなるため）。 */
export function tagSuggestionMatcher(tags: Tag[], filters: FilterCondition[], roots: FacetTreeNode[]): (candidate: FilterCondition) => boolean {
  const descendants = descendantLookup(roots);
  const matched = new Set(tags.filter((t) => tagMatchesFilters(t, filters, roots, descendants)).map((t) => t.id));
  return (candidate) => {
    // tag 以外の条件はタグを絞らない（tagMatchesFilters と同じ）。
    if (candidate.type !== 'tag') return matched.size > 0;
    for (const id of descendants(candidate.id)) if (matched.has(id)) return true;
    return false;
  };
}

/** 絞り込み候補の判定（仕様 facet）。
    `details.some((d) => specMatchesFilters(d, [...filters, candidate], vocabById))` と同じ値を返す。
    いまの条件で残る仕様が持つタグ・語彙・owner を1回だけ集め、候補ごとにはその集合と比べる。
    ⚠️ specMatchesFilters が見る欄（effectiveTags の id・action/given/then・その語彙の owner）と
    同じ欄だけを集めている。specMatchesFilters が別の欄を見るようにしたら、ここも合わせること
    （suggestionMatcher.test.ts が素朴な判定と突き合わせる）。 */
export function specSuggestionMatcher(
  details: TransitionDetail[],
  filters: FilterCondition[],
  vocabById: Map<string, VocabEntry>,
): (candidate: FilterCondition) => boolean {
  const tagIds = new Set<string>();
  const vocabIds = new Set<string>();
  const owners = new Set<string>();
  for (const d of details) {
    if (!specMatchesFilters(d, filters, vocabById)) continue;
    for (const et of d.effectiveTags || []) tagIds.add(et.id);
    for (const vid of [d.action, ...(d.given || []), ...(d.then || [])]) {
      vocabIds.add(vid);
      const owner = vocabById.get(vid)?.owner;
      if (owner) owners.add(owner);
    }
  }
  return (candidate) => {
    if (candidate.type === 'tag') return tagIds.has(candidate.id);
    if (candidate.type === 'vocab') return vocabIds.has(candidate.id);
    return owners.has(candidate.id);
  };
}

export function specMatchesFilters(
  detail: TransitionDetail,
  filters: FilterCondition[],
  vocabById: Map<string, VocabEntry>,
): boolean {
  const vocabIds = [detail.action, ...(detail.given || []), ...(detail.then || [])];
  return filters.every((f) => {
    if (f.type === 'tag') return (detail.effectiveTags || []).some((et) => et.id === f.id);
    if (f.type === 'vocab') return vocabIds.includes(f.id);
    return vocabIds.some((vid) => vocabById.get(vid)?.owner === f.id);
  });
}
