import React from 'react';
import { ArrowRight } from 'lucide-react';
import type { DeadlockItem } from '../data/deadlockData';
import { useI18n } from '../i18n';
import type { PlanSwap } from '../services/buildPlanner';
import { ItemArtworkIcon } from './DeadlockIcons';

/**
 * "Where your build is heading": the build plan's next big items (services/buildPlanner.ts), a replacing item marked
 * ⇄ with what it replaces in its tooltip. Compact (overlay): the icons only.
 */
export const PlanHeading: React.FC<{
  heading: string[];
  swaps: PlanSwap[];
  items: Record<string, DeadlockItem>;
  compact?: boolean;
}> = ({ heading, swaps, items, compact = false }) => {
  const { t } = useI18n();
  if (heading.length === 0) return null;
  const replaced = new Map(swaps.map((swap) => [swap.toId, swap.fromId]));
  const size = compact ? 22 : 28;
  return (
    <div className="flex items-center gap-1.5 flex-wrap text-small text-ink-muted">
      {!compact && <span className="font-display tracking-display">{t('plan.heading')}</span>}
      {heading.map((itemId, index) => {
        const item = items[itemId];
        if (!item) return null;
        const fromId = replaced.get(itemId);
        const name = item.name.split('(')[0].trim();
        const title = fromId ? `${name}\n${t('plan.instead', (items[fromId]?.name ?? fromId).split('(')[0].trim())}` : name;
        return (
          <React.Fragment key={itemId}>
            {index > 0 && <ArrowRight className="w-3 h-3 text-ink-faint" aria-hidden />}
            <span className="relative inline-flex" title={title}>
              <ItemArtworkIcon itemId={itemId} category={item.category} size={size} />
              {fromId && (
                <span className="absolute -top-1 -right-1 rounded-full bg-accent-500 text-on-accent px-1 text-small leading-none">⇄</span>
              )}
            </span>
          </React.Fragment>
        );
      })}
    </div>
  );
};
