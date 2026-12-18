import { Injectable } from '@nestjs/common';
import { DEMO } from '../demo.config';

/** Bouclier ON/OFF en mémoire (spec §7.5) + délai de sécurité du Gardien (plafond 24 h vers un nouveau bénéficiaire). */
@Injectable()
export class ShieldService {
  enabled = false;
  cooling = DEMO.coolingDefault;
}
