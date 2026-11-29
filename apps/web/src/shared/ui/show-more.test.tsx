import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '@/shared/api/http';
import { ShowMore } from './show-more';

afterEach(cleanup);

describe('Show more', () => {
  it('says how much is shown and loads more on a click', () => {
    const onMore = vi.fn();
    render(<ShowMore shown={50} total={312} hasMore loading={false} onMore={onMore} what="judgments" />);
    expect(screen.getByText('Showing 50 of 312 judgments')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(onMore).toHaveBeenCalledOnce();
  });

  it('is busy while loading, and says when more could not be loaded', () => {
    render(<ShowMore shown={50} hasMore loading error={new ApiRequestError(0, null)} onMore={() => {}} />);
    expect((screen.getByRole('button', { name: 'Loading…' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it('shows nothing once the whole list is on screen', () => {
    const { container } = render(<ShowMore shown={12} total={12} hasMore={false} loading={false} onMore={() => {}} />);
    expect(container.textContent).toBe('');
  });
});
