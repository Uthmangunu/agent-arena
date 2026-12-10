import {useEffect, useMemo, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Canvas, nodesFor} from './canvas';
import {Inspector, ModelField, Review} from './editor';
import {Playback} from './playback';
import {Experiments, RunLibrary, Share, Timeline} from './runs';
import {api, Button, download, Field, Icon, Modal} from './ui';
import './style.css';

const starter = {
  version: 1, name: 'Untitled scenario', description: '',
  agents: [{id: 'agent_1', name: 'Agent 1', identity: '', private_context: '', model: null}],
  links: [], actions: [], events: [], initial_state: {}, state_visibility: {}, outcomes: [],
  max_turns: 8, stop_keyword: '', budget_usd: .25, max_output_tokens: 256, layout: {},
};

function nextId(stem, scenario) {
  const used = new Set([...scenario.agents.map(item => item.id), ...scenario.actions, ...scenario.events.map(item => item.id)]);
  let index = 1;
  while (used.has(`${stem}_${index}`)) index++;
  return `${stem}_${index}`;
}

function Sidebar({page, navigate, saved, savedId, newScenario, loadSaved, loadTemplate, templates, connected, connection}) {
  const [mobile, setMobile] = useState(false);
  const nav = (next, callback) => { navigate(next); callback?.(); setMobile(false); };
  return <>
    <div className="mobile-nav"><Brand/><Button icon="menu" variant="icon" aria-label="Toggle navigation" aria-expanded={mobile} onClick={() => setMobile(!mobile)}/></div>
    <aside className={`sidebar ${mobile ? 'mobile-open' : ''}`} aria-label="Workspace navigation">
      <Brand/>
      <div className="sidebar-main">
        <Button className="new-scenario full" icon="plus" onClick={() => {newScenario(); setMobile(false);}}>New scenario</Button>
        <nav className="nav-group"><h2>Workspace</h2>
          {[
            ['builder', 'grid', 'Scenario builder'], ['runs', 'history', 'Run history'], ['experiments', 'experiment', 'Experiments'],
          ].map(([key, icon, label]) => <button key={key} className={`nav-button ${page === key ? 'active' : ''}`}
            aria-current={page === key ? 'page' : undefined} onClick={() => nav(key)}><Icon name={icon}/>{label}</button>)}
        </nav>
        {!!saved.length && <nav className="nav-group saved-nav"><h2>Saved scenarios</h2>
          {saved.map(item => <button key={item.id} className={`nav-button ${savedId === item.id && page === 'builder' ? 'active' : ''}`}
            onClick={() => nav('builder', () => loadSaved(item.id))}><Icon name="layers" size={16}/><span>{item.name}</span></button>)}
        </nav>}
        <nav className="nav-group"><h2>Starter templates</h2>
          {templates.map(item => <button key={item.id} className="nav-button template-link" onClick={() => nav('builder', () => loadTemplate(item.id))}>
            <Icon name={item.icon} size={16}/><span>{item.title}</span></button>)}
        </nav>
      </div>
      <button className="connection-status" onClick={() => {connection(); setMobile(false);}}>
        <span className={`status-dot ${connected ? '' : 'disconnected'}`}/><span><strong>OpenRouter</strong><small>{connected ? 'Connected' : 'Not connected'}</small></span><Icon name="chevron" size={15}/>
      </button>
    </aside>
  </>;
}

function Brand() {
  return <div className="brand"><span className="brand-icon"><Icon name="arena" size={24}/></span><span><strong>Agent Arena</strong></span></div>;
}

function TemplatePicker({templates, start, onClose}) {
  return <Modal title="New scenario" subtitle="Start with an example or build your own environment." wide onClose={onClose}>
    <div className="template-grid">
      {templates.map((item, index) => <button type="button" key={item.id} className="template-card" onClick={() => start(item.id)}>
        <span className={`feature-icon ${['violet','mint','amber'][index % 3]}`}><Icon name={item.icon}/></span>
        <small>{item.category}</small><strong>{item.title}</strong><span>{item.description}</span>
      </button>)}
      <button type="button" className="template-card blank-card" onClick={() => start('blank')}>
        <span className="feature-icon blue"><Icon name="plus"/></span><small>Custom</small><strong>Blank scenario</strong><span>Define the agents, connections, and environment yourself.</span>
      </button>
    </div>
  </Modal>;
}

