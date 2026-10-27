import {
  Injectable,
  NotFoundException,
  SetMetadata,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FeatureKey } from '@sesizo/shared';
import type { Request } from 'express';
import type { AuthedRequest } from '../auth/auth.types.js';
import { PublicService } from '../public/public.service.js';
import { FEATURE_DISABLED, FeaturesService } from './features.service.js';

const REQUIRES_FEATURE = 'features:requires';

/**
 * Ruta merge doar dacă instituția are funcția pornită. Instituția vine din sesiune (personal)
 * sau din adresa paginii (portal: „:slug”). Funcție oprită → 404, ca și cum n-ar exista.
 */
export const RequiresFeature = (key: FeatureKey) => SetMetadata(REQUIRES_FEATURE, key);

@Injectable()
export class FeatureGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly features: FeaturesService,
    private readonly publicService: PublicService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const key = this.reflector.getAllAndOverride<FeatureKey | undefined>(REQUIRES_FEATURE, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!key) return true;
    const req = ctx.switchToHttp().getRequest<AuthedRequest & Request>();
    let institutionId = req.auth?.institutionId;
    const slug = req.params?.slug;
    if (!institutionId && typeof slug === 'string') {
      institutionId = (await this.publicService.findInstitution(slug)).institutionId;
    }
    if (!institutionId) throw new NotFoundException(FEATURE_DISABLED);
    await this.features.require(institutionId, key);
    return true;
  }
}
