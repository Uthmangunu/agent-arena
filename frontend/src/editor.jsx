import {useEffect, useState} from 'react';
import {api, Button, Field, Icon, JsonInput, Modal, money} from './ui';

const setAt = (list, index, data) => list.map((item, i) => i === index ? data : item);

function Arguments({schema, values, update}) {
  const properties = schema?.properties;
  if (schema?.type !== 'object' || !properties || Object.values(properties).some(item => !['string', 'number', 'integer', 'boolean'].includes(item.type))) {
    return <JsonInput label="Action arguments" value={values} onChange={update}/>;
  }
  return Object.entries(properties).map(([key, property]) => {
    const value = values[key];
    const change = next => update({...values, [key]: next});
    const label = property.title || key.replaceAll('_', ' ');
    if (property.type === 'boolean') return <label className="checkline" key={key}><input type="checkbox" checked={!!value} onChange={event => change(event.target.checked)}/>{label}</label>;
    return <Field label={label} key={key} hint={property.description}>
      {property.enum ? <select value={value ?? ''} onChange={event => change(property.type === 'string' ? event.target.value : Number(event.target.value))}>
        <option value="" disabled>Choose a value</option>{property.enum.map(item => <option key={item}>{item}</option>)}
      </select> : <input value={value ?? ''} type={property.type === 'string' ? 'text' : 'number'} min={property.minimum} max={property.maximum}
        onChange={event => change(property.type === 'string' || event.target.value === '' ? event.target.value : Number(event.target.value))}/>}
    </Field>;
  });
}

function Script({agent, scenario, actions, change}) {
  const connected = new Set(scenario.links.filter(link => link.source === agent.id).map(link => link.target));
  const recipients = scenario.agents.filter(peer => peer.id !== agent.id);
  const update = (i, patch) => change({script: setAt(agent.script, i, {...agent.script[i], ...patch})});
  return <details className="editor-details">
    <summary>Demo behaviour <span className="muted">{agent.script.length} steps</span></summary>
    <p className="help">Scripted agents follow these steps in order. Live models use the identity, private information, and visible events above.</p>
    {agent.script.map((step, index) => <div className="step-editor" key={index}>
      <div className="step-title"><strong>Step {index + 1}</strong><Button icon="trash" variant="icon" aria-label={`Remove step ${index + 1}`} onClick={() => change({script: agent.script.filter((_, i) => i !== index)})}/></div>
      <Field label="Decision"><select value={step.type || 'pass'} onChange={event => change({script: setAt(agent.script, index, {type: event.target.value})})}>
        <option value="message">Send a message</option><option value="action">Use an action</option><option value="pass">Pass</option>
      </select></Field>
      {step.type === 'message' && <>
        <Field label="Recipient"><select value={step.to || ''} onChange={event => update(index, {to: event.target.value})}>
          <option value="">Choose a recipient</option><option value="*" disabled={!recipients.length || !recipients.every(peer => connected.has(peer.id))}>All agents</option>
          {recipients.map(peer => <option key={peer.id} value={peer.id} disabled={!connected.has(peer.id)}>{peer.name}</option>)}
        </select></Field>
        <Field label="Message"><textarea rows={2} value={step.text || ''} onChange={event => update(index, {text: event.target.value})}/></Field>
      </>}
      {step.type === 'action' && <>
        <Field label="Action"><select value={step.action || ''} onChange={event => update(index, {action: event.target.value, args: {}})}>
          <option value="">Choose an action</option>{scenario.actions.map(id => <option value={id} key={id} disabled={!connected.has(id)}>{actions[id]?.label || id}</option>)}
        </select></Field>
        {step.action && <Arguments schema={actions[step.action]?.schema} values={step.args || {}} update={args => update(index, {args})}/>}
      </>}
    </div>)}
    <Button icon="plus" className="full" onClick={() => change({script: [...agent.script, {type: 'pass'}]})}>Add demo step</Button>
  </details>;
}

