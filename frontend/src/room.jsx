import {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {Button, Icon, Modal, Readout} from './ui';

const CAST = [
  {
    tint: '#ad95ff', glass: '#eae0ff', accent: '#7753e6', shade: '#482e9f', helmet: '#30244e',
    sprite: [
      '................', '......aaaa......', '....aallllaa....', '...alllllllla...',
      '..alllggggllla..', '..alggegeggla...', '..algggggglla...', '...allllllda....',
      '....addddda.....', '.....ahha.......', '...aallllaa.....', '..alldlldlla....',
      '..alldlldlla....', '...adddddaa.....', '....da..da......', '...aaa..aaa.....',
    ],
  },
  {
    tint: '#72dfdd', glass: '#c8fcf5', accent: '#369eac', shade: '#265766', helmet: '#203c57',
    sprite: [
      '......a.........', '......l.........', '.....ala........', '...aaaaaaa......',
      '..alllllllaa....', '..alggggllla....', '..algegellla....', '..algggglldaa...',
      '..aldddddldaa...', '...aaaaaaa......', '..alhhlllla.....', '.allddllllda....',
      '.allddllllda....', '..addddddaa.....', '...ad...ad......', '..aaa...aaa.....',
    ],
  },
  {
    tint: '#f6ad78', glass: '#fff1bf', accent: '#dd824e', shade: '#8d4c45', helmet: '#482f48',
    sprite: [
      '................', '.....aa..aa.....', '....allaaalla...', '...alllllllla...',
      '..allgggglllla..', '..alggegelllaa..', '..algggggllada..', '...aldddllaa....',
      '....addddaa.....', '.....ahhaa......', '...aalhllaa.....', '..allaallaala...',
      '..alllaallala...', '...addaaaaaa....', '...ad....ad.....', '..aaa....aaa....',
    ],
  },
  {
    tint: '#acdf8b', glass: '#f0ffca', accent: '#6baf6f', shade: '#395e65', helmet: '#2a3d44',
    sprite: [
      '................', '......aa........', '.....alla.......', '....allllaa.....',
      '...allglllla....', '..allggaaglla...', '..allggegglla...', '..allggggglla...',
      '...alddlllda....', '....addddaa.....', '....ahlhlaa.....', '...alhlhlaaa....',
      '..alllhlllda....', '...adddddaa.....', '...ad...ad......', '..aaa...aaa.....',
    ],
  },
];

function Sprite({variant}) {
  const canvas = useRef(null);
  useLayoutEffect(() => {
    const context = canvas.current.getContext('2d');
    const shade = {a: variant.helmet, l: variant.accent, d: variant.shade, h: variant.tint, g: variant.glass, e: '#16172c'};
    context.clearRect(0, 0, 16, 16);
    variant.sprite.forEach((row, y) => [...row].forEach((pixel, x) => {
      if (pixel === '.') return;
      context.fillStyle = shade[pixel];
      context.fillRect(x, y, 1, 1);
    }));
  }, [variant]);
  return <canvas className="pixel-character" width="16" height="16" ref={canvas} aria-hidden="true"/>;
}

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

function compactValue(value) {
  if (value === null) return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'object') {
    const values = Array.isArray(value) ? value : Object.keys(value);
    return values.length ? `${values.length} ${values.length === 1 ? 'entry' : 'entries'}` : 'Empty';
  }
  return String(value);
}

const kinds = {
  message: ['Message', 'message'],
  injection: ['Scheduled event', 'clock'],
  observation: ['Environment', 'target'],
  action: ['Environment action', 'bolt'],
  rejected: ['Rejected', 'info'],
  error: ['Run stopped', 'info'],
  outcome: ['Outcome', 'check'],
};

