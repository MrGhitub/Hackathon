// Connexion de démo : comptes fixes (demo.config.ts), jeton en mémoire (perdu au redémarrage de l'API).
import { Body, Controller, Get, Headers, Injectable, Post, UnauthorizedException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { DEMO_USERS } from '../demo.config';

type User = { username: string; name: string; role: string };

@Injectable()
export class AuthService {
  private sessions = new Map<string, User>();
  login(username: string, password: string) {
    const u = DEMO_USERS.find((x) => x.username === String(username ?? '').trim().toLowerCase() && x.password === password);
    if (!u) throw new UnauthorizedException('identifiant ou mot de passe incorrect');
    const token = randomUUID();
    const user = { username: u.username, name: u.name, role: u.role };
    this.sessions.set(token, user);
    return { token, user };
  }
  me(auth?: string) {
    const u = this.sessions.get(String(auth ?? '').replace(/^Bearer\s+/i, ''));
    if (!u) throw new UnauthorizedException('session expirée');
    return u;
  }
  logout(auth?: string) { this.sessions.delete(String(auth ?? '').replace(/^Bearer\s+/i, '')); return { ok: true }; }
}

@Controller('auth')
export class AuthController {
  constructor(private auth: AuthService) {}
  @Post('login') login(@Body() b: { username: string; password: string }) { return this.auth.login(b?.username, b?.password); }
  @Get('me') me(@Headers('authorization') a?: string) { return this.auth.me(a); }
  @Post('logout') logout(@Headers('authorization') a?: string) { return this.auth.logout(a); }
}
