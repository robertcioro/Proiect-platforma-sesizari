import type { ReactNode } from 'react';

/**
 * Ecran gol prietenos: o mică ilustrație, un titlu și un îndemn (în locul unui text sec).
 * Ilustrațiile sunt doar decor; titlul și textul spun tot.
 */
export function EmptyState({
  art,
  title,
  text,
  action,
  headingLevel = 2,
}: {
  art: 'empty' | 'lost' | 'done';
  title: string;
  text?: string;
  action?: ReactNode;
  headingLevel?: 1 | 2 | 3;
}) {
  const Heading = (['h1', 'h2', 'h3'] as const)[headingLevel - 1]!;
  return (
    <div className="empty-state">
      {art === 'empty' && (
        <svg
          className="empty-state__art empty-state__float"
          aria-hidden="true"
          width="190"
          height="140"
          viewBox="0 0 190 140"
          fill="none"
        >
          <ellipse cx="95" cy="126" rx="70" ry="10" className="empty-state__shadow" />
          <rect x="30" y="40" width="130" height="80" rx="16" className="empty-state__card" />
          <rect x="46" y="58" width="60" height="10" rx="5" className="empty-state__line-strong" />
          <rect x="46" y="78" width="96" height="8" rx="4" className="empty-state__line" />
          <rect x="46" y="94" width="76" height="8" rx="4" className="empty-state__line" />
          <circle cx="150" cy="38" r="22" className="empty-state__accent" />
          <path d="M150 28v20M140 38h20" stroke="#ffffff" strokeWidth="4" strokeLinecap="round" />
        </svg>
      )}
      {art === 'lost' && (
        <svg
          className="empty-state__art"
          aria-hidden="true"
          width="200"
          height="150"
          viewBox="0 0 200 150"
          fill="none"
        >
          <rect x="10" y="20" width="180" height="120" rx="20" className="empty-state__map" />
          <path d="M10 80h180M100 20v120" stroke="#ffffff" strokeWidth="10" />
          <path
            d="M40 120c20-30 40 10 60-20s40-10 60-40"
            className="empty-state__trail"
            strokeWidth="3"
            strokeDasharray="6 8"
          />
          <g className="empty-state__lost">
            <path d="M150 76s18-15.5 18-30a18 18 0 1 0-36 0c0 14.5 18 30 18 30z" fill="#e8641b" />
            <path
              d="M144 41a6 6 0 1 1 8 5.6c-1.3.6-2 1.6-2 3V51M150 57v.01"
              stroke="#ffffff"
              strokeWidth="3"
              strokeLinecap="round"
            />
          </g>
        </svg>
      )}
      {art === 'done' && (
        <svg
          className="empty-state__art empty-state__float"
          aria-hidden="true"
          width="170"
          height="140"
          viewBox="0 0 170 140"
          fill="none"
        >
          <circle cx="85" cy="70" r="60" className="empty-state__done-bg" />
          <path
            d="M55 72l20 20 40-42"
            className="empty-state__done-check"
            strokeWidth="10"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
      <Heading className="empty-state__title">{title}</Heading>
      {text && <p className="empty-state__text">{text}</p>}
      {action}
    </div>
  );
}
