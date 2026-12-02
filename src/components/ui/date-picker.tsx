import { useState } from 'react';
import { format, isValid, parse } from 'date-fns';
import { CalendarIcon, ChevronLeft, ChevronRight } from 'lucide-react';
import type { CaptionLabelProps } from 'react-day-picker';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const triggerBase =
  'flex h-10 w-full items-center gap-2 rounded-md border border-input bg-background px-3 py-2 text-left text-base md:text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50';

interface DatePickerProps {
  value: Date | undefined;
  onChange: (date: Date) => void;
  id?: string;
  placeholder?: string;
  disabled?: boolean;
  /** Replaces the trigger's look, e.g. to match a dialog's own fields. */
  className?: string;
  fromDate?: Date;
  toDate?: Date;
}

/** The app's calendar in a popover. Tapping the month title switches to a year and month grid. */
export function DatePicker({
  value,
  onChange,
  id,
  placeholder = 'Pick a date',
  disabled,
  className,
  fromDate,
  toDate,
}: DatePickerProps) {
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState<Date>(value ?? new Date());
  const [picking, setPicking] = useState(false);

  const openChange = (next: boolean) => {
    setOpen(next);
    if (next) {
      setMonth(value ?? new Date());
      setPicking(false);
    }
  };

  const CaptionLabel = ({ displayMonth }: CaptionLabelProps) => (
    <button
      type="button"
      onClick={() => setPicking(true)}
      className="text-sm font-medium rounded px-2 py-0.5 hover:bg-muted/40 transition-colors"
      aria-label="Choose month and year"
    >
      {format(displayMonth, 'MMMM yyyy')}
    </button>
  );

  return (
    <Popover open={open} onOpenChange={openChange}>
      <PopoverTrigger asChild>
        <button
          id={id}
          type="button"
          disabled={disabled}
          className={cn(triggerBase, !value && 'text-muted-foreground', className)}
        >
          <CalendarIcon className="h-4 w-4 shrink-0 text-muted-foreground" />
          <span className="truncate">{value ? format(value, 'd MMM yyyy') : placeholder}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0 glass-card border-border/50" align="start">
        {picking ? (
          <div className="p-3 w-[252px] pointer-events-auto">
            <div className="flex items-center justify-between mb-3">
              <button
                type="button"
                onClick={() => setMonth(new Date(month.getFullYear() - 1, month.getMonth(), 1))}
                className="h-7 w-7 rounded-md flex items-center justify-center hover:bg-muted/40 transition-colors"
                aria-label="Previous year"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="text-sm font-medium">{month.getFullYear()}</span>
              <button
                type="button"
                onClick={() => setMonth(new Date(month.getFullYear() + 1, month.getMonth(), 1))}
                className="h-7 w-7 rounded-md flex items-center justify-center hover:bg-muted/40 transition-colors"
                aria-label="Next year"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {MONTHS.map((m, i) => {
                const current = i === month.getMonth();
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      setMonth(new Date(month.getFullYear(), i, 1));
                      setPicking(false);
                    }}
                    className={cn(
                      'h-9 rounded-md text-sm transition-colors',
                      current ? 'bg-primary text-primary-foreground' : 'hover:bg-muted/40',
                    )}
                  >
                    {m}
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <Calendar
            mode="single"
            selected={value}
            month={month}
            onMonthChange={setMonth}
            onSelect={(d) => {
              if (!d) return;
              onChange(d);
              setOpen(false);
            }}
            fromDate={fromDate}
            toDate={toDate}
            components={{ CaptionLabel }}
            initialFocus
            className="p-3 pointer-events-auto"
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

const parseDay = (v: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return undefined;
  const d = parse(v, 'yyyy-MM-dd', new Date());
  return isValid(d) ? d : undefined;
};

/** DatePicker over a yyyy-MM-dd string, the shape form state and the database use. */
export function DateField({
  value,
  onChange,
  ...rest
}: Omit<DatePickerProps, 'value' | 'onChange'> & { value: string; onChange: (value: string) => void }) {
  return <DatePicker value={parseDay(value)} onChange={(d) => onChange(format(d, 'yyyy-MM-dd'))} {...rest} />;
}
