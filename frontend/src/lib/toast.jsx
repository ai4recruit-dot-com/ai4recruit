import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { CheckIcon, AlertIcon, XIcon } from '../components/ui/index.jsx';

// Replaces window.alert(), which blocked the page and could not be styled.
// Toasts name what happened in the same words as the action that caused it.

const ToastContext = createContext(null);

let nextId = 0;

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);

  const dismiss = useCallback((id) => {
    setToasts(list => list.filter(t => t.id !== id));
  }, []);

  const push = useCallback((message, { tone = 'info', duration = 5000 } = {}) => {
    const id = ++nextId;
    setToasts(list => [...list, { id, message, tone }]);
    if (duration) setTimeout(() => dismiss(id), duration);
    return id;
  }, [dismiss]);

  const api = useMemo(() => ({
    show: push,
    success: (msg, opts) => push(msg, { ...opts, tone: 'success' }),
    error: (msg, opts) => push(msg, { ...opts, tone: 'error', duration: 8000 }),
    info: (msg, opts) => push(msg, { ...opts, tone: 'info' }),
    dismiss,
  }), [push, dismiss]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="false"
        className="pointer-events-none fixed bottom-4 right-4 z-[100] flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2"
      >
        {toasts.map(toast => (
          <Toast key={toast.id} {...toast} onDismiss={() => dismiss(toast.id)} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

const TONE_STYLES = {
  success: { wrap: 'border-pass-200 bg-white', icon: 'text-pass-600', Icon: CheckIcon },
  error: { wrap: 'border-fail-200 bg-white', icon: 'text-fail-600', Icon: AlertIcon },
  info: { wrap: 'border-ink-200 bg-white', icon: 'text-cobalt-600', Icon: CheckIcon },
};

function Toast({ message, tone, onDismiss }) {
  const { wrap, icon, Icon } = TONE_STYLES[tone] || TONE_STYLES.info;
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`pointer-events-auto flex animate-slide-in-right items-start gap-3 rounded-lg border px-4 py-3 shadow-md ${wrap}`}
    >
      <Icon className={`mt-0.5 ${icon}`} />
      <p className="min-w-0 flex-1 text-sm text-ink-800">{message}</p>
      <button onClick={onDismiss} aria-label="Dismiss" className="-mr-1 rounded p-0.5 text-ink-300 hover:text-ink-600">
        <XIcon />
      </button>
    </div>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    // Lets components call useToast() outside a provider (e.g. an isolated
    // candidate page) without crashing.
    return { show: () => {}, success: () => {}, error: () => {}, info: () => {}, dismiss: () => {} };
  }
  return ctx;
}
