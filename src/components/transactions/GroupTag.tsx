import { cn } from '@/lib/utils';
import { entityColor } from '@/lib/categoryColors';

export interface RowGroup {
  id: string;
  name: string;
  icon?: string | null;
}

export function GroupTag({ group, className }: { group: RowGroup; className?: string }) {
  return (
    <span
      title={group.name}
      className={cn(
        'shrink-0 max-w-[45%] sm:max-w-[16rem] truncate rounded-sm px-1.5 text-2xs font-mono uppercase tracking-wide text-foreground/80',
        className,
      )}
      style={{ backgroundColor: `${entityColor(group.id)}26` }}
    >
      {group.icon ? `${group.icon} ` : ''}
      {group.name}
    </span>
  );
}
