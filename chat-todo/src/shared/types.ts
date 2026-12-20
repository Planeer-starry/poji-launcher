export type Platform = 'qq_official' | 'wecom_archive';
export type ScheduleMode = 'daily' | 'interval';
export type IntervalUnit = 'minutes' | 'hours';
export type TaskStatus = 'queued' | 'running' | 'retry_wait' | 'failed' | 'succeeded';
export type TriggerKind = 'scheduled' | 'threshold' | 'manual' | 'recovery';
export type TodoStatus = 'open' | 'needs_confirmation';

export interface UnifiedMessage {
  platform: Platform;
  accountId: string;
  conversationId: string;
  messageId: string;
  senderId: string;
  senderName: string;
  sentAt: string;
  text: string;
}

export interface IncomingQqMessage extends UnifiedMessage {
  platform: 'qq_official';
  displayName?: string | null;
  isMention?: boolean;
}

export interface ConversationSeenEvent {
  platform: Platform;
  accountId: string;
  conversationId: string;
  displayName?: string | null;
}

export interface TodoEvidence {
  messageId: string;
  senderName: string;
  sentAt: string;
  text: string;
  seq: number;
}

export interface TodoDto {
  id: number;
  reportId: number;
  conversationPk: number;
  conversationLabel: string;
  platform: Platform;
  title: string;
  owner: string | null;
  dueAt: string | null;
  status: TodoStatus;
  evidence: TodoEvidence[];
  createdAt: number;
}

export interface BriefTodo {
  id: number;
  title: string;
  owner: string | null;
  dueAt: string | null;
  status: TodoStatus;
  conversationLabel: string;
  platform: Platform;
  evidenceCount: number;
}

export interface CoverageGap {
  from: number;
  to: number;
  reason: string;
  includedInReportId?: number | null;
}

export interface ConversationDto {
  id: number;
  platform: Platform;
  accountId: string;
  conversationId: string;
  displayName: string | null;
  localName: string | null;
  effectiveName: string;
  enabled: boolean;
  scheduleMode: ScheduleMode;
  dailyTime: string;
  intervalValue: number;
  intervalUnit: IntervalUnit;
  thresholdEnabled: boolean;
  thresholdCount: number;
  lastSummarizedSeq: number;
  pendingCount: number;
  nextDueAt: number | null;
  fullMessageVerified: boolean;
  lastMessageAt: string | null;
  createdAt: number;
  coverageGaps: CoverageGap[];
  activeTask: TaskDto | null;
}

export interface TaskDto {
  id: number;
  conversationPk: number;
  conversationLabel: string;
  platform: Platform;
  startSeq: number;
  endSeq: number;
  triggerKind: TriggerKind;
  status: TaskStatus;
  attemptCount: number;
  failureCount: number;
  nextAttemptAt: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  reportId: number | null;
  createdAt: number;
  finishedAt: number | null;
  displayStatus: string;
}

export interface ReportDto {
  id: number;
  taskId: number;
  conversationPk: number;
  conversationLabel: string;
  platform: Platform;
  startSeq: number;
  endSeq: number;
  generatedAt: number;
  modelId: string;
  chunkCount: number;
  itemCount: number;
  coverageGaps: CoverageGap[];
  items: TodoDto[];
}

export interface ModelState {
  status: 'missing' | 'downloading' | 'verifying' | 'ready' | 'error';
  bytesDownloaded: number;
  totalBytes: number;
  progress: number;
  error: string | null;
  version: string;
  modelName: string;
  fileName: string;
}

export interface AstrBotState {
  status: 'starting' | 'running' | 'stopped' | 'error' | 'paused';
  qqBound: boolean;
  accountId: string | null;
  error: string | null;
  restartCount: number;
}

export interface WecomState {
  status: 'not_configured' | 'ready' | 'pulling' | 'error';
  lastSyncAt: number | null;
  lastSyncSeq: string | null;
  message: string;
  personalWechat: 'unavailable';
}

export interface QqBindingState {
  status: 'idle' | 'pending' | 'created' | 'error' | 'expired';
  qrDataUrl?: string | null;
  message?: string | null;
  pollIntervalMs?: number;
}

export interface AppStateDto {
  now: number;
  paused: boolean;
  onboardingComplete: boolean;
  model: ModelState;
  astrbot: AstrBotState;
  wecom: WecomState;
  qqBinding: QqBindingState;
  conversations: ConversationDto[];
  todos: BriefTodo[];
  tasks: TaskDto[];
  recentReports: ReportDto[];
}

export interface ConversationPatch {
  enabled?: boolean;
  scheduleMode?: ScheduleMode;
  dailyTime?: string;
  intervalValue?: number;
  intervalUnit?: IntervalUnit;
  thresholdEnabled?: boolean;
  thresholdCount?: number;
}

export interface ChatTodoApi {
  getState(): Promise<AppStateDto>;
  onState(listener: (state: AppStateDto) => void): () => void;
  renameConversation(id: number, localName: string): Promise<ActionAck>;
  updateConversation(id: number, patch: ConversationPatch): Promise<ActionAck>;
  summarizeNow(id: number): Promise<ActionAck>;
  retryTask(taskId: number): Promise<ActionAck>;
  getTodo(id: number): Promise<TodoDto | null>;
  getReport(id: number): Promise<ReportDto | null>;
  downloadModel(): Promise<ActionAck>;
  retryModel(): Promise<ActionAck>;
  restartAstrbot(): Promise<ActionAck>;
  qqStartBinding(): Promise<QqBindingState>;
  qqPollBinding(): Promise<QqBindingState & { accountId?: string | null }>;
  completeQqSetup(): Promise<ActionAck>;
  dismissOnboarding(): Promise<ActionAck>;
  openSetup(): Promise<ActionAck>;
}

export interface ActionAck {
  ok: boolean;
  code?: string;
  message?: string;
}

export const QQ_PLATFORM: Platform = 'qq_official';
export const WECOM_PLATFORM: Platform = 'wecom_archive';
export const MODEL_FILE = 'Qwen3-4B-Q4_K_M.gguf';
export const MODEL_REPO = 'Qwen/Qwen3-4B-GGUF';
export const MODEL_REVISION = 'bc640142c66e1fdd12af0bd68f40445458f3869b';
export const MODEL_FILE_BYTES = 2497280256;
export const MODEL_SHA256 = '7485fe6f11af29433bc51cab58009521f205840f5b4ae3a32fa7f92e8534fdf5';
export const LLAMA_BUILD = 'b13548';
