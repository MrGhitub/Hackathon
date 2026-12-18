import { Background, Controls, MarkerType, ReactFlow, type Edge, type Node } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { GraphEdge, GraphNode } from '@mokengeli/shared';

const COL_X: Record<GraphNode['kind'], number> = { VICTIM: 0, MULE: 380, LENT: 380, CUSTOMER: 380, DEVICE: 380, AGENT: 760 };
const ICON: Record<GraphNode['kind'], string> = { VICTIM: '🙍', MULE: '🟧', LENT: '🟨', CUSTOMER: '👤', DEVICE: '📱', AGENT: '🏪' };
const BG: Record<GraphNode['kind'], string> = { VICTIM: '#9CA3AF', MULE: '#F59E0B', LENT: '#FDE047', CUSTOMER: '#F5F5F5', DEVICE: '#C7D2FE', AGENT: '#93C5FD' };
const LABEL: Record<GraphNode['kind'], string> = { VICTIM: 'Victime', MULE: 'Mule créée', LENT: 'Compte prêté', CUSTOMER: 'Client', DEVICE: 'Téléphone re-lié', AGENT: 'Agent de terrain' };

export function NetworkGraph({ data }: { data: { nodes: GraphNode[]; edges: GraphEdge[] } }) {
  const rows: Record<string, number> = {};
  const devRow = { n: 0 };
  const nodes: Node[] = data.nodes.map((n) => {
    const col = n.kind === 'DEVICE' ? 'DEVICE' : String(COL_X[n.kind]);
    const row = n.kind === 'DEVICE' ? devRow.n++ : (rows[col] = (rows[col] ?? -1) + 1);
    return {
      id: n.id,
      position: { x: COL_X[n.kind] + (n.kind === 'DEVICE' ? 200 + row * 150 : 0), y: n.kind === 'DEVICE' ? -110 : row * 78 },
      data: { label: `${ICON[n.kind]} ${n.label}` },
      draggable: true,
      style: {
        border: n.flagged ? '2px solid #DC2626' : '1px solid #D4D4D4', boxShadow: n.flagged ? '0 0 16px #DC2626' : 'none',
        background: BG[n.kind], color: '#111', fontWeight: 700, fontSize: 13, borderRadius: 10, width: 190, padding: '8px 10px',
      },
    };
  });
  const edges: Edge[] = data.edges.map((e) => ({
    id: e.id, source: e.source, target: e.target,
    label: e.amount ? `${e.amount} $` : undefined,
    animated: e.kind === 'TRANSFER',
    markerEnd: { type: MarkerType.ArrowClosed, color: e.kind === 'CASHOUT' ? ((e.status === 'HELD' || e.status === 'BLOCKED') ? '#DC2626' : '#3FB97C') : '#8A9099' },
    labelStyle: { fill: '#E6E7E9', fontWeight: 700, fontSize: 12 },
    labelBgStyle: { fill: '#1B1D21' },
    style: {
      stroke: e.kind === 'CASHOUT' ? ((e.status === 'HELD' || e.status === 'BLOCKED') ? '#DC2626' : '#3FB97C') : e.kind === 'USES_DEVICE' ? '#7C6CF0' : '#8A9099',
      strokeWidth: e.kind === 'CASHOUT' ? 2.5 : 1.6, strokeDasharray: e.kind === 'CASHOUT' && (e.status === 'HELD' || e.status === 'BLOCKED') ? '6 4' : undefined,
    },
  }));
  const key = data.nodes.map((n) => n.id).join('|');
  return (
    <div className="relative h-full w-full">
      <ReactFlow key={key} nodes={nodes} edges={edges} fitView fitViewOptions={{ padding: 0.15 }} proOptions={{ hideAttribution: true }} colorMode="dark" minZoom={0.2}>
        <Background color="#33363C" gap={24} />
        <Controls showInteractive={false} />
      </ReactFlow>
      <div className="pointer-events-none absolute bottom-2 right-3 flex flex-wrap gap-3 rounded bg-bar/80 px-3 py-1.5 text-[11px] text-mute">
        {(['VICTIM', 'MULE', 'LENT', 'DEVICE', 'AGENT'] as const).map((k) => (
          <span key={k} className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: BG[k] }} />{LABEL[k]}</span>
        ))}
        <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-sm border-2 border-[#DC2626]" />Signalé</span>
        <span>- - - retrait bloqué</span>
      </div>
      {!data.nodes.length && <div className="absolute inset-0 grid place-items-center text-mute">Le réseau se dessinera ici pendant l'attaque.</div>}
    </div>
  );
}
