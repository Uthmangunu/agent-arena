import {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {Button, Icon} from './ui';

const WIDTH = 206;
const HEIGHT = 100;
const TONES = ['violet', 'blue', 'rose', 'mint', 'amber'];

export function nodesFor(scenario, actions) {
  return [
    ...scenario.agents.map((agent, index) => ({
      id: agent.id, title: agent.name, role: 'Agent', sub: agent.model === 'scripted' ? 'Scripted demo' : agent.model,
      tone: TONES[index % TONES.length], icon: 'agent', x: 55 + Math.floor(index / 3) * 228, y: 72 + index % 3 * 165,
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

function wires(context, nodes, links, selection) {
  const points = Object.fromEntries(nodes.map(node => [node.id, node]));
  for (const link of links) {
    const from = points[link.source];
    const to = points[link.target];
    if (!from || !to) continue;
    const active = selection === from.id || selection === to.id;
    const sameColumn = Math.abs(from.x - to.x) < 130;
    const x1 = from.x + WIDTH;
    const x2 = sameColumn ? to.x + WIDTH : to.x;
    const y1 = from.y + HEIGHT / 2;
    const y2 = to.y + (sameColumn ? 70 : HEIGHT / 2);
    const bend = sameColumn ? (y1 < y2 ? 47 : 80) : Math.max(35, Math.abs(x2 - x1) * .5);
    context.beginPath();
    context.moveTo(x1, y1);
    context.bezierCurveTo(x1 + bend, y1, x2 + (sameColumn ? bend : -bend), y2, x2, y2);
    context.strokeStyle = active ? '#bb98ff' : '#70678b';
    context.lineWidth = active ? 1.7 : 1.2;
    context.stroke();
    context.beginPath();
    context.arc(x2, y2, active ? 3.2 : 2.5, 0, Math.PI * 2);
    context.fillStyle = active ? '#cbb0ff' : '#8b7da9';
    context.fill();
  }
}

export function Canvas({scenario, actions, selected, select, move, connect, addNode, allow}) {
  const viewport = useRef(null);
  const drawing = useRef(null);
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
    const observer = new ResizeObserver(([entry]) => setSize({w: entry.contentRect.width, h: entry.contentRect.height}));
    observer.observe(viewport.current);
    return () => observer.disconnect();
  }, []);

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
    wires(context, nodes, scenario.links, selected);
  }, [canvasWidth, canvasHeight, nodes, scenario.links, selected]);

  function pointerDown(event, node) {
    if (event.button !== 0 || connecting) return;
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
  return <section className="canvas-panel" aria-label="Scenario canvas">
    <div className="canvas-caption"><span className="canvas-status"><Icon name="grid" size={15}/> Scenario canvas</span>
      <span className="muted">{scenario.agents.length} {scenario.agents.length === 1 ? 'agent' : 'agents'} <span className="bullet">·</span> {scenario.actions.length} {scenario.actions.length === 1 ? 'action' : 'actions'}</span>
    </div>
    <div className="canvas-viewport" ref={viewport} onClick={event => {
      if (event.target.dataset.board === 'true') {setConnecting(''); select('environment');}
    }}>
      <div className="canvas-scroll-space" style={{width: canvasWidth * scale, height: canvasHeight * scale}} data-board="true">
        <div className="canvas-world" data-board="true" style={{width: canvasWidth, height: canvasHeight, transform: `scale(${scale})`}}>
          <canvas className="wires" ref={drawing} style={{width: canvasWidth, height: canvasHeight}}/>
          {nodes.map(node => <div key={node.id} className={`node ${node.tone} ${node.id === selected ? 'selected' : ''} ${connecting && node.id !== connecting && node.role !== 'Scheduled event' ? 'connect-target' : ''}`}
            style={{left: node.x, top: node.y, width: WIDTH, height: HEIGHT}}>
            <button type="button" className="node-main" aria-label={`${node.role}: ${node.title}`} aria-pressed={selected === node.id}
              onClick={() => activate(node)} onPointerDown={event => pointerDown(event, node)} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={() => setDrag(null)}>
              <span className="node-heading"><span className="node-icon"><Icon name={node.icon} size={17}/></span><span className="node-text"><span className="node-role">{node.role}</span><strong>{node.title}</strong></span></span>
              <span className="node-detail"><span>{node.sub}</span>{node.private && <span title="Has private information"><Icon name="lock" size={13}/></span>}</span>
            </button>
            {node.role !== 'Scheduled event' && <span className="node-port left"/>}
            {node.role === 'Agent' && <button className={`node-port right ${connecting === node.id ? 'active' : ''}`} type="button" title={`Start a connection from ${node.title}`}
              aria-label={`Connect from ${node.title}`} onClick={() => {select(node.id); setConnecting(connecting === node.id ? '' : node.id);}}/>}
          </div>)}
        </div>
      </div>
    </div>
    {connecting && <div className="connect-hint"><Icon name="link" size={15}/> Select a recipient or environment action <Button variant="icon" icon="close" aria-label="Cancel connection" onClick={() => setConnecting('')}/></div>}
    <div className="canvas-tools">
      <div className="toolbar">
        <Button icon="plus" variant="icon" aria-label="Add node" title="Add node" onClick={addNode}/>
        <span className="tool-divider"/>
        <Button icon="link" variant={connecting ? 'icon toggled' : 'icon'} disabled={!mayConnect} aria-label="Connect selected agent" title="Connect selected agent" onClick={() => setConnecting(connecting ? '' : selected)}/>
        <Button icon="settings" variant="icon" aria-label="Environment settings" title="Environment settings" onClick={allow}/>
      </div>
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
