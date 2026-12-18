import { useState } from 'react';
import type { ActionLog } from '../api';
import { LogRow } from '../components/AlertDetail';

export function ActionsJournal({ logs, onRollback }: { logs: ActionLog[]; onRollback: (id: string, note: string) => void }) {
  const [who, setWho] = useState<'ALL' | 'BLUE' | 'HUMAN' | 'UNDO'>('ALL');
  const shown = logs.filter((l) => who === 'ALL' || (who === 'UNDO' ? l.status === 'ROLLED_BACK' : l.actor === who));
  const n = { ALL: logs.length, BLUE: logs.filter((l) => l.actor === 'BLUE').length, HUMAN: logs.filter((l) => l.actor === 'HUMAN').length, UNDO: logs.filter((l) => l.status === 'ROLLED_BACK').length };
  return (
    <main className="min-h-0 flex-1 overflow-y-auto p-5">
      <div className="mb-3 flex items-center gap-2">
        <h2 className="text-base font-black">Journal des actions</h2>
        <span className="text-[12px] text-dim">Tout ce que l'IA et les ingénieurs ont exécuté. Une action annulable porte le bouton « Annuler ».</span>
        <div className="ml-auto flex gap-1 text-xs">
          {(['ALL', 'BLUE', 'HUMAN', 'UNDO'] as const).map((k) => (
            <button key={k} onClick={() => setWho(k)} className={`rounded px-2 py-1 font-bold ${who === k ? 'bg-brand text-white' : 'text-mute hover:bg-panel2'}`}>
              {{ ALL: 'Toutes', BLUE: 'IA Bleue', HUMAN: 'Ingénieurs', UNDO: 'Annulées' }[k]} <span className="opacity-70">{n[k]}</span>
            </button>
          ))}
        </div>
      </div>
      {!shown.length && <p className="text-sm text-dim">Aucune action pour l'instant.</p>}
      <ol className="space-y-1.5">{shown.map((l) => <LogRow key={l.id} l={l} onRollback={onRollback} />)}</ol>
    </main>
  );
}
