import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { AccessControlService } from '../../access-control/access-control.service';
import { AuthenticatedUser } from '../types/authenticated-user.type';

type JwtPayload = {
  sub: string;
  sessionId: string;
};

@Injectable()
export class JwtSessionStrategy extends PassportStrategy(
  Strategy,
  'jwt-session',
) {
  constructor(
    configService: ConfigService,
    private readonly accessControlService: AccessControlService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: configService.getOrThrow<string>('JWT_ACCESS_SECRET'),
    });
  }

  validate(payload: JwtPayload): Promise<AuthenticatedUser> {
    return this.accessControlService.validateSessionToken(
      payload.sub,
      payload.sessionId,
    );
  }
}
