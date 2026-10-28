import 'reflect-metadata';
import { StandardSchemaValidationPipe, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { AppModule } from './app.module.js';
import { NoNullBytesPipe } from './no-null-bytes.pipe.js';
import type { AppConfig } from './config.js';

/** Construiește aplicația (folosit de main.ts și de teste). */
export async function createApp(config: AppConfig): Promise<INestApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(config), {
    logger: config.env === 'test' ? false : ['log', 'warn', 'error'],
  });
  // În spatele unui reverse proxy (Caddy/Nginx), IP-ul real vine din antet; altfel nu ne încredem în el.
  app.set('trust proxy', config.trustProxy);
  app.use(helmet());
  app.use(cookieParser());
  // Caracterul „nul” în adresă (%00) e refuzat la intrare, înaintea oricărei verificări care
  // ar căuta în baza de date (corpul cererii e verificat de NoNullBytesPipe).
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (/%00/i.test(req.originalUrl)) {
      res
        .status(400)
        .json({ code: 'invalid_characters', message: 'Adresa conține caractere nepermise.' });
      return;
    }
    next();
  });
  app.useGlobalPipes(new NoNullBytesPipe(), new StandardSchemaValidationPipe());
  return app;
}
