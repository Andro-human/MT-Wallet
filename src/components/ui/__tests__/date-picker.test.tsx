import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { DateField } from '@/components/ui/date-picker';

describe('date field', () => {
  it('shows the date and returns a picked day as yyyy-MM-dd', () => {
    const onChange = vi.fn();
    render(<DateField value="2026-03-14" onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: /14 Mar 2026/ }));
    fireEvent.click(screen.getByRole('gridcell', { name: '20' }));
    expect(onChange).toHaveBeenCalledWith('2026-03-20');
  });

  it('jumps years and months from the title', () => {
    const onChange = vi.fn();
    render(<DateField value="2026-03-14" onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: /14 Mar 2026/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Choose month and year' }));
    fireEvent.click(screen.getByRole('button', { name: 'Previous year' }));
    fireEvent.click(screen.getByRole('button', { name: 'Previous year' }));
    fireEvent.click(screen.getByRole('button', { name: 'Aug' }));
    expect(screen.getByText('August 2024')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('gridcell', { name: '5' }));
    expect(onChange).toHaveBeenCalledWith('2024-08-05');
  });

  it('shows a placeholder when empty', () => {
    render(<DateField value="" onChange={vi.fn()} placeholder="Pick a date" />);
    expect(screen.getByRole('button', { name: /Pick a date/ })).toBeInTheDocument();
  });
});
