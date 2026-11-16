export interface GateTrace {
  name: string;
  passed: boolean | null;
  detail: string;
}

export const DECISIONS = ["approve", "reject", "defer"] as const;
export type DecisionValue = (typeof DECISIONS)[number];

export interface DecisionRecord {
  id: number;
  ts: string; // server timestamp (ISO 8601, UTC)
  pid: string;
  action_shown: string;
  decision: DecisionValue;
  reason: string;
  staff_name: string;
  rule_id: string;
  engine_version: string;
}
