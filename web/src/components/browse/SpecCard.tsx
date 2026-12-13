import { useLookups } from '../../lookups';
import { usePendingDiff } from '../../pendingDiff';
import { useT } from '../../i18n';
import type { EffectiveTag, TransitionDetail } from '../../types';
import { Chip, kindColor } from '../shared/Chip';
import { CommentButton } from '../comments/CommentButton';
import { useComments } from '../comments/useComments';
import { Icon } from '../shared/Icon';
import { KebabMenu, type KebabMenuItem } from '../shared/KebabMenu';
import { routeHash } from '../../router';
import { CollapsibleSection } from '../shared/CollapsibleSection';
import { DecisionList } from '../decisions/DecisionList';
import { InheritedRules } from './InheritedRules';

interface Props {
  detail: TransitionDetail;
  isOpen: boolean;
  cardRef?: (el: HTMLElement | null) => void;
  onToggleOpen: () => void;
  onFilterVocab: (id: string) => void;
  onFilterTag: (id: string) => void;
  // 結果(Then)スロットの owner チップ廃止に伴い未使用だが、呼び出し側
  // (BrowseView) は並行トラックの領域で今回触らないため prop は残す。
  onFilterOwner: (owner: string) => void;
  // card-affordance-menu で「リンク先を開く」の既定を別タブ（実 <a target=_blank>）
  // に変えたため、これらの SPA 内遷移コールバックはこのカードでは未使用になった。
  // BrowseView 側（並行トラック領域）は今回触らないため prop 定義は残す。
  onGoToVocab: (id: string) => void;
  onGoToTag: (id: string) => void;
}

// 各タグ/語彙の末尾に置く単一の ⋮ アフォーダンスメニュー（card-affordance-menu）。
// 直前の card-detail-link は要素の「外側」に ⊕（filter）と ↗（detail）の2アイコンを
// 併置したが、タグが多数／ラベルが長いと chip 行が破綻したため、アフォーダンスを
// 要素内の ⋮ トリガ1つに集約する。メニューには2項目:
//   - 「検索条件に追加」= 従来の filter（遷移ではない＝item3 除外を保つ）。
//   - 「リンク先を開く」= その tag/vocab の詳細。既定で別タブ（実 <a target=_blank
//     rel=noopener>）— レビュー中に現在の仕様ビューを保ったまま参照先を覗ける用途。
//     Cmd/中/右クリックも従来どおり機能し、別タブ側で deep-linking が復元する。
function SpecAffordanceMenu({ onFilter, detailHref, flowHref }: { onFilter: () => void; detailHref: string; flowHref?: string }) {
  const t = useT();
  const items: KebabMenuItem[] = [
    { key: 'filter', label: t.browse.menuAddFilter, icon: 'plus', onSelect: onFilter },
    { key: 'open', label: t.browse.menuOpenLink, icon: 'external-link', href: detailHref },
  ];
  // action-scoped only (tx.viewer.action-flow-link): a third item that opens
  // #/flow/<action> in a new tab. Present at the action call site alone.
  if (flowHref) items.push({ key: 'flow', label: t.flow.menuShowFlow, icon: 'git-fork', href: flowHref });
  return <KebabMenu triggerLabel={t.browse.menuTrigger} items={items} />;
}

