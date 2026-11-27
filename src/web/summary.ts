/**
 * "Send to a certified technician": a plain-text summary of the checks — titles, pages, what the
 * cloud said, reminders. Photos never go into it. It names no brand (the pair's neutral labels) and
 * never calls the installation correct or "safe"; it is something to show a technician, not a pass.
 */
import { technicianPack, type FlowState, type StepStatus } from '../flow/stepMachine';
import { formatPageRef, type Strings } from '../ui/strings';
import type { InstallPath } from '../schema';

export interface PairLabels {
  seat: string;
  car: string;
  position: string;
  child: string;
}

const STATUS_TEXT: Record<StepStatus, string> = {
  waiting_photo: 'no photo yet',
  checking: 'being checked',
  retake: 'photo did not show it (cloud)',
  unsure: 'cloud was not sure',
  awaiting_cloud: 'waiting for the cloud',
  shown: 'photo shows it (cloud)',
  technician: 'for the technician to look at',
  not_used: 'not used with this installation method',
};

export const PATH_TEXT: Record<InstallPath, string> = {
  lower_anchors: 'lower anchors (LATCH) and top tether',
  seat_belt: 'vehicle seat belt and top tether',
};

export function technicianText(flow: FlowState, pair: PairLabels, s: Strings, when: Date = new Date()): string {
  const tp = technicianPack(flow);
  const lines: string[] = [];
  lines.push('Two Manuals — installation check summary (no photos attached)');
  lines.push(`Date: ${when.toISOString().slice(0, 10)}`);
  lines.push(`Seat: ${pair.seat} · Car: ${pair.car} · Position: ${pair.position} · Child: ${pair.child}`);
  if (tp.installPath) lines.push(`Installed with: ${PATH_TEXT[tp.installPath]}`);
  lines.push('');
  tp.items.forEach((it, i) => {
    const cloud = [...it.verdicts].reverse().find((v) => v.source === 'cloud');
    const pages = formatPageRef(s, it.seat_page, it.car_page);
    lines.push(`${i + 1}. ${it.title} (${pages})`);
    lines.push(`   Status: ${STATUS_TEXT[it.status]}${it.attempts ? ` · photos taken: ${it.attempts}` : ''}`);
    if (cloud) lines.push(`   Cloud note: ${cloud.reason}`);
  });
  const reminders = flow.pack.reminders ?? [];
  if (reminders.length) {
    lines.push('');
    lines.push('Checked by hand with the child in the seat (no photo, no verdict):');
    for (const r of reminders) lines.push(`- ${r.text} (${formatPageRef(s, r.seat_page, r.car_page)})`);
  }
  lines.push('');
  lines.push('This summary lists what the two manuals ask and what the photos showed. It does not certify the installation.');
  return lines.join('\n');
}

/** mailto: link with the summary as the body; the parent chooses the recipient. */
export function mailtoLink(text: string): string {
  return `mailto:?subject=${encodeURIComponent('Car seat installation check summary')}&body=${encodeURIComponent(text)}`;
}
