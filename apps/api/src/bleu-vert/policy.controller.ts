import { BadRequestException, Body, Controller, Delete, Get, Param, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { PolicyService } from './policy.service';
import { PlaybooksService } from './playbooks.service';

@Controller('bv')
export class PolicyController {
  constructor(private policy: PolicyService, private playbooks: PlaybooksService) {}

  @Get('policies') list() { return this.policy.list(); }

  /** Import : fichier (champ « file » : PDF, TXT, MD) ou JSON { name, text }. */
  @Post('policies')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024 } }))
  upload(@UploadedFile() file: any, @Body() b: { name?: string; text?: string } = {}) {
    if (!file && !b?.text) throw new BadRequestException('envoyez un fichier ou un texte');
    return this.policy.upload({ name: b?.name, text: b?.text, file: file ? { originalname: file.originalname, mimetype: file.mimetype, buffer: file.buffer } : undefined });
  }

  @Delete('policies/:id') remove(@Param('id') id: string) { return this.policy.remove(id); }
  @Post('policies/:id/activate-all') activateAll(@Param('id') id: string) { return this.policy.activateAll(id); }

  @Get('playbooks') playbooksList() { return this.playbooks.list(); }
  @Post('playbooks/:id/activate') activate(@Param('id') id: string) { return this.playbooks.setStatus(id, 'ACTIVE'); }
  @Post('playbooks/:id/disable') disable(@Param('id') id: string) { return this.playbooks.setStatus(id, 'DISABLED'); }
  @Post('playbooks/:id/severity') severity(@Param('id') id: string, @Body() b: { severity: number }) { return this.playbooks.setSeverity(id, Number(b?.severity)); }
}
