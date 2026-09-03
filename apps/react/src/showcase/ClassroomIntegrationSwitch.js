import React from 'react';
import './ClassroomIntegrationSwitch.css';

/**
 * The same classroom, built three ways. Keeping them on one page and one
 * subject is the point: the usual way to compare integration styles is to read
 * two different demos and infer the difference, which mostly teaches you the
 * difference between the two demos.
 *
 * WHAT THE COPY HAS TO DO
 * The earlier wording — "Build it yourself" against "Use theirs as it comes" —
 * read as though only one of the three tabs was MediaSFU and the other two were
 * something you either wrote or borrowed. It is all MediaSFU on every tab: the
 * room, the media, the board, the polls, the groups, the backgrounds and the
 * recording ship the same way whichever tab is selected. The single thing that
 * changes is who paints the interface. A reader who is not a developer needs to
 * know they are not signing up to build a classroom; a developer needs to know
 * exactly which surface is theirs. Both are now said outright, once, above the
 * tabs, and the meter under each tab restates it without words.
 */

/** Segments in the "who draws the screen" meter. Five is enough resolution to
 *  separate the three tabs and few enough to read at a glance. */
export const CLASSROOM_DRAW_SEGMENTS = 5;

export const CLASSROOM_MODES = Object.freeze([
  Object.freeze({
    id: 'headless',
    tab: 'You draw the screen',
    effort: 'Most work · most control',
    title: 'MediaSFU runs the class and never draws on it',
    summary: 'Every control on this tab was drawn by this page. MediaSFU is underneath the whole time — moving the video, opening the board, splitting the groups — it simply never puts anything on screen.',
    good: 'Nothing on screen belongs to anyone but you.',
    cost: 'Every control is one you build.',
    // Said before anyone starts, not discovered afterwards. The honest split:
    // headless gives you every *session* — start the board, open the poll, move
    // people — and the drawing surface itself is the one thing that is far more
    // expensive to rebuild than to import, which is what the third tab is for.
    has: ['Polls', 'Camera approval', 'Virtual backgrounds', 'Board on and off for the class'],
    lacks: ['The drawing canvas itself'],
    youDraw: 5,
    drawCaption: 'You draw all of it. MediaSFU stays invisible underneath.',
    forDevelopers: 'methods/utils/headless/* — every helper takes the parameter bag and returns {ok, error}.',
  }),
  Object.freeze({
    id: 'returned-ui',
    tab: 'MediaSFU draws the screen',
    effort: 'Least work · fastest to ship',
    title: 'MediaSFU’s own room, with your pieces inside it',
    summary: 'The layout and every window come from MediaSFU exactly as shipped. You hand it your cards, your buttons and your wording, and it renders those in place of its own.',
    good: 'A working class in an afternoon.',
    cost: 'You do not choose the arrangement.',
    has: ['Everything, including the canvas', 'Every MediaSFU window', 'Your cards and buttons'],
    lacks: ['Control of where things sit'],
    youDraw: 1,
    drawCaption: 'MediaSFU draws almost all of it. You supply the pieces that go inside.',
    forDevelopers: 'uiOverrides — 45 swap points, each {component} or {render}, given the real props.',
  }),
  Object.freeze({
    id: 'bridge',
    tab: 'Split it between you',
    effort: 'Some work · balanced',
    title: 'Your layout around MediaSFU’s hard parts',
    summary: 'This page arranges the class and drops MediaSFU’s own board, poll, groups, background and recording panels straight into it — the pieces that cost far more to rebuild than to import.',
    good: 'Your layout, without rebuilding a whiteboard.',
    cost: 'Imported panels arrive in MediaSFU’s styling.',
    has: ['The drawing canvas', 'Polls, groups, backgrounds, recording', 'Your layout around them'],
    lacks: ['Their markup is theirs to restyle'],
    youDraw: 3,
    drawCaption: 'You draw the layout. MediaSFU draws the parts that are expensive to build.',
    forDevelopers: 'Import the Modern* component and pass renderMode="inline" — the legacy one ignores it.',
  }),
]);

