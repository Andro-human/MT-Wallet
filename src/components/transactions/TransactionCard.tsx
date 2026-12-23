import { useState } from 'react';
import { motion, useMotionValue, useTransform, PanInfo } from 'framer-motion';
import { format } from 'date-fns';
import { ChevronRight, Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatINR } from '@/lib/formatCurrency';
import { TransactionWithCategory } from '@/types/database';
import { entityColor } from '@/lib/categoryColors';
import { GroupTag, type RowGroup } from './GroupTag';
import type { RowSplit } from '@/lib/splitDisplay';

interface TransactionCardProps {
  transaction: TransactionWithCategory;
  onClick?: () => void;
  index?: number;
  /** Net amount after refunds. If provided, shows refund-adjusted amount. */
  netAmount?: number;
  /** Callback when user swipes to approve. If provided, enables swipe gesture. */
  onSwipeApprove?: (id: string) => void;
  /** Nickname or "Bank ••1234" to render under the amount. Hidden when empty. */
  bankDisplay?: string;
  /** Tap-the-icon-to-select. If provided, the category icon becomes a select
   *  toggle (and the tap is kept from opening/navigating the row). */
  onIconSelect?: () => void;
  /** Whether this row is currently selected (drives the icon's checked state). */
  isSelected?: boolean;
  /** The group this transaction belongs to, shown as a tag on the metadata line. */
  group?: RowGroup | null;
  /** Set for a split transaction: its icon comes from here, never from its own category. */
  split?: RowSplit | null;
  /** In a category view `netAmount` is this transaction's share there, and this is the whole it is part of. */
  shareOf?: number;
}

