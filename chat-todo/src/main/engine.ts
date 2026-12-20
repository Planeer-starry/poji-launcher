import type { ModelClient } from './model';
import {
  ModelFailure,
  chunkMessages,
  mergeChunkItems,
  parseAndValidateModelOutput,
} from './model';
import type { ChatTodoStore, ModelSummaryItem } from './store';

export class SummaryEngine {
  private processing: Promise<void> | null = null;
  private stopped = false;

  constructor(
    private readonly store: ChatTodoStore,
    private readonly getClient: () => ModelClient | null,
    private readonly onChanged: () => void = () => undefined,
    private readonly modelId = 'llama-server b13548 / Qwen3-4B-Q4_K_M',
    private readonly now: () => number = Date.now,
  ) {}

  stop(): void {
    this.stopped = true;
  }

  kick(): void {
    if (this.stopped) return;
    if (this.processing) return;
    this.processing = this.processUntilIdle()
      .catch(() => undefined)
      .finally(() => {
        this.processing = null;
        this.onChanged();
      });
  }

  async drain(): Promise<void> {
    if (this.processing) await this.processing;
  }

  private async processUntilIdle(): Promise<void> {
    for (;;) {
      if (this.stopped) return;
      const client = this.getClient();
      if (!client) return;
      const taskId = this.store.claimNextTask(this.now());
      if (taskId === null) return;
      this.onChanged();
      await this.runClaimedTask(taskId, client);
      this.onChanged();
    }
  }

  async runClaimedTask(taskId: number, client: ModelClient): Promise<void> {
    const data = this.store.getTaskRunData(taskId);
    if (!data) {
      this.store.failTask(taskId, 'TASK_MISSING', '汇总任务数据不存在');
      return;
    }
    try {
      const chunkCount = data.messages.length === 0 ? 0 : chunkMessages(data.messages).length;
      if (chunkCount === 0) {
        // An empty fixed interval should never call the model. The scheduler normally avoids
        // creating such a task; this path is defensive recovery for an inconsistent database.
        this.store.completeTask(taskId, [], 0, this.modelId);
        return;
      }
      const chunks = chunkMessages(data.messages);
      const chunkResults: ModelSummaryItem[][] = [];
      const batchIds = new Set(data.messages.map((m) => m.messageId));
      for (let i = 0; i < chunks.length; i += 1) {
        const chunk = chunks[i];
        const raw = await client.summarizeChunk({
          conversationLabel: data.conversation.effectiveName,
          messages: chunk,
          chunkIndex: i,
          chunkCount: chunks.length,
        });
        const parsed = parseAndValidateModelOutput(raw.rawContent, chunk.map((m) => m.messageId));
        chunkResults.push(parsed);
      }
      const merged = mergeChunkItems(chunkResults);
      for (const item of merged) {
        if (!item.evidenceMessageIds.length || item.evidenceMessageIds.some((id) => !batchIds.has(id))) {
          throw new ModelFailure('EVIDENCE_NOT_IN_BATCH', '模型引用了不属于当前批次的来源 ID');
        }
      }
      this.store.completeTask(taskId, merged, chunks.length, this.modelId);
    } catch (error) {
      const code = error instanceof ModelFailure ? error.code : 'SUMMARY_FAILED';
      const message = error instanceof ModelFailure ? error.message : '汇总失败，稍后自动重试';
      this.store.failTask(taskId, code, message);
    }
  }
}
