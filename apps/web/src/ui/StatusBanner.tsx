import type { ReactNode } from 'react';
export function StatusBanner({ children, error = false, className }: { children: ReactNode; error?: boolean; className?: string }) {
  return <div className={className ?? (error ? 'error-block' : 'notice')} role={error ? 'alert' : 'status'} aria-live={error ? 'assertive' : 'polite'}>{children}</div>;
}
