type Listener = (collapsed: boolean) => void;

let collapsed = false;
const listeners = new Set<Listener>();

export function getTabBarCollapsed(): boolean {
  return collapsed;
}

export function setTabBarCollapsed(next: boolean): void {
  if (next === collapsed) return;
  collapsed = next;
  for (const fn of listeners) {
    fn(collapsed);
  }
}

export function subscribeTabBarCollapsed(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/**
 * Lightweight scroll-direction tracker that notifies FloatingTabBar ONLY when
 * crossing the collapse/expand threshold (zero per-frame JS state updates).
 */
export function createTabBarScrollTracker(options?: {
  topThreshold?: number;
  deltaThreshold?: number;
  cooldownMs?: number;
}) {
  const topThreshold = options?.topThreshold ?? 28;
  const deltaThreshold = options?.deltaThreshold ?? 24;
  const cooldownMs = options?.cooldownMs ?? 220;
  let anchorY = 0;
  let initialized = false;
  let lastFlipAt = 0;

  return {
    onScrollY(y: number) {
      if (!Number.isFinite(y) || y < 0) return;
      if (y <= topThreshold) {
        anchorY = y;
        initialized = true;
        if (collapsed) {
          lastFlipAt = Date.now();
          setTabBarCollapsed(false);
        }
        return;
      }
      if (!initialized) {
        anchorY = y;
        initialized = true;
        return;
      }
      const now = Date.now();
      const diff = y - anchorY;
      if (!collapsed) {
        // Keep anchor tight when scrolling up so the next downward scroll accumulates cleanly
        if (y < anchorY) {
          anchorY = y;
          return;
        }
        if (diff >= deltaThreshold && now - lastFlipAt >= cooldownMs) {
          lastFlipAt = now;
          anchorY = y;
          setTabBarCollapsed(true);
        }
      } else {
        // Keep anchor tight when scrolling down so the next upward scroll accumulates cleanly
        if (y > anchorY) {
          anchorY = y;
          return;
        }
        if (diff <= -deltaThreshold && now - lastFlipAt >= cooldownMs) {
          lastFlipAt = now;
          anchorY = y;
          setTabBarCollapsed(false);
        }
      }
    },
    reset() {
      anchorY = 0;
      initialized = false;
      lastFlipAt = 0;
      setTabBarCollapsed(false);
    },
  };
}