export function TransactionCard({ transaction, onClick, index = 0, netAmount, onSwipeApprove, bankDisplay, onIconSelect, isSelected, group, split, shareOf }: TransactionCardProps) {
  const isCredit = transaction.direction === 'credit';
  const note = transaction.notes?.trim() || '';
  const category = split ? split.category : transaction.categories;
  const needsReview = (transaction as any).needs_review;
  const swipeEnabled = !!onSwipeApprove && needsReview;

  const isCashback = isCredit && !!transaction.cashback_month;
  const isNotCounted = isCredit
    ? transaction.is_income === false && !isCashback
    : transaction.is_expense === false;

  const displayAmount = netAmount !== undefined ? netAmount : Number(transaction.amount);
  const isShare = shareOf !== undefined;
  const hasRefund = !isShare && netAmount !== undefined && netAmount !== Number(transaction.amount);

  const x = useMotionValue(0);
  const bgOpacity = useTransform(x, [-120, -60, 0, 60, 120], [1, 0.6, 0, 0.6, 1]);
  const bgColor = useTransform(x, (val) => val > 0 ? 'rgb(34 197 94)' : 'rgb(34 197 94)');
  const [swiped, setSwiped] = useState(false);

  const handleDragEnd = (_: any, info: PanInfo) => {
    if (!swipeEnabled) return;
    const threshold = 80;
    if (Math.abs(info.offset.x) > threshold) {
      setSwiped(true);
      onSwipeApprove?.(transaction.id);
    }
  };

  const cardContent = (
    <>
      {/* Category icon - Square. Doubles as a select toggle when onIconSelect is set. */}
      <div
        onClick={onIconSelect ? (e) => { e.preventDefault(); e.stopPropagation(); onIconSelect(); } : undefined}
        role={onIconSelect ? 'button' : undefined}
        aria-pressed={onIconSelect ? !!isSelected : undefined}
        className={cn(
          "relative w-10 h-10 flex items-center justify-center rounded-none border text-lg flex-shrink-0 transition-all",
          !isSelected && "bg-background",
          isNotCounted && "grayscale",
          onIconSelect && "cursor-pointer hover:ring-2 hover:ring-primary/40 active:scale-90",
          isSelected && "bg-primary border-primary text-primary-foreground ring-2 ring-primary"
        )}
        style={isSelected ? undefined : category ? {
          borderColor: `${entityColor(category.id)}40`,
          color: entityColor(category.id),
        } : {
          borderColor: 'var(--border)',
        }}
      >
        {isSelected ? <Check className="w-5 h-5" /> : (category?.icon || '📦')}
        {!isSelected && split && split.more > 0 && (
          <span
            aria-label={`and ${split.more} more ${split.more === 1 ? 'category' : 'categories'}`}
            className="absolute -bottom-1.5 -right-1.5 px-1 border border-border bg-background font-mono text-[10px] leading-4 text-muted-foreground"
          >
            +{split.more}
          </span>
        )}
      </div>

      {needsReview && (
        <div className="relative flex-shrink-0">
          <div className="w-2.5 h-2.5 rounded-full bg-warning animate-pulse" />
        </div>
      )}

      {/* The note the user wrote is the row. Merchant, time and account are how
          it got recorded, which is metadata, so they sit under it muted. Rows
          with no note fall back to the merchant so the line is never empty. */}
      <div className="flex-1 min-w-0">
        <p className={cn(
          'text-sm leading-snug line-clamp-2',
          note ? 'font-normal' : 'font-medium',
          isNotCounted ? 'text-muted-foreground line-through' : 'text-foreground',
        )}>
          {note || transaction.merchant || 'Unknown'}
        </p>
        <div className="mt-1 flex items-center gap-2 min-w-0">
          <p className="min-w-0 text-2xs font-mono uppercase tracking-wide text-muted-foreground truncate">
            {[
              note ? transaction.merchant || 'Unknown' : null,
              format(new Date(transaction.transacted_at), 'HH:mm'),
              bankDisplay,
            ]
              .filter(Boolean)
              .join('  ·  ')}
          </p>
          {group && <GroupTag group={group} />}
        </div>
      </div>

      <div className="flex items-center gap-3">
        <div className="text-right">
          <span
            className={cn(
              'font-mono font-medium text-sm',
              isNotCounted
                ? 'text-muted-foreground line-through'
                : isCredit ? 'text-gold' : 'text-foreground'
            )}
          >
            {isCredit ? '+' : ''}
            <span className="text-muted-foreground mr-0.5">₹</span>
            {formatINR(displayAmount).replace('₹', '')}
          </span>
          {isCashback && (
            <p className="text-[10px] text-muted-foreground font-mono uppercase tracking-wide">cashback</p>
          )}
          {hasRefund && !isNotCounted && (
            <p className="text-[10px] text-muted-foreground line-through font-mono">
              ₹{formatINR(transaction.amount).replace('₹', '')}
            </p>
          )}
          {isShare && (
            <p className="text-[10px] text-muted-foreground font-mono">of {formatINR(shareOf)}</p>
          )}
        </div>
        <ChevronRight className="w-4 h-4 text-muted-foreground/30 group-hover:text-primary transition-colors duration-200" />
      </div>
    </>
  );

  if (swipeEnabled) {
    return (
      <div className="relative overflow-hidden">
        {/* Background reveal on swipe */}
        <motion.div
          className="absolute inset-0 flex items-center justify-between px-6"
          style={{ opacity: bgOpacity }}
        >
          <div className="flex items-center gap-2 text-success">
            <Check className="w-5 h-5" />
            <span className="text-xs font-semibold">Approve</span>
          </div>
          <div className="flex items-center gap-2 text-success">
            <span className="text-xs font-semibold">Approve</span>
            <Check className="w-5 h-5" />
          </div>
        </motion.div>

        <motion.div
          style={{ x }}
          drag="x"
          dragConstraints={{ left: 0, right: 0 }}
          dragElastic={0.5}
          onDragEnd={handleDragEnd}
          animate={swiped ? { x: 300, opacity: 0 } : { x: 0 }}
          transition={swiped ? { duration: 0.3 } : undefined}
          onClick={onClick}
          className={cn(
            "flex items-center gap-4 p-3 border-b border-border/50 hover:bg-muted/30 cursor-pointer group transition-colors bg-background relative z-10",
            isNotCounted && "opacity-60"
          )}
        >
          {cardContent}
        </motion.div>
      </div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.04, duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
      onClick={onClick}
      className={cn(
        "flex items-center gap-4 p-3 border-b border-border/50 hover:bg-muted/30 cursor-pointer group transition-colors",
        isNotCounted && "opacity-60"
      )}
    >
      {cardContent}
    </motion.div>
  );
}