import type { ActionAck, Platform } from '../shared/types';

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

export function fmtDateTime(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return '—';
  return new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
}

export function fmtFullDateTime(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return '—';
  return new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(d);
}

export function fmtTime(value: number | null | undefined): string {
  if (!value) return '—';
  return new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(value));
}

export function fmtDateLong(value: number): string {
  return new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' }).format(new Date(value));
}

export function fmtRelative(ms: number, now?: number): string {
  const diff = (now ?? Date.now()) - ms;
  if (diff < 0) {
    const mins = Math.ceil(-diff / 60000);
    if (mins < 60) return `${mins} 分钟后`;
    return `${Math.ceil(mins / 60)} 小时后`;
  }
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return `${Math.floor(diff / 86_400_000)} 天前`;
}

export function fmtBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 MB';
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(2)} GB`;
  return `${(n / 1024 ** 2).toFixed(1)} MB`;
}

export function platformLabel(platform: Platform): string {
  return platform === 'qq_official' ? 'QQ 官方群聊' : '企业微信 · 会话存档';
}

export function triggerLabel(kind: string): string {
  switch (kind) {
    case 'scheduled': return '定时';
    case 'threshold': return '满条数';
    case 'manual': return '手动';
    case 'recovery': return '恢复';
    default: return kind;
  }
}

export function ackMessage(ack: ActionAck | null | undefined, fallback = '操作没有完成，请稍后重试'): string {
  if (!ack) return fallback;
  switch (ack.code) {
    case 'NOTHING_NEW': return ack.message || '没有新增消息，本次跳过模型';
    case 'GROUP_DISABLED': return ack.message || '请先启用这个群';
    case 'PAUSED': return ack.message || '应用已暂停，请先从托盘继续';
    case 'INVALID_INTERVAL': return '间隔需为 1–10080 的整数';
    case 'INVALID_THRESHOLD': return '提前汇总条数需为 1–10000 的整数';
    case 'INVALID_TIME': return '请填写有效的本地时间';
    case 'QQ_NOT_BOUND': return ack.message || '请先完成 QQ 扫码绑定';
    case 'NO_GROUP_SELECTED': return ack.message || '请至少勾选一个群';
    case 'ASTRBOT_RESTART_FAILED': return 'QQ 接入服务重启失败，请稍后再试';
    case 'NOT_READY': return '应用还在启动，请稍候';
    default: return ack.message || fallback;
  }
}