export function findClassroomMode(id) {
  return CLASSROOM_MODES.find((mode) => mode.id === id) || CLASSROOM_MODES[0];
}

/** Who paints how much of the interface, said without words. The segments
 *  filled from the left are yours; the rest are MediaSFU's. */
function DrawMeter({ youDraw, compact = false }) {
  return (
    <span className={compact ? 'classroom-switch__meter is-compact' : 'classroom-switch__meter'} aria-hidden="true">
      {Array.from({ length: CLASSROOM_DRAW_SEGMENTS }, (_, index) => (
        <i key={index} data-owner={index < youDraw ? 'you' : 'mediasfu'} />
      ))}
    </span>
  );
}

export default function ClassroomIntegrationSwitch({ mode, onChange }) {
  const active = findClassroomMode(mode);
  return (
    <section className="classroom-switch" aria-label="How this classroom is built">
      <div className="classroom-switch__head">
        <div className="classroom-switch__eyebrow">
          <p>One classroom · three integrations</p>
          <span className="classroom-switch__badge">All three are MediaSFU</span>
        </div>
        <h3>{active.title}</h3>
        <span className="classroom-switch__summary">{active.summary}</span>
      </div>

      {/* The sentence the old wording left the reader to guess at. It does not
          change with the tab, because it is true on all three. */}
      <p className="classroom-switch__ownership">
        <strong>MediaSFU ships the whole classroom</strong> — live video, polls, the shared board,
        breakout groups, virtual backgrounds and recording. No tab here asks you to build a
        classroom. The only thing that changes between them is <em>who draws the interface</em>.
      </p>

      <div className="classroom-switch__tabs" role="tablist" aria-label="Choose how this classroom is built">
        {CLASSROOM_MODES.map((option, index) => (
          <button
            key={option.id}
            type="button"
            role="tab"
            id={`classroom-mode-${option.id}`}
            aria-selected={option.id === active.id}
            aria-controls="classroom-mode-panel"
            className={option.id === active.id ? 'is-active' : ''}
            onClick={() => onChange(option.id)}
          >
            <span className="classroom-switch__tab-index" aria-hidden="true">{index + 1}</span>
            <strong>{option.tab}</strong>
            <small>{option.effort}</small>
            <DrawMeter youDraw={option.youDraw} compact />
          </button>
        ))}
      </div>

      {/* Reads the bars on the three tabs above. A fourth, larger copy of the
          selected tab's meter sat here at first and only made the row look like
          a progress bar; the key plus one sentence says the same thing once. */}
      <div className="classroom-switch__draw">
        <strong>Who draws the screen</strong>
        <p>{active.drawCaption}</p>
        <span className="classroom-switch__legend">
          <b><i data-owner="you" aria-hidden="true" />You</b>
          <b><i data-owner="mediasfu" aria-hidden="true" />MediaSFU</b>
        </span>
      </div>

      {/* The trade-off is the reason to have three tabs, so it is stated rather
          than left for the reader to work out — and what each build can and
          cannot do is said here, before anything is started, rather than
          discovered as a note beside a control that has already been pressed. */}
      <dl className="classroom-switch__tradeoff">
        <div className="classroom-switch__good">
          <dt>Why choose this</dt>
          <dd>{active.good}</dd>
        </div>
        <div className="classroom-switch__cost">
          <dt>What you give up</dt>
          <dd>{active.cost}</dd>
        </div>
      </dl>

      <div className="classroom-switch__capabilities">
        <div className="classroom-switch__has">
          <strong>Works on this tab</strong>
          <ul>{active.has.map((item) => <li key={item}>{item}</li>)}</ul>
        </div>
        <div className="classroom-switch__lacks">
          <strong>Not on this tab</strong>
          <ul>{active.lacks.map((item) => <li key={item}>{item}</li>)}</ul>
        </div>
      </div>

      {/* A regular reader wants to see it work; a developer wants to know what
          made it work. The second audience gets one line, out of the way. */}
      <details className="classroom-switch__devnote">
        <summary>What this uses, for developers</summary>
        <p>{active.forDevelopers}</p>
      </details>
    </section>
  );
}
