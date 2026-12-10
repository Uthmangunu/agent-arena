import {useEffect, useState} from 'react';
import {api, Button, Field, Icon, Modal, money, Readout} from './ui';

export function summarize(events) {
  const snapshot = events.find(item => item.type === 'start')?.scenario;
  const outcome = events.find(item => item.type === 'outcome');
  const names = Object.fromEntries(snapshot?.agents.map(agent => [agent.id, agent.name]) || []);
  const total = Object.values(outcome?.metrics || {}).reduce((sum, item) => ({
    cost: sum.cost + item.cost_usd, tokens: sum.tokens + item.prompt_tokens + item.completion_tokens,
    unpriced: sum.unpriced + item.unpriced_calls,
  }), {cost: 0, tokens: 0, unpriced: 0});
  return {snapshot, outcome, names, total};
}

export function Timeline({run, events, running, filter, clearFilter, playbackSeq, showFrame, onShare, onCompare}) {
  const {snapshot, outcome, names, total} = summarize(events);
  const [all, setAll] = useState(false);
  if (!run) return <div className="inspector-content empty-inspector"><span className="feature-icon violet"><Icon name="history"/></span><h2>Run timeline</h2><p>Start a run to see messages, actions, and changes to the environment.</p></div>;
  const items = events.filter(event => ['message', 'observation', 'injection', 'action', 'rejected', 'error'].includes(event.type) ||
    (event.type === 'turn' && (all || event.reasoning)) || (all && event.type === 'pass'))
    .filter(event => !filter || event.actor === filter || event.recipients?.includes(filter));
  return <div className="inspector-content">
    <div className="inspector-title"><span className="feature-icon violet"><Icon name="history"/></span><div><p>{running ? 'Run in progress' : 'Run record'}</p><h2>{snapshot?.name || 'Run timeline'}</h2></div></div>
    {outcome && <div className="timeline-outcome"><strong>{outcome.reason}</strong><span>{outcome.turns} turns · {outcome.rejected_actions} rejected · {money(total.cost)}{total.unpriced ? ' + unpriced' : ''}</span>
      {!!Object.keys(outcome.results).length && <Readout values={outcome.results} labels={names}/>}
      <div className="button-row"><Button icon="download" onClick={onShare}>Export report</Button>{onCompare && <Button icon="layers" onClick={onCompare}>Compare</Button>}</div>
    </div>}
    {filter && <div className="timeline-filter"><span>{names[filter] || filter}’s activity</span>
      <Button icon="close" variant="icon" aria-label="Clear agent filter" onClick={clearFilter}/></div>}
    <label className="checkline"><input type="checkbox" checked={all} onChange={event => setAll(event.target.checked)}/> Show model usage and passes</label>
    <div className="timeline">{items.map(event => {
      const typeLabel = {injection: 'Scheduled event', rejected: 'Rejected', observation: 'Environment', error: 'Stopped', action: 'Action', turn: 'Model turn', pass: 'Pass', message: 'Message'}[event.type];
      return <article key={event.seq} className={`event ${event.type} ${playbackSeq === event.seq ? 'in-room' : ''}`}>
        <span className="event-dot"><Icon name={{message: 'message', action: 'bolt', injection: 'clock', rejected: 'info', error: 'info', turn: 'agent', observation: 'target', pass: 'minus'}[event.type]} size={13}/></span>
        <div className="event-content"><div className="event-heading"><strong>{names[event.actor] || event.actor}</strong><span>Turn {event.turn}</span>
          {!['turn', 'pass'].includes(event.type) && <Button variant="icon" icon="room" title="Show in room"
            aria-label={`Show turn ${event.turn} ${typeLabel.toLowerCase()} in room`} onClick={() => showFrame(event.seq)}/>}</div>
          <div className="event-type">{typeLabel}{Array.isArray(event.recipients) && <span> · Private to {event.recipients.map(id => names[id] || id).join(', ') || 'no agents'}</span>}</div>
          {event.text && <p>{event.text}</p>}
          {event.updates && <Readout values={event.updates} labels={names}/>}
          {event.metrics && <div className="muted">{event.metrics.prompt_tokens ?? '?'} in · {event.metrics.completion_tokens ?? '?'} out · {money(event.metrics.cost_usd)} · {event.metrics.latency_ms} ms</div>}
          {event.reasoning && <details><summary>Provider reasoning</summary><pre>{typeof event.reasoning === 'string' ? event.reasoning : JSON.stringify(event.reasoning, null, 2)}</pre></details>}
        </div>
      </article>;
    })}</div>
    {running && <p className="help" role="status">Receiving run events…</p>}
  </div>;
}

