import { Module } from '@nestjs/common';
import { BleuVertModule } from '../../bleu-vert/bleu-vert.module';
import { IllicoModule } from '../../illico/illico.module';
import { RedDefenseController } from './defense.controller';
import { RedDefenseService } from './defense.service';

@Module({
  imports: [IllicoModule, BleuVertModule],
  controllers: [RedDefenseController],
  providers: [RedDefenseService],
})
export class RedDefenseModule {}