function ModelPicker({agent, models, connected, connect, change}) {
  const [search, setSearch] = useState('');
  const current = models.find(model => model.id === agent.model);
  const query = search.trim().toLowerCase();
  const results = models.filter(model => model.id === agent.model ||
    !query || `${model.name} ${model.id}`.toLowerCase().includes(query)).slice(0, 100);
  return <>
    {models.length > 0 && <Field label="Find a model"><input type="search" placeholder="Search by name" value={search} onChange={event => setSearch(event.target.value)}/></Field>}
    <Field label="Model"><select value={agent.model} onChange={event => change({model: event.target.value})}>
      <option value="scripted">Scripted demo</option>
      {agent.model !== 'scripted' && !results.some(model => model.id === agent.model) && <option value={agent.model}>{current?.name || agent.model}</option>}
      {results.map(model => <option value={model.id} key={model.id}>{model.name}</option>)}
    </select></Field>
    <Button icon="settings" className="full" onClick={connect}>{connected ? 'Model connection' : 'Connect OpenRouter'}</Button>
  </>;
}

export function Inspector({scenario, selected, actions, models, connected, onConnect, change, toggleLink, remove}) {
  const [view, setView] = useState(null);
  const agent = scenario.agents.find(item => item.id === selected);
  const action = actions[selected];
  const scheduled = scenario.events.find(item => item.id === selected);
  if (agent) {
    const update = patch => change({...scenario, agents: scenario.agents.map(item => item.id === agent.id ? {...item, ...patch} : item)});
    const targets = [
      ...scenario.agents.filter(item => item.id !== agent.id).map(item => ({id: item.id, label: item.name})),
      ...scenario.actions.map(id => ({id, label: actions[id]?.label || id})),
    ];
    const connections = new Set(scenario.links.filter(link => link.source === agent.id).map(link => link.target));
    function moveTurn(direction) {
      const list = [...scenario.agents];
      const index = list.indexOf(agent);
      const next = index + direction;
      [list[index], list[next]] = [list[next], list[index]];
      change({...scenario, agents: list});
    }
    return <div className="inspector-content" key={selected}>
      <div className="inspector-title"><span className="feature-icon violet"><Icon name="agent"/></span><div><p>Agent</p><h2>{agent.name || 'Unnamed agent'}</h2></div></div>
      <Field label="Name" hint={!agent.name.trim() ? "Enter an agent name." : null}><input aria-invalid={!agent.name.trim()} maxLength={100} value={agent.name} onChange={event => update({name: event.target.value})}/></Field>
      <ModelPicker key={agent.id} agent={agent} models={models} connected={connected} connect={onConnect} change={update}/>
      <Field label="Identity" hint="Give this agent a role and an objective."><textarea rows={3} maxLength={8000} value={agent.identity} placeholder="What is this agent here to do?" onChange={event => update({identity: event.target.value})}/></Field>
      <div className="private-field"><Icon name="lock" size={14}/><span>Visible only to this agent</span></div>
      <Field label="Private information"><textarea rows={3} maxLength={8000} value={agent.private_context} placeholder="What does only this agent know?" onChange={event => update({private_context: event.target.value})}/></Field>
      <Button icon="eye" className="full" onClick={() => setView({agent: agent.id})}>Preview starting view</Button>
      <section className="inspector-section"><h3>Permissions</h3>{targets.length === 0 && <p className="help">Add another agent or an action to create a connection.</p>}
        {targets.map(item => <label className="checkline" key={item.id}><input type="checkbox" checked={connections.has(item.id)} onChange={() => toggleLink(agent.id, item.id)}/>{item.label}</label>)}
      </section>
      <section className="inspector-section"><h3>Turn order</h3><div className="turn-order"><span>Agent {scenario.agents.indexOf(agent) + 1} of {scenario.agents.length}</span>
        <Button disabled={scenario.agents[0] === agent} onClick={() => moveTurn(-1)}>Earlier</Button>
        <Button disabled={scenario.agents.at(-1) === agent} onClick={() => moveTurn(1)}>Later</Button>
      </div></section>
      <Script agent={agent} scenario={scenario} actions={actions} change={update}/>
      <Button icon="trash" variant="text danger" disabled={scenario.agents.length === 1} onClick={() => remove(agent.id)}>Remove agent</Button>
      {view?.agent === agent.id && <Review scenario={scenario} initial={agent.id} onClose={() => setView(null)}/>}
    </div>;
  }
  if (scheduled) {
    const update = patch => change({...scenario, events: scenario.events.map(item => item.id === selected ? {...item, ...patch} : item)});
    return <div className="inspector-content" key={selected}>
      <div className="inspector-title"><span className="feature-icon amber"><Icon name="clock"/></span><div><p>Scheduled event</p><h2>{scheduled.label}</h2></div></div>
      <Field label="Event name"><input value={scheduled.label} onChange={event => update({label: event.target.value})}/></Field>
      <Field label="Before turn"><input type="number" min="1" max={scenario.max_turns} value={scheduled.turn} onChange={event => update({turn: Number(event.target.value)})}/></Field>
      <Field label="Event message"><textarea rows={4} maxLength={4000} value={scheduled.text} onChange={event => update({text: event.target.value})}/></Field>
      <Field label="Visibility"><select value={scheduled.recipients === null ? 'public' : 'private'} onChange={event => update({recipients: event.target.value === 'public' ? null : []})}>
        <option value="public">All agents</option><option value="private">Selected agents</option>
      </select></Field>
      {scheduled.recipients !== null && scenario.agents.map(item => <label className="checkline" key={item.id}>
        <input type="checkbox" checked={scheduled.recipients.includes(item.id)} onChange={() => update({recipients: scheduled.recipients.includes(item.id)
          ? scheduled.recipients.filter(id => id !== item.id) : [...scheduled.recipients, item.id]})}/>{item.name}
      </label>)}
      <Button icon="trash" variant="text danger" onClick={() => remove(selected)}>Remove event</Button>
    </div>;
  }
  if (action && scenario.actions.includes(selected)) return <div className="inspector-content" key={selected}>
    <div className="inspector-title"><span className="feature-icon mint"><Icon name="bolt"/></span><div><p>Environment action</p><h2>{action.label}</h2></div></div>
    <p className="help">{action.description}</p>
    <section className="inspector-section"><h3>Agents allowed to use this action</h3>
      {scenario.agents.map(item => <label className="checkline" key={item.id}>
        <input type="checkbox" checked={scenario.links.some(link => link.source === item.id && link.target === selected)} onChange={() => toggleLink(item.id, selected)}/>{item.name}
      </label>)}
    </section>
    <section className="inspector-section"><h3>Action inputs</h3>{Object.entries(action.schema.properties || {}).map(([key, definition]) =>
      <div key={key} className="schema-row"><strong>{definition.title || key}</strong><span>{definition.type || 'JSON value'}</span></div>)}</section>
    <Button icon="trash" variant="text danger" onClick={() => remove(selected)}>Remove action</Button>
  </div>;
  return <Environment scenario={scenario} change={change}/>;
}

