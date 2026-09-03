import {
  CASE_STUDY_WORKBENCH_SCHEMA_VERSION,
  getCaseStudyScenario,
  validateCaseStudyScenario,
} from './caseStudyWorkbenchCatalog';

export const CASE_STUDY_GUIDE_ARTIFACT_SCHEMA_VERSION = 1;
export const CASE_STUDY_GUIDE_ARTIFACT_GENERATOR_VERSION = 'case-study-react-reference-v1';

const IMPLEMENTED_SCENARIO_IDS = Object.freeze([
  'vertical-creator-live-v1',
  'broadcast-control-room-v1',
  'customer-support-handoff-v1',
  'community-live-chat-v1',
  'interactive-classroom-v1',
  'remote-podcast-v1',
  'watch-together-v1',
  'hybrid-webrtc-hls-audience-v1',
]);

const UNSAFE_ARTIFACT_TEXT = /(?:https?|wss?|ssh|scp|sftp):\/\/|\b(?:fetch|xmlhttprequest|websocket|eval|import\s*\(|require\s*\(|navigator\.|window\.|document\.|process\.)\b/i;

function fnv1a32(value) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function toPascalCase(value) {
  return value.split('-').map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join('');
}

function artifactSourceFor(scenario) {
  const roles = scenario.roles.map((role) => `  '${role.id}',`).join('\n');
  const steps = scenario.steps.map((step) => `  '${step.id}',`).join('\n');
  const evidence = scenario.evidence.map((item) => `  '${item.id}',`).join('\n');
  const identifier = toPascalCase(scenario.id.replace(/-v\d+$/, ''));
  return [
    '/**',
    ' * MediaSFU guide-only React reference artifact.',
    ' * This is static reference data: it does not connect, request media, execute adapters, or provision a room.',
    ` * Scenario: ${scenario.id}`,
    ` * Source schema: mediasfu-guide-only-case-study@${CASE_STUDY_WORKBENCH_SCHEMA_VERSION}`,
    ` * Generator: ${CASE_STUDY_GUIDE_ARTIFACT_GENERATOR_VERSION}`,
    ' */',
    '',
    `export const ${identifier}GuideReference = Object.freeze({`,
    `  scenarioId: '${scenario.id}',`,
    `  title: '${scenario.title.replace(/'/g, "\\'")}',`,
    "  mode: 'guide-only',",
    '  runnable: false,',
    "  adapterStatus: 'unbound',",
    '  roles: Object.freeze([',
    roles,
    '  ]),',
    '  steps: Object.freeze([',
    steps,
    '  ]),',
    '  evidence: Object.freeze([',
    evidence,
    '  ]),',
    "  teardown: 'Observe the selected lifecycle before closure; adapters remain application-owned and unbound.',",
    '});',
    '',
  ].join('\n');
}

function isCanonicalImplementedScenario(scenario) {
  if (!scenario || !IMPLEMENTED_SCENARIO_IDS.includes(scenario.id)) return false;
  const canonical = getCaseStudyScenario(scenario.id);
  return canonical === scenario && validateCaseStudyScenario(scenario).valid;
}

export function createCaseStudyReactGuideArtifact(scenario) {
  if (!isCanonicalImplementedScenario(scenario)) return null;
  const source = artifactSourceFor(scenario);
  if (UNSAFE_ARTIFACT_TEXT.test(source)) return null;
  const integrity = `fnv1a32:${fnv1a32(source)}`;
  return Object.freeze({
    schemaVersion: CASE_STUDY_GUIDE_ARTIFACT_SCHEMA_VERSION,
    kind: 'mediasfu-guide-only-react-reference-artifact',
    language: 'tsx',
    fileName: `${scenario.id}.guide-reference.tsx`,
    scenarioId: scenario.id,
    source,
    integrity,
    provenance: Object.freeze({
      scenarioSchemaVersion: CASE_STUDY_WORKBENCH_SCHEMA_VERSION,
      generatorVersion: CASE_STUDY_GUIDE_ARTIFACT_GENERATOR_VERSION,
      canonical: true,
      networked: false,
      runnable: false,
    }),
  });
}

export function validateCaseStudyReactGuideArtifact(artifact, scenario) {
  if (!artifact || !isCanonicalImplementedScenario(scenario)) return false;
  const expected = createCaseStudyReactGuideArtifact(scenario);
  if (!expected || JSON.stringify(artifact) !== JSON.stringify(expected)) return false;
  return !UNSAFE_ARTIFACT_TEXT.test(artifact.source);
}

export function isCaseStudyGuideArtifactCopyable(artifact, scenario) {
  return validateCaseStudyReactGuideArtifact(artifact, scenario);
}

export function createCaseStudyReactGuideArtifactDownload(artifact, scenario) {
  if (!validateCaseStudyReactGuideArtifact(artifact, scenario)) return null;
  return Object.freeze({
    fileName: artifact.fileName,
    mimeType: 'text/typescript;charset=utf-8',
    source: artifact.source,
  });
}
