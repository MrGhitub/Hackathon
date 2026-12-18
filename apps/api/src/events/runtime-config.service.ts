import { Injectable } from '@nestjs/common';

@Injectable()
export class RuntimeConfigService {
  shieldEnabled = false;
  llmEnabled = process.env.LLM_ENABLED === 'true';
  lastScenarioStartedAt: number | null = null;
  lastDetectionDelayMs: number | null = null;

  setShield(enabled: boolean): boolean {
    this.shieldEnabled = enabled;
    return this.shieldEnabled;
  }

  setLlm(enabled: boolean): boolean {
    this.llmEnabled = enabled;
    return this.llmEnabled;
  }

  markScenarioStart(): void {
    this.lastScenarioStartedAt = Date.now();
    this.lastDetectionDelayMs = null;
  }

  markDetection(): void {
    if (this.lastScenarioStartedAt !== null && this.lastDetectionDelayMs === null) {
      this.lastDetectionDelayMs = Date.now() - this.lastScenarioStartedAt;
    }
  }

  reset(): void {
    this.shieldEnabled = false;
    this.llmEnabled = process.env.LLM_ENABLED === 'true';
    this.lastScenarioStartedAt = null;
    this.lastDetectionDelayMs = null;
  }
}
