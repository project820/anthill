import packApprovalUi from './locales/approval-ui.ts';
import packConfirm from './locales/confirm.ts';
import packTalks from './locales/talks.ts';
import packAgentKit from './locales/agent-kit.ts';
import packApi from './locales/api.ts';
import packAppearance from './locales/appearance.ts';
import packAssist from './locales/assist.ts';
import packAuthor from './locales/author.ts';
import packAuthorExtra from './locales/author-extra.ts';
import packAutomation from './locales/automation.ts';
import packAutomationExtra from './locales/automation-extra.ts';
import packCanvas from './locales/canvas.ts';
import packCli160 from './locales/cli160.ts';
import packCollab from './locales/collab.ts';
import packCollabRole from './locales/collab-role.ts';
import packDecisionExtra from './locales/decision-extra.ts';
import packDialogue from './locales/dialogue.ts';
import packEngine from './locales/engine.ts';
import packExport from './locales/export.ts';
import packExtras from './locales/extras.ts';
import packFiles from './locales/files.ts';
import packGate from './locales/gate.ts';
import packGateLocale from './locales/gate-locale.ts';
import packHelp from './locales/help.ts';
import packHelp160 from './locales/help160.ts';
import packIntent from './locales/intent.ts';
import packLines160 from './locales/lines160.ts';
import packLint from './locales/lint.ts';
import packMacEvents from './locales/mac-events.ts';
import packMachinesUi from './locales/machines-ui.ts';
import packMcp from './locales/mcp.ts';
import packOutput from './locales/output.ts';
import packProjects from './locales/projects.ts';
import packRun from './locales/run.ts';
import packRun160 from './locales/run160.ts';
import packSetup from './locales/setup.ts';
import packSketchbook from './locales/sketchbook.ts';
import packSpeech from './locales/speech.ts';
import packSpeechChange from './locales/speech-change.ts';
import packSpeechExtra from './locales/speech-extra.ts';
import packSubmarineExtra from './locales/submarine-extra.ts';
import packStar from './locales/star.ts';
import packSubui from './locales/subui.ts';
import packTemplates from './locales/templates.ts';
import packCommon from './locales/common.ts';
import packLabels from './locales/labels.ts';
import { registerCatalogs, type Messages } from './messages.ts';

export const catalogs: readonly Messages[] = [
  packTalks,
  packStar,
  packAgentKit,
  packConfirm,
  packApprovalUi,
  packApi,
  packAppearance,
  packAssist,
  packAuthor,
  packAuthorExtra,
  packAutomation,
  packAutomationExtra,
  packCanvas,
  packCli160,
  packCollab,
  packCollabRole,
  packDecisionExtra,
  packDialogue,
  packEngine,
  packExport,
  packExtras,
  packFiles,
  packGate,
  packGateLocale,
  packHelp,
  packHelp160,
  packIntent,
  packLines160,
  packLint,
  packMacEvents,
  packMachinesUi,
  packMcp,
  packOutput,
  packProjects,
  packRun,
  packRun160,
  packSetup,
  packSketchbook,
  packSpeech,
  packSpeechChange,
  packSpeechExtra,
  packSubmarineExtra,
  packSubui,
  packTemplates,
  packCommon,
  packLabels,
];
registerCatalogs(catalogs);
