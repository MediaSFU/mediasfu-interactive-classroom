import JSZip from 'jszip';
import {
  CASE_STUDY_WORKBENCH_SCHEMA_VERSION,
  getCaseStudyScenario,
  validateCaseStudyScenario,
} from './caseStudyWorkbenchCatalog';
// Generated examples use a non-secret SDK shape; the application server owns
// room creation and joining. No website-only provisioning client is needed.
const MANAGED_CAPSULE_SDK_PLACEHOLDER = Object.freeze({
  apiUserName: 'managed-capsule',
  apiKey: 'managed-placeholder',
});

export const CASE_STUDY_REACT_PROJECT_SCHEMA_VERSION = '1.0.0';
export const CASE_STUDY_REACT_PROJECT_KIND = 'mediasfu-react-case-study-project';
export const CASE_STUDY_REACT_PROJECT_GENERATOR_VERSION = 'case-study-react-project-v1';
export const CASE_STUDY_REACT_PROJECT_STATUS = 'scaffold-unverified';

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

const BASE_FILE_ORDER = Object.freeze([
  'package.json',
  'README.md',
  'public/index.html',
  'src/index.js',
  'src/scenario.js',
  'src/App.jsx',
  'src/MediaSFURuntime.jsx',
  'src/styles.css',
]);
const HYBRID_SCENARIO_ID = 'hybrid-webrtc-hls-audience-v1';
const HYBRID_FILE_ORDER = Object.freeze([
  ...BASE_FILE_ORDER.slice(0, 6),
  'src/HybridPlaybackProtocolLab.jsx',
  'src/hybridPlaybackProtocol.js',
  ...BASE_FILE_ORDER.slice(6),
]);

