import {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {Button, Icon} from './ui';
import {AgentSprite} from './sprite';

const WIDTH = 206;
const HEIGHT = 100;
const TONES = ['violet', 'blue', 'rose', 'mint', 'amber'];

export function nodesFor(scenario, actions) {
  return [
    ...scenario.agents.map((agent, index) => ({
      id: agent.id, title: agent.name, role: 'Agent', sub: agent.model === 'scripted' ? 'Archived model' : agent.model || 'Choose model',
      tone: TONES[index % TONES.length], icon: 'agent', sprite: index, x: 55 + Math.floor(index / 3) * 228, y: 72 + index % 3 * 165,
      private: !!agent.private_context,
    })),
    ...scenario.actions.map((id, index) => ({
      id, title: actions[id]?.label || id, role: 'Environment action', sub: actions[id]?.description || 'Local Python action',
      tone: 'mint', icon: 'bolt', x: 380 + Math.floor(index / 3) * 235, y: 154 + index % 3 * 165,
    })),
    ...scenario.events.map((event, index) => ({
      id: event.id, title: event.label, role: 'Scheduled event', sub: `Before turn ${event.turn}`,
      tone: 'amber', icon: 'clock', x: 380 + index * 235, y: 16,
    })),
  ].map(item => ({...item, ...scenario.layout[item.id]}));
}

function wires(context, nodes, links, selection, signal) {
  const points = Object.fromEntries(nodes.map(node => [node.id, node]));
  const sending = link => signal?.actor === link.source && signal.recipients.includes(link.target);
  const ordered = [...links].sort((a, b) => Number(!!sending(a)) - Number(!!sending(b)));
  for (const link of ordered) {
    const from = points[link.source];
    const to = points[link.target];
    if (!from || !to) continue;
    const speaking = sending(link);
    const active = selection === from.id || selection === to.id;
    const sameColumn = Math.abs(from.x - to.x) < WIDTH * .75;
    const forwards = to.x > from.x;
    const paired = links.some(edge => edge.source === to.id && edge.target === from.id);
    const lane = paired ? 12 : 0;
    const exitRight = sameColumn || forwards;
    const entryRight = sameColumn || !forwards;
    const x1 = from.x + (exitRight ? WIDTH : 0);
    const x2 = to.x + (entryRight ? WIDTH : 0);
    const y1 = from.y + HEIGHT / 2 - lane;
    const y2 = to.y + HEIGHT / 2 + lane;
    const bend = sameColumn ? (y1 < y2 ? 43 : 71) : Math.max(26, Math.abs(x2 - x1) * .54);
    const x0 = x1 + (exitRight ? bend : -bend);
    const x3 = x2 + (entryRight ? bend : -bend);
    context.beginPath();
    context.moveTo(x1, y1);
    context.bezierCurveTo(x0, y1, x3, y2, x2, y2);
    context.strokeStyle = speaking ? '#78beff' : active ? '#7494b3' : '#525e70';
    context.lineWidth = speaking ? 2.5 : active ? 1.7 : 1.2;
    context.setLineDash(speaking ? [5, 5] : []);
    context.stroke();
    context.setLineDash([]);
    const sign = entryRight ? 1 : -1;
    context.beginPath();
    context.moveTo(x2 + sign * 8, y2 - 4);
    context.lineTo(x2 + sign * 2, y2);
    context.lineTo(x2 + sign * 8, y2 + 4);
    context.stroke();
  }
}

export function Canvas({scenario, actions, selected, select, move, connect, addNode, allow, readOnly = false, signal = null}) {
  const viewport = useRef(null);
  const drawing = useRef(null);
  const measured = useRef(false);
  const [scale, setScale] = useState(1);
  const [drag, setDrag] = useState(null);
  const [connecting, setConnecting] = useState('');
  const [size, setSize] = useState({w: 760, h: 570});
  const nodes = useMemo(() => nodesFor(scenario, actions).map(node => (
    drag?.id === node.id ? {...node, ...drag.point} : node
  )), [scenario, actions, drag]);
  const worldWidth = Math.max(630, ...nodes.map(node => node.x + WIDTH + 35));
  const worldHeight = Math.max(520, ...nodes.map(node => node.y + HEIGHT + 28));
  const canvasWidth = Math.max(size.w / scale, worldWidth);
  const canvasHeight = Math.max(size.h / scale, worldHeight);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const {width: w, height: h} = entry.contentRect;
      setSize({w, h});
      if (!measured.current && w > 0) {
        measured.current = true;
        if (w < worldWidth) setScale(Math.max(.45, Math.min(w / worldWidth, h / worldHeight, 1)));
      }
    });
    observer.observe(viewport.current);
    return () => observer.disconnect();
  }, [worldWidth, worldHeight]);

  useEffect(() => {
    if (!scenario.agents.some(agent => agent.id === connecting)) setConnecting('');
  }, [scenario, connecting]);

  useLayoutEffect(() => {
    const canvas = drawing.current;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.ceil(canvasWidth * ratio);
    canvas.height = Math.ceil(canvasHeight * ratio);
    const context = canvas.getContext('2d');
    context.scale(ratio, ratio);
    wires(context, nodes, scenario.links, selected, signal);
  }, [canvasWidth, canvasHeight, nodes, scenario.links, selected, signal]);

  function pointerDown(event, node) {
    if (readOnly || event.button !== 0 || connecting) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({id: node.id, start: {x: event.clientX, y: event.clientY}, original: node, point: {x: node.x, y: node.y}});
  }

  function pointerMove(event) {
    if (!drag) return;
    const x = Math.max(12, Math.min(5000, Math.round(drag.original.x + (event.clientX - drag.start.x) / scale)));
    const y = Math.max(12, Math.min(5000, Math.round(drag.original.y + (event.clientY - drag.start.y) / scale)));
    setDrag({...drag, point: {x, y}});
  }

  function pointerUp() {
    if (!drag) return;
    if (Math.abs(drag.point.x - drag.original.x) + Math.abs(drag.point.y - drag.original.y) > 3) move(drag.id, drag.point);
    setDrag(null);
  }

  function activate(node) {
    if (connecting && connecting !== node.id && node.role !== 'Scheduled event') {
      connect(connecting, node.id);
      setConnecting('');
    } else {
      select(node.id);
    }
  }

  const mayConnect = scenario.agents.some(agent => agent.id === selected);
  return <section className="canvas-panel" aria-label={readOnly ? "Recorded scenario map" : "Scenario map"}>
    <div className="canvas-caption"><span className="canvas-status"><Icon name="grid" size={15}/> Scenario map</span>
      <span className="muted">{scenario.agents.length} {scenario.agents.length === 1 ? 'agent' : 'agents'} <span className="bullet">·</span> {scenario.actions.length} {scenario.actions.length === 1 ? 'action' : 'actions'}</span>
    </div>
    <div className="canvas-viewport" ref={viewport} onClick={event => {
      if (event.target.dataset.board === 'true') {setConnecting(''); if (!readOnly) select('environment');}
    }}>
      <div className="canvas-scroll-space" style={{width: canvasWidth * scale, height: canvasHeight * scale}} data-board="true">
        <div className="canvas-world" data-board="true" style={{width: canvasWidth, height: canvasHeight, transform: `scale(${scale})`}}>
          <canvas className="wires" ref={drawing} style={{width: canvasWidth, height: canvasHeight}}/>
          {nodes.map(node => {
            const speaking = signal?.actor === node.id;
            const receiving = signal?.recipients.includes(node.id);
            return <div key={node.id} className={`node ${node.tone} ${node.id === selected ? 'selected' : ''} ${speaking ? 'speaking' : ''} ${receiving ? 'receiving' : ''} ${connecting && node.id !== connecting && node.role !== 'Scheduled event' ? 'connect-target' : ''}`}
            style={{left: node.x, top: node.y, width: WIDTH, height: HEIGHT}}>
            <button type="button" className="node-main" aria-label={`${node.role}: ${node.title}`} aria-pressed={selected === node.id}
              onClick={() => activate(node)} onPointerDown={event => pointerDown(event, node)} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={() => setDrag(null)}>
              <span className="node-heading"><span className={`node-icon ${speaking && signal?.playing ? 'sprite-speaking' : ''}`}>
                {(speaking || receiving) && node.sprite != null ? <AgentSprite index={node.sprite}/> : <Icon name={node.icon} size={17}/>}
              </span><span className="node-text"><span className="node-role">{speaking ? 'Sending' : receiving ? 'Receiving' : node.role}</span><strong>{node.title}</strong></span></span>
              <span className="node-detail"><span>{node.sub}</span>{node.private && <span title="Has private information"><Icon name="lock" size={13}/></span>}</span>
            </button>
            {node.role !== 'Scheduled event' && <span className="node-port left"/>}
            {node.role === 'Agent' && !readOnly && <button className={`node-port right ${connecting === node.id ? 'active' : ''}`} type="button" title={`Start a connection from ${node.title}`}
              aria-label={`Connect from ${node.title}`} onClick={() => {select(node.id); setConnecting(connecting === node.id ? '' : node.id);}}/>}
          </div>;
          })}
        </div>
      </div>
    </div>
    {connecting && <div className="connect-hint"><Icon name="link" size={15}/> Select a recipient or environment action <Button variant="icon" icon="close" aria-label="Cancel connection" onClick={() => setConnecting('')}/></div>}
    <div className="canvas-tools">
      {!readOnly && <div className="toolbar">
        <Button icon="plus" variant="text" className="add-node-button" onClick={addNode}>Add node</Button>
        <span className="tool-divider"/>
        <Button icon="link" variant={connecting ? 'icon toggled' : 'icon'} disabled={!mayConnect} aria-label="Connect selected agent" title="Connect selected agent" onClick={() => setConnecting(connecting ? '' : selected)}/>
        <Button icon="settings" variant="icon" aria-label="Environment settings" title="Environment settings" onClick={allow}/>
      </div>}
      <div className="toolbar zoom">
        <Button icon="minus" variant="icon" aria-label="Zoom out" onClick={() => setScale(value => Math.max(.45, +(value - .1).toFixed(2)))}/>
        <span>{Math.round(scale * 100)}%</span>
        <Button icon="plus" variant="icon" aria-label="Zoom in" onClick={() => setScale(value => Math.min(1.65, +(value + .1).toFixed(2)))}/>
        <span className="tool-divider"/>
        <Button icon="expand" variant="icon" aria-label="Fit canvas" title="Fit canvas" onClick={() => {
          setScale(Math.min(1, size.w / worldWidth, size.h / worldHeight)); viewport.current.scrollTo(0, 0);
        }}/>
      </div>
    </div>
  </section>;
}
