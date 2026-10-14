import type { ButtonHTMLAttributes } from 'react';
import { cx } from './cx';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'danger';
  size?: 'normal' | 'large';
  block?: boolean;
}

/** Buton real (<button>), cu țintă de atingere de minimum 44px. */
export function Button({
  variant = 'primary',
  size = 'normal',
  block = false,
  type = 'button',
  className,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cx(
        'ui-button',
        `ui-button--${variant}`,
        size === 'large' && 'ui-button--large',
        block && 'ui-button--block',
        className,
      )}
      {...rest}
    />
  );
}
