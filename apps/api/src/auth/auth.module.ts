import { createDb } from '@evidence/db';
import {
  DynamicModule,
  Global,
  Inject,
  Injectable,
  Module,
  OnApplicationShutdown,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Redis } from 'ioredis';
import { EMAIL_SENDER, EmailSender } from '../email/email-sender.js';
import { REDIS } from '../redis/redis.module.js';
import { AuthOptions, createAuth } from './better-auth/auth.js';
import { AuthGuard } from './guards/auth.guard.js';
import { AuthProvidersController } from './controllers/auth-providers.controller.js';
import { AUTH, AUTH_DB, SOCIAL_PROVIDERS } from './auth.constants.js';
import { RolesGuard } from './guards/roles.guard.js';

export { AUTH, AUTH_DB };

const AUTH_DATABASE_POOL = Symbol('AUTH_DATABASE_POOL');

type Pool = ReturnType<typeof createDb>['pool'];

export interface AuthModuleOptions extends Omit<AuthOptions, 'db' | 'emailSender' | 'redis'> {
  /** Must connect as evidence_auth, never the app or owner role. */
  databaseUrl: string;
}

@Injectable()
class AuthDatabaseShutdown implements OnApplicationShutdown {
  constructor(@Inject(AUTH_DATABASE_POOL) private readonly pool: Pool) {}

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}

@Global()
@Module({})
export class AuthModule {
  static forRoot(options: AuthModuleOptions): DynamicModule {
    const { databaseUrl, ...authOptions } = options;
    const { db, pool } = createDb(databaseUrl, { max: 5 });

    return {
      module: AuthModule,
      controllers: [AuthProvidersController],
      providers: [
        {
          provide: SOCIAL_PROVIDERS,
          useValue: Object.keys(authOptions.socialProviders),
        },
        { provide: AUTH_DATABASE_POOL, useValue: pool },
        // The auth role's connection, for the few other readers of auth-only tables (the site
        // access gate's codes).
        { provide: AUTH_DB, useValue: db },
        AuthDatabaseShutdown,
        {
          provide: AUTH,
          inject: [EMAIL_SENDER, REDIS],
          useFactory: (emailSender: EmailSender, redis: Redis) =>
            createAuth({ ...authOptions, db, emailSender, redis }),
        },
        // Global guards run in registration order: authenticate first, then check the role.
        { provide: APP_GUARD, useClass: AuthGuard }, // 1st: who are you?
        { provide: APP_GUARD, useClass: RolesGuard }, // 2nd: may you do this?
      ],
      exports: [AUTH, AUTH_DB],
    };
  }
}
