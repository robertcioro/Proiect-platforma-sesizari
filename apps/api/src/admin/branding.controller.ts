import { BadRequestException, Body, Controller, Get, Inject, Put, Req } from '@nestjs/common';
import { schema, withTenant, type Db, type Tx } from '@sesizo/db';
import { checkBrandColor, darken, HEX_COLOR, MIN_CONTRAST } from '@sesizo/shared';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import type { AuthContext, AuthedRequest } from '../auth/auth.types.js';
import { CurrentAuth, Roles } from '../auth/decorators.js';
import { DB } from '../tokens.js';

const { institutions } = schema;

/** Culoarea implicită a platformei (aceeași cu --color-action din @sesizo/ui). */
export const DEFAULT_ACTION_COLOR = '#1f4fd8';

/** Ce se păstrează în institutions.branding (JSON). */
export interface StoredBranding {
  actionColor?: string;
  actionHoverColor?: string;
  logo?: { key: string; version: number; width: number; height: number };
}

const ColorBody = z.object({
  // null = revino la culorile implicite.
  actionColor: z.string().regex(HEX_COLOR).nullable(),
});

export async function loadBranding(tx: Tx, institutionId: string): Promise<StoredBranding> {
  const [row] = await tx
    .select({ branding: institutions.branding })
    .from(institutions)
    .where(eq(institutions.id, institutionId));
  return (row?.branding ?? {}) as StoredBranding;
}

/** Aspectul instituției (culoare principală, stemă): doar adminul instituției. */
@Roles('admin')
@Controller('admin/branding')
export class BrandingController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  get(@CurrentAuth() auth: AuthContext) {
    return withTenant(this.db, auth.institutionId, async (tx) =>
      this.view(await loadBranding(tx, auth.institutionId)),
    );
  }

  /** Culoarea principală: refuzată dacă textul alb pe butoane sau linkurile nu s-ar citi bine. */
  @Put('color')
  setColor(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: ColorBody }) body: z.infer<typeof ColorBody>,
    @Req() req: AuthedRequest,
  ) {
    const color = body.actionColor?.toLowerCase() ?? null;
    if (color) {
      const check = checkBrandColor(color);
      if (!check.ok) {
        throw new BadRequestException({
          code: 'low_contrast',
          message: `Culoarea are contrast prea mic (${check.contrast}:1; minimum ${MIN_CONTRAST}:1). Alege o nuanță mai închisă.`,
          contrast: check.contrast,
        });
      }
    }
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const current = await loadBranding(tx, auth.institutionId);
      const next: StoredBranding = { ...current };
      if (color) {
        next.actionColor = color;
        next.actionHoverColor = darken(color);
      } else {
        delete next.actionColor;
        delete next.actionHoverColor;
      }
      await tx
        .update(institutions)
        .set({ branding: next, updatedAt: new Date() })
        .where(eq(institutions.id, auth.institutionId));
      await writeAudit(tx, {
        institutionId: auth.institutionId,
        actorUserId: auth.userId,
        action: 'institution.color_updated',
        entityType: 'institution',
        entityId: auth.institutionId,
        metadata: { from: current.actionColor ?? null, to: color },
        ipAddress: req.ip ?? null,
      });
      return this.view(next);
    });
  }

  private view(b: StoredBranding) {
    return {
      actionColor: b.actionColor ?? null,
      defaultColor: DEFAULT_ACTION_COLOR,
      logo: b.logo ? { version: b.logo.version, width: b.logo.width, height: b.logo.height } : null,
    };
  }
}
