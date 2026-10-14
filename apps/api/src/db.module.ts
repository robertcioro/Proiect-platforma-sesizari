import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { createDb, type Db } from '@sesizo/db';
import type { AppConfig } from './config.js';
import { CONFIG, DB } from './tokens.js';

const CLOSE_DB = Symbol('CLOSE_DB');

@Global()
@Module({
  providers: [
    {
      provide: 'DB_HANDLE',
      inject: [CONFIG],
      // Aplicația se conectează DOAR cu rolul fără privilegii (sesizo_app), supus RLS.
      useFactory: (config: AppConfig) => createDb(config.databaseUrl),
    },
    {
      provide: DB,
      inject: ['DB_HANDLE'],
      useFactory: (h: ReturnType<typeof createDb>): Db => h.db,
    },
    {
      provide: CLOSE_DB,
      inject: ['DB_HANDLE'],
      useFactory: (h: ReturnType<typeof createDb>) => h.close,
    },
  ],
  exports: [DB],
})
export class DbModule implements OnApplicationShutdown {
  constructor(@Inject(CLOSE_DB) private readonly close: () => Promise<void>) {}

  async onApplicationShutdown() {
    await this.close();
  }
}