export function Share({run, onClose}) {
  const [privateEvents, setPrivate] = useState(false);
  const [reasoning, setReasoning] = useState(false);
  const report = `/api/runs/${run}/report?private=${privateEvents}&reasoning=${reasoning}`;
  return <Modal title="Export run report" subtitle="Preview the transcript that others will receive." onClose={onClose}>
    <p className="help">The report includes public events and summary metrics. Review any text agents chose to share publicly.</p>
    <label className="checkline"><input type="checkbox" checked={privateEvents} onChange={event => setPrivate(event.target.checked)}/> Include private events and state</label>
    <label className="checkline"><input type="checkbox" checked={reasoning} onChange={event => setReasoning(event.target.checked)}/> Include provider reasoning</label>
    <div className="modal-footer">
      <a className="button secondary" href={report} target="_blank" rel="noreferrer"><Icon name="eye" size={16}/> Preview</a>
      <a className="button primary" href={report + '&download=true'}><Icon name="download" size={16}/> Download HTML</a>
    </div>
  </Modal>;
}

function setupChanges(left, right) {
  if (!left || !right) return [];
  const changes = [];
  const prior = new Map(left.agents.map(agent => [agent.id, agent]));
  for (const agent of right.agents) {
    const before = prior.get(agent.id);
    if (!before) { changes.push(`${agent.name} was added.`); continue; }
    prior.delete(agent.id);
    if (before.model !== agent.model) changes.push(`${agent.name}’s model changed.`);
    if (before.identity !== agent.identity) changes.push(`${agent.name}’s identity changed.`);
    if (before.private_context !== agent.private_context) changes.push(`${agent.name}’s private information changed.`);
    const targets = scenario => scenario.links.filter(link => link.source === agent.id).map(link => link.target).sort().join(' ');
    if (targets(left) !== targets(right)) changes.push(`${agent.name}’s permissions changed.`);
  }
  for (const agent of prior.values()) changes.push(`${agent.name} was removed.`);
  if (JSON.stringify(left.initial_state) !== JSON.stringify(right.initial_state)) changes.push('Starting state changed.');
  if (left.max_turns !== right.max_turns) changes.push('Turn limit changed.');
  return changes;
}

export function RunLibrary({initialSelection, open, share}) {
  const [runs, setRuns] = useState([]);
  const [selected, setSelected] = useState(initialSelection || []);
  const [compare, setCompare] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {api('runs').then(setRuns, err => setError(err.message));}, []);
  async function showComparison() {
    try {
      const results = await Promise.all(selected.map(id => api('runs/' + id)));
      setCompare(results.map(summarize));
    } catch (err) {setError(err.message);}
  }
  return <div className="content-page">
    <div className="page-heading"><div><h1>Run history</h1><p>Revisit a transcript or select two runs to see what changed.</p></div>
      <Button icon="layers" variant="primary" disabled={selected.length !== 2} onClick={showComparison}>Compare runs</Button></div>
    {error && <p className="error" role="alert">{error}</p>}
    {!runs.length && <div className="empty-state"><span className="feature-icon violet"><Icon name="history"/></span><h2>No runs yet</h2><p>Run a scenario to start a record here.</p></div>}
    {!!runs.length && <div className="data-card"><div className="run-row data-head"><span/><span>Scenario</span><span>Status</span><span>Started</span><span/></div>
      {runs.map(run => <div key={run.id} className="run-row">
        <input type="checkbox" aria-label={`Select run ${run.id.slice(0, 8)}`} checked={selected.includes(run.id)} disabled={run.status !== 'finished' || selected.length >= 2 && !selected.includes(run.id)}
          onChange={event => setSelected(event.target.checked ? [...selected, run.id] : selected.filter(id => id !== run.id))}/>
        <div><strong>{run.name}</strong><small>{run.id.slice(0, 8)}{run.experiment ? ' · Experiment trial' : ''}</small></div>
        <span className={`pill ${run.status === 'finished' ? 'success' : ''}`}>{run.status}</span>
        <span className="muted date">{new Date(run.created.replace(' ', 'T') + 'Z').toLocaleString([], {dateStyle: 'medium', timeStyle: 'short'})}</span>
        <div className="button-row"><Button className="compact" icon="list" onClick={() => open(run.id)}>Open</Button>{run.status === 'finished' && <Button variant="icon" icon="download" aria-label={`Export run ${run.id.slice(0, 8)}`} onClick={() => share(run.id)}/>}</div>
      </div>)}</div>}
    {compare && <Modal title="Compare runs" subtitle="Outcomes, model choices, and cost side by side." wide onClose={() => setCompare(null)}>
      {setupChanges(compare[0].snapshot, compare[1].snapshot).length > 0 && <div className="callout compare-changes">
        <strong>Setup changes</strong><ul>{setupChanges(compare[0].snapshot, compare[1].snapshot).map((line, i) => <li key={i}>{line}</li>)}</ul>
      </div>}
      <div className="comparison">{compare.map((item, index) => <section key={selected[index]} className="compare-card">
        <span className="muted">Run {selected[index].slice(0, 8)}</span><h3>{item.snapshot?.name || 'Unavailable'}</h3>
        <dl><dt>Stop reason</dt><dd>{item.outcome?.reason ?? 'Unknown'}</dd><dt>Turns</dt><dd>{item.outcome?.turns ?? '—'}</dd><dt>Rejections</dt><dd>{item.outcome?.rejected_actions ?? '—'}</dd><dt>Reported cost</dt><dd>{money(item.total.cost)}{item.total.unpriced ? ' + unpriced' : ''}</dd><dt>Tokens</dt><dd>{item.total.tokens}</dd></dl>
        <h4>Agent models</h4><ul>{item.snapshot?.agents.map(agent => <li key={agent.id}>{agent.name} <span>{agent.model}</span></li>)}</ul>
        <h4>Outcome</h4><Readout values={item.outcome?.results} labels={item.names}/>
        <Button icon="list" onClick={() => {setCompare(null); open(selected[index]);}}>Open transcript</Button>
      </section>)}</div>
    </Modal>}
  </div>;
}