function AddPicker({scenario, actions, add, onClose}) {
  return <Modal title="Add a node" subtitle="Choose what you want to add to the scenario." onClose={onClose}>
    <div className="add-list">
      <button type="button" disabled={scenario.agents.length >= 12} onClick={() => add('agent')}><span className="feature-icon violet"><Icon name="agent"/></span>
        <span><strong>Agent</strong><small>An identity, model, and private information</small></span><Icon name="plus" size={17}/></button>
      <button type="button" disabled={scenario.events.length >= 100} onClick={() => add('event')}><span className="feature-icon amber"><Icon name="clock"/></span>
        <span><strong>Scheduled event</strong><small>A message delivered before a chosen turn</small></span><Icon name="plus" size={17}/></button>
      {Object.values(actions).filter(action => !scenario.actions.includes(action.id)).map(action =>
        <button type="button" key={action.id} onClick={() => add('action', action.id)}><span className="feature-icon mint"><Icon name="bolt"/></span>
          <span><strong>{action.label}</strong><small>{action.description}</small></span><Icon name="plus" size={17}/></button>)}
    </div>
  </Modal>;
}

function Connection({connected, update, onClose, authorize, authorizing, authorizationError}) {
  const [key, setKey] = useState('');
  const [manual, setManual] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(value) {
    setError(''); setBusy(true);
    try {
      const result = await api('connection', {key: value});
      update(result.connected); onClose();
    } catch (err) {setError(err.message); setBusy(false);}
  }
  return <Modal title="OpenRouter" subtitle="Manage the model provider for this workspace." onClose={onClose}>
    {connected ? <p className="callout"><Icon name="check" size={16}/> Connected for this server session.</p> :
      <Button icon="arrow" variant="primary" disabled={authorizing} onClick={authorize}>
        {authorizing ? 'Opening OpenRouter…' : 'Continue to OpenRouter'}
      </Button>}
    {manual && <Field label="API key"><input type="password" autoComplete="off" spellCheck="false" value={key}
      placeholder="Paste an OpenRouter API key" onChange={event => setKey(event.target.value)}/></Field>}
    {(error || authorizationError) && <p role="alert" className="error">{error || authorizationError}</p>}
    <div className="modal-footer">
      {!manual && !connected && <Button variant="text" onClick={() => setManual(true)}>Use an API key</Button>}
      {manual && <Button variant="primary" disabled={busy || !key.trim()} onClick={() => submit(key)}>Connect</Button>}
      {connected && <Button disabled={busy} onClick={() => submit('')}>Disconnect session</Button>}
    </div>
  </Modal>;
}

function AssignModels({scenario, models, onApply, onClose}) {
  const [model, setModel] = useState(null);
  const missing = scenario.agents.filter(agent => !agent.model);
  return <Modal title="Choose models" subtitle="Assign a model to agents that still need one. You can change each agent’s model in the Inspector." onClose={onClose}>
    <div className="assignment-names">{missing.map(agent => <span className="pill" key={agent.id}>{agent.name}</span>)}</div>
    <ModelField models={models} value={model} onChange={setModel} label="Model for these agents"/>
    <div className="modal-footer">
      <Button onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={!model} onClick={() => onApply(model)}>Apply model</Button>
    </div>
  </Modal>;
}

