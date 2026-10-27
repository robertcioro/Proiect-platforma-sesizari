import {
  HttpException,
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import type { Request } from 'express';
import { catchError, throwError, type Observable } from 'rxjs';
import { SystemHealthService } from './system-health.service.js';

/** Numără erorile serverului (5xx sau neprevăzute) pentru „Sănătatea tehnică”. Nu schimbă răspunsul. */
@Injectable()
export class ErrorCounterInterceptor implements NestInterceptor {
  constructor(private readonly health: SystemHealthService) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      catchError((err: unknown) => {
        const status = err instanceof HttpException ? err.getStatus() : 500;
        if (status >= 500) {
          const req = ctx.switchToHttp().getRequest<Request>();
          this.health.recordError(req.method, req.originalUrl ?? req.url, status);
        }
        return throwError(() => err);
      }),
    );
  }
}
