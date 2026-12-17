import { registerSW } from 'virtual:pwa-register';

type UpdateListener = (updateAvailable: boolean) => void;

let registered = false;
let updateAvailable = false;
let updateFn: ((reloadPage?: boolean) => Promise<void>) | null = null;
const listeners = new Set<UpdateListener>();

export function initServiceWorkerRegistration(): void {
  if (registered || typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return;
  }
  registered = true;

  try {
    updateFn = registerSW({
      immediate: true,
      onNeedRefresh() {
        updateAvailable = true;
        for (const listener of listeners) {
          listener(true);
        }
      },
      onRegisteredSW(_swUrl, registration) {
        if (!registration) return;
        // Periodically check for updated immutable shell bundles every 30 minutes
        window.setInterval(() => {
          void registration.update().catch(() => undefined);
        }, 30 * 60 * 1000);
      },
    });
  } catch {
    // Ignore SW registration failure in unsupported contexts
  }
}

export function subscribeSwUpdate(listener: UpdateListener): () => void {
  listeners.add(listener);
  listener(updateAvailable);
  return () => {
    listeners.delete(listener);
  };
}

export async function applyServiceWorkerUpdate(): Promise<void> {
  if (updateFn) {
    await updateFn(true);
  } else {
    window.location.reload();
  }
}
