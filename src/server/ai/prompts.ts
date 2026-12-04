import askReports from "../../../prompts/ask-reports.md?raw";
import connectionTest from "../../../prompts/connection-test.md?raw";
import customerSummary from "../../../prompts/customer-summary.md?raw";
import generalHelp from "../../../prompts/general-help.md?raw";
import messageDraft from "../../../prompts/message-draft.md?raw";
import reportNarrative from "../../../prompts/report-narrative.md?raw";
import riskExplanation from "../../../prompts/risk-explanation.md?raw";
import segmentNames from "../../../prompts/segment-names.md?raw";
import worklistSearch from "../../../prompts/worklist-search.md?raw";
import type { AiTask } from "./routing";

export const PROMPTS: Record<AiTask, string> = {
  ask_reports: askReports,
  diagnostic: connectionTest,
  case_note: customerSummary,
  ask_general: generalHelp,
  outreach: messageDraft,
  briefing: reportNarrative,
  unusual: riskExplanation,
  segment_names: segmentNames,
  ask: worklistSearch,
};