function StateField({name, value, scenario, change}) {
  const [draft, setDraft] = useState(JSON.stringify(value));
  const [invalid, setInvalid] = useState(false);
  const type = typeof value;
  function update(next) {
    if (type === 'number' && (next === '' || !Number.isFinite(Number(next)))) return;
    change({...scenario, initial_state: {...scenario.initial_state, [name]: type === 'number' ? Number(next) : next}});
  }
  function updateJSON(text) {
    setDraft(text);
    try { change({...scenario, initial_state: {...scenario.initial_state, [name]: JSON.parse(text)}}); setInvalid(false); }
    catch { setInvalid(true); }
  }
  function visibility(next) {
    const state_visibility = {...scenario.state_visibility};
    if (next === null) delete state_visibility[name];
    else state_visibility[name] = next;
    change({...scenario, state_visibility});
  }
  function remove() {
    const initial_state = {...scenario.initial_state};
    const state_visibility = {...scenario.state_visibility};
    delete initial_state[name];
    delete state_visibility[name];
    change({...scenario, initial_state, state_visibility, outcomes: scenario.outcomes.filter(item => item.key !== name)});
  }
  return <div className="step-editor">
    <div className="step-title"><strong>{name}</strong><Button icon="trash" variant="icon" aria-label={`Remove state value ${name}`} onClick={remove}/></div>
    <Field label="Starting value" hint={invalid ? 'Enter valid JSON for this value.' : null}>
      {type === 'boolean' ? <select value={String(value)} onChange={event => update(event.target.value === 'true')}><option value="true">True</option><option value="false">False</option></select>
        : (type === 'number' || type === 'string') ? <input type={type === 'number' ? 'number' : 'text'} value={value} onChange={event => update(event.target.value)}/>
        : <textarea className="mono" rows={2} value={draft} aria-invalid={invalid} onChange={event => updateJSON(event.target.value)}/>}
    </Field>
    <Field label="Visible to"><select value={Object.hasOwn(scenario.state_visibility, name) ? 'private' : 'public'} onChange={event => visibility(event.target.value === 'public' ? null : [])}><option value="public">All agents</option><option value="private">Selected agents</option></select></Field>
    {Object.hasOwn(scenario.state_visibility, name) && scenario.agents.map(agent => <label className="checkline" key={agent.id}>
      <input type="checkbox" checked={scenario.state_visibility[name].includes(agent.id)}
        onChange={event => visibility(event.target.checked ? [...scenario.state_visibility[name], agent.id] : scenario.state_visibility[name].filter(id => id !== agent.id))}/>
      {agent.name}
    </label>)}
  </div>;
}