export function Room({scenario, selected, select, events, recent, running, addNode, editEnvironment, onFrame, jumpRequest, setJumpRequest}) {
  const frames = useMemo(() => playbackFrames(events), [events]);
  const [cursor, setCursor] = useState(0);
  const [auto, setAuto] = useState(() => recent && !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [rate, setRate] = useState(1);
  const [stateOpen, setStateOpen] = useState(false);
  const panel = useRef(null);
  const [wide, setWide] = useState(true);
  const event = frames[cursor - 1];
  const snapshot = events[0]?.type === 'start' ? events[0].scenario : scenario;
  const state = useMemo(() => {
    const visible = Object.fromEntries(Object.entries(snapshot.initial_state).filter(([key]) => !Object.hasOwn(snapshot.state_visibility, key)));
    if (!event) return visible;
    for (const row of events) {
      if (row.seq > event.seq) break;
      if (row.type === 'action') Object.assign(visible, row.public_updates);
    }
    return visible;
  }, [snapshot, events, event]);
  const activeIndex = snapshot.agents.findIndex(agent => agent.id === event?.actor);
  const activeAgent = snapshot.agents[activeIndex];
  const variant = CAST[activeIndex] || CAST[Math.max(activeIndex, 0) % CAST.length];
  const frameLabel = event ? kinds[event.type][0] : '';
  const frameIcon = event ? kinds[event.type][1] : 'message';
  const done = !running && cursor >= frames.length;
  const isPlaying = auto && !done;
  const privateEvent = Array.isArray(event?.recipients);
  const chosenState = Object.entries(state).slice(0, 3);
  const columns = Math.min(snapshot.agents.length, wide ? 4 : 3);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWide(entry.contentRect.width >= 650));
    observer.observe(panel.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!auto || cursor >= frames.length) return;
    const delay = cursor === 0 ? 180 : 1150 / rate;
    const timer = window.setTimeout(() => setCursor(cursor + 1), delay);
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

  useEffect(() => {
    onFrame(event?.seq ?? null);
  }, [event?.seq, onFrame]);

  function jump(next) {
    setAuto(false);
    setCursor(Math.min(frames.length, Math.max(0, next)));
  }

  function play() {
    if (done) setCursor(0);
    setAuto(done || !auto);
  }

  const agentName = id => snapshot.agents.find(agent => agent.id === id)?.name || id;
  const record = events.length > 0 || running;
  return <section className="canvas-panel room" aria-label="Observation room" ref={panel}>
    <div className="room-top">
      <div><Icon name="room" size={17}/><strong>Observation room</strong></div>
      <span className={`room-mode ${running ? 'live' : ''}`}><span/>{running ? 'Live run' : record ? 'Recorded run' : 'Ready'}</span>
    </div>
    <div className="room-world">
      <div className="room-floor" aria-hidden="true"/>
      <div className="room-wall" aria-hidden="true"><i/><i/><i/><i/><i/><i/><i/><i/><i/></div>
      <button type="button" className="room-console" aria-label={record ? 'Inspect environment at this step' : 'Environment settings'} onClick={record ? () => setStateOpen(true) : editEnvironment}>
        <span className="console-top"><span><Icon name="boxes" size={15}/> Environment</span><Icon name={record ? 'eye' : 'settings'} size={14}/></span>
        {chosenState.length > 0 ? <span className="state-readout" style={{'--readout-columns': chosenState.length}}>
          {chosenState.map(([key, value]) => <span key={key}><small title={key}>{key.replaceAll('_', ' ')}</small><strong title={compactValue(value)}>{compactValue(value)}</strong></span>)}
        </span> : <span className="state-empty">{record ? 'No public state at this step' : 'Set starting values in the inspector'}</span>}
      </button>
      <div className={`dialogue ${event ? 'has-event' : ''} ${privateEvent ? 'private-event' : ''}`} style={{'--speaker': variant.tint, '--speaker-point': activeIndex < 0 ? '50%' : `${(activeIndex % columns + .5) * 100 / columns}%`}}>
        {event ? <>
          <div className="dialogue-caption">
            <span><Icon name={frameIcon} size={14}/>{activeAgent?.name || (event.type === 'outcome' ? 'Run complete' : 'Environment')} <i/> {frameLabel}</span>
            {privateEvent && <span className="private-indicator"><Icon name="lock" size={12}/> To {event.recipients.map(agentName).join(', ') || 'no agents'}</span>}
          </div>
          <p>{event.type === 'outcome' ? event.reason : event.text}</p>
        </> : <div className="dialogue-idle">
          <Icon name={record ? 'play' : 'message'} size={19}/>
          <div><strong>{running ? 'Waiting for the first event' : record ? 'Start of recording' : 'Agents are ready'}</strong>
            <span>{record ? 'Use the playback controls to explore the run.' : 'Run the scenario to watch them interact.'}</span></div>
        </div>}
      </div>
      <div className="room-cast" data-playing={isPlaying} style={{'--cast-columns': columns}}>
        {snapshot.agents.map((agent, index) => {
          const color = CAST[index % CAST.length];
          const speaking = activeAgent?.id === agent.id;
          const receiving = privateEvent && event.recipients.includes(agent.id);
          return <button type="button" key={agent.id} className={`cast-member ${selected === agent.id ? 'chosen' : ''} ${speaking ? 'speaking' : ''} ${receiving ? 'receiving' : ''}`}
            style={{'--character': color.tint}} onClick={() => select(agent.id)} aria-pressed={selected === agent.id}
            aria-label={`Agent: ${agent.name}`}>
            <span className="avatar-area">
              <span className="avatar-halo"/>
              <span className="avatar-platform"/>
              <Sprite variant={color}/>
              {speaking && <span className="signal-wave" aria-hidden="true"><i/><i/><i/></span>}
              {receiving && <span className="receiving-signal" aria-hidden="true"><Icon name="message" size={12}/></span>}
            </span>
            <span className="cast-label"><strong>{agent.name}</strong>{agent.private_context && <span title="Has private information"><Icon name="lock" size={12}/></span>}</span>
            <span className="cast-detail">{agent.model === 'scripted' ? 'Scripted agent' : agent.model.split('/').at(-1)}</span>
          </button>;
        })}
      </div>
    </div>
    <div className="room-footer">
      {record ? <>
        <div className="transport">
          <Button icon="back" variant="icon" title="Previous event" aria-label="Previous event" disabled={!cursor} onClick={() => jump(cursor - 1)}/>
          <Button icon={isPlaying ? 'pause' : 'play'} variant="icon transport-play" title={isPlaying ? 'Pause playback' : 'Play recording'}
            aria-label={isPlaying ? 'Pause playback' : 'Play recording'} disabled={!frames.length && !running} onClick={play}/>
          <Button icon="forward" variant="icon" title="Next event" aria-label="Next event" disabled={cursor >= frames.length} onClick={() => jump(cursor + 1)}/>
        </div>
        <input type="range" min="0" max={frames.length || 1} value={cursor} aria-label="Playback position" disabled={!frames.length}
          onChange={e => jump(Number(e.target.value))}/>
        <span className="step-count" aria-live="off">{cursor} / {frames.length}</span>
        <select className="playback-rate" value={rate} aria-label="Playback speed" onChange={e => setRate(Number(e.target.value))}>
          <option value="0.5">½×</option><option value="1">1×</option><option value="2">2×</option><option value="4">4×</option>
        </select>
      </> : <>
        <Button icon="plus" onClick={addNode}>Add node</Button>
        <span className="room-count">{snapshot.agents.length} {snapshot.agents.length === 1 ? 'agent' : 'agents'} <span>·</span> {scenario.actions.length} {scenario.actions.length === 1 ? 'action' : 'actions'}</span>
      </>}
    </div>
    {stateOpen && <Modal title="Environment at this step" subtitle={`Public state · Playback step ${cursor}`} onClose={() => setStateOpen(false)}>
      <Readout values={state} labels={Object.fromEntries(snapshot.agents.map(agent => [agent.id, agent.name]))}/>
      <div className="modal-footer"><Button onClick={() => setStateOpen(false)}>Done</Button></div>
    </Modal>}
  </section>;
}
