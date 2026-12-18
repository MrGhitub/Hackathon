import type { GraphEdge, GraphNode, MkEvent } from '@mokengeli/shared';

export const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:3000';

export interface User { username: string; name: string; role: string }
export const session = {
  get token() { return localStorage.getItem('mk_token') ?? ''; },
  set(token: string) { localStorage.setItem('mk_token', token); },
  clear() { localStorage.removeItem('mk_token'); },
};

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, { ...init, headers: { 'content-type': 'application/json', ...(session.token ? { authorization: `Bearer ${session.token}` } : {}), ...(init?.headers ?? {}) } });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? `HTTP ${res.status}`);
  }
  return res.json();
}
const post = <T,>(path: string, body: unknown = {}) => call<T>(path, { method: 'POST', body: JSON.stringify(body) });

export interface Metrics { database?: { label: string; engine: string }; savedUsd: number; passedUsd: number; frozenAccounts: number; suspendedAgents: number; detectionMs: number | null; shield: boolean;
  cooling?: boolean; llm: { provider: string; model: string; enabled: boolean; configured: boolean } }
export interface Action { id: string; name: string; label: string; status: 'PENDING' | 'APPROVED' | 'REJECTED'; args: any; rationale: string;
  level: number; autoAt: string | null; playbookId: string | null; decidedBy: string | null }
export interface ActionLog { id: string; alertId: string | null; playbookId: string | null; name: string; label: string; args: any; level: number;
  mode: 'AUTO' | 'AFTER_DELAY' | 'APPROVED'; actor: 'BLUE' | 'HUMAN'; summary: string; status: 'DONE' | 'ROLLED_BACK'; reversible: boolean;
  rolledBackAt: string | null; rollbackNote: string | null; createdAt: string }
export interface Alert { id: string; entityType: string; entityId: string; score: number; reasons: { ruleId: string; label: string; weight: number }[];
  explanation: string | null; status: string; createdAt: string; cluster: { id: string; name: string; status?: string }[]; actions: Action[];
  severity: number; escalated: boolean; playbooks: string[]; executed: ActionLog[] }
export interface Condition { metric: string; op: string; value: number }
export interface Playbook { id: string; policyId: string | null; policyName: string | null; name: string; description: string; conditions: Condition[]; readable: string;
  severity: number; actions: string[]; status: 'PROPOSED' | 'ACTIVE' | 'DISABLED'; excerpt: string | null;
  backtest: { fraudCaught: number; fraudTotal: number; falsePositiveRate: number; normalTotal: number } | null }
export interface Policy { id: string; name: string; filename: string | null; mode: 'LLM' | 'PARSER' | 'SEED'; createdAt: string; excerpt: string; playbooks: string[];
  report: { skipped?: { section: string; reason: string }[]; note?: string } }
export interface UploadResult { policyId: string; mode: 'LLM' | 'PARSER'; playbooks: string[]; skipped: { section: string; reason: string }[]; note: string }
export interface ProfileRow { id: string; name: string; phone: string; balance?: number; status: string; ageDays: number; deviation: number; signals: string[]; score: number; band: 'FAIBLE' | 'MOYEN' | 'ÉLEVÉ';
  lastCashout: { amount: number; agentCode: string; status: string } | null }
export interface Profile extends ProfileRow { balance: number; reputation: Reputation; devices: { deviceId: string; accounts: string[]; emulator: boolean }[]; scoreParts: { key: string; label: string; points: number; detail: string }[];
  lastTxReasons: { ruleId: string; label: string; weight: number }[]; rebindHoursAgo: number | null; features: Record<string, number>; daily: number[];
  habit: { operations90d: number; avgAmount: number; usualDailyInflow: number; usualZones: string[]; usualHours: string; knownSenders: number };
  last24h: { received: number; senders: number; operations: { id: string; type: string; direction: 'IN' | 'OUT'; amount: number; status: string; at: string;
    agentCode: string | null; zone: string | null; counterparty: string | null }[] } }
export interface Rule { id: string; label: string; readable: string; weight: number; source: 'BASE' | 'LEARNED'; active: boolean;
  backtest: { fraudCaught: number; fraudTotal: number; falsePositiveRate: number; normalTotal: number } | null }
