import type { Notification } from '../api';

export function PhoneSimulator({ title, messages, onAnswer, tabs, empty }: {
  title: string; messages: Notification[]; onAnswer: (n: Notification, value: string) => void;
  tabs?: { id: string; label: string; active: boolean; onClick: () => void; badge?: number }[]; empty: string;
}) {
  return (
    <div className="mx-auto flex h-[430px] w-[250px] flex-col overflow-hidden rounded-[34px] border-[9px] border-neutral-900 bg-white text-neutral-900 shadow-xl">
      <div className="mx-auto h-4 w-20 rounded-b-xl bg-neutral-900" />
      <div className="flex justify-between px-4 py-1.5 text-[11px] text-neutral-500"><span className="font-bold">{title}</span><span>📶 🔋</span></div>
      {tabs && (
        <div className="flex border-b border-neutral-200 text-[11px]">
          {tabs.map((t) => (
            <button key={t.id} onClick={t.onClick} className={`flex-1 px-1 py-1.5 font-bold ${t.active ? 'border-b-2 border-blue-600 text-blue-700' : 'text-neutral-500'}`}>
              {t.label}{t.badge ? <span className="ml-1 rounded-full bg-red-600 px-1.5 text-white">{t.badge}</span> : null}
            </button>
          ))}
        </div>
      )}
      <div className="flex-1 space-y-2 overflow-y-auto bg-neutral-50 p-2.5">
        {!messages.length && <p className="mt-8 text-center text-xs text-neutral-400">{empty}</p>}
        {messages.map((m) => (
          <div key={m.id} className={`rounded-xl p-2.5 text-[13px] shadow ${m.channel === 'SMS' ? 'bg-green-50' : 'bg-white'}`}>
            <p className="text-[11px] font-semibold text-neutral-500">{m.channel === 'SMS' ? '✉ SMS' : m.title}</p>
            <p className="leading-snug">{m.message}</p>
            {!!m.choices.length && !m.answer && (
              <div className="mt-2 flex flex-col gap-1">
                {m.choices.map((c) => (
                  <button key={c.value} onClick={() => onAnswer(m, c.value)} className={`rounded-lg py-1 text-xs font-bold text-white ${c.tone === 'good' ? 'bg-green-600' : 'bg-red-600'}`}>{c.label}</button>
                ))}
              </div>
            )}
            {m.answer && <p className="mt-1.5 text-[11px] font-bold text-blue-700">Réponse : {m.choices.find((c) => c.value === m.answer)?.label ?? m.answer}</p>}
          </div>
        ))}
      </div>
    </div>
  );
}