export function Experiments({scenario, models, openRun}) {
  const [agent, setAgent] = useState(scenario.agents[0].id);
  const [selected, setSelected] = useState(['scripted']);
  const [name, setName] = useState(`${scenario.name} — comparison`);
  const [repeats, setRepeats] = useState(3);
  const [budget, setBudget] = useState(1);
  const [estimate, setEstimate] = useState(null);
  const [job, setJob] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!job) return;
    let cancelled = false;
    let timer;
    async function check() {
      try {
        const response = await api('experiments/' + job);
        if (cancelled) return;
        if (response.status === 'running') timer = setTimeout(check, 500);
        else {
          setBusy(false);
          if (response.error) setError(response.error);
          else setResult(response.result);
        }
      } catch (err) { if (!cancelled) {setError(err.message); setBusy(false);} }
    }
    check();
    return () => {cancelled = true; clearTimeout(timer);};
  }, [job]);

  function changed(setter) {
    return value => {setter(value); setEstimate(null); setError('');};
  }

  async function submit(dryRun) {
    setError(''); setBusy(true);
    const specification = {name, scenario: 'current-scenario.yaml', sweep: {[agent]: selected}, repeats, budget_usd: budget};
    try {
      const response = await api('experiments', {scenario, specification, dry_run: dryRun});
      if (dryRun) {setEstimate(response); setBusy(false);}
      else {setResult(null); setJob(response.id);}
    } catch (err) {setError(err.message); setBusy(false);}
  }
  const options = [{id: 'scripted', name: 'Scripted demo'}, ...models];
  return <div className="content-page">
    <div className="page-heading"><div><h1>Experiments</h1><p>Repeat the current scenario while changing an agent’s model.</p></div></div>
    {error && <p role="alert" className="error">{error}</p>}
    <div className="experiment-card data-card">
      <Field label="Experiment name"><input value={name} onChange={event => changed(setName)(event.target.value)}/></Field>
      <div className="field-pair"><Field label="Agent"><select value={agent} onChange={event => changed(setAgent)(event.target.value)}>{scenario.agents.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>
        <Field label="Models" hint="Select one or more models."><select multiple size="4" value={selected} onChange={event => changed(setSelected)(Array.from(event.target.selectedOptions, option => option.value))}>{options.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field></div>
      <div className="field-pair"><Field label="Repeats per model"><input type="number" min="1" max="100" value={repeats} onChange={event => changed(setRepeats)(Number(event.target.value))}/></Field>
        <Field label="Total budget (USD)"><input type="number" min=".01" step=".01" value={budget} onChange={event => changed(setBudget)(Number(event.target.value))}/></Field></div>
      {estimate && <div className="callout">{estimate.trial_count} trials · Up to {money(estimate.upper_bound_usd)} · Budget {money(estimate.budget_usd)}</div>}
      <div className="button-row"><Button disabled={busy || !selected.length} onClick={() => submit(true)}>Estimate cost</Button>
        <Button icon="play" variant="primary" disabled={busy || !estimate} onClick={() => submit(false)}>{busy && job ? 'Running…' : 'Run or resume'}</Button></div>
    </div>
    {result && <section className="data-card experiment-results">
      <div className="page-heading"><h2>Experiment results</h2><a className="button secondary" href={`/api/experiments/${job}/report?download=true`}><Icon name="download" size={16}/> Download report</a></div>
      {result.trials.map((trial, index) => <div className="trial-row" key={index}><div><strong>Trial {index + 1}</strong><small>{Object.values(trial.models || {}).join(', ')}</small></div>
        <span>{trial.error || trial.outcome.reason}</span>{trial.run_id && <Button icon="list" onClick={() => openRun(trial.run_id)}>Open run</Button>}</div>)}
    </section>}
  </div>;
}
