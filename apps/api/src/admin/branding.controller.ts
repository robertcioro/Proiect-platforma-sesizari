import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Put,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import { schema, withTenant, type Db, type Tx } from '@sesizo/db';
import { checkBrandColor, darken, HEX_COLOR, MIN_CONTRAST } from '@sesizo/shared';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import type { AuthContext, AuthedRequest } from '../auth/auth.types.js';
import { CurrentAuth, Roles } from '../auth/decorators.js';
import { brandingStorageKey, type FileStorage } from '../storage/storage.js';
import { DB, STORAGE } from '../tokens.js';
import { InvalidLogoError, LOGO_MAX_BYTES, processLogo } from './logo.js';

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
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(STORAGE) private readonly storage: FileStorage,
  ) {}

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

  /** Stema: PNG, JPEG sau WebP, max. 1 MB; salvată ca PNG de cel mult 256 px. */
  @Put('logo')
  @UseInterceptors(
    FileInterceptor('logo', { limits: { fileSize: LOGO_MAX_BYTES, files: 1, fields: 0 } }),
  )
  async setLogo(
    @CurrentAuth() auth: AuthContext,
    @UploadedFile() file: { buffer: Buffer } | undefined,
    @Req() req: AuthedRequest,
  ) {
    if (!file) {
      throw new BadRequestException({ code: 'invalid_logo', message: 'Alege un fișier imagine.' });
    }
    let logo: Awaited<ReturnType<typeof processLogo>>;
    try {
      logo = await processLogo(file.buffer);
    } catch (e) {
      if (e instanceof InvalidLogoError) {
        throw new BadRequestException({ code: 'invalid_logo', message: e.message });
      }
      throw e;
    }
    // Fișier nou la fiecare încărcare: adresa veche (din cache-uri) nu arată imaginea nouă greșit.
    const key = brandingStorageKey(auth.institutionId, randomUUID());
    await this.storage.put(key, logo.data);
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const current = await loadBranding(tx, auth.institutionId);
      const next: StoredBranding = {
        ...current,
        logo: {
          key,
          version: (current.logo?.version ?? 0) + 1,
          width: logo.width,
          height: logo.height,
        },
      };
      await this.save(tx, auth, next, 'institution.logo_updated', req, {
        width: logo.width,
        height: logo.height,
      });
      return this.view(next);
    });
  }

  @Delete('logo')
  @HttpCode(200)
  removeLogo(@CurrentAuth() auth: AuthContext, @Req() req: AuthedRequest) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const current = await loadBranding(tx, auth.institutionId);
      if (!current.logo) return this.view(current);
      const next: StoredBranding = { ...current };
      delete next.logo;
      await this.save(tx, auth, next, 'institution.logo_removed', req, {});
      return this.view(next);
    });
  }

  private async save(
    tx: Tx,
    auth: AuthContext,
    next: StoredBranding,
    action: string,
    req: AuthedRequest,
    metadata: Record<string, unknown>,
  ) {
    await tx
      .update(institutions)
      .set({ branding: next, updatedAt: new Date() })
      .where(eq(institutions.id, auth.institutionId));
    await writeAudit(tx, {
      institutionId: auth.institutionId,
      actorUserId: auth.userId,
      action,
      entityType: 'institution',
      entityId: auth.institutionId,
      metadata,
      ipAddress: req.ip ?? null,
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
