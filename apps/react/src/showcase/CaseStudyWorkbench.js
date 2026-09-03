import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  VERTICAL_CREATOR_LIVE_SCENARIO,
  validateCaseStudyScenario,
} from './caseStudyWorkbenchCatalog';
import {
  createCaseStudyReactGuideArtifactDownload,
  createCaseStudyReactGuideArtifact,
  isCaseStudyGuideArtifactCopyable,
} from './caseStudyGuideArtifacts';
import {
  createCaseStudyReactProjectArchive,
  createCaseStudyReactProjectExport,
  validateCaseStudyReactProjectExport,
} from './caseStudyReactProjects';
import { HYBRID_WEBRTC_HLS_SCENARIO_ID } from './hybridWebrtcHlsScenario';
import HybridPlaybackProtocolLab from './HybridPlaybackProtocolLab';
import './CaseStudyWorkbench.css';

const PANEL_IDS = Object.freeze(['flow', 'topology', 'evidence', 'teardown', 'artifacts']);
const ROLE_TO_TOPOLOGY_NODE = Object.freeze({ creator: 'creator', cohost: 'adapters', moderator: 'adapters', audience: 'audience', producer: 'program', director: 'program', host: 'live', guest: 'green-room', viewer: 'live', customer: 'waiting', 'bot-triage': 'intake', agent: 'support-room', specialist: 'handoff', supervisor: 'resolution', observer: 'resolution', speaker: 'stage', listener: 'audience', 'community-manager': 'community', instructor: 'live-lecture', 'co-instructor': 'live-lecture', student: 'lobby', facilitator: 'breakouts', interpreter: 'live-lecture', 'active-guest': 'stage', 'passive-viewer': 'passive-audience', 'sync-operator': 'clock-authority', 'egress-operator': 'hls-egress', 'experiment-observer': 'proof-harness' });

function topologyNodeForRole(role, topology) {
  const scenarioSpecific = { host: 'stage', cohost: 'stage', moderator: 'moderation', observer: 'lobby' }[role];
  if (scenarioSpecific && topology?.nodes?.some((node) => node.id === scenarioSpecific)) return scenarioSpecific;
  const mapped = ROLE_TO_TOPOLOGY_NODE[role] || 'adapters';
  if (topology?.nodes?.some((node) => node.id === mapped)) return mapped;
  if (topology?.nodes?.some((node) => node.id === 'adapters')) return 'adapters';
  return topology?.nodes?.[0]?.id || mapped;
}

function BoundaryBadge({ value }) {
  return <span className={`case-workbench__badge case-workbench__badge--${value}`}>{value.replace(/-/g, ' ')}</span>;
}

function ScenarioTopology({ topology, activeNodeId, activeRole }) {
  const selectedNodeId = activeNodeId || topologyNodeForRole(activeRole, topology);
  return (
    <div className="case-workbench__topology" aria-label="Guide topology">
      <div className="case-workbench__topology-lines" aria-hidden="true"><i /><i /><i /></div>
      {topology.nodes.map((node) => (
        <div key={node.id} data-testid={`case-workbench-topology-node-${node.id}`} className={`case-workbench__topology-node ${node.id === selectedNodeId ? 'is-active' : ''}`}>
          <strong>{node.label}</strong><span>{node.state}</span>
        </div>
      ))}
    </div>
  );
}