function Environment({scenario, change}) {
  const [stateName, setStateName] = useState('');
  const [stateType, setStateType] = useState('text');
  const [stateError, setStateError] = useState('');
  const update = patch => change({...scenario, ...patch});
  function addState() {
    const key = stateName.trim();
    if (!/^[a-zA-Z][a-zA-Z0-9_ ]{0,59}$/.test(key) || Object.hasOwn(scenario.initial_state, key)) {
      setStateError('Enter a unique name starting with a letter.');
      return;
    }
    const values = {text: '', number: 0, boolean: false, object: {}, list: []};
    update({initial_state: {...scenario.initial_state, [key]: values[stateType]}});
    setStateName(''); setStateError('');
  }
  return <div className="inspector-content">
    <div className="inspector-title"><span className="feature-icon violet"><Icon name="settings"/></span><div><p>Scenario</p><h2>Environment</h2></div></div>
    <Field label="Scenario name"><input value={scenario.name} maxLength={120} onChange={event => update({name: event.target.value})}/></Field>
    <Field label="Environment description" hint="All agents receive this description."><textarea rows={3} maxLength={2000} value={scenario.description} onChange={event => update({description: event.target.value})}/></Field>
    <div className="field-pair">
      <Field label="Turn limit" hint={scenario.max_turns < 1 || scenario.max_turns > 100 ? "Use 1–100 turns." : null}><input type="number" min="1" max="100" value={scenario.max_turns} onChange={event => update({max_turns: Number(event.target.value)})}/></Field>
      <Field label="Budget (USD)" hint={scenario.budget_usd <= 0 || scenario.budget_usd > 1000 ? "Enter a positive budget up to $1,000." : null}><input type="number" min=".001" step=".01" value={scenario.budget_usd} onChange={event => update({budget_usd: Number(event.target.value)})}/></Field>
    </div>
    <Field label="Stop phrase" hint="Optional. Ends the run when an agent sends a message containing this phrase."><input maxLength={120} value={scenario.stop_keyword} onChange={event => update({stop_keyword: event.target.value})}/></Field>
    <details className="editor-details"><summary>Starting state</summary>
      {Object.entries(scenario.initial_state).map(([key, value]) => <StateField key={key} name={key} value={value} scenario={scenario} change={change}/>)}
      <Field label="New state value" hint={stateError}><input value={stateName} placeholder="e.g. Available seats" onChange={event => setStateName(event.target.value)}/></Field>
      <Field label="Value type"><select value={stateType} onChange={event => setStateType(event.target.value)}>
        <option value="text">Text</option><option value="number">Number</option><option value="boolean">True or false</option><option value="object">Keyed values</option><option value="list">List</option>
      </select></Field>
      <Button icon="plus" className="full" onClick={addState}>Add state value</Button>
    </details>
    <details className="editor-details"><summary>Outcome fields</summary>
      <p className="help">Select which state values to highlight at the end of a run.</p>
      {Object.keys(scenario.initial_state).map(key => <label className="checkline" key={key}><input type="checkbox"
        checked={scenario.outcomes.some(item => item.key === key)} onChange={event => update({outcomes: event.target.checked
          ? [...scenario.outcomes, {key, label: key}] : scenario.outcomes.filter(item => item.key !== key)})}/>{key}</label>)}
    </details>
  </div>;
}

