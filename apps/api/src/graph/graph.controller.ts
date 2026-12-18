import { Controller, Get } from '@nestjs/common';
import { GraphService } from './graph.service';

@Controller('graph')
export class GraphController {
  constructor(private graph: GraphService) {}
  @Get() get() { return this.graph.graph(); }
}
