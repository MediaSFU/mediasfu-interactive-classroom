import React from 'react';
import InteractiveClassroomExperience from './showcase/InteractiveClassroomExperience';
import InteractiveClassroomParticipantExperience from './showcase/InteractiveClassroomParticipantExperience';
import { parseSolutionCapsuleParticipantSearch } from './showcase/solutionCapsuleShareLink';

function readParticipantContext() {
  if (typeof window === 'undefined' || !window.location.search) return null;
  try {
    const context = parseSolutionCapsuleParticipantSearch(window.location.search);
    return context.pack === 'interactive-classroom' ? context : null;
  } catch {
    return null;
  }
}

export default function App() {
  const routeContext = readParticipantContext();
  return routeContext
    ? <InteractiveClassroomParticipantExperience routeContext={routeContext} />
    : <InteractiveClassroomExperience />;
}
