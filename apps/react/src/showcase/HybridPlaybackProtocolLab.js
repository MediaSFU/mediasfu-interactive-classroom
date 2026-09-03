import React, { useState } from 'react';
import {
  createHybridPlaybackProtocolState,
  issueHybridPlaybackCommand,
  validateHybridPlaybackProtocolState,
} from './hybridPlaybackProtocol';
import './HybridPlaybackProtocolLab.css';

export default function HybridPlaybackProtocolLab() {
  const [state, setState] = useState(createHybridPlaybackProtocolState);
  const issue = (action, targetProgramSeconds = state.command.targetProgramSeconds) => {
    const next = issueHybridPlaybackCommand(state, {
      expectedVersion: state.command.version,
      action,
      targetProgramSeconds,
    });
    if (next && validateHybridPlaybackProtocolState(next)) setState(next);
  };
  const latest = state.evidence[state.evidence.length - 1];
  return (
    <section className="hybrid-protocol-lab" aria-labelledby="hybrid-protocol-lab-title">
      <header>
        <div>
          <p className="capsule-kicker">Interactive protocol proof</p>
          <h3 id="hybrid-protocol-lab-title">Active WebRTC stage + synchronized passive audience</h3>
        </div>
        <span>Local deterministic model · no media or egress</span>
      </header>
      <div className="hybrid-protocol-lab__stage" aria-label="Active WebRTC stage remains live">
        <strong>Active stage stays live</strong>
        {['Host', 'Guest A', 'Guest B'].map((label) => (
          <article key={label}><i aria-hidden="true" /><span>{label}</span><small>WebRTC publisher</small></article>
        ))}
      </div>
      <div className="hybrid-protocol-lab__command">
        <div><strong>Authoritative command v{state.command.version}</strong><span>{state.command.action} · {state.command.targetProgramSeconds.toFixed(1)}s</span></div>
        <div aria-label="Deterministic cohort command controls">
          <button type="button" onClick={() => issue('pause')}>Pause passive cohort</button>
          <button type="button" onClick={() => issue('seek', state.command.targetProgramSeconds + 30)}>Seek passive cohort +30s</button>
          <button type="button" onClick={() => issue('follow-live')}>Return passive cohort live</button>
        </div>
      </div>
      <div className="hybrid-protocol-lab__viewers" aria-label="Passive viewer convergence">
        {state.passiveViewers.map((viewer) => (
          <article key={viewer.id}><strong>{viewer.id}</strong><span>{viewer.transport}</span><b>{viewer.observedProgramSeconds.toFixed(1)}s</b><small>{viewer.correction || 'awaiting command'}</small></article>
        ))}
      </div>
      <p className="hybrid-protocol-lab__proof" role="status">
        {latest
          ? `Command v${latest.commandVersion}: ${latest.passiveAcknowledgements} passive acknowledgements; ${latest.correctedViewerIds.length} drift corrections; active stage unaffected.`
          : 'Issue a local command to inspect monotonic versioning, drift correction, and the active-stage invariant.'}
      </p>
      <p className="case-workbench__notice">This is a protocol model, not simulated playback. A real run must inject admission, HLS/CMAF egress, shared-clock, QoE, and teardown adapters and replace every local projection with observed evidence.</p>
    </section>
  );
}