function App() {
  const [scenario, setScenario] = useState(null);
  const [savedId, setSavedId] = useState(null);
  const [saved, setSaved] = useState([]);
  const [dirty, setDirty] = useState(false);
  const [templates, setTemplates] = useState([]);
  const [catalog, setCatalog] = useState([]);
  const [models, setModels] = useState([]);
  const [connected, setConnected] = useState(false);
  const [authorizing, setAuthorizing] = useState(false);
  const [page, setPage] = useState('builder');
  const [selected, setSelected] = useState('');
  const [panel, setPanel] = useState('inspector');
  const [nodeFilter, setNodeFilter] = useState('');
  const [recentRun, setRecentRun] = useState(false);
  const [playbackSeq, setPlaybackSeq] = useState(null);
  const [jumpRequest, setJumpRequest] = useState(null);
  const [modal, setModal] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [running, setRunning] = useState(false);
  const [runId, setRunId] = useState(null);
  const [events, setEvents] = useState([]);
  const [reportId, setReportId] = useState('');
  const [compareStart, setCompareStart] = useState([]);
  const [pendingTarget, setPendingTarget] = useState(null);
  const input = useRef(null);
  const stream = useRef(null);
  const more = useRef(null);
  const actions = useMemo(() => Object.fromEntries(catalog.map(action => [action.id, action])), [catalog]);

  useEffect(() => {
    let active = true;
    const authResult = new URLSearchParams(window.location.search).get('connection');
    const restore = authResult ? api('connection/restore', {}) : Promise.resolve(null);
    Promise.all([api('workspace'), api('scenarios'), api('templates/allocation'), restore]).then(([workspace, records, first, restored]) => {
      if (!active) return;
      setTemplates(workspace.templates); setCatalog(workspace.actions); setConnected(workspace.connected);
      const draft = restored?.draft;
      const next = draft?.scenario || first;
      setSaved(records); setScenario(next); setSelected(draft?.selected || next.agents[0].id);
      if (draft) {setSavedId(draft.savedId); setDirty(!!draft.dirty); setPage(draft.page || 'builder');}
      if (authResult) {
        window.history.replaceState(null, '', window.location.pathname);
        if (authResult === 'connected' && restored?.connected) setNotice('OpenRouter connected.');
        else if (authResult === 'cancelled') setNotice('Connection cancelled.');
        else setError('OpenRouter sign-in could not be completed. Try connecting again.');
      }
    }).catch(err => {if (active) setError(err.message);});
    return () => {active = false; stream.current?.close();};
  }, []);
  useEffect(() => {
    if (connected) api('models').then(setModels, err => setError(err.message));
    else setModels([]);
  }, [connected]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 3200);
    return () => clearTimeout(timer);
  }, [notice]);

  function change(next) {setScenario(next); setDirty(true); if (error) setError('');}
  function choose(id) {setSelected(id); setPanel('inspector'); setNodeFilter('');}
  function chooseRunNode(id) {
    if (panel !== 'timeline' || !runId) choose(id);
    else setNodeFilter(current => current === id ? '' : id);
  }
  function replace(next, id = null) {
    setScenario(next); setSavedId(id); setDirty(false); setSelected(next.agents[0].id);
    setPanel('inspector'); setPage('builder'); setModal(''); setError(''); setNodeFilter('');
  }

  async function load(target) {
    try {
      if (target.type === 'blank') replace(structuredClone(starter));
      if (target.type === 'template') replace(await api('templates/' + target.id));
      if (target.type === 'saved') replace(await api('scenarios/' + target.id), target.id);
      if (target.type === 'file') replace(await api('scenarios/import', {text: await target.file.text()}));
    } catch (err) {setError(err.message); setModal('');}
  }
  function open(target) {
    if (dirty) {setPendingTarget(target); setModal('replace');}
    else load(target);
  }

  function toggleLink(source, target, connectOnly = false) {
    const existing = scenario.links.some(link => link.source === source && link.target === target);
    if (existing && connectOnly) {setNotice('That connection already exists.'); return;}
    change({...scenario, links: existing
      ? scenario.links.filter(link => !(link.source === source && link.target === target))
      : [...scenario.links, {source, target}]});
    if (!existing && connectOnly) setNotice('Connection added.');
  }
  function add(type, actionId) {
    const draft = {...scenario};
    let id;
    if (type === 'agent') {
      id = nextId('agent', scenario);
      draft.agents = [...scenario.agents, {id, name: `Agent ${id.split('_').at(-1)}`, identity: '', private_context: '', model: null}];
    } else if (type === 'event') {
      id = nextId('event', scenario);
      draft.events = [...scenario.events, {id, label: 'New event', turn: 1, text: 'A new event begins.', recipients: null}];
    } else {
      id = actionId;
      draft.actions = [...scenario.actions, id];
    }
    const proposed = nodesFor(draft, actions).find(node => node.id === id);
    const others = nodesFor(scenario, actions);
    const point = {x: proposed.x, y: proposed.y};
    while (others.some(node => Math.abs(node.x - point.x) < 205 && Math.abs(node.y - point.y) < 105)) point.y += 115;
    change({...draft, layout: {...scenario.layout, [id]: point}});
    choose(id); setModal('');
  }
  function remove(id) {
    const layout = {...scenario.layout};
    delete layout[id];
    const agents = scenario.agents.filter(agent => agent.id !== id);
    const events = scenario.events.filter(event => event.id !== id).map(event => ({
      ...event, recipients: event.recipients === null ? null : event.recipients.filter(key => key !== id),
    }));
    const state_visibility = Object.fromEntries(Object.entries(scenario.state_visibility).map(([key, ids]) => [key, ids.filter(value => value !== id)]));
    change({...scenario, layout, agents, events, state_visibility,
      links: scenario.links.filter(link => link.source !== id && link.target !== id), actions: scenario.actions.filter(action => action !== id)});
    choose('environment');
  }

  async function save() {
    try {
      const result = await api('scenarios', {scenario, id: savedId});
      setSavedId(result.id); setDirty(false); setNotice('Scenario saved.');
      setSaved(await api('scenarios'));
      return true;
    } catch (err) {setError(err.message); return false;}
  }

  async function exportYaml() {
    try {
      const result = await api('scenarios/export', scenario);
      download(`${scenario.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'scenario'}.yaml`, result.yaml);
    } catch (err) {setError(err.message);}
  }

  function watch(id) {
    stream.current?.close();
    setRunId(id); setEvents([]); setRunning(true); setPanel('timeline'); setPage('builder');
    setRecentRun(true); setNodeFilter(''); setJumpRequest(null);
    const handle = new EventSource(`/api/runs/${id}/stream`);
    stream.current = handle;
    handle.onmessage = message => {
      const event = JSON.parse(message.data);
      setEvents(items => items.some(item => item.seq === event.seq) ? items : [...items, event]);
    };
    handle.addEventListener('complete', message => {
      setRunning(false); handle.close();
      const data = JSON.parse(message.data);
      if (data.status === 'failed') setError('The runner stopped unexpectedly. The recorded events are still available.');
      if (data.status === 'interrupted') setNotice('This run was interrupted.');
    });
    handle.onerror = () => {setRunning(false); handle.close(); setError('The local event stream closed. Reopen the run from Run history.');};
  }
  async function authorize() {
    setAuthorizing(true);
    try {
      const result = await api('connection/authorize', {draft: scenario ? {scenario, savedId, dirty, selected, page} : null});
      window.location.assign(result.url);
    } catch (err) {
      setError(err.message); setAuthorizing(false);
    }
  }
  function prepareRun() {
    if (!connected) authorize();
    else if (scenario.agents.some(agent => !agent.model)) setModal('assign');
    else setModal('review');
  }
  async function start() {
    const {id} = await api('runs', scenario);
    setModal(''); watch(id);
  }
  async function showRecordedRun(id) {
    try {
      const record = await api('runs/' + id);
      stream.current?.close();
      setEvents(record); setRunId(id); setRunning(false); setRecentRun(false); setNodeFilter(''); setJumpRequest(null);
      if (record.some(item => item.type === 'outcome')) {setPage('builder'); setPanel('timeline');}
      else watch(id);
    } catch (err) {setError(err.message);}
  }
  function share(id) {setReportId(id); setModal('share');}
  function navigate(next) {setPage(next); setError(''); if (next === 'runs') setCompareStart([]);}
  const showPicker = () => setModal('templates');

  return <div className="app-shell">
    <Sidebar page={page} navigate={navigate} saved={saved} savedId={savedId} newScenario={showPicker}
      loadSaved={id => open({type: 'saved', id})} loadTemplate={id => open({type: 'template', id})}
      templates={templates} connected={connected} connection={() => setModal('connect')}/>
    <main className="workspace">
      {error && <div className="global-error error" role="alert"><span>{error}</span><Button icon="close" variant="icon" aria-label="Dismiss error" onClick={() => setError('')}/></div>}
      {!scenario && !error && <p className="loading" role="status">Opening your workspace…</p>}
      {scenario && page === 'builder' && <>
        <header className="workspace-header">
          <div className="breadcrumb"><span>Workspace</span><Icon name="chevron" size={13}/><span>Scenario builder</span></div>
          <div className="header-main">
            <div className="scenario-header"><div className="title-line"><h1>{scenario.name || 'Untitled scenario'}</h1>
              {dirty && <span className="draft-status">Unsaved changes</span>}</div>
              <p>{scenario.description || 'Define agents, connect them, and run the scenario.'}</p></div>
            <div className="header-actions">
              <Button icon="save" onClick={save}>Save</Button>
              <details className="file-menu" ref={more}><summary className="button icon secondary" aria-label="Scenario file options"><Icon name="more"/></summary>
                <div className="dropdown">
                  <Button icon="upload" variant="text" onClick={() => {more.current.open = false; input.current.click();}}>Import YAML</Button>
                  <Button icon="download" variant="text" onClick={() => {more.current.open = false; exportYaml();}}>Export YAML</Button>
                  <Button icon="settings" variant="text" onClick={() => {more.current.open = false; choose('environment');}}>Environment settings</Button>
                </div>
              </details>
              <Button icon={!connected ? 'link' : 'play'} variant="primary" disabled={running || authorizing} onClick={prepareRun}>
                {authorizing ? 'Opening OpenRouter…' : !connected ? 'Connect OpenRouter' : running ? 'Running…' : 'Run scenario'}
              </Button>
            </div>
          </div>
        </header>
        <div className="builder">
          <div className="work-surface">
            <div className="view-selector" role="group" aria-label="Workspace view">
              <Button icon="link" variant="text" aria-pressed={panel === 'inspector' || !runId} onClick={() => {setPanel('inspector'); setNodeFilter('');}}>Design</Button>
              <Button icon="play" variant="text" aria-pressed={panel === 'timeline'} disabled={!runId} onClick={() => setPanel('timeline')}>Playback</Button>
            </div>
            {panel === 'timeline' && runId
              ? <Playback key={runId} scenario={scenario} actions={actions} events={events} selected={nodeFilter} select={chooseRunNode}
                running={running} recent={recentRun} onFrame={setPlaybackSeq} jumpRequest={jumpRequest} setJumpRequest={setJumpRequest}/>
              : <Canvas scenario={scenario} actions={actions} selected={selected} select={choose}
                move={(id, point) => change({...scenario, layout: {...scenario.layout, [id]: point}})}
                connect={(source, target) => toggleLink(source, target, true)} addNode={() => setModal('add')} allow={() => choose('environment')}/>}
          </div>
          <aside className="inspector" aria-label="Inspector and timeline">
            <div className="inspector-tabs" role="tablist" aria-label="Scenario details">
              <button type="button" id="inspector-tab" role="tab" aria-controls="side-panel" aria-selected={panel === 'inspector'} onClick={() => setPanel('inspector')}><Icon name="settings" size={15}/> Inspector</button>
              <button type="button" id="timeline-tab" role="tab" aria-controls="side-panel" aria-selected={panel === 'timeline'} onClick={() => setPanel('timeline')}><Icon name="history" size={15}/> Timeline {running && <span className="status-dot"/>}</button>
            </div>
            <div className="inspector-scroll" id="side-panel" role="tabpanel" aria-labelledby={panel + '-tab'}>
              {panel === 'inspector' ? <Inspector key={selected} scenario={scenario} selected={selected} actions={actions} models={models} connected={connected} onConnect={authorize}
                change={change} toggleLink={toggleLink} remove={remove}/> : <Timeline key={runId} run={runId} events={events} running={running} filter={nodeFilter} clearFilter={() => setNodeFilter('')}
                playbackSeq={playbackSeq} showFrame={seq => {setJumpRequest({seq});}} onShare={() => share(runId)} onCompare={() => {setCompareStart([runId]); setPage('runs');}}/>}
            </div>
          </aside>
        </div>
      </>}
      {scenario && page === 'runs' && <RunLibrary initialSelection={compareStart} open={showRecordedRun} share={share}/>}
      {scenario && page === 'experiments' && <Experiments scenario={scenario} models={models} openRun={showRecordedRun}/>}
      <input ref={input} className="visually-hidden" type="file" accept=".yaml,.yml" aria-label="Import scenario YAML" onChange={event => {
        const file = event.target.files[0]; if (file) open({type: 'file', file}); event.target.value = '';
      }}/>
      {notice && <div className="toast" role="status"><Icon name="check" size={16}/>{notice}</div>}
    </main>
    {modal === 'templates' && <TemplatePicker templates={templates} start={id => open({type: id === 'blank' ? 'blank' : 'template', id})} onClose={() => setModal('')}/>}
    {modal === 'connect' && <Connection connected={connected} update={setConnected} authorize={authorize} authorizing={authorizing} authorizationError={error} onClose={() => setModal('')}/>}
    {modal === 'assign' && <AssignModels scenario={scenario} models={models} onClose={() => setModal('')}
      onApply={model => {
        change({...scenario, agents: scenario.agents.map(agent => agent.model ? agent : {...agent, model})});
        setModal('review');
      }}/>}
    {modal === 'review' && <Review scenario={scenario} onRun={start} onClose={() => setModal('')}/>}
    {modal === 'add' && <AddPicker scenario={scenario} actions={actions} add={add} onClose={() => setModal('')}/>}
    {modal === 'share' && <Share run={reportId} onClose={() => setModal('')}/>}
    {modal === 'replace' && <Modal title="Unsaved changes" subtitle="Save this scenario before opening another?" onClose={() => setModal('')}>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="modal-footer"><Button onClick={() => setModal('')}>Cancel</Button>
        <Button variant="text danger" onClick={() => load(pendingTarget)}>Discard changes</Button>
        <Button icon="save" variant="primary" onClick={async () => {if (await save()) await load(pendingTarget);}}>Save and open</Button></div>
    </Modal>}
  </div>;
}

createRoot(document.getElementById('root')).render(<App/>);
