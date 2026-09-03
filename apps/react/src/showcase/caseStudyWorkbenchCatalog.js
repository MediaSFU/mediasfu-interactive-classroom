import {
  REMOTE_PODCAST_SCENARIO_ID,
  WATCH_TOGETHER_SCENARIO_ID,
  remotePodcastScenario,
  watchTogetherScenario,
} from './caseStudyAdditionalScenarios';
import {
  HYBRID_WEBRTC_HLS_SCENARIO_ID,
  hybridWebrtcHlsScenario,
} from './hybridWebrtcHlsScenario';

export { REMOTE_PODCAST_SCENARIO_ID, WATCH_TOGETHER_SCENARIO_ID, HYBRID_WEBRTC_HLS_SCENARIO_ID };
export const CASE_STUDY_WORKBENCH_SCHEMA_VERSION = 1;
export const VERTICAL_CREATOR_LIVE_SCENARIO_ID = 'vertical-creator-live-v1';
export const BROADCAST_CONTROL_ROOM_SCENARIO_ID = 'broadcast-control-room-v1';
export const CUSTOMER_SUPPORT_HANDOFF_SCENARIO_ID = 'customer-support-handoff-v1';
export const COMMUNITY_LIVE_CHAT_SCENARIO_ID = 'community-live-chat-v1';
export const INTERACTIVE_CLASSROOM_SCENARIO_ID = 'interactive-classroom-v1';