const PRIVATE_VALUE = /(?:-----BEGIN [A-Z ]+PRIVATE KEY-----|(?:api[_-]?key|password|secret|token)\s*[:=]\s*['"][A-Za-z0-9_+/=-]{24,}['"]|(?:https?|wss?):\/\/[^\s'"`]+)/i;

function fnv1a32(value) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `fnv1a32:${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function byteLength(value) {
  return unescape(encodeURIComponent(value)).length;
}

function canonicalScenario(scenario) {
  if (!scenario || !IMPLEMENTED_SCENARIO_IDS.includes(scenario.id)) return null;
  const canonical = getCaseStudyScenario(scenario.id);
  return canonical === scenario && validateCaseStudyScenario(canonical).valid ? canonical : null;
}

function scenarioProjection(scenario) {
  return Object.freeze({
    schemaVersion: CASE_STUDY_WORKBENCH_SCHEMA_VERSION,
    id: scenario.id,
    title: scenario.title,
    summary: scenario.summary,
    executionStatus: CASE_STUDY_REACT_PROJECT_STATUS,
    roles: scenario.roles.map(({ id, title, capability, boundary }) => ({ id, title, capability, boundary })),
    steps: scenario.steps.map(({ id, actor, title, action, result, evidence, recovery, ownership }) => ({ id, actor, title, action, result, evidence, recovery, ownership })),
    controls: scenario.controls.map(({ id, label, detail, owner, status }) => ({ id, label, detail, owner, status })),
    evidence: scenario.evidence.map(({ id, label, source, status }) => ({ id, label, source, status })),
    teardown: [...scenario.teardown],
  });
}

const mediaRuntimeSource = `import React, { useCallback, useEffect, useRef } from 'react';
import {
  ModernMediasfuGeneric,
  PreJoinPage,
  clickAudio,
  clickScreenShare,
  clickVideo,
  confirmExit,
  createRoomOnMediaSFU,
  joinRoomOnMediaSFU,
} from 'mediasfu-reactjs';

export function mediaIsReady(parameters = {}) {
  const socket = parameters.socket;
  return Boolean(parameters.validated === true && parameters.roomName && parameters.member && socket?.connected === true && typeof socket.emit === 'function');
}

export default function MediaSFURuntime({ session, sourceParameters, onSourceParameters, onControls, onError }) {
  const parametersRef = useRef(sourceParameters);
  const exitPromiseRef = useRef(null);
  const joinedRef = useRef(false);
  parametersRef.current = sourceParameters;
  if (mediaIsReady(sourceParameters)) joinedRef.current = true;

  const currentParameters = useCallback(() => parametersRef.current?.getUpdatedAllParams?.() || parametersRef.current || {}, []);
  const runControl = useCallback(async (method) => {
    const parameters = currentParameters();
    if (!mediaIsReady(parameters)) return { ok: false, error: 'MediaSFU has not validated this room yet.' };
    try {
      await method({ parameters });
      return { ok: true };
    } catch (cause) {
      const error = cause?.message || 'The MediaSFU control failed.';
      onError(error);
      return { ok: false, error };
    }
  }, [currentParameters, onError]);

  const leaveOrEnd = useCallback(() => {
    if (exitPromiseRef.current) return exitPromiseRef.current;
    const parameters = currentParameters();
    if (!mediaIsReady(parameters)) return Promise.resolve({ ok: false, error: 'Room exit is unavailable until signaling is ready.' });
    exitPromiseRef.current = Promise.resolve(confirmExit({
      socket: parameters.socket,
      localSocket: parameters.localSocket,
      member: parameters.member,
      roomName: parameters.roomName,
      ban: false,
    })).then(() => ({ ok: true })).catch((cause) => ({ ok: false, error: cause?.message || 'The semantic room exit failed.' }));
    return exitPromiseRef.current.then((result) => {
      if (!result.ok) exitPromiseRef.current = null;
      return result;
    });
  }, [currentParameters]);

  useEffect(() => {
    onControls({
      toggleMic: () => runControl(clickAudio),
      toggleCamera: () => runControl(clickVideo),
      toggleScreen: () => runControl(clickScreenShare),
      leaveOrEnd,
    });
    return () => onControls(null);
  }, [leaveOrEnd, onControls, runControl]);

  useEffect(() => () => {
    if (joinedRef.current) void leaveOrEnd();
  }, [leaveOrEnd]);

  return <div className="sdk-runtime" aria-hidden="true">
    <ModernMediasfuGeneric
      PrejoinPage={PreJoinPage}
      returnUI={false}
      connectMediaSFU
      credentials={session.credentials}
      noUIPreJoinOptions={session.joinOptions}
      createMediaSFURoom={session.roomAdapter || createRoomOnMediaSFU}
      joinMediaSFURoom={session.roomAdapter || joinRoomOnMediaSFU}
      sourceParameters={sourceParameters}
      updateSourceParameters={onSourceParameters}
    />
  </div>;
}
`;

const appSource = `import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import scenario from './scenario';
import MediaSFURuntime, { mediaIsReady } from './MediaSFURuntime';
import './styles.css';

const MANAGED_SDK_PLACEHOLDER = Object.freeze(${JSON.stringify(MANAGED_CAPSULE_SDK_PLACEHOLDER)});

function roomOptions(role, displayName, roomName) {
  return role === 'participant'
    ? { action: 'join', meetingID: roomName.trim(), userName: displayName.trim() || 'Participant' }
    : { action: 'create', userName: displayName.trim() || 'Host', eventType: 'conference', capacity: 10, duration: 15 };
}

function managedAdapter() {
  const adapter = globalThis.MediaSFUManagedRoomAdapter;
  if (typeof adapter !== 'function') throw new Error('Install a server-owned Managed room adapter before using Managed mode.');
  return adapter;
}

async function authenticatedByoSession(joinOptions) {
  const adapter = globalThis.MediaSFUAuthenticatedByoSessionAdapter;
  if (typeof adapter !== 'function') {
    throw new Error('Sign in through the host application before using an account-backed BYO profile.');
  }
  const grant = await adapter({ joinOptions });
  const expiresAt = Date.parse(grant?.expiresAt || '');
  if (
    !grant?.credentials?.apiUserName
    || !grant?.credentials?.apiKey
    || typeof grant?.revoke !== 'function'
    || !Number.isFinite(expiresAt)
    || expiresAt <= Date.now()
    || expiresAt > Date.now() + (15 * 60 * 1000)
  ) {
    throw new Error('The authenticated Studio adapter returned an invalid short-lived BYO lease.');
  }
  let revoked = false;
  return {
    credentials: grant.credentials,
    roomAdapter: grant.roomAdapter,
    joinOptions,
    revoke: async () => {
      if (revoked) return;
      revoked = true;
      await grant.revoke();
    },
  };
}

export default function App() {
  const [mode, setMode] = useState('guide');
  const [role, setRole] = useState('host');
  const [displayName, setDisplayName] = useState('Host');
  const [roomName, setRoomName] = useState('');
  const [session, setSession] = useState(null);
  const [sourceParameters, setSourceParameters] = useState({});
  const [controls, setControls] = useState(null);
  const [error, setError] = useState('');
  const [activeRoleId, setActiveRoleId] = useState(scenario.roles[0]?.id || '');
  const [activeStepId, setActiveStepId] = useState(scenario.steps[0]?.id || '');
  const leavingRef = useRef(false);
  const ready = mediaIsReady(sourceParameters);
  const activeRole = useMemo(() => scenario.roles.find((item) => item.id === activeRoleId) || scenario.roles[0], [activeRoleId]);
  const activeStep = useMemo(() => scenario.steps.find((item) => item.id === activeStepId) || scenario.steps[0], [activeStepId]);

  const start = useCallback(async () => {
    if (mode === 'guide' || session) return;
    if (role === 'participant' && !roomName.trim()) return setError('Enter the host room name before joining.');
    try {
      setError('');
      const joinOptions = roomOptions(role, displayName, roomName);
      setSession(mode === 'byo'
        ? await authenticatedByoSession(joinOptions)
        : { credentials: MANAGED_SDK_PLACEHOLDER, roomAdapter: managedAdapter(), joinOptions });
    } catch (cause) {
      setError(cause?.message || 'The selected runtime adapter is unavailable.');
    }
  }, [displayName, mode, role, roomName, session]);

  const leaveOrEnd = useCallback(async () => {
    if (!controls || leavingRef.current) return;
    leavingRef.current = true;
    const result = await controls.leaveOrEnd();
    if (result.ok) {
      await session?.revoke?.();
      setSession(null);
      setControls(null);
      setSourceParameters({});
    } else setError(result.error || 'The room exit was not confirmed.');
    leavingRef.current = false;
  }, [controls, session]);

  useEffect(() => () => {
    void session?.revoke?.();
  }, [session]);

  return <main className="app-shell">
    <header className="hero"><p className="eyebrow">MediaSFU React case study</p><h1>{scenario.title}</h1><p>{scenario.summary}</p><strong>{scenario.executionStatus}: connect your authenticated backend adapter before starting a room.</strong></header>
    <section className="card" aria-labelledby="role-map-title"><h2 id="role-map-title">Choose a role</h2>
      <div className="choice-grid">{scenario.roles.map((item) => <button type="button" key={item.id} aria-pressed={item.id === activeRole?.id} onClick={() => setActiveRoleId(item.id)}>{item.title}</button>)}</div>
      {activeRole ? <article className="detail-card"><h3>{activeRole.title}</h3><p>{activeRole.capability}</p><p><strong>Boundary:</strong> {activeRole.boundary}</p></article> : null}
    </section>
    <section className="card" aria-labelledby="flow-title"><h2 id="flow-title">Follow the complete flow</h2>
      <ol className="step-list">{scenario.steps.map((item, index) => <li key={item.id}><button type="button" aria-pressed={item.id === activeStep?.id} onClick={() => setActiveStepId(item.id)}><span>{index + 1}</span>{item.title}</button></li>)}</ol>
      {activeStep ? <article className="detail-card" aria-live="polite"><p className="eyebrow">{activeStep.actor}</p><h3>{activeStep.title}</h3><p>{activeStep.action}</p><p><strong>Result:</strong> {activeStep.result}</p><p><strong>Evidence:</strong> {activeStep.evidence}</p><p><strong>Recovery:</strong> {activeStep.recovery}</p></article> : null}
    </section>
    <section className="card" aria-labelledby="scenario-controls-title"><h2 id="scenario-controls-title">Scenario controls and ownership</h2>
      <div className="scenario-grid">{scenario.controls.map((item) => <article className="detail-card" key={item.id}><h3>{item.label}</h3><p>{item.detail}</p><p><strong>Owner:</strong> {item.owner}</p><span className="status-pill">{item.status}</span></article>)}</div>
    </section>
    <section className="card" aria-label="Runtime boundary"><h2>Optional runtime</h2>
      <label>Mode<select value={mode} disabled={Boolean(session)} onChange={(event) => setMode(event.target.value)}><option value="guide">Guide only</option><option value="byo">Authenticated BYO profile</option><option value="managed">Managed server adapter</option></select></label>
      <label>Room role<select value={role} disabled={Boolean(session)} onChange={(event) => setRole(event.target.value)}><option value="host">Host</option><option value="participant">Participant</option></select></label>
      <label>Display name<input value={displayName} disabled={Boolean(session)} onChange={(event) => setDisplayName(event.target.value)} /></label>
      {role === 'participant' ? <label>Room name<input value={roomName} disabled={Boolean(session)} onChange={(event) => setRoomName(event.target.value)} /></label> : null}
      {mode === 'byo' ? <p>BYO requires a signed-in host session and <code>globalThis.MediaSFUAuthenticatedByoSessionAdapter</code>. It must return a revocable lease that expires within 15 minutes; this project never asks visitors to type owner credentials.</p> : null}
      {mode === 'managed' ? <p>Managed mode requires <code>globalThis.MediaSFUManagedRoomAdapter</code>; owner credentials stay on your server.</p> : null}
      {!session ? <button type="button" disabled={mode === 'guide'} onClick={start}>{role === 'host' ? 'Create and join room' : 'Join room'}</button> : <button type="button" onClick={leaveOrEnd}>{role === 'host' ? 'End room' : 'Leave room'}</button>}
      <p role="status">{session ? (ready ? 'MediaSFU controls are ready.' : 'Connecting to MediaSFU.') : 'No room session is active.'}</p>{error ? <p role="alert">{error}</p> : null}
    </section>
    <section className="card"><h2>Media controls</h2><div className="controls"><button disabled={!ready} onClick={() => controls?.toggleMic()}>Microphone</button><button disabled={!ready} onClick={() => controls?.toggleCamera()}>Camera</button><button disabled={!ready} onClick={() => controls?.toggleScreen()}>Screen share</button></div></section>
    <section className="card" aria-labelledby="evidence-title"><h2 id="evidence-title">Evidence and teardown contract</h2>
      <div className="scenario-grid">{scenario.evidence.map((item) => <article className="detail-card" key={item.id}><h3>{item.label}</h3><p>{item.source}</p><span className="status-pill">{item.status}</span></article>)}</div>
      <ol className="teardown-list">{scenario.teardown.map((item) => <li key={item}>{item}</li>)}</ol>
    </section>
    {session ? <MediaSFURuntime session={session} sourceParameters={sourceParameters} onSourceParameters={setSourceParameters} onControls={setControls} onError={setError} /> : null}
  </main>;
}
`;

const stylesSource = `.app-shell{max-width:1080px;margin:0 auto;padding:32px;color:#13203a;font-family:Inter,system-ui,sans-serif}.hero{padding:32px;border-radius:24px;background:linear-gradient(135deg,#f2f6ff,#f7edff)}.eyebrow{text-transform:uppercase;letter-spacing:.12em;font-weight:800;color:#5b36a8}.card{display:grid;gap:14px;margin:20px 0;padding:24px;border:1px solid #d9deea;border-radius:18px;background:#fff}.choice-grid,.scenario-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px}.choice-grid button[aria-pressed=true],.step-list button[aria-pressed=true]{border-color:#5b36a8;background:#f1ebff;color:#321767}.step-list,.teardown-list{display:grid;gap:10px;padding-left:24px}.step-list button{display:flex;align-items:center;gap:10px;width:100%;text-align:left}.step-list button span{display:grid;place-items:center;min-width:28px;height:28px;border-radius:50%;background:#edf1fa}.detail-card{padding:16px;border:1px solid #e2e6f0;border-radius:14px;background:#fafbff}.detail-card h3,.detail-card p{margin:0 0 8px}.status-pill{display:inline-flex;width:max-content;padding:4px 8px;border-radius:999px;background:#edf1fa;font-size:.85rem;font-weight:800}label{display:grid;gap:6px;font-weight:700}input,select,button{font:inherit;padding:10px 12px}.controls{display:flex;gap:8px;flex-wrap:wrap}button{width:max-content;cursor:pointer}button:disabled{cursor:not-allowed;opacity:.5}.sdk-runtime{display:none}[role=alert]{color:#9f1d1d;font-weight:700}@media(max-width:640px){.app-shell{padding:16px}.hero,.card{padding:20px}.choice-grid,.scenario-grid{grid-template-columns:1fr}}`;

const hybridPlaybackProtocolSource = `export const MAX_ACTIVE_GUESTS = 2;
export const DRIFT_BUDGET_SECONDS = 1.5;
const ACTIONS = Object.freeze(['play', 'pause', 'seek', 'follow-live']);
export function createProtocolState() { return Object.freeze({ activeStage: Object.freeze({ live: true, guestIds: Object.freeze(['guest-a', 'guest-b']), playheadAffected: false }), command: Object.freeze({ version: 0, action: 'follow-live', targetSeconds: 120 }), viewers: Object.freeze([{ id: 'hls-a', transport: 'hls', seconds: 118.2 }, { id: 'hls-b', transport: 'hls', seconds: 121.1 }, { id: 'webrtc-observer', transport: 'receive-only-webrtc', seconds: 120.2 }]), evidence: Object.freeze([]) }); }
export function issueProtocolCommand(state, request) { if (!state || request?.expectedVersion !== state.command.version || !ACTIONS.includes(request?.action)) return null; const targetSeconds = request.action === 'follow-live' ? 120 : request.targetSeconds; if (!Number.isFinite(targetSeconds) || targetSeconds < 0 || targetSeconds > 14400) return null; const version = state.command.version + 1; const viewers = state.viewers.map((viewer) => { const drift = Number((viewer.seconds - targetSeconds).toFixed(1)); const corrected = Math.abs(drift) > DRIFT_BUDGET_SECONDS; return Object.freeze({ ...viewer, seconds: corrected ? targetSeconds : viewer.seconds, commandVersion: version, drift, correction: corrected ? 'seek-to-authoritative-playhead' : 'none' }); }); return Object.freeze({ ...state, activeStage: Object.freeze({ ...state.activeStage, live: true, playheadAffected: false }), command: Object.freeze({ version, action: request.action, targetSeconds }), viewers: Object.freeze(viewers), evidence: Object.freeze([...state.evidence, Object.freeze({ version, passiveAcknowledgements: viewers.length, activeStageUnaffected: true })]) }); }
`;

const hybridPlaybackLabSource = `import React, { useState } from 'react';
import { createProtocolState, issueProtocolCommand } from './hybridPlaybackProtocol';
export default function HybridPlaybackProtocolLab() { const [state, setState] = useState(createProtocolState); const issue = (action, targetSeconds = state.command.targetSeconds) => { const next = issueProtocolCommand(state, { expectedVersion: state.command.version, action, targetSeconds }); if (next) setState(next); }; const latest = state.evidence[state.evidence.length - 1]; return <section className="card" aria-labelledby="hybrid-lab-title"><p className="eyebrow">Interactive protocol proof</p><h2 id="hybrid-lab-title">Active WebRTC stage + synchronized passive audience</h2><p>This deterministic model starts no room, media, HLS, or egress. Replace it with observed adapter evidence during deployment acceptance.</p><div className="scenario-grid"><article className="detail-card"><h3>Active stage remains live</h3><p>Host + Guest A + Guest B. Passive playhead commands never seek active speakers.</p></article>{state.viewers.map((viewer) => <article className="detail-card" key={viewer.id}><h3>{viewer.id}</h3><p>{viewer.transport} · {viewer.seconds.toFixed(1)}s</p><span className="status-pill">{viewer.correction || 'awaiting command'}</span></article>)}</div><div className="controls"><button type="button" onClick={() => issue('pause')}>Pause passive cohort</button><button type="button" onClick={() => issue('seek', state.command.targetSeconds + 30)}>Seek passive cohort +30s</button><button type="button" onClick={() => issue('follow-live')}>Return passive cohort live</button></div><p role="status">{latest ? 'Command v' + latest.version + ': ' + latest.passiveAcknowledgements + ' passive acknowledgements; active stage unaffected.' : 'No cohort command issued.'}</p></section>; }
`;

function appSourceFor(scenario) {
  if (scenario.id !== HYBRID_SCENARIO_ID) return appSource;
  return appSource
    .replace("import './styles.css';", "import HybridPlaybackProtocolLab from './HybridPlaybackProtocolLab';\nimport './styles.css';")
    .replace('    <section className="card" aria-labelledby="evidence-title">', '    <HybridPlaybackProtocolLab />\n    <section className="card" aria-labelledby="evidence-title">');
}

function fileSources(scenario) {
  const data = scenarioProjection(scenario);
  const sources = {
    'package.json': JSON.stringify({ name: `mediasfu-${scenario.id}`, private: true, version: '0.0.0', scripts: { start: 'react-scripts start', build: 'react-scripts build', test: 'react-scripts test' }, dependencies: { react: '^18.2.0', 'react-dom': '^18.2.0', 'react-scripts': '^5.0.1', 'mediasfu-reactjs': '^4.3.1' } }, null, 2) + '\n',
    'README.md': `# ${scenario.title}\n\nA React guide for ${scenario.title.toLowerCase()}.\n\nStatus: **${CASE_STUDY_REACT_PROJECT_STATUS}**. This downloadable guide starts without a room session; use the runnable classroom application in the parent repository for its complete proxy and invitation flow. BYO requires the host application to authenticate its user and inject a short-lived, revocable \`globalThis.MediaSFUAuthenticatedByoSessionAdapter\`; Managed requires a server-owned \`globalThis.MediaSFUManagedRoomAdapter\`. Keep reusable API credentials on your server, never in source, a URL, or browser storage.\n\nRun \`npm install\` and \`npm start\`. Before deployment, validate create, join, two-way WebRTC media, controls, participant leave, host end, reconnect, lease revocation, and teardown against your backend. This generated project supports React only.\n`,
    'public/index.html': '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>MediaSFU case study</title></head><body><noscript>JavaScript is required.</noscript><div id="root"></div></body></html>\n',
    'src/index.js': "import React from 'react';\nimport { createRoot } from 'react-dom/client';\nimport App from './App';\n\ncreateRoot(document.getElementById('root')).render(<React.StrictMode><App /></React.StrictMode>);\n",
    'src/scenario.js': `const scenario = Object.freeze(${JSON.stringify(data, null, 2)});\n\nexport default scenario;\n`,
    'src/App.jsx': appSourceFor(scenario),
    'src/MediaSFURuntime.jsx': mediaRuntimeSource,
    'src/styles.css': stylesSource + '\n',
  };
  if (scenario.id === HYBRID_SCENARIO_ID) {
    sources['src/HybridPlaybackProtocolLab.jsx'] = hybridPlaybackLabSource;
    sources['src/hybridPlaybackProtocol.js'] = hybridPlaybackProtocolSource;
  }
  return Object.freeze(sources);
}

export function createCaseStudyReactProjectExport(scenario) {
  const canonical = canonicalScenario(scenario);
  if (!canonical) return null;
  const sources = fileSources(canonical);
  if (Object.values(sources).some((source) => PRIVATE_VALUE.test(source))) return null;
  const fileOrder = canonical.id === HYBRID_SCENARIO_ID ? HYBRID_FILE_ORDER : BASE_FILE_ORDER;
  const files = fileOrder.map((path) => Object.freeze({ path, source: sources[path], bytes: byteLength(sources[path]), integrity: fnv1a32(sources[path]) }));
  return Object.freeze({
    available: true,
    filename: `${canonical.id}.react-project.zip`,
    document: Object.freeze({
      schemaVersion: CASE_STUDY_REACT_PROJECT_SCHEMA_VERSION,
      kind: CASE_STUDY_REACT_PROJECT_KIND,
      generatorVersion: CASE_STUDY_REACT_PROJECT_GENERATOR_VERSION,
      status: CASE_STUDY_REACT_PROJECT_STATUS,
      scenario: Object.freeze({ id: canonical.id, schemaVersion: CASE_STUDY_WORKBENCH_SCHEMA_VERSION }),
      files: Object.freeze(files),
    }),
  });
}

export function validateCaseStudyReactProjectExport(candidate, scenario) {
  const canonical = canonicalScenario(scenario);
  if (!canonical || !candidate || candidate.available !== true) return false;
  const expected = createCaseStudyReactProjectExport(canonical);
  if (!expected || JSON.stringify(candidate) !== JSON.stringify(expected)) return false;
  return candidate.document.files.every((file) => !PRIVATE_VALUE.test(file.source));
}

export async function createCaseStudyReactProjectArchive(projectExport, scenario, outputType = 'blob') {
  if (!['blob', 'uint8array'].includes(outputType) || !validateCaseStudyReactProjectExport(projectExport, scenario)) {
    throw new Error('React case-study project export must exactly match the canonical scaffold.');
  }
  const zip = new JSZip();
  projectExport.document.files.forEach((file) => zip.file(file.path, file.source, { createFolders: false }));
  zip.file('mediasfu-project.json', JSON.stringify({
    schemaVersion: projectExport.document.schemaVersion,
    kind: projectExport.document.kind,
    generatorVersion: projectExport.document.generatorVersion,
    status: projectExport.document.status,
    scenario: projectExport.document.scenario,
    files: projectExport.document.files.map(({ path, bytes, integrity }) => ({ path, bytes, integrity })),
  }, null, 2) + '\n');
  return zip.generateAsync({ type: outputType, mimeType: 'application/zip', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}
