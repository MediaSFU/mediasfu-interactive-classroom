import React, { useEffect, useState } from 'react';
import { effectiveClassroomItemPageLimit } from './classroomCapacity';
import { classroomParticipants, isSigningAvatar } from './classroomLiveFeatures';
import './ClassroomWhiteboardPicker.css';

function candidates(parameters = {}) {
  const host = String(parameters.member || '');
  const seen = new Set();
  return classroomParticipants(parameters)
    .filter((person) => {
      const name = String(person?.name || '').trim();
      if (!name || name === host || isSigningAvatar(name) || seen.has(name)) return false;
      seen.add(name);
      return true;
    });
}

export default function ClassroomWhiteboardPicker({ parameters, disabled, busy, onConfirm }) {
  const people = candidates(parameters);
  const boardCapacity = effectiveClassroomItemPageLimit(parameters);
  const learnerCapacity = Math.max(0, boardCapacity - 1);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState([]);

  useEffect(() => {
    if (!open) setSelected([]);
  }, [open]);

  const toggle = (name) => setSelected((current) => {
    if (current.includes(name)) return current.filter((entry) => entry !== name);
    if (current.length >= learnerCapacity) return current;
    return [...current, name];
  });

  if (!open) {
    return (
      <button type="button" disabled={disabled || busy} onClick={() => setOpen(true)}>
        Choose people &amp; open board
      </button>
    );
  }

  return (
    <section className="classroom-board-picker" role="dialog" aria-modal="false" aria-label="Choose whiteboard participants">
      <header>
        <div><small>WHITEBOARD ACCESS</small><strong>Choose who can draw</strong></div>
        <span>{selected.length}/{learnerCapacity} learners</span>
      </header>
      <p>The teacher is always included. Pick up to {learnerCapacity} learners — {boardCapacity} people total on the board.</p>
      <div className="classroom-board-picker__people">
        {people.map((person) => {
          const name = String(person.name).trim();
          const checked = selected.includes(name);
          const locked = !checked && selected.length >= learnerCapacity;
          return (
            <label key={person.id || name} data-selected={String(checked)} data-locked={String(locked)}>
              <input type="checkbox" checked={checked} disabled={locked} onChange={() => toggle(name)} />
              <i>{name.slice(0, 1).toUpperCase()}</i><span><strong>{name}</strong><small>{checked ? 'Can draw' : 'View only'}</small></span>
            </label>
          );
        })}
      </div>
      <footer>
        <button type="button" className="is-secondary" onClick={() => setOpen(false)}>Cancel</button>
        <button type="button" disabled={busy} onClick={async () => {
          const outcome = await onConfirm(selected);
          if (!outcome || outcome.ok !== false) setOpen(false);
        }}>{selected.length ? `Open for ${selected.length} ${selected.length === 1 ? 'learner' : 'learners'}` : 'Open for teacher only'}</button>
      </footer>
    </section>
  );
}