const FORBIDDEN_TEXT = /(?:https?|wss?|ssh|scp|sftp):\/\/|(?:javascript:|data:text\/javascript|eval\s*\(|function\s*\(|=>)/i;
const ALLOWED_PLATFORMS = Object.freeze(['react', 'flutter', 'react-native']);

function freezeData(value) {
  if (Array.isArray(value)) return Object.freeze(value.map(freezeData));
  if (value && typeof value === 'object') return Object.freeze(Object.fromEntries(Object.entries(value).map(([key, child]) => [key, freezeData(child)])));
  return value;
}

const verticalCreatorLive = {
  schemaVersion: CASE_STUDY_WORKBENCH_SCHEMA_VERSION,
  kind: 'mediasfu-guide-only-case-study',
  id: VERTICAL_CREATOR_LIVE_SCENARIO_ID,
  title: 'Vertical Creator Live',
  eyebrow: 'Creator livestream pattern · guide-only',
  summary: 'A portrait-first creator room with a host, a co-host queue, moderated chat, and a stable audience playback path.',
  readiness: 'guide-only',
  verification: 'local-contract',
  execution: {
    runnable: false,
    remote: false,
    mutation: false,
    promotionAllowed: false,
    adapterStatus: 'unbound',
    blockers: ['No authorized room broker is connected.', 'No moderation or chat adapter is installed.', 'No observed browser or teardown evidence exists.'],
  },
  journey: [
    { id: 'start', label: 'Start with', detail: 'a portrait creator room where the host owns admission and publishing' },
    { id: 'primitives', label: 'Use MediaSFU primitives', detail: 'create or join, host / participant roles, local media controls, and room lifecycle events' },
    { id: 'outcome', label: 'Get', detail: 'a recognizable live-creator shell with intentional ownership boundaries' },
    { id: 'refine', label: 'Refine with', detail: 'a co-host adapter, a moderated chat adapter, and playback / analytics adapters' },
  ],
  primitiveMap: [
    { start: 'Portrait creator room', primitive: 'room-create-v1 + room-join-v1', outcome: 'Host and audience enter one explicit room lifecycle', refinement: 'Add an application-owned admission policy.' },
    { start: 'Creator controls', primitive: 'local-media + host controls', outcome: 'Clear publish, mute, camera, and end-room ownership', refinement: 'Add a server-authorized co-host promotion adapter.' },
    { start: 'Audience conversation', primitive: 'participant presence', outcome: 'A visible audience state without claiming chat delivery', refinement: 'Bind a moderated chat adapter with retention rules.' },
    { start: 'Reach beyond the room', primitive: 'room lifecycle evidence', outcome: 'A boundary for later playback and analytics work', refinement: 'Bind an authorized playback / analytics adapter.' },
  ],
  roles: [
    { id: 'creator', title: 'Creator', capability: 'Creates or ends the room; owns local media intent.', boundary: 'installed-sdk' },
    { id: 'cohost', title: 'Co-host', capability: 'Participates after an application-approved promotion.', boundary: 'adapter-required' },
    { id: 'moderator', title: 'Moderator', capability: 'Reviews reported audience activity and applies policy.', boundary: 'adapter-required' },
    { id: 'audience', title: 'Audience', capability: 'Joins with participant presence and observes permitted media.', boundary: 'installed-sdk' },
  ],
  topology: {
    nodes: [
      { id: 'creator', label: 'Creator', state: 'local media intent' },
      { id: 'room', label: 'MediaSFU room', state: 'SDK room lifecycle' },
      { id: 'audience', label: 'Audience', state: 'participant presence' },
      { id: 'adapters', label: 'App adapters', state: 'unbound / required for co-host, chat, playback' },
    ],
    links: [
      ['creator', 'room'], ['room', 'audience'], ['room', 'adapters'],
    ],
  },
  steps: [
    { id: 'room-boundary', title: 'Declare the room boundary', actor: 'Creator application', action: 'Choose a managed or BYO session boundary before rendering controls.', result: 'No endpoint, credential, or server-held value is placed in this guide.', ownership: 'application', evidence: 'Session policy review', recovery: 'Stop the flow when no authorized session adapter is available.' },
    { id: 'creator-join', title: 'Enter as the creator', actor: 'Creator', action: 'Use the create / join lifecycle with the creator role.', result: 'The creator state can own local media controls after the installed SDK reports readiness.', ownership: 'installed-sdk', evidence: 'Observed room-joined event', recovery: 'Leave the room and return to the join boundary; do not retry with stale session values.' },
    { id: 'audience-join', title: 'Admit audience intentionally', actor: 'Audience', action: 'Join as participants under the application-defined admission policy.', result: 'Audience presence is visible; chat and playback remain unavailable until adapters bind.', ownership: 'installed-sdk', evidence: 'Observed participant-presence event', recovery: 'Keep the audience in a waiting state when the policy or adapter is absent.' },
    { id: 'cohost', title: 'Promote a co-host through policy', actor: 'Creator + application', action: 'Request a co-host promotion through a server-authorized application adapter.', result: 'Promotion is described, never simulated or claimed as installed.', ownership: 'adapter-required', evidence: 'Adapter decision record', recovery: 'Keep the participant role unchanged and surface the reason to the creator.' },
    { id: 'moderation', title: 'Moderate conversation', actor: 'Moderator', action: 'Use a separately authorized moderation and chat adapter.', result: 'No chat message, storage, delivery, or moderation result is implied by this screen.', ownership: 'adapter-required', evidence: 'Moderation audit record', recovery: 'Hide or disable chat when the adapter cannot prove authorization.' },
    { id: 'teardown', title: 'End with evidence', actor: 'Creator', action: 'Leave or end the room according to the chosen room lifecycle.', result: 'Local media intent is released and follow-up teardown evidence is recorded outside this guide.', ownership: 'installed-sdk', evidence: 'Observed leave / end event', recovery: 'Keep an explicit teardown-pending state until observation is recorded.' },
  ],
  controls: [
    { id: 'camera', label: 'Camera', owner: 'Creator', status: 'sdk-state-dependent', detail: 'Visible only after SDK readiness; no media is requested by this guide.' },
    { id: 'microphone', label: 'Microphone', owner: 'Creator', status: 'sdk-state-dependent', detail: 'Visible only after SDK readiness; no media is requested by this guide.' },
    { id: 'invite-cohost', label: 'Invite co-host', owner: 'Creator', status: 'adapter-required', detail: 'Reserved for a server-authorized co-host promotion adapter.' },
    { id: 'moderate-chat', label: 'Moderate chat', owner: 'Moderator', status: 'adapter-required', detail: 'Reserved for a moderated chat adapter; no messages are sent.' },
    { id: 'end-live', label: 'End live', owner: 'Creator', status: 'sdk-state-dependent', detail: 'Maps to the selected room lifecycle only after SDK readiness.' },
  ],
  evidence: [
    { id: 'room-joined', label: 'Creator joined', status: 'pending-observation', source: 'room-join-v1:room-joined' },
    { id: 'audience-presence', label: 'Audience presence', status: 'pending-observation', source: 'room-join-v1:participant-presence' },
    { id: 'policy-decision', label: 'Co-host policy decision', status: 'adapter-required', source: 'application-owned promotion adapter' },
    { id: 'teardown', label: 'Teardown observed', status: 'pending-observation', source: 'room-leave-v1 or room-end-v1' },
  ],
  teardown: [
    'Stop local media only through the installed SDK lifecycle.',
    'Record the observed leave or end event before considering the session closed.',
    'Let application-owned adapters clean their own ephemeral state; this guide stores none.',
  ],
  artifacts: [
    {
      id: 'react-reference-slot', platform: 'react', state: 'reference-only', language: 'tsx',
      label: 'React reference slot',
      preview: "// Reference only — no credentials, endpoint, or adapter is included.\nexport function VerticalCreatorLiveGuide() {\n  return <CreatorRoomBoundary role=\"creator\" />;\n}\n",
    },
    { id: 'flutter-replication-slot', platform: 'flutter', state: 'reserved', language: 'dart', label: 'Flutter replication slot' },
    { id: 'react-native-replication-slot', platform: 'react-native', state: 'reserved', language: 'tsx', label: 'React Native replication slot' },
  ],
  replication: {
    contract: 'language-neutral-guide-recipe-v1',
    preserve: ['role ids', 'step ids', 'ownership boundaries', 'evidence ids', 'teardown contract'],
    adapters: ['co-host promotion', 'moderated chat', 'playback and analytics'],
  },
};

const broadcastControlRoom = {
  ...verticalCreatorLive,
  id: BROADCAST_CONTROL_ROOM_SCENARIO_ID,
  title: 'Broadcast Control Room',
  eyebrow: 'Live production pattern · guide-only',
  summary: 'A producer-led control room for intentional guest intake, program switching, recording, and clip review.',
  execution: { ...verticalCreatorLive.execution, blockers: ['No authorized ingest or broadcast adapter is connected.', 'No program switching, recording, or clipping adapter is installed.', 'No observed browser, stream, or teardown evidence exists.'] },
  journey: [
    { id: 'start', label: 'Start with', detail: 'a producer-owned production room with a green room and explicit program boundary' },
    { id: 'primitives', label: 'Use MediaSFU primitives', detail: 'create or join, participant roles, local media controls, and room lifecycle events' },
    { id: 'outcome', label: 'Get', detail: 'an auditable control-room model without pretending to run a broadcast' },
    { id: 'refine', label: 'Refine with', detail: 'ingest, program, recording, and clipping adapters owned by the application' },
  ],
  primitiveMap: [
    { start: 'Production boundary', primitive: 'room-create-v1 + room-join-v1', outcome: 'Producer, host, and guests share an explicit room lifecycle', refinement: 'Add an application-owned admission and green-room policy.' },
    { start: 'Program decision', primitive: 'participant presence + host controls', outcome: 'A clear boundary between preview intent and program ownership', refinement: 'Bind a server-authorized program-switching adapter.' },
    { start: 'Durable production record', primitive: 'room lifecycle evidence', outcome: 'A place for later recording and clip evidence', refinement: 'Bind authorized recording and clip-retention adapters.' },
    { start: 'Audience safety', primitive: 'participant presence', outcome: 'Viewer presence is distinct from production control', refinement: 'Bind moderation and delivery adapters with retention rules.' },
  ],
  roles: [
    { id: 'producer', title: 'Producer', capability: 'Owns production intent, admission decisions, and program policy.', boundary: 'application' },
    { id: 'director', title: 'Director', capability: 'Requests program transitions under application policy.', boundary: 'adapter-required' },
    { id: 'host', title: 'Host', capability: 'Publishes local media after installed SDK readiness.', boundary: 'installed-sdk' },
    { id: 'guest', title: 'Guest', capability: 'Waits in an application-defined green room before admission.', boundary: 'adapter-required' },
    { id: 'moderator', title: 'Moderator', capability: 'Applies viewer policy through a dedicated adapter.', boundary: 'adapter-required' },
    { id: 'viewer', title: 'Viewer', capability: 'Observes permitted program delivery and presence.', boundary: 'installed-sdk' },
  ],
  topology: { nodes: [
    { id: 'ingest', label: 'Ingest', state: 'application adapter / unbound' }, { id: 'green-room', label: 'Green room', state: 'application admission boundary' }, { id: 'live', label: 'Live room', state: 'SDK room lifecycle' }, { id: 'program', label: 'Program', state: 'switching adapter / unbound' }, { id: 'recording', label: 'Recording + clips', state: 'retention adapter / unbound' },
  ], links: [['ingest', 'green-room'], ['green-room', 'live'], ['live', 'program'], ['program', 'recording']] },
  steps: [
    { id: 'room-boundary', title: 'Declare production ownership', actor: 'Producer application', action: 'Select the room and admission boundary before rendering controls.', result: 'No endpoint, credential, ingest, or server-held value is placed in this guide.', ownership: 'application', evidence: 'Production policy review', recovery: 'Stop when no authorized session adapter is available.' },
    { id: 'green-room', title: 'Stage host and guests', actor: 'Producer + guests', action: 'Keep arrivals in the application-defined green room until policy admits them.', result: 'Guest presence is not represented as a program claim.', ownership: 'adapter-required', evidence: 'Admission decision record', recovery: 'Keep the guest staged and explain the unresolved policy.' },
    { id: 'program', title: 'Request a program transition', actor: 'Director', action: 'Request a preview-to-program transition through a server-authorized adapter.', result: 'The guide describes the decision but cannot switch live program media.', ownership: 'adapter-required', evidence: 'Program decision record', recovery: 'Hold the existing program state and record the rejected request.' },
    { id: 'recording', title: 'Record and clip with retention policy', actor: 'Producer', action: 'Delegate recording and clip lifecycle to authorized application adapters.', result: 'No recording, file, clip, or retention claim is simulated here.', ownership: 'adapter-required', evidence: 'Recording lifecycle record', recovery: 'Mark capture unavailable and do not invent a replay or clip.' },
    { id: 'moderation', title: 'Moderate viewer boundaries', actor: 'Moderator', action: 'Use a separately authorized moderation adapter for audience policy.', result: 'No chat, delivery, or moderation result is implied by this screen.', ownership: 'adapter-required', evidence: 'Moderation audit record', recovery: 'Keep unverified audience features disabled.' },
    { id: 'teardown', title: 'Close the production with evidence', actor: 'Producer', action: 'End or leave the room according to the selected lifecycle and await evidence.', result: 'Local media intent is released only through installed SDK lifecycle.', ownership: 'installed-sdk', evidence: 'Observed leave / end plus adapter cleanup', recovery: 'Keep teardown-pending until every observed boundary is recorded.' },
  ],
  controls: [
    { id: 'green-room', label: 'Green room', owner: 'Producer', status: 'adapter-required', detail: 'Reserved for an application-owned admission adapter; no guest is moved by this guide.' }, { id: 'preview-program', label: 'Preview → program', owner: 'Director', status: 'adapter-required', detail: 'Reserved for a server-authorized switching adapter; no program output is changed.' }, { id: 'host-microphone', label: 'Host microphone', owner: 'Host', status: 'sdk-state-dependent', detail: 'Visible only after SDK readiness; no media is requested by this guide.' }, { id: 'recording', label: 'Recording + clips', owner: 'Producer', status: 'adapter-required', detail: 'Reserved for a retention-aware recording adapter; no file is created.' }, { id: 'end-production', label: 'End production', owner: 'Producer', status: 'sdk-state-dependent', detail: 'Maps to the selected room lifecycle only after SDK readiness.' },
  ],
  evidence: [
    { id: 'room-joined', label: 'Host joined', status: 'pending-observation', source: 'room-join-v1:room-joined' }, { id: 'admission', label: 'Green-room admission', status: 'adapter-required', source: 'application-owned admission adapter' }, { id: 'program', label: 'Program decision', status: 'adapter-required', source: 'application-owned switching adapter' }, { id: 'recording', label: 'Recording lifecycle', status: 'adapter-required', source: 'application-owned recording adapter' }, { id: 'teardown', label: 'Production teardown', status: 'pending-observation', source: 'room-leave-v1 or room-end-v1' },
  ],
  teardown: ['Stop local media only through the installed SDK lifecycle.', 'Record observed leave or end before considering production closed.', 'Let ingest, program, recording, and clip adapters clean their own ephemeral state; this guide stores none.'],
  artifacts: [
    { id: 'broadcast-react-reference-slot', platform: 'react', state: 'reference-only', language: 'tsx', label: 'React reference slot', preview: '// Reference only — no ingest, credentials, or adapter is included.\\nexport function BroadcastControlRoomGuide() {\\n  return <ProductionBoundary role="producer" />;\\n}\\n' }, { id: 'broadcast-flutter-replication-slot', platform: 'flutter', state: 'reserved', language: 'dart', label: 'Flutter replication slot' }, { id: 'broadcast-react-native-replication-slot', platform: 'react-native', state: 'reserved', language: 'tsx', label: 'React Native replication slot' },
  ],
  replication: { contract: 'language-neutral-guide-recipe-v1', preserve: ['role ids', 'step ids', 'topology ids', 'ownership boundaries', 'evidence ids', 'teardown contract'], adapters: ['ingest and admission', 'program switching', 'recording and clips', 'viewer moderation'] },
};

const customerSupportHandoff = {
  ...verticalCreatorLive,
  id: CUSTOMER_SUPPORT_HANDOFF_SCENARIO_ID,
  title: 'Customer Support Handoff',
  eyebrow: 'Support escalation pattern - guide-only',
  summary: 'A context-preserving support journey from asynchronous intake through a bounded voice or video escalation, specialist handoff, and accountable closure.',
  execution: { ...verticalCreatorLive.execution, blockers: ['No authorized support-session broker is connected.', 'No case, triage, co-browse, or handoff adapter is installed.', 'No observed browser, support-record, or teardown evidence exists.'] },
  journey: [
    { id: 'start', label: 'Start with', detail: 'an application-owned support case with consent, context, and a clear customer waiting boundary' },
    { id: 'primitives', label: 'Use MediaSFU primitives', detail: 'create or join, participant roles, local media controls, participant presence, and room lifecycle events' },
    { id: 'outcome', label: 'Get', detail: 'a human escalation model that preserves support context without pretending to send a message or open a live call' },
    { id: 'refine', label: 'Refine with', detail: 'case, triage, consent, co-browse, specialist-routing, and audit adapters owned by the application' },
  ],
  primitiveMap: [
    { start: 'Async context intake', primitive: 'application case boundary', outcome: 'Customer context is reviewed before a room is requested', refinement: 'Bind a retention-aware case and triage adapter.' },
    { start: 'Waiting-room escalation', primitive: 'room-create-v1 + room-join-v1', outcome: 'Customer and agent enter an explicit, policy-gated support lifecycle', refinement: 'Bind an application-owned queue and admission adapter.' },
    { start: 'Voice or video assistance', primitive: 'local-media + participant presence', outcome: 'Customer and agent media intent remains scoped to installed SDK readiness', refinement: 'Bind consent, quality, and supervisor-observation policies.' },
    { start: 'Specialist handoff', primitive: 'room lifecycle evidence', outcome: 'The transfer decision is auditable without claiming an automatic routing result', refinement: 'Bind a server-authorized specialist-routing adapter.' },
  ],
  roles: [
    { id: 'customer', title: 'Customer', capability: 'Provides support context and joins only after the application approves escalation.', boundary: 'installed-sdk' },
    { id: 'bot-triage', title: 'Bot / triage', capability: 'Collects or summarizes context only through an application-owned adapter.', boundary: 'adapter-required' },
    { id: 'agent', title: 'Agent', capability: 'Provides voice or video assistance after installed SDK readiness.', boundary: 'installed-sdk' },
    { id: 'specialist', title: 'Specialist', capability: 'Joins only after an application-authorized handoff decision.', boundary: 'adapter-required' },
    { id: 'supervisor', title: 'Supervisor', capability: 'Reviews policy and support quality through an authorized adapter.', boundary: 'adapter-required' },
    { id: 'observer', title: 'Observer', capability: 'Has no implied access until application policy explicitly permits it.', boundary: 'application' },
  ],
  topology: { nodes: [
    { id: 'intake', label: 'Async intake', state: 'case + triage adapter / unbound' },
    { id: 'waiting', label: 'Waiting room', state: 'application admission boundary' },
    { id: 'support-room', label: 'Support room', state: 'SDK room lifecycle' },
    { id: 'cobrowse', label: 'Co-browse boundary', state: 'consent adapter / unbound' },
    { id: 'handoff', label: 'Specialist handoff', state: 'routing adapter / unbound' },
    { id: 'resolution', label: 'Resolution evidence', state: 'case audit adapter / unbound' },
  ], links: [['intake', 'waiting'], ['waiting', 'support-room'], ['support-room', 'cobrowse'], ['support-room', 'handoff'], ['handoff', 'resolution']] },
  steps: [
    { id: 'intake', title: 'Collect asynchronous context', actor: 'Customer + bot / triage', action: 'Use the application case boundary to collect intent, consent, and a concise support summary before a room is requested.', result: 'No message, case record, or automated triage result is created by this guide.', ownership: 'adapter-required', evidence: 'Case and consent decision record', recovery: 'Keep the case asynchronous and explain that live escalation is not authorized.' },
    { id: 'waiting-room', title: 'Enter the support waiting room', actor: 'Customer', action: 'Request a policy-gated join through the selected application session and queue adapter.', result: 'The customer waits without an implied agent connection or endpoint disclosure.', ownership: 'application', evidence: 'Admission decision record', recovery: 'Retain the waiting boundary when no agent, capacity, or policy decision is available.' },
    { id: 'escalate', title: 'Escalate to voice or video', actor: 'Customer + agent', action: 'Use create / join and local media controls only after the installed SDK reports readiness and consent policy is satisfied.', result: 'A bounded support-room lifecycle can own local media intent; this guide requests no media.', ownership: 'installed-sdk', evidence: 'Observed room-joined and local-media readiness events', recovery: 'Return to the waiting boundary and do not retry with stale session values.' },
    { id: 'cobrowse', title: 'Set the screen-share and co-browse boundary', actor: 'Customer + agent', action: 'Request screen sharing or co-browse only through a separately authorized consent adapter.', result: 'No screen, tab, remote-control, or browsing data is accessed or implied here.', ownership: 'adapter-required', evidence: 'Explicit consent and scope record', recovery: 'Keep sharing unavailable when scope, consent, or retention cannot be proven.' },
    { id: 'handoff', title: 'Hand off to a specialist', actor: 'Agent + specialist', action: 'Request a specialist join through server-authorized routing while preserving the application case boundary.', result: 'The guide describes an auditable handoff decision and never simulates routing.', ownership: 'adapter-required', evidence: 'Handoff decision and participant-presence record', recovery: 'Keep the agent responsible and surface the unresolved specialist request.' },
    { id: 'resolution', title: 'Resolve with evidence and teardown', actor: 'Agent + supervisor', action: 'Record the support outcome through an application audit adapter, then leave or end the room through the chosen lifecycle.', result: 'Local media intent is released only through the installed SDK; case ownership stays with the application.', ownership: 'installed-sdk', evidence: 'Observed leave / end plus resolution audit record', recovery: 'Keep closure pending until room teardown and required case evidence are independently observed.' },
  ],
  controls: [
    { id: 'join-waiting', label: 'Join waiting room', owner: 'Customer', status: 'adapter-required', detail: 'Reserved for an application-owned queue and admission adapter; no room is created.' },
    { id: 'voice-video', label: 'Voice / video escalation', owner: 'Customer + agent', status: 'sdk-state-dependent', detail: 'Visible only after SDK readiness and application consent; no media is requested by this guide.' },
    { id: 'screen-cobrowse', label: 'Screen share / co-browse', owner: 'Customer', status: 'adapter-required', detail: 'Reserved for a consent-scoped adapter; no screen or browsing context is accessed.' },
    { id: 'specialist-handoff', label: 'Specialist handoff', owner: 'Agent', status: 'adapter-required', detail: 'Reserved for server-authorized routing; no participant is moved by this guide.' },
    { id: 'resolve-close', label: 'Resolve + close', owner: 'Agent', status: 'sdk-state-dependent', detail: 'Maps to the selected room lifecycle only after SDK readiness and audit policy.' },
  ],
  evidence: [
    { id: 'intake-consent', label: 'Intake + consent', status: 'adapter-required', source: 'application-owned case and consent adapter' },
    { id: 'waiting-admission', label: 'Waiting-room admission', status: 'adapter-required', source: 'application-owned queue and admission adapter' },
    { id: 'room-joined', label: 'Support room joined', status: 'pending-observation', source: 'room-join-v1:room-joined' },
    { id: 'handoff', label: 'Specialist handoff decision', status: 'adapter-required', source: 'application-owned routing adapter' },
    { id: 'teardown', label: 'Resolution teardown', status: 'pending-observation', source: 'room-leave-v1 or room-end-v1 plus application audit' },
  ],
  teardown: ['Stop local media only through the installed SDK lifecycle.', 'Record observed leave or end before considering the support session closed.', 'Let case, consent, co-browse, routing, and audit adapters clean their own ephemeral state; this guide stores none.'],
  artifacts: [
    { id: 'support-react-reference-slot', platform: 'react', state: 'reference-only', language: 'tsx', label: 'React reference slot', preview: '// Reference only - no case data, credentials, endpoint, or adapter is included.\\nexport function CustomerSupportHandoffGuide() {\\n  return <SupportEscalationBoundary role="agent" />;\\n}\\n' },
    { id: 'support-flutter-replication-slot', platform: 'flutter', state: 'reserved', language: 'dart', label: 'Flutter replication slot' },
    { id: 'support-react-native-replication-slot', platform: 'react-native', state: 'reserved', language: 'tsx', label: 'React Native replication slot' },
  ],
  replication: { contract: 'language-neutral-guide-recipe-v1', preserve: ['role ids', 'step ids', 'topology ids', 'ownership boundaries', 'evidence ids', 'teardown contract'], adapters: ['case and triage', 'queue and admission', 'consent-scoped co-browse', 'specialist routing', 'resolution audit'] },
};

function caseStudyVariant(base, config) {
  return { ...base, ...config, execution: { ...base.execution, ...config.execution } };
}

const communityLiveChat = caseStudyVariant(verticalCreatorLive, {
  id: COMMUNITY_LIVE_CHAT_SCENARIO_ID,
  title: 'Community Live Chat',
  eyebrow: 'Community stage pattern · guide-only',
  summary: 'A host-led community room with an intentional stage, audience, moderated backchannel, and a clear path for voice or video speaker escalation.',
  execution: { blockers: ['No authorized community-session broker is connected.', 'No moderated chat, speaker-promotion, or clips adapter is installed.', 'No observed browser, moderation, or teardown evidence exists.'] },
  journey: [
    { id: 'start', label: 'Start with', detail: 'a community room where the host owns stage admission and audience participation stays deliberately bounded' },
    { id: 'primitives', label: 'Use MediaSFU primitives', detail: 'create or join, participant roles, local media controls, participant presence, and room lifecycle events' },
    { id: 'outcome', label: 'Get', detail: 'a recognizable live community pattern without pretending to publish a chat message, promote a speaker, or create a clip' },
    { id: 'refine', label: 'Refine with', detail: 'moderation, speaker-promotion, backchannel, community-management, and clips adapters owned by the application' },
  ],
  primitiveMap: [
    { start: 'A host-led stage', primitive: 'room-create-v1 + room-join-v1', outcome: 'The host and co-host enter one explicit room lifecycle', refinement: 'Bind an application-owned admission and role policy.' },
    { start: 'A listening audience', primitive: 'participant presence', outcome: 'Listeners remain visible without claiming message delivery or media publication', refinement: 'Bind an authorized audience and notification adapter.' },
    { start: 'A speaker request', primitive: 'local-media + host controls', outcome: 'Voice or video stage escalation has an explicit installed-SDK boundary', refinement: 'Bind a server-authorized speaker-promotion adapter.' },
    { start: 'Moderated conversation', primitive: 'room lifecycle evidence', outcome: 'Moderation and clips remain accountable application concerns', refinement: 'Bind retention-aware chat, moderation, and clips adapters.' },
  ],
  roles: [
    { id: 'host', title: 'Host', capability: 'Creates or ends the community room and owns stage admission intent.', boundary: 'installed-sdk' },
    { id: 'cohost', title: 'Co-host', capability: 'Helps host the stage after application-approved promotion.', boundary: 'adapter-required' },
    { id: 'moderator', title: 'Moderator', capability: 'Applies community policy through a dedicated moderation adapter.', boundary: 'adapter-required' },
    { id: 'speaker', title: 'Speaker', capability: 'Publishes voice or video only after a policy-approved stage escalation.', boundary: 'installed-sdk' },
    { id: 'listener', title: 'Listener', capability: 'Joins as audience presence without an implied speaking or chat capability.', boundary: 'installed-sdk' },
    { id: 'community-manager', title: 'Community manager', capability: 'Owns retention, clip, and community policy through application adapters.', boundary: 'application' },
  ],
  topology: { nodes: [
    { id: 'stage', label: 'Stage', state: 'SDK room lifecycle + application admission' }, { id: 'audience', label: 'Audience', state: 'participant presence' }, { id: 'backchannel', label: 'Backchannel', state: 'chat adapter / unbound' }, { id: 'moderation', label: 'Moderation', state: 'policy adapter / unbound' }, { id: 'clips', label: 'Clips', state: 'retention adapter / unbound' }, { id: 'community', label: 'Community policy', state: 'application-owned boundary' },
  ], links: [['stage', 'audience'], ['audience', 'backchannel'], ['backchannel', 'moderation'], ['stage', 'clips'], ['moderation', 'community']] },
  steps: [
    { id: 'community-boundary', title: 'Declare the community boundary', actor: 'Host application', action: 'Choose the room, audience, retention, and community-policy boundary before any control is rendered.', result: 'No endpoint, credential, chat message, clip, or server-held value is placed in this guide.', ownership: 'application', evidence: 'Community policy review', recovery: 'Stop the flow when no authorized session or policy adapter is available.' },
    { id: 'host-stage', title: 'Open the host stage', actor: 'Host + co-host', action: 'Use the create / join lifecycle and local media controls only after the installed SDK reports readiness.', result: 'The host can own local media intent; co-host promotion remains an adapter decision.', ownership: 'installed-sdk', evidence: 'Observed room-joined and local-media readiness events', recovery: 'Leave the room and return to the session boundary; do not retry with stale session values.' },
    { id: 'listener-audience', title: 'Admit listeners as audience', actor: 'Listener', action: 'Join under the application-defined audience policy without implying a chat delivery or speaker grant.', result: 'Audience presence is visible while backchannel and moderation remain unbound.', ownership: 'installed-sdk', evidence: 'Observed participant-presence event', recovery: 'Keep the listener at the admission boundary when policy cannot be established.' },
    { id: 'speaker-escalation', title: 'Escalate a voice or video speaker', actor: 'Host + speaker', action: 'Request stage escalation through a server-authorized speaker-promotion adapter, then use installed SDK media only after approval.', result: 'No participant is moved and no media is requested by this guide.', ownership: 'adapter-required', evidence: 'Promotion decision plus participant-presence record', recovery: 'Keep the listener role unchanged and surface the unresolved request.' },
    { id: 'moderated-backchannel', title: 'Set the moderated backchannel boundary', actor: 'Moderator + community manager', action: 'Delegate chat, reports, enforcement, retention, and clips to separately authorized application adapters.', result: 'No message, moderation result, clip, storage, or delivery is simulated here.', ownership: 'adapter-required', evidence: 'Moderation and retention audit record', recovery: 'Hide or disable backchannel controls when authorization or retention policy cannot be proven.' },
    { id: 'community-teardown', title: 'Close with accountable teardown', actor: 'Host + community manager', action: 'Leave or end the selected room lifecycle and let application-owned adapters complete their own cleanup.', result: 'Local media intent is released only through the installed SDK; community records remain application-owned.', ownership: 'installed-sdk', evidence: 'Observed leave / end plus adapter cleanup record', recovery: 'Keep teardown pending until lifecycle observation and required adapter evidence are independently recorded.' },
  ],
  controls: [
    { id: 'open-stage', label: 'Open stage', owner: 'Host', status: 'sdk-state-dependent', detail: 'Visible only after SDK readiness; this guide requests no media.' }, { id: 'promote-speaker', label: 'Promote speaker', owner: 'Host + moderator', status: 'adapter-required', detail: 'Reserved for a server-authorized speaker-promotion adapter; no role changes here.' }, { id: 'voice-video-stage', label: 'Voice / video stage', owner: 'Speaker', status: 'sdk-state-dependent', detail: 'Visible only after SDK readiness and approved policy; no media is requested by this guide.' }, { id: 'moderated-backchannel', label: 'Moderated backchannel', owner: 'Moderator', status: 'adapter-required', detail: 'Reserved for a retention-aware chat and moderation adapter; no message is sent.' }, { id: 'polls-q-and-a', label: 'Polls + audience Q&A', owner: 'Host + moderator', status: 'adapter-required', detail: 'Reserved for authorized poll, vote, question, ranking, and retention policy; no response is submitted here.' }, { id: 'community-clips', label: 'Community clips', owner: 'Community manager', status: 'adapter-required', detail: 'Reserved for an authorized clips and retention adapter; no clip is created.' },
  ],
  evidence: [
    { id: 'room-joined', label: 'Host stage joined', status: 'pending-observation', source: 'room-join-v1:room-joined' }, { id: 'audience-presence', label: 'Listener presence', status: 'pending-observation', source: 'room-join-v1:participant-presence' }, { id: 'speaker-promotion', label: 'Speaker promotion decision', status: 'adapter-required', source: 'application-owned promotion adapter' }, { id: 'polls-q-and-a', label: 'Poll and Q&A lifecycle', status: 'adapter-required', source: 'application-owned poll, vote, ranking, moderation, and retention adapter' }, { id: 'moderation', label: 'Backchannel moderation', status: 'adapter-required', source: 'application-owned moderation and retention adapter' }, { id: 'teardown', label: 'Community teardown', status: 'pending-observation', source: 'room-leave-v1 or room-end-v1 plus adapter cleanup' },
  ],
  teardown: ['Stop local media only through the installed SDK lifecycle.', 'Record observed leave or end before considering the community room closed.', 'Let promotion, backchannel, moderation, clips, and community adapters clean their own ephemeral state; this guide stores none.'],
  artifacts: [
    { id: 'community-react-reference-slot', platform: 'react', state: 'reference-only', language: 'tsx', label: 'React reference slot', preview: '// Reference only — no community data, credentials, endpoint, or adapter is included.\nexport function CommunityLiveChatGuide() {\n  return <CommunityStageBoundary role=host />;\n}\n' }, { id: 'community-flutter-replication-slot', platform: 'flutter', state: 'reserved', language: 'dart', label: 'Flutter replication slot' }, { id: 'community-react-native-replication-slot', platform: 'react-native', state: 'reserved', language: 'tsx', label: 'React Native replication slot' },
  ],
  replication: { contract: 'language-neutral-guide-recipe-v1', preserve: ['role ids', 'step ids', 'topology ids', 'ownership boundaries', 'evidence ids', 'teardown contract'], adapters: ['stage admission and promotion', 'moderated backchannel', 'community policy', 'clips and retention'] },
});

const interactiveClassroom = caseStudyVariant(verticalCreatorLive, {
  id: INTERACTIVE_CLASSROOM_SCENARIO_ID,
  title: 'Interactive Classroom',
  eyebrow: 'Inclusive learning pattern · guide-only',
  summary: 'An instructor-led learning room with an accessible lecture, consent-bound participation, breakouts, whiteboard, screen sharing, and recording boundaries.',
  execution: { blockers: ['No authorized classroom-session broker is connected.', 'No breakout, whiteboard, accessibility, consent, or recording adapter is installed.', 'No observed browser, classroom, accessibility, or teardown evidence exists.'] },
  journey: [
    { id: 'start', label: 'Start with', detail: 'a class boundary where admission, accessibility, consent, and learning participation have named owners' }, { id: 'primitives', label: 'Use MediaSFU primitives', detail: 'create or join, participant roles, local media controls, participant presence, and room lifecycle events' }, { id: 'outcome', label: 'Get', detail: 'an inclusive classroom model without pretending to create breakouts, write a whiteboard, capture a screen, or start a recording' }, { id: 'refine', label: 'Refine with', detail: 'lobby, accessibility, consent, breakout, whiteboard, screen-share, and recording adapters owned by the application' },
  ],
  primitiveMap: [
    { start: 'A policy-gated class', primitive: 'room-create-v1 + room-join-v1', outcome: 'Instructor, students, and observers enter a clear room lifecycle', refinement: 'Bind an application-owned lobby and enrollment policy.' }, { start: 'An accessible live lecture', primitive: 'local-media + participant presence', outcome: 'Instructor media intent and participant presence remain explicit', refinement: 'Bind accessibility, interpretation, captions, and consent adapters.' }, { start: 'Small-group participation', primitive: 'room lifecycle evidence', outcome: 'Breakouts and whiteboard collaboration have named application boundaries', refinement: 'Bind authorized breakout and whiteboard adapters.' }, { start: 'A durable learning record', primitive: 'room lifecycle evidence', outcome: 'Screen sharing and recording remain accountable rather than implied', refinement: 'Bind consent-aware screenshare and retention adapters.' },
  ],
  roles: [
    { id: 'instructor', title: 'Instructor', capability: 'Owns lesson intent and local media after installed SDK readiness.', boundary: 'installed-sdk' }, { id: 'co-instructor', title: 'Co-instructor', capability: 'Supports the lesson after application-approved role assignment.', boundary: 'adapter-required' }, { id: 'student', title: 'Student', capability: 'Joins under enrollment and participation policy.', boundary: 'installed-sdk' }, { id: 'facilitator', title: 'Facilitator', capability: 'Coordinates breakouts through a dedicated application adapter.', boundary: 'adapter-required' }, { id: 'interpreter', title: 'Interpreter', capability: 'Supports accessibility through an authorized language-access adapter.', boundary: 'adapter-required' }, { id: 'observer', title: 'Observer', capability: 'Observes only the application-permitted classroom state.', boundary: 'application' },
  ],
  topology: { nodes: [
    { id: 'lobby', label: 'Lobby', state: 'enrollment and consent boundary' }, { id: 'live-lecture', label: 'Live lecture', state: 'SDK room lifecycle' }, { id: 'breakouts', label: 'Breakouts', state: 'orchestration adapter / unbound' }, { id: 'whiteboard', label: 'Whiteboard', state: 'collaboration adapter / unbound' }, { id: 'screenshare', label: 'Screen share', state: 'consent adapter / unbound' }, { id: 'recording', label: 'Recording', state: 'retention adapter / unbound' },
  ], links: [['lobby', 'live-lecture'], ['live-lecture', 'breakouts'], ['live-lecture', 'whiteboard'], ['live-lecture', 'screenshare'], ['screenshare', 'recording']] },
  steps: [
    { id: 'class-boundary', title: 'Declare enrollment, accessibility, and consent', actor: 'Instructor application', action: 'Choose lobby, enrollment, accommodation, consent, and retention boundaries before rendering room controls.', result: 'No roster, credential, accessibility preference, recording consent, or server-held value is placed in this guide.', ownership: 'application', evidence: 'Enrollment, accessibility, and consent policy review', recovery: 'Stop when any required policy or accommodation path is unavailable.' },
    { id: 'lobby-admission', title: 'Admit the learning roles intentionally', actor: 'Instructor + students', action: 'Request policy-gated admission through the application lobby and enrollment adapter.', result: 'Students and observers remain outside the live lecture until the application approves entry.', ownership: 'adapter-required', evidence: 'Enrollment and lobby decision record', recovery: 'Keep participants in the lobby when enrollment, consent, or capacity cannot be proven.' },
    { id: 'live-lecture', title: 'Begin the accessible live lecture', actor: 'Instructor + interpreter', action: 'Use create / join and local media controls only after installed SDK readiness; obtain accessibility and language support through authorized adapters.', result: 'The guide requests no media and makes no claim that captions, interpretation, or accommodations are active.', ownership: 'installed-sdk', evidence: 'Observed room-joined and local-media readiness events', recovery: 'Return to the lobby boundary and do not retry with stale session values.' },
    { id: 'participation', title: 'Coordinate breakouts and whiteboard participation', actor: 'Facilitator + students', action: 'Request grouping and shared-canvas access only through separately authorized breakout and whiteboard adapters.', result: 'No subgroup, whiteboard content, participant move, or collaboration record is created here.', ownership: 'adapter-required', evidence: 'Breakout and collaboration decision record', recovery: 'Keep the class in the live lecture when policy, accessibility, or adapter readiness is unresolved.' },
    { id: 'screen-recording', title: 'Set screen-share and recording consent', actor: 'Instructor + observer', action: 'Delegate screen sharing and recording lifecycle to consent-aware application adapters with retention policy.', result: 'No screen, recording, file, transcript, or replay is accessed or implied by this screen.', ownership: 'adapter-required', evidence: 'Explicit consent and retention record', recovery: 'Keep sharing and recording unavailable when scope, consent, or retention cannot be proven.' },
    { id: 'class-teardown', title: 'Close the class with evidence', actor: 'Instructor + facilitator', action: 'Leave or end the selected room lifecycle and await independently observed adapter cleanup.', result: 'Local media intent is released only through the installed SDK; learning records remain application-owned.', ownership: 'installed-sdk', evidence: 'Observed leave / end plus adapter cleanup record', recovery: 'Keep closure pending until lifecycle observation and required consent-aware cleanup are recorded.' },
  ],
  controls: [
    { id: 'admit-class', label: 'Admit class', owner: 'Instructor', status: 'adapter-required', detail: 'Reserved for enrollment, lobby, and consent policy; no participant is admitted here.' }, { id: 'live-lecture', label: 'Live lecture', owner: 'Instructor', status: 'sdk-state-dependent', detail: 'Visible only after SDK readiness; this guide requests no media.' }, { id: 'accessibility', label: 'Accessibility + interpretation', owner: 'Interpreter', status: 'adapter-required', detail: 'Reserved for an authorized accommodation adapter; no caption or interpretation claim is made.' }, { id: 'breakouts-whiteboard', label: 'Breakouts + whiteboard', owner: 'Facilitator', status: 'adapter-required', detail: 'Reserved for grouping and collaboration adapters; no subgroup or canvas is created.' }, { id: 'polls-q-and-a', label: 'Polls + Q&A', owner: 'Instructor + facilitator', status: 'adapter-required', detail: 'Reserved for accessible poll, response, question, ranking, moderation, and retention policy; no response is submitted here.' }, { id: 'screen-recording', label: 'Screen share + recording', owner: 'Instructor', status: 'adapter-required', detail: 'Reserved for consent-aware adapters; no screen or recording is accessed.' },
  ],
  evidence: [
    { id: 'lobby-consent', label: 'Lobby + consent decision', status: 'adapter-required', source: 'application-owned enrollment, accessibility, and consent adapter' }, { id: 'room-joined', label: 'Live lecture joined', status: 'pending-observation', source: 'room-join-v1:room-joined' }, { id: 'breakouts', label: 'Breakout and whiteboard decision', status: 'adapter-required', source: 'application-owned breakout and collaboration adapter' }, { id: 'polls-q-and-a', label: 'Poll and Q&A lifecycle', status: 'adapter-required', source: 'application-owned poll, response, moderation, accessibility, and retention adapter' }, { id: 'screen-recording', label: 'Screen share + recording consent', status: 'adapter-required', source: 'application-owned consent and retention adapter' }, { id: 'teardown', label: 'Classroom teardown', status: 'pending-observation', source: 'room-leave-v1 or room-end-v1 plus adapter cleanup' },
  ],
  teardown: ['Stop local media only through the installed SDK lifecycle.', 'Record observed leave or end before considering the class closed.', 'Let lobby, accessibility, consent, breakout, whiteboard, screen-share, and recording adapters clean their own ephemeral state; this guide stores none.'],
  artifacts: [
    { id: 'classroom-react-reference-slot', platform: 'react', state: 'reference-only', language: 'tsx', label: 'React reference slot', preview: '// Reference only — no roster, credentials, endpoint, or adapter is included.\nexport function InteractiveClassroomGuide() {\n  return <ClassroomBoundary role=instructor />;\n}\n' }, { id: 'classroom-flutter-replication-slot', platform: 'flutter', state: 'reserved', language: 'dart', label: 'Flutter replication slot' }, { id: 'classroom-react-native-replication-slot', platform: 'react-native', state: 'reserved', language: 'tsx', label: 'React Native replication slot' },
  ],
  replication: { contract: 'language-neutral-guide-recipe-v1', preserve: ['role ids', 'step ids', 'topology ids', 'ownership boundaries', 'evidence ids', 'teardown contract'], adapters: ['lobby and enrollment', 'accessibility and interpretation', 'breakouts and whiteboard', 'consent-aware screen share and recording'] },
});

export const CASE_STUDY_SCREEN_CATALOG = freezeData([
  { id: 'live-auction', title: 'Live auction', state: 'existing guide-only fixture' },
  { id: VERTICAL_CREATOR_LIVE_SCENARIO_ID, title: 'Vertical Creator Live', state: 'implemented guide-only workbench' },
  { id: BROADCAST_CONTROL_ROOM_SCENARIO_ID, title: 'Broadcast Control Room', state: 'implemented guide-only workbench' },
  { id: CUSTOMER_SUPPORT_HANDOFF_SCENARIO_ID, title: 'Customer Support Handoff', state: 'implemented guide-only workbench' },
  { id: COMMUNITY_LIVE_CHAT_SCENARIO_ID, title: 'Community Live Chat', state: 'implemented guide-only workbench' },
  { id: INTERACTIVE_CLASSROOM_SCENARIO_ID, title: 'Interactive Classroom', state: 'implemented guide-only workbench' },
  { id: REMOTE_PODCAST_SCENARIO_ID, title: 'Remote Podcast Studio', state: 'implemented guide-only workbench' },
  { id: WATCH_TOGETHER_SCENARIO_ID, title: 'Watch Together', state: 'implemented guide-only workbench' },
  { id: HYBRID_WEBRTC_HLS_SCENARIO_ID, title: 'WebRTC Stage + Synced HLS Audience', state: 'implemented guide-only workbench' },
]);

export const VERTICAL_CREATOR_LIVE_SCENARIO = freezeData(verticalCreatorLive);
export const BROADCAST_CONTROL_ROOM_SCENARIO = freezeData(broadcastControlRoom);
export const CUSTOMER_SUPPORT_HANDOFF_SCENARIO = freezeData(customerSupportHandoff);
export const COMMUNITY_LIVE_CHAT_SCENARIO = freezeData(communityLiveChat);
export const INTERACTIVE_CLASSROOM_SCENARIO = freezeData(interactiveClassroom);
export const REMOTE_PODCAST_SCENARIO = freezeData(remotePodcastScenario);
export const WATCH_TOGETHER_SCENARIO = freezeData(watchTogetherScenario);
export const HYBRID_WEBRTC_HLS_SCENARIO = freezeData(hybridWebrtcHlsScenario);

export function getCaseStudyScenario(id) {
  if (id === VERTICAL_CREATOR_LIVE_SCENARIO_ID) return VERTICAL_CREATOR_LIVE_SCENARIO;
  if (id === BROADCAST_CONTROL_ROOM_SCENARIO_ID) return BROADCAST_CONTROL_ROOM_SCENARIO;
  if (id === CUSTOMER_SUPPORT_HANDOFF_SCENARIO_ID) return CUSTOMER_SUPPORT_HANDOFF_SCENARIO;
  if (id === COMMUNITY_LIVE_CHAT_SCENARIO_ID) return COMMUNITY_LIVE_CHAT_SCENARIO;
  if (id === INTERACTIVE_CLASSROOM_SCENARIO_ID) return INTERACTIVE_CLASSROOM_SCENARIO;
  if (id === REMOTE_PODCAST_SCENARIO_ID) return REMOTE_PODCAST_SCENARIO;
  if (id === WATCH_TOGETHER_SCENARIO_ID) return WATCH_TOGETHER_SCENARIO;
  if (id === HYBRID_WEBRTC_HLS_SCENARIO_ID) return HYBRID_WEBRTC_HLS_SCENARIO;
  return null;
}

export function validateCaseStudyScenario(scenario = VERTICAL_CREATOR_LIVE_SCENARIO) {
  const errors = [];
  if (!scenario || Object.getPrototypeOf(scenario) !== Object.prototype) return Object.freeze({ valid: false, errors: Object.freeze(['Scenario must be a plain data object.']) });
  if (scenario.schemaVersion !== CASE_STUDY_WORKBENCH_SCHEMA_VERSION || scenario.kind !== 'mediasfu-guide-only-case-study') errors.push('Scenario schema identity is invalid.');
  const canonical = getCaseStudyScenario(scenario.id);
  if (!canonical || scenario.readiness !== 'guide-only' || scenario.verification !== 'local-contract') errors.push('Scenario must remain a canonical local guide.');
  const execution = scenario.execution || {};
  if (execution.runnable !== false || execution.remote !== false || execution.mutation !== false || execution.promotionAllowed !== false || execution.adapterStatus !== 'unbound') errors.push('Scenario must remain guide-only, local, non-mutating, and unbound.');
  if (!Array.isArray(execution.blockers) || execution.blockers.length < 3) errors.push('Scenario requires explicit promotion blockers.');
  if (!Array.isArray(scenario.journey) || scenario.journey.length !== 4 || !scenario.journey.every((item) => item.id && item.label && item.detail)) errors.push('Scenario requires the four-part start-to-refinement journey.');
  if (!Array.isArray(scenario.artifacts) || !scenario.artifacts.every((artifact) => ALLOWED_PLATFORMS.includes(artifact.platform) && ['reference-only', 'reserved'].includes(artifact.state))) errors.push('Artifact slots must be platform-reserved reference data.');
  if (!Array.isArray(scenario.steps) || scenario.steps.some((step) => !['installed-sdk', 'adapter-required', 'application'].includes(step.ownership))) errors.push('Steps must retain explicit ownership boundaries.');
  // The React preview is intentionally source-shaped reference text. It is
  // never executed or exported, so inspect the surrounding guide contract
  // for unsafe transport text without rejecting the visible code slot.
  const artifactProjection = Array.isArray(scenario.artifacts)
    ? scenario.artifacts.map(({ preview, ...artifact }) => artifact)
    : [];
  const serialized = JSON.stringify({ ...scenario, artifacts: artifactProjection });
  if (FORBIDDEN_TEXT.test(serialized)) errors.push('Scenario must not contain remote or executable text.');
  if (errors.length === 0 && JSON.stringify(scenario) !== JSON.stringify(canonical)) errors.push('Scenario must exactly match the canonical deterministic projection.');
  return Object.freeze({ valid: errors.length === 0, errors: Object.freeze(errors) });
}

export function validateCaseStudyScreenCatalog(catalog = CASE_STUDY_SCREEN_CATALOG) {
  const errors = [];
  if (!Array.isArray(catalog) || catalog.length !== 9) errors.push('Catalog must contain exactly 9 screens.');
  if (Array.isArray(catalog) && new Set(catalog.map((item) => item.id)).size !== catalog.length) errors.push('Catalog screen ids must be unique.');
  if (errors.length === 0 && JSON.stringify(catalog) !== JSON.stringify(CASE_STUDY_SCREEN_CATALOG)) errors.push('Catalog must match the canonical bounded projection.');
  return Object.freeze({ valid: errors.length === 0, errors: Object.freeze(errors) });
}

export default VERTICAL_CREATOR_LIVE_SCENARIO;
