import type { HTMLAttributes } from 'react';
import { cx } from './cx';

export function Card({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cx('ui-card', className)} {...rest} />;
}

export interface AlertProps extends HTMLAttributes<HTMLDivElement> {
  tone?: 'error' | 'info';
}

/** Mesaj important. Erorile sunt anunțate imediat de cititoarele de ecran (role="alert"). */
export function Alert({ tone = 'info', className, ...rest }: AlertProps) {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cx('ui-alert', `ui-alert--${tone}`, className)}
      {...rest}
    />
  );
}
