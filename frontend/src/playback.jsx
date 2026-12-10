import {useEffect, useMemo, useState} from 'react';
import {Canvas} from './canvas';
import {Button, Icon} from './ui';

function playbackFrames(events) {
  return events.flatMap((event, index) => {
    const next = events[index + 1];
    const prior = events[index - 1];
    if (event.type === 'action') {
      if (next?.type === 'observation' && next.recipients === null && next.actor === event.actor && next.turn === event.turn) {
        return [{...event, text: next.text, seq: next.seq}];
      }
      return [event];
    }
    if (event.type === 'observation' && event.recipients === null && prior?.type === 'action' && prior.actor === event.actor && prior.turn === event.turn) return [];
    return ['message', 'observation', 'injection', 'rejected', 'error', 'outcome'].includes(event.type) ? [event] : [];
  });
}

const labels = {
  message: 'Message', injection: 'Scheduled event', observation: 'Environment', action: 'Action',
  rejected: 'Action rejected', error: 'Run stopped', outcome: 'Run complete',
};

export function Playback({scenario, actions, selected, select, events, recent, running, onFrame, jumpRequest, setJumpRequest}) {
  const frames = useMemo(() => playbackFrames(events), [events]);
  const [cursor, setCursor] = useState(0);
  const [auto, setAuto] = useState(() => recent && !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [rate, setRate] = useState(1);
  const start = events[0]?.type === 'start' ? events[0] : null;
  const snapshot = start ? {...start.scenario, layout: start.layout || {}} : scenario;
  const event = frames[cursor - 1];
  const done = !running && cursor >= frames.length;
  const playing = auto && !done;
  const name = id => snapshot.agents.find(agent => agent.id === id)?.name || id;
  const communicating = event?.type === 'message';
  const recipientIds = event?.recipients === null
    ? snapshot.agents.filter(agent => agent.id !== event.actor).map(agent => agent.id)
    : event?.recipients || [];

  useEffect(() => {
    if (!auto || cursor >= frames.length) return;
    const timer = window.setTimeout(() => setCursor(cursor + 1), cursor ? 1450 / rate : 180);
    return () => window.clearTimeout(timer);
  }, [auto, cursor, frames.length, rate]);

  useEffect(() => {
    if (!jumpRequest) return;
    const index = frames.findIndex(frame => frame.seq >= jumpRequest.seq);
    if (index < 0) return;
    setAuto(false);
    setCursor(index + 1);
    setJumpRequest(null);
  }, [jumpRequest, frames, setJumpRequest]);

  useEffect(() => {onFrame(event?.seq ?? null);}, [event?.seq, onFrame]);

  function jump(next) {
    setAuto(false);
    setCursor(Math.min(frames.length, Math.max(0, next)));
  }

  return <div className="playback-workspace">
    <Canvas scenario={snapshot} actions={actions} selected={selected} select={select} readOnly
      signal={communicating ? {actor: event.actor, recipients: recipientIds, playing} : null}/>
    <section className="playback-dock" aria-label="Message playback">
      {event ? <div className="message-detail">
        <div className="message-meta">
          <span className="event-label">{labels[event.type]}</span>
          {event.turn && <span>Turn {event.turn}</span>}
          {communicating && event.actor && <span className="message-route"><strong>{name(event.actor)}</strong>
            <Icon name="arrow" size={12}/><strong>{event.recipients === null ? 'All agents' : recipientIds.map(name).join(', ') || 'No recipients'}</strong>
            {event.recipients !== null && <Icon name="lock" size={12}/>}</span>}
        </div>
        <p>{event.type === 'outcome' ? event.reason : event.text}</p>
      </div> : <div className="message-detail pending-message">
        <span className="feature-icon blue"><Icon name="message" size={17}/></span>
        <span>{running ? 'Waiting for the first conversation event' : 'Play the recording to follow the conversation.'}</span>
      </div>}
      <div className="playback-controls">
        <div className="transport">
          <Button icon="back" variant="icon" aria-label="Previous event" title="Previous event" disabled={!cursor} onClick={() => jump(cursor - 1)}/>
          <Button icon={playing ? 'pause' : 'play'} variant="icon transport-play" title={playing ? 'Pause' : 'Play'}
            aria-label={playing ? 'Pause playback' : 'Play recording'} disabled={!frames.length && !running}
            onClick={() => {if (done) setCursor(0); setAuto(done || !auto);}}/>
          <Button icon="forward" variant="icon" title="Next event" aria-label="Next event" disabled={cursor >= frames.length} onClick={() => jump(cursor + 1)}/>
        </div>
        <input type="range" min="0" max={frames.length || 1} value={cursor} aria-label="Playback position"
          disabled={!frames.length} onChange={e => jump(Number(e.target.value))}/>
        <span className="step-count">{cursor} of {frames.length}</span>
        <select className="playback-rate" value={rate} aria-label="Playback speed" onChange={e => setRate(Number(e.target.value))}>
          <option value="0.5">½×</option><option value="1">1×</option><option value="2">2×</option><option value="4">4×</option>
        </select>
      </div>
    </section>
  </div>;
}