export function Review({scenario, initial, onClose, onRun}) {
  const [agentId, setAgentId] = useState(initial || scenario.agents[0].id);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  useEffect(() => {
    let active = true;
    api('scenarios/preview', scenario).then(result => {
      if (active) setData(result);
    }, error => { if (active) setError(error.message); });
    return () => { active = false; };
  }, [scenario]);
  const view = data?.views[agentId];
  return <Modal title={onRun ? 'Review your run' : 'Agent starting view'} subtitle={scenario.name} onClose={onClose}>
    {error && <p role="alert" className="error">{error}</p>}
    {!data && !error && <p className="help">Checking the scenario…</p>}
    {data && <>
      {onRun && <div className="review-stats">
        <div><span>Turn limit</span><strong>{scenario.max_turns}</strong></div>
        <div><span>Cost upper bound</span><strong>{money(data.estimate_usd)}</strong></div>
        <div><span>Run budget</span><strong>{money(scenario.budget_usd)}</strong></div>
      </div>}
      {onRun && data.estimate_usd > scenario.budget_usd && <p className="callout">The estimated upper bound exceeds your budget. The run may stop early.</p>}
      {onRun && scenario.agents.every(agent => agent.model === 'scripted') && <p className="callout"><Icon name="info" size={16}/> This demo follows preset steps and makes no paid model calls.</p>}
      <Field label="Preview as"><select value={agentId} onChange={event => setAgentId(event.target.value)}>{scenario.agents.map(agent => <option key={agent.id} value={agent.id}>{agent.name}</option>)}</select></Field>
      {view && <div className="preview-view"><div><h3>Identity</h3><p>{view.identity || 'No identity set'}</p></div><div><h3>Private information</h3><p>{view.private_context || 'No private information set'}</p></div>
        <div><h3>Visible starting state</h3><pre>{JSON.stringify(view.state, null, 2)}</pre></div>
        <div><h3>Permissions</h3><p>{view.can_message.map(peer => peer.name).join(', ') || 'No message recipients'} · {view.actions.map(action => action.label).join(', ') || 'No environment actions'}</p></div></div>}
    </>}
    <div className="modal-footer"><Button onClick={onClose}>{onRun ? 'Cancel' : 'Done'}</Button>
      {onRun && <Button icon="play" variant="primary" disabled={!data || starting} onClick={async () => {
        setStarting(true); setError('');
        try { await onRun(); }
        catch (err) { setError(err.message); setStarting(false); }
      }}>{starting ? 'Starting…' : 'Start run'}</Button>}
    </div>
  </Modal>;
}
