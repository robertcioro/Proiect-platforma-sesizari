import { cx } from './cx';

/**
 * Pagina în curs de încărcare: forme gri care pulsează (în locul unui ecran gol).
 * Cititoarele de ecran aud doar eticheta („Se încarcă…”), din fișierul de traduceri.
 */
export function PageSkeleton({
  label,
  variant = 'page',
  className,
}: {
  label: string;
  /** page: un card mare, trei cifre, o listă; list: doar listă (ex. tabele în panou). */
  variant?: 'page' | 'list';
  className?: string;
}) {
  return (
    <div className={cx('ui-page-skeleton', className)} aria-busy="true" role="status">
      <span className="ui-visually-hidden">{label}</span>
      {variant === 'page' && (
        <>
          <span
            className="ui-skeleton"
            style={{ height: 150, borderRadius: 'var(--radius-card)' }}
          />
          <span className="ui-page-skeleton__row">
            <span className="ui-skeleton" style={{ height: 72 }} />
            <span className="ui-skeleton" style={{ height: 72 }} />
            <span className="ui-skeleton" style={{ height: 72 }} />
          </span>
        </>
      )}
      <span className="ui-skeleton" style={{ height: 18, width: '55%' }} />
      <span className="ui-skeleton" style={{ height: 72 }} />
      <span className="ui-skeleton" style={{ height: 72 }} />
      <span className="ui-skeleton" style={{ height: 72 }} />
    </div>
  );
}
