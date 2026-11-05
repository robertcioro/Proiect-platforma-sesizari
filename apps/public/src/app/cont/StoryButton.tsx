'use client';

import { Alert, Button } from '@sesizo/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';

export interface StoryData {
  product: string;
  levelEmoji: string;
  levelName: string;
  city: string | null;
  points: number;
  resolved: number;
  supporters: number;
  badges: string[];
}

const W = 1080;
const H = 1920;

/** Culorile din tema curentă (variabilele CSS ale portalului), nu scrise în cod. */
function themeColor(name: string, fallbackVar: string): string {
  const css = getComputedStyle(document.documentElement);
  return css.getPropertyValue(name).trim() || css.getPropertyValue(fallbackVar).trim();
}

function fontFamily(): string {
  return getComputedStyle(document.body).fontFamily || 'sans-serif';
}

/** Desenează imaginea de story (1080×1920): nivelul, cifrele și insignele; nimic personal. */
async function drawStory(d: StoryData, lines: Record<string, string>): Promise<Blob> {
  await document.fonts?.ready;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const action = themeColor('--color-action', '--color-focus');
  const onAction = themeColor('--color-on-action', '--color-card');
  const font = fontFamily();

  // Fundal în culoarea principală, cu un cerc discret.
  ctx.fillStyle = action;
  ctx.fillRect(0, 0, W, H);
  ctx.globalAlpha = 0.12;
  ctx.fillStyle = onAction;
  ctx.beginPath();
  ctx.arc(W * 0.85, H * 0.12, 420, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(W * 0.1, H * 0.9, 300, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;

  ctx.fillStyle = onAction;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';

  ctx.font = `200px ${font}`;
  ctx.fillText(d.levelEmoji, W / 2, 520);
  ctx.font = `800 120px ${font}`;
  ctx.fillText(d.levelName, W / 2, 700);
  if (d.city) {
    ctx.font = `600 64px ${font}`;
    ctx.globalAlpha = 0.9;
    ctx.fillText(lines.city!, W / 2, 800);
    ctx.globalAlpha = 1;
  }

  const stat = (value: number, label: string, y: number) => {
    ctx.font = `800 150px ${font}`;
    ctx.fillText(String(value), W / 2, y);
    ctx.font = `500 56px ${font}`;
    ctx.globalAlpha = 0.9;
    ctx.fillText(label, W / 2, y + 80);
    ctx.globalAlpha = 1;
  };
  stat(d.resolved, lines.resolved!, 1060);
  stat(d.supporters, lines.supporters!, 1330);
  stat(d.points, lines.points!, 1600);

  if (d.badges.length) {
    ctx.font = `96px ${font}`;
    ctx.fillText(d.badges.join('  '), W / 2, 1770);
  }
  ctx.font = `700 52px ${font}`;
  ctx.globalAlpha = 0.85;
  ctx.fillText(d.product, W / 2, 1870);
  ctx.globalAlpha = 1;

  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('canvas'))), 'image/png'),
  );
}

/**
 * „Distribuie pe story”: pe telefon se deschide meniul de distribuire (Instagram, WhatsApp…);
 * altfel imaginea se descarcă.
 */
export function StoryButton({ data }: { data: StoryData }) {
  const t = useTranslations('account.story');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  async function share() {
    setBusy(true);
    setMessage(null);
    try {
      const blob = await drawStory(data, {
        city: data.city ? t('city', { city: data.city }) : '',
        resolved: t('resolved', { count: data.resolved }),
        supporters: t('supporters', { count: data.supporters }),
        points: t('points', { count: data.points }),
      });
      const file = new File([blob], 'nivelul-meu.png', { type: 'image/png' });
      const text = t('shareText', { product: data.product, level: data.levelName });
      if (navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file], text });
          return;
        } catch (e) {
          // Omul a închis meniul de distribuire: nimic de făcut.
          if ((e as Error).name === 'AbortError') return;
        }
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setMessage({ tone: 'info', text: t('downloaded') });
    } catch {
      setMessage({ tone: 'error', text: t('error') });
    } finally {
      setBusy(false);
      requestAnimationFrame(() => ref.current?.focus());
    }
  }

  return (
    <div className="stack">
      <div ref={ref} tabIndex={-1}>
        {message && <Alert tone={message.tone}>{message.text}</Alert>}
      </div>
      <Button variant="secondary" block disabled={busy} onClick={() => void share()}>
        {busy ? t('making') : t('button')}
      </Button>
      <p className="muted small">{t('hint')}</p>
    </div>
  );
}