function ArtifactSlot({ artifact: originalArtifact, scenario }) {
  const generatedArtifact = originalArtifact.platform === 'react' ? createCaseStudyReactGuideArtifact(scenario) : null;
  const projectExport = generatedArtifact ? createCaseStudyReactProjectExport(scenario) : null;
  const copyable = isCaseStudyGuideArtifactCopyable(generatedArtifact, scenario);
  const projectExportable = validateCaseStudyReactProjectExport(projectExport, scenario);
  const [copyState, setCopyState] = useState('idle');
  const [projectState, setProjectState] = useState('idle');
  const copyReference = async () => {
    if (!copyable || !isCaseStudyGuideArtifactCopyable(generatedArtifact, scenario) || !navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(generatedArtifact.source);
      setCopyState('copied');
    } catch {
      setCopyState('unavailable');
    }
  };
  const exportReference = () => {
    const download = createCaseStudyReactGuideArtifactDownload(generatedArtifact, scenario);
    if (!download || typeof URL?.createObjectURL !== 'function') return;
    const objectUrl = URL.createObjectURL(new Blob([download.source], { type: download.mimeType }));
    try {
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = download.fileName;
      anchor.rel = 'noopener';
      anchor.click();
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  };
  const exportProject = async () => {
    if (!projectExportable || !validateCaseStudyReactProjectExport(projectExport, scenario) || typeof URL?.createObjectURL !== 'function') return;
    setProjectState('preparing');
    try {
      const archive = await createCaseStudyReactProjectArchive(projectExport, scenario, 'blob');
      const objectUrl = URL.createObjectURL(archive);
      try {
        const anchor = document.createElement('a');
        anchor.href = objectUrl;
        anchor.download = projectExport.filename;
        anchor.rel = 'noopener';
        anchor.click();
        setProjectState('exported');
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    } catch {
      setProjectState('unavailable');
    }
  };
  const artifact = generatedArtifact ? { ...originalArtifact, preview: generatedArtifact.source } : originalArtifact;
  const isReactReference = artifact.platform === 'react' && artifact.preview;
  return (
    <article className="case-workbench__artifact" aria-labelledby={`${artifact.id}-title`}>
      <header><span className="case-workbench__artifact-platform">{artifact.platform}</span><BoundaryBadge value={artifact.state} /></header>
      <h4 id={`${artifact.id}-title`}>{artifact.label}</h4>
      {isReactReference ? <pre aria-label="React reference preview"><code>{artifact.preview}</code></pre> : <p>Reserved metadata slot. The shared guide contract can be replicated here after that SDK’s adapter surface is verified.</p>}
      <div className="case-workbench__artifact-actions" aria-label={`${artifact.label} actions`}>
        {generatedArtifact ? <button type="button" onClick={copyReference} disabled={!copyable} title={copyable ? 'Copy the deterministic guide-only reference text.' : 'The canonical artifact validation failed closed.'}>{copyState === 'copied' ? 'React reference copied' : copyState === 'unavailable' ? 'Clipboard unavailable' : 'Copy React reference'}</button> : <button type="button" disabled title="A verified generator adapter is required before copying code.">Copy slot reserved</button>}
        {generatedArtifact ? <button type="button" onClick={exportReference} disabled={!copyable} title={copyable ? 'Download the deterministic guide-only TSX reference.' : 'The canonical artifact validation failed closed.'}>Export React reference</button> : <button type="button" disabled title="A verified generator adapter is required before exporting code.">Export slot reserved</button>}
        {generatedArtifact ? <button type="button" onClick={exportProject} disabled={!projectExportable || projectState === 'preparing'} title={projectExportable ? 'Download a deterministic React starter with the ModernMediasfuGeneric headless boundary.' : 'The canonical project validation failed closed.'}>{projectState === 'preparing' ? 'Preparing React project' : projectState === 'exported' ? 'React project exported' : projectState === 'unavailable' ? 'React project unavailable' : 'Export React project'}</button> : null}
      </div>
      {generatedArtifact ? <p className="case-workbench__artifact-note">The project starts in guide mode, keeps BYO values in memory, and requires an injected server-owned adapter for Managed mode. Status: scaffold-unverified.</p> : null}
    </article>
  );
}

export function CaseStudyWorkbench({ scenario = VERTICAL_CREATOR_LIVE_SCENARIO, embedded = false }) {
  const validation = useMemo(() => validateCaseStudyScenario(scenario), [scenario]);
  const canonical = validation.valid ? scenario : null;
  const [panel, setPanel] = useState('flow');
  const [activeStep, setActiveStep] = useState(() => canonical?.steps?.[0]?.id || '');
  const [activeRole, setActiveRole] = useState(() => canonical?.roles?.[0]?.id || '');
  const panelTabs = useRef({});
  const activeTopologyNode = topologyNodeForRole(activeRole, canonical?.topology);

  useEffect(() => {
    if (!canonical) return;
    setActiveStep(canonical.steps[0].id);
    setActiveRole(canonical.roles[0].id);
  }, [canonical]);

  const selectPanel = (nextPanel) => {
    setPanel(nextPanel);
    panelTabs.current[nextPanel]?.focus();
  };
  const onPanelKeyDown = (event, currentPanel) => {
    const currentIndex = PANEL_IDS.indexOf(currentPanel);
    let nextIndex = currentIndex;
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % PANEL_IDS.length;
    else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + PANEL_IDS.length) % PANEL_IDS.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = PANEL_IDS.length - 1;
    else return;
    event.preventDefault();
    selectPanel(PANEL_IDS[nextIndex]);
  };

  if (!canonical) {
    return (
      <section className="case-workbench" aria-labelledby="case-workbench-unavailable-title" data-testid="case-study-workbench">
        <p className="capsule-kicker">Case study workbench</p>
        <h2 id="case-workbench-unavailable-title">Case study unavailable</h2>
        <p className="case-workbench__notice" role="status">The requested scenario did not match the canonical guide-only contract, so no scenario is rendered.</p>
      </section>
    );
  }

  const step = canonical.steps.find((item) => item.id === activeStep) || canonical.steps[0];
  const workbenchId = `case-workbench-${canonical.id}`;
  return (
    <section className="case-workbench" aria-labelledby={`${workbenchId}-title`} data-testid="case-study-workbench">
      <header className="case-workbench__hero">
        <div>
          <p className="capsule-kicker">{canonical.eyebrow}</p>
          <h2 id={`${workbenchId}-title`}>{embedded ? `Technical workbench · ${canonical.title}` : canonical.title}</h2>
          <p>{canonical.summary}</p>
        </div>
        <aside className="case-workbench__truth" aria-label="Scenario execution boundary">
          <strong>Guide-only contract</strong>
          <span>Non-runnable · local data · adapters unbound</span>
          <small>No room is provisioned, no media is requested, and no browser or remote action is attempted.</small>
        </aside>
      </header>

      <ol className="case-workbench__journey" aria-label="Start-to-outcome flow">
        {canonical.journey.map((item, index) => <li key={item.id}><span>{index + 1}</span><strong>{item.label}</strong><p>{item.detail}</p></li>)}
      </ol>

      <section className="case-workbench__mapping" aria-labelledby={`${workbenchId}-mapping-title`}>
        <div className="case-workbench__section-heading"><p className="capsule-kicker">Build translation</p><h3 id={`${workbenchId}-mapping-title`}>Start with X → MediaSFU primitives Y → outcome Z</h3></div>
        <div className="case-workbench__mapping-grid">
          {canonical.primitiveMap.map((item) => <article key={item.start}><span>Start with</span><strong>{item.start}</strong><b>→</b><span>MediaSFU primitives</span><code>{item.primitive}</code><b>→</b><span>Outcome</span><strong>{item.outcome}</strong><p>Refine: {item.refinement}</p></article>)}
        </div>
      </section>

      <div className="case-workbench__control-deck">
        <section aria-labelledby={`${workbenchId}-roles-title`}>
          <div className="case-workbench__section-heading"><p className="capsule-kicker">Role lens</p><h3 id={`${workbenchId}-roles-title`}>Who owns each decision?</h3></div>
          <div className="case-workbench__roles" role="list">
            {canonical.roles.map((role) => <button key={role.id} type="button" className={activeRole === role.id ? 'is-active' : ''} aria-pressed={activeRole === role.id} onClick={() => setActiveRole(role.id)}><strong>{role.title}</strong><span>{role.capability}</span><BoundaryBadge value={role.boundary} /></button>)}
          </div>
        </section>
        <section aria-labelledby={`${workbenchId}-topology-title`}>
          <div className="case-workbench__section-heading"><p className="capsule-kicker">Topology</p><h3 id={`${workbenchId}-topology-title`}>The room and its deliberate gaps</h3></div>
          <ScenarioTopology topology={canonical.topology} activeNodeId={activeTopologyNode} />
        </section>
      </div>

      <section className="case-workbench__controls" aria-labelledby={`${workbenchId}-controls-title`}>
        <div className="case-workbench__section-heading"><p className="capsule-kicker">Control inventory</p><h3 id={`${workbenchId}-controls-title`}>Controls are states, not simulated actions</h3></div>
        <div>{canonical.controls.map((control) => <article key={control.id}><header><strong>{control.label}</strong><BoundaryBadge value={control.status} /></header><p>{control.detail}</p><small>Owner: {control.owner}</small></article>)}</div>
      </section>

      {canonical.id === HYBRID_WEBRTC_HLS_SCENARIO_ID ? <HybridPlaybackProtocolLab /> : null}

      <section className="case-workbench__work-area" aria-labelledby={`${workbenchId}-work-area-title`}>
        <div className="case-workbench__work-nav" role="tablist" aria-label="Case study panels">
          <h3 id={`${workbenchId}-work-area-title`}>Implementation workbench</h3>
          {PANEL_IDS.map((id) => <button key={id} id={`${workbenchId}-tab-${id}`} ref={(node) => { panelTabs.current[id] = node; }} type="button" role="tab" aria-controls={`${workbenchId}-panel-${id}`} aria-selected={panel === id} tabIndex={panel === id ? 0 : -1} className={panel === id ? 'is-active' : ''} onClick={() => setPanel(id)} onKeyDown={(event) => onPanelKeyDown(event, id)}>{id}</button>)}
        </div>
        <div id={`${workbenchId}-panel-${panel}`} className="case-workbench__work-panel" role="tabpanel" aria-labelledby={`${workbenchId}-tab-${panel}`} tabIndex="0">
          {panel === 'flow' && <><div className="case-workbench__step-list" aria-label="Step-by-step guide">{canonical.steps.map((item, index) => <button key={item.id} type="button" className={item.id === step.id ? 'is-active' : ''} aria-pressed={item.id === step.id} onClick={() => setActiveStep(item.id)}><span>{index + 1}</span>{item.title}</button>)}</div><article className="case-workbench__step-detail"><BoundaryBadge value={step.ownership} /><h4>{step.actor}: {step.title}</h4><p><strong>Do:</strong> {step.action}</p><p><strong>Then:</strong> {step.result}</p><p><strong>Evidence:</strong> {step.evidence}</p><p><strong>Recovery:</strong> {step.recovery}</p></article></>}
          {panel === 'topology' && <><ScenarioTopology topology={canonical.topology} activeRole={activeRole} /><p className="case-workbench__notice">Solid room relationships describe installed SDK lifecycle boundaries. The adapter node is deliberately unbound and cannot pass data, promote roles, deliver chat, or start playback.</p></>}
          {panel === 'evidence' && <div className="case-workbench__evidence">{canonical.evidence.map((item) => <article key={item.id}><BoundaryBadge value={item.status} /><h4>{item.label}</h4><p>{item.source}</p><small>Evidence must be observed by the applicable harness or application adapter.</small></article>)}</div>}
          {panel === 'teardown' && <div className="case-workbench__teardown"><p className="case-workbench__notice">Recovery and teardown remain pending until real adapters and observed evidence exist.</p><ol>{canonical.teardown.map((item) => <li key={item}>{item}</li>)}</ol>{canonical.execution.blockers.map((blocker) => <p key={blocker}><span aria-hidden="true">⊘</span>{blocker}</p>)}</div>}
          {panel === 'artifacts' && <div className="case-workbench__artifacts">{canonical.artifacts.map((artifact) => <ArtifactSlot key={artifact.id} artifact={artifact} scenario={canonical} />)}<aside className="case-workbench__replication"><strong>Replication contract: {canonical.replication.contract}</strong><p>Preserve {canonical.replication.preserve.join(', ')}. Later SDK adapters must be verified independently; this reference does not promise behavioral parity.</p></aside></div>}
        </div>
      </section>
    </section>
  );
}

export default CaseStudyWorkbench;