export function SpecCard({ detail, isOpen, cardRef, onToggleOpen, onFilterVocab, onFilterTag }: Props) {
  const t = useT();
  const { tagById } = useLookups();
  const { changedTransitionIds, addedTransitionIds } = usePendingDiff();
  const { openComposer, comments } = useComments();
  // #27 P2′-rework (change-cockpit-design-v3.md §8.3): a pending change with
  // no comment yet isn't a "proposal" (that's derived from comment × change
  // in CommentPanel) — it's just a quiet pending-change flag here, and it
  // steps aside once someone comments on this record (the comment itself
  // then carries the inline diff card and counts toward the badge).
  const hasUncommentedChange = changedTransitionIds.has(detail.id) && !comments.some((c) => c.recordType === 'transition' && c.recordId === detail.id);
  // §8.8 P5・M-5「追加」（§3 の 3種別表）: this transition exists in the
  // working tree but not at base — always badged (not gated on comment
  // state like hasUncommentedChange above, since "this is new" is a
  // structural fact about the record, not an attention-needed nudge).
  const isAdded = addedTransitionIds.has(detail.id);

  // own/derived split reads straight off backend-computed provenance (gap
  // G11) — no re-derivation client-side (§9). "own" is any tag directly
  // assigned (detail.tags), even if it's *also* reachable via vocab/ancestor
  // (multi-path); the badge below surfaces that extra provenance.
  const effective = detail.effectiveTags || [];
  const own = effective.filter((et) => et.sources.includes('own'));
  const derived = effective.filter((et) => !et.sources.includes('own'));
  const provenanceBadge = (et: EffectiveTag) => {
    const extra = et.sources.filter((s) => s !== 'own');
    return extra.length > 0 ? t.browse.provenanceLabel(extra) : null;
  };
  const hasDetail = detail.rules && detail.rules.length > 0;

  return (
    <article ref={cardRef} data-card-id={detail.id} class={'card' + (isAdded ? ' card-added-proposal' : '')}>
      {isAdded && (
        <button
          type="button"
          class="spec-card-added-badge"
          onClick={() =>
            openComposer({
              recordType: 'transition',
              recordId: detail.id,
              recordTitle: detail.actionLabel || detail.action,
              anchor: 'action',
              anchorLabel: t.flow.trigger,
            })
          }
        >
          <Icon name="plus" size={12} /> {t.comments.proposalAddedBadge}
        </button>
      )}
      {hasUncommentedChange && (
        <button
          type="button"
          class="spec-card-clean-flag"
          onClick={() =>
            openComposer({
              recordType: 'transition',
              recordId: detail.id,
              recordTitle: detail.actionLabel || detail.action,
              anchor: 'action',
              anchorLabel: t.flow.trigger,
            })
          }
        >
          <Icon name="git-compare" size={12} /> {t.comments.proposalCleanFlag}
        </button>
      )}
      <div class="spec-card-slot">
        <div class="card-section-heading-row">
          <span class="spec-card-slot-label" style={{ color: 'var(--t-act)' }}>
            <Icon name="circle-play" size={13} /> {t.flow.trigger}
          </span>
          <CommentButton recordType="transition" recordId={detail.id} recordTitle={detail.actionLabel || detail.action} anchor="action" anchorLabel={t.flow.trigger} />
        </div>
        <div class="spec-card-action">
          <span class="spec-card-action-label">{detail.actionLabel || detail.action}</span>
          <SpecAffordanceMenu
            onFilter={() => onFilterVocab(detail.action)}
            detailHref={routeHash({ view: 'vocab', vocabId: detail.action })}
            flowHref={routeHash({ view: 'flow', actionId: detail.action })}
          />
        </div>
      </div>

      <div class="spec-card-slot">
        <div class="card-section-heading-row">
          <span class="spec-card-slot-label" style={{ color: 'var(--t-giv)' }}>
            <Icon name="funnel" size={12} /> {t.flow.given}
          </span>
          <CommentButton recordType="transition" recordId={detail.id} recordTitle={detail.actionLabel || detail.action} anchor="given" anchorLabel={t.flow.given} />
        </div>
        {(detail.given || []).length === 0 && <span class="dim spec-card-empty-given">{t.flow.noGiven}</span>}
        <div class="spec-card-given-list">
          {(detail.given || []).map((id, i) => (
            <div key={id} class="spec-card-cond-row">
              <span class="spec-card-cond-label">{(detail.givenLabels || [])[i] || id}</span>
              <SpecAffordanceMenu onFilter={() => onFilterVocab(id)} detailHref={routeHash({ view: 'vocab', vocabId: id })} />
            </div>
          ))}
        </div>
      </div>

      <div class="spec-card-slot">
        <div class="card-section-heading-row">
          <span class="spec-card-slot-label" style={{ color: 'var(--t-then)' }}>
            <Icon name="arrow-right-to-line" size={12} /> {t.flow.result}
          </span>
          <CommentButton recordType="transition" recordId={detail.id} recordTitle={detail.actionLabel || detail.action} anchor="then" anchorLabel={t.flow.result} />
        </div>
        <div class="spec-card-then-list">
          {(detail.then || []).map((id, i) => (
            <div key={id} class="spec-card-cond-row">
              <span class="spec-card-then-n dim">{i + 1}</span>
              <span class="spec-card-cond-label">{(detail.thenLabels || [])[i] || id}</span>
              <SpecAffordanceMenu onFilter={() => onFilterVocab(id)} detailHref={routeHash({ view: 'vocab', vocabId: id })} />
            </div>
          ))}
        </div>
      </div>

      {own.length > 0 && (
        <div class="card-section">
          <div class="card-section-heading-row">
            <span class="card-section-heading">
              <Icon name="tags" size={14} /> {t.browse.tagsHeading}{' '}
              <span class="spec-card-hint dim">
                <Icon name="plus" size={11} class="filter-plus-icon" /> {t.browse.clickToFilter}
              </span>
            </span>
            <CommentButton recordType="transition" recordId={detail.id} recordTitle={detail.actionLabel || detail.action} anchor="tags" anchorLabel={t.browse.tagsHeading} />
          </div>
          <div class="spec-card-chip-row">
            {own.map((et) => (
              <Chip
                key={et.id}
                color={kindColor(tagById.get(et.id)?.kind)}
                title={t.browse.provenanceLabel(et.sources)}
                trailing={<SpecAffordanceMenu onFilter={() => onFilterTag(et.id)} detailHref={routeHash({ view: 'spec', tagId: et.id })} />}
              >
                {tagById.get(et.id)?.name || et.id}
                {provenanceBadge(et) && <span class="tag-provenance-badge">{provenanceBadge(et)}</span>}
              </Chip>
            ))}
          </div>
        </div>
      )}

      {/* H1: 継承タグ（own でない実効タグ）は既定で閉じておく（ユーザー明示
          「デフォルトでは閉じておく」＝件数に関わらず常に既定閉じ・H2 の
          5件しきい値とは別扱い）。defaultOpen={false} で件数しきい値を上書き、
          localStorage 済みのユーザー操作は尊重（一度開けば次回復元）。 */}
      {derived.length > 0 && (
        <CollapsibleSection recordId={detail.id} section="derived" count={derived.length} icon="tags" label={t.browse.derivedHeading} defaultOpen={false}>
          <div class="spec-card-chip-row">
            {derived.map((et) => (
              <Chip
                key={et.id}
                color={kindColor(tagById.get(et.id)?.kind)}
                title={t.browse.provenanceLabel(et.sources)}
                trailing={<SpecAffordanceMenu onFilter={() => onFilterTag(et.id)} detailHref={routeHash({ view: 'spec', tagId: et.id })} />}
              >
                {tagById.get(et.id)?.name || et.id}
                <span class="tag-provenance-badge">{t.browse.provenanceLabel(et.sources)}</span>
              </Chip>
            ))}
          </div>
        </CollapsibleSection>
      )}

      {hasDetail && (
        <DecisionList
          recordId={detail.id}
          decisions={detail.rules!}
          section="rules"
          label={t.browse.rulesHeading}
          focusOpen={isOpen}
          onToggle={onToggleOpen}
        />
      )}

      {/* 継承した規則の開示（01KYHW4NBNVN9BFXYZMBX8MPF8 条項3・4）。transition は
          自身への decision を持たないものが多く（実測 58本中 37本）、規則の所在が
          ここでしか読めない。規則を運ぶタグを件数付きで常時見せる。 */}
      <InheritedRules record={{ kind: 'transition', id: detail.id }} />
    </article>
  );
}