export interface Notification { id: string; target: string; targetId: string; channel: string; kind: string; title: string; message: string; answer: string | null;
  createdAt: string; choices: { value: string; label: string; tone: 'good' | 'bad' }[] }

export interface Reputation { score: number; newSenders: number; reasons: { label: string; points: number }[] }
export interface TransferResult { status: 'COMPLETED' | 'HELD' | 'BLOCKED' | 'CAPPED' | 'CONFIRM_REQUIRED'; txId: string; reason?: string; allowed?: number; notificationId?: string; reputation?: Reputation }
export interface Report { alertId: string; markdown: string; mode: 'IA' | 'SANS_IA'; filename: string }

export const api = {
  health: () => call<{ ok: boolean; scenario: { runId: string; variant: string } | null }>('/health'),
  metrics: () => call<Metrics>('/metrics'),
  graph: () => call<{ nodes: GraphNode[]; edges: GraphEdge[] }>('/graph'),
  alerts: () => call<Alert[]>('/alerts'),
  rules: () => call<Rule[]>('/rules'),
  events: () => call<MkEvent[]>('/events'),
  notifications: () => call<Notification[]>('/guardian/notifications'),
  approve: (alertId: string, actionId: string) => post(`/alerts/${alertId}/approve`, { actionId }),
  reject: (alertId: string, actionId: string) => post(`/alerts/${alertId}/reject`, { actionId }),
  activateRule: (id: string) => post(`/rules/${id}/activate`),
  run: (variant: 'BASE' | 'EVASION', shield: boolean) => post('/red/run', { variant, shield }),
  reset: () => post('/demo/reset'),
  shield: (enabled: boolean) => post('/demo/shield', { enabled }),
  llm: (enabled: boolean) => post('/demo/llm', { enabled }),
  fieldAgentRespond: (notificationId: string, answer: string) => post('/guardian/field-agent/respond', { notificationId, answer }),
  customerRespond: (notificationId: string, answer: string) => post('/guardian/customer/respond', { notificationId, answer }),
  resolveAlert: (id: string) => post(`/alerts/${id}/resolve`),
  actions: () => call<ActionLog[]>('/actions'),
  rollback: (id: string, note?: string) => post<{ ok: boolean; summary: string }>(`/actions/${id}/rollback`, { note }),
  policies: () => call<Policy[]>('/policies'),
  playbooks: () => call<Playbook[]>('/playbooks'),
  playbookStatus: (id: string, on: boolean) => post(`/playbooks/${id}/${on ? 'activate' : 'disable'}`),
  playbookSeverity: (id: string, severity: number) => post(`/playbooks/${id}/severity`, { severity }),
  removePolicy: (policyId: string) => call(`/policies/${policyId}`, { method: 'DELETE' }),
  activateAll: (policyId: string) => post(`/policies/${policyId}/activate-all`),
  uploadPolicy: async (input: { file?: File; text?: string; name?: string }): Promise<UploadResult> => {
    if (!input.file) return post<UploadResult>('/policies', { text: input.text, name: input.name });
    const fd = new FormData();
    fd.append('file', input.file);
    if (input.name) fd.append('name', input.name);
    const res = await fetch(`${API_URL}/policies`, { method: 'POST', body: fd });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message ?? `HTTP ${res.status}`);
    return res.json();
  },
  login: (username: string, password: string) => post<{ token: string; user: User }>('/auth/login', { username, password }),
  me: () => call<User>('/auth/me'),
  logout: () => post('/auth/logout'),
  transfer: (b: { fromCustomerId: string; toPhone: string; amount: number; callEndedMinutesAgo?: number | null }) => post<TransferResult>('/illico/transfers', b),
  createAccount: (b: { name: string; phone: string; deviceId: string }) => post<{ id: string; name: string }>('/illico/accounts', b),
  reputation: (phone: string) => call<Reputation & { phone: string; name: string }>(`/illico/beneficiaries/${encodeURIComponent(phone)}`),
  cooling: (enabled: boolean) => post<{ cooling: boolean }>('/demo/cooling', { enabled }),
  report: (alertId: string) => call<Report>(`/alerts/${alertId}/report`),
  copilot: (question: string) => post<{ answer: string; mode: 'IA' | 'SANS_IA' }>('/copilot', { question }),
  profiles: () => call<ProfileRow[]>('/profiles'),
  profile: (id: string) => call<Profile>(`/profiles/${id}`),
};
