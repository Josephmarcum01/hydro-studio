// =========================================================================
// js/app.js — Hydro Studio Elite v12.1 Modular Entry Point & Global Bridge
// =========================================================================
import * as Store from './state/store.js';
import * as JournalDB from './state/journal-db.js';
import * as Calc from './engines/calculations.js';
import * as Diag from './engines/diagnostics.js';
import * as Hub from './ui/command-hub.js';
import * as Sheet from './ui/daily-sheet.js';
import * as Strains from './ui/strains-ui.js';
import * as Reporting from './reporting/exporters.js';

Object.assign(window, {
  HydroEngines: Calc.HydroEngines,
  AppState: Store.AppState,
  $,
  workspace: Hub.workspace,
  toggleCommandSidebar: Hub.toggleCommandSidebar,
  toggleSidebarGroup: Hub.toggleSidebarGroup,
  onRecordsDropdownNav: Hub.onRecordsDropdownNav,
  toggleExecTicker: Hub.toggleExecTicker,
  setExecEventLimit: Hub.setExecEventLimit,
  exportExecutiveBriefCsv: Hub.exportExecutiveBriefCsv,
  applyDashPreset: Hub.applyDashPreset,
  moveDashWidget: Hub.moveDashWidget,
  toggleDashWidgetCollapse: Hub.toggleDashWidgetCollapse,
  setFlipDate: Calc.setFlipDate,
  setDailyEntryMode: Sheet.setDailyEntryMode,
  syncFromFastField: Sheet.syncFromFastField,
  syncFastEvent0: Sheet.syncFastEvent0,
  autoCalcFastVpd: Sheet.autoCalcFastVpd,
  completeFastCheckIn: Sheet.completeFastCheckIn,
  setActiveTent: Sheet.setActiveTent,
  setTentZoneSlot: Sheet.setTentZoneSlot,
  autoFillTentDefault: Sheet.autoFillTentDefault,
  openTentPadPicker: Sheet.openTentPadPicker,
  closeTentPadPicker: Sheet.closeTentPadPicker,
  toggleVpdReferenceChart: Calc.toggleVpdReferenceChart,
  calculateDliFromPpfd: Calc.calculateDliFromPpfd,
  applyVpdPresetToReference: Calc.applyVpdPresetToReference,
  renderVpdReferenceChart: Calc.renderVpdReferenceChart,
  toggleEcConverterPanel: Calc.toggleEcConverterPanel,
  renderEcConverter: Calc.renderEcConverter,
  transferEcToDailyLog: Calc.transferEcToDailyLog,
  confirmEcOverwrite: Calc.confirmEcOverwrite,
  transferEcToNextBlankRow: Calc.transferEcToNextBlankRow,
  onResCalibChange: Calc.onResCalibChange,
  renderTopOffCalculator: Calc.renderTopOffCalculator,
  renderGhDosingCalculator: Calc.renderGhDosingCalculator,
  launchDiagnosticFromLog: Diag.launchDiagnosticFromLog,
  syncLogToDiagnostic: Diag.syncLogToDiagnostic,
  onDiagPlantChange: Diag.onDiagPlantChange,
  onDiagStageChange: Diag.onDiagStageChange,
  setDiagLoc: Diag.setDiagLoc,
  toggleDiagSym: Diag.toggleDiagSym,
  runDiagnostic: Diag.runDiagnostic,
  sendDiagnosisToLog: Diag.sendDiagnosisToLog,
  onAiVisionModeChange: Calc.onAiVisionModeChange,
  saveApiKeyLocal: Diag.saveApiKeyLocal,
  triggerDiagPicker: Diag.triggerDiagPicker,
  handleDiagBulkDrop: Diag.handleDiagBulkDrop,
  handleDiagMediaSelect: Diag.handleDiagMediaSelect,
  removeDiagPhotoItem: Diag.removeDiagPhotoItem,
  updateDiagPhotoAngle: Diag.updateDiagPhotoAngle,
  clearDiagMedia: Diag.clearDiagMedia,
  analyzeMediaWithAI: Diag.analyzeMediaWithAI,
  archiveAiDiagnosisToJournal: Diag.archiveAiDiagnosisToJournal,
  sendAiDiagnosisToLog: Diag.sendAiDiagnosisToLog,
  clearJournalSearch: JournalDB.clearJournalSearch,
  focusJournalEntry: JournalDB.focusJournalEntry,
  toggleCustomStrainForm: Strains.toggleCustomStrainForm,
  removeAllAutoflowerStrains: Strains.removeAllAutoflowerStrains,
  restoreHiddenBuiltinStrains: Strains.restoreHiddenBuiltinStrains,
  importStrainsJSON: Strains.importStrainsJSON,
  exportStrainsJSON: Strains.exportStrainsJSON,
  previewStrainRecognition: Strains.previewStrainRecognition,
  researchStrainWithAI: Strains.researchStrainWithAI,
  renderStrainEncyclopedia: Strains.renderStrainEncyclopedia,
  assignStrainToSlot: Strains.assignStrainToSlot,
  triageStrainInDiagnostics: Strains.triageStrainInDiagnostics,
  deleteStrainEntry: Strains.deleteStrainEntry,
  runHeaderToolAction: Reporting.runHeaderToolAction
});

Diag.loadSavedApiKey();
Hub.initDashDragAndDrop();
Diag.initDiagnostics();
const loaded = Store.load();
Sheet.render();
if (loaded) Store.save();
Hub.workspace('home');
