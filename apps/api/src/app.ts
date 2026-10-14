import 'reflect-metadata';
import { StandardSchemaValidationPipe, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module.js';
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
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  return app;
}
