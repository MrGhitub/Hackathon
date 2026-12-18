import { parseRunRedDto } from './red.controller.dto.ts';
import type { RedRunResult, RedService } from './red.service.ts';

/**
 * Adaptateur contrôleur léger pour l'endpoint figé POST /red/run.
 * Sans dépendance externe : peut être décoré dans NestJS avec
 * `@Controller('red')` + `@Post('run')` en injectant RedService.
 */
export class RedController {
  public static readonly route = 'POST /red/run';
  private readonly redService: RedService;

  constructor(redService: RedService) {
    this.redService = redService;
  }

  async run(body: unknown): Promise<RedRunResult> {
    const dto = parseRunRedDto(body);
    return this.redService.run(dto);
  }
}
