// One wording and one destination per "needs my attention" item, shared by the
// home page and the function home.
import type { AttentionItem } from '@stabsstod/shared';

const LABELS = {
  task_overdue: 'functionHome.attention.taskOverdue',
  task_blocked: 'functionHome.attention.taskBlocked',
  decision_needed: 'functionHome.attention.decision',
  briefing_report_pending: 'functionHome.attention.briefing',
  shift_soon: 'functionHome.attention.shiftSoon',
} as const;

export function attentionLabelKey(item: AttentionItem) {
  return LABELS[item.kind];
}

/** Query string of the workspace part where the item is handled. */
export function attentionTab(item: AttentionItem): string {
  switch (item.kind) {
    case 'task_overdue':
    case 'task_blocked':
      return 'tab=coordination';
    case 'decision_needed':
      return 'tab=direction';
    case 'briefing_report_pending':
      return 'tab=staff&section=briefings';
    case 'shift_soon':
      return 'tab=staff&section=shifts';
  }
}

export function attentionText(item: AttentionItem): string {
  if (item.kind === 'decision_needed') return item.question;
  return 'title' in item ? item.title : '';
}
