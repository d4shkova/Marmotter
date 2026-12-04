import { useNetworks } from '@marmotter/client';
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NETWORK_RENDER_INTERVAL_MS, usePacedNetworks } from './use-paced-networks.js';

function Probe({ onRender }: { onRender: (size: number) => void }) {
  const registry = usePacedNetworks();
  onRender(registry.networks.size);
  return null;
}

describe('the paced network registry', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    useNetworks.setState({ networks: new Map() });
  });

  it('renders a burst of traffic once, a frame later', () => {
    const renders: number[] = [];
    render(<Probe onRender={(size) => renders.push(size)} />);
    renders.length = 0;

    act(() => {
      for (let index = 0; index < 50; index += 1) {
        const networks = new Map(useNetworks.getState().networks);
        networks.set(`n${index}`, {} as never);
        useNetworks.setState({ networks });
      }
    });
    expect(renders).toEqual([]);

    act(() => {
      vi.advanceTimersByTime(NETWORK_RENDER_INTERVAL_MS);
    });
    expect(renders).toEqual([50]);
  });

  it('shows a change of conversation at once', () => {
    const renders: number[] = [];
    render(<Probe onRender={(size) => renders.push(size)} />);
    renders.length = 0;

    act(() => {
      useNetworks.getState().select('somewhere', '#here');
    });
    expect(renders.length).toBeGreaterThan(0);
  });
});
