import {cloneElement, isValidElement, useEffect, useId, useRef, useState} from 'react';

const paths = {
  arena: 'M3 8 12 3l9 5v8l-9 5-9-5V8Zm0 0 9 5 9-5m-9 5v8M7.5 5.5l9 5',
  grid: 'M4 4h6v6H4zm10 0h6v6h-6zM4 14h6v6H4zm10 0h6v6h-6z',
  layers: 'm12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5m-18 4 9 5 9-5',
  history: 'M3 12a9 9 0 1 1 3 6.7M3 6v6h6m3-5v5l4 2',
  experiment: 'M9 3h6m-5 0v7L5 19a1.4 1.4 0 0 0 1.2 2h11.6a1.4 1.4 0 0 0 1.2-2l-5-9V3M8 15h8',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  chevron: 'm9 18 6-6-6-6',
  down: 'm6 9 6 6 6-6',
  room: 'M3 9 12 4l9 5v9l-9 3-9-3V9Zm0 0 9 4 9-4m-9 4v8M7 11v5m10-5v5',
  pause: 'M9 5H6v14h3V5Zm9 0h-3v14h3V5Z',
  back: 'M6 5v14m13-14L9 12l10 7V5Z',
  forward: 'M18 5v14M5 5l10 7-10 7V5Z',
  play: 'm8 5 12 7-12 7V5Z',
  agent: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8v-1a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v1',
  boxes: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zm9 0h7v7h-7z',
  bolt: 'm13 2-8 12h6l-1 8 9-12h-7l1-8Z',
  clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Zm0-15v5l3 2',
  target: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Zm0-5a5 5 0 1 0 0-10 5 5 0 0 0 0 10Zm0-5h.01',
  link: 'm10 13 4-4m-8 6-1 1a3.5 3.5 0 0 0 5 5l4-4a3.5 3.5 0 0 0 0-5m4-3 1-1a3.5 3.5 0 0 0-5-5l-4 4a3.5 3.5 0 0 0 0 5',
  puzzle: 'M5 4h5V3a2 2 0 1 1 4 0v1h5v5h1a2 2 0 1 1 0 4h-1v6h-6v-1a2 2 0 1 0-4 0v1H5v-6h1a2 2 0 1 0 0-4H5V4Z',
  headset: 'M4 13v-1a8 8 0 1 1 16 0v1M4 13h3v6H5a1 1 0 0 1-1-1v-5Zm16 0h-3v6h2a1 1 0 0 0 1-1v-5Zm-3 6c0 2-2 2-5 2',
  eye: 'M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Zm10 2.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  lock: 'M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4m-4 4v2',
  save: 'M5 3h12l4 4v14H3V3h2Zm2 0v6h10V3M7 21v-7h10v7',
  upload: 'M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4',
  download: 'M12 4v12m-5-5 5 5 5-5M4 17v3h16v-3',
  close: 'm6 6 12 12M18 6 6 18',
  settings: 'M4 7h16M4 17h16M9 4v6m6 4v6',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  check: 'm5 12 4 4L19 6',
  arrow: 'M4 12h15m-5-5 5 5-5 5',
  expand: 'M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5',
  info: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Zm0-11v6m0-10h.01',
  list: 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01',
  message: 'M20 16a2 2 0 0 1-2 2H9l-5 3V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v10Z',
  menu: 'M4 6h16M4 12h16M4 18h16',
  trash: 'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  copy: 'M9 9h11v11H9zM15 9V4H4v11h5',
};

export function Icon({name, size = 18}) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name] || paths.info}/></svg>;
}

export function Button({icon, children, variant = 'secondary', className = '', ...props}) {
  return <button type="button" className={`button ${variant} ${className}`} {...props}>{icon && <Icon name={icon} size={16}/>} {children}</button>;
}

export function Field({label, hint, children}) {
  const id = useId();
  const control = isValidElement(children) ? cloneElement(children, {
    id, 'aria-labelledby': id + '-label', 'aria-describedby': hint ? id + '-hint' : undefined,
  }) : children;
  return <label className="field" htmlFor={id}><span id={id + '-label'}>{label}</span>{control}
    {hint && <small id={id + '-hint'}>{hint}</small>}</label>;
}

export function JsonInput({value, onChange, label, rows = 3}) {
  const formatted = JSON.stringify(value ?? {}, null, 2);
  const [text, setText] = useState(formatted);
  const [error, setError] = useState('');
  useEffect(() => {
    setText(formatted);
    setError('');
  }, [formatted]);
  return <Field label={label} hint={error}>
    <textarea className="mono" rows={rows} value={text} aria-invalid={!!error} onChange={event => {
      const next = event.target.value;
      setText(next);
      try { onChange(JSON.parse(next)); setError(''); }
      catch { setError('Enter valid JSON. The last valid value is still in use.'); }
    }}/>
  </Field>;
}

const humanKey = key => key.replaceAll('_', ' ').replace(/^./, letter => letter.toUpperCase());
const display = value => {
  if (Array.isArray(value)) return value.map(display).join(', ') || 'Empty';
  if (value === null) return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
};

export function Readout({values, labels = {}, depth = 0}) {
  const entries = Object.entries(values || {});
  if (!entries.length) return <span className="muted">Empty</span>;
  return <dl className="data-readout">{entries.map(([key, value]) => (
    <div key={key}><dt>{Object.hasOwn(labels, key) ? labels[key] : humanKey(key)}</dt>
      <dd>{value !== null && typeof value === 'object' && !Array.isArray(value)
        ? depth < 1 ? <Readout values={value} labels={labels} depth={depth + 1}/> : <code>{JSON.stringify(value)}</code>
        : display(value)}</dd>
    </div>
  ))}</dl>;
}

export function Modal({title, subtitle, onClose, children, wide = false}) {
  const dialog = useRef(null);
  const heading = useId();
  useEffect(() => {
    dialog.current.showModal();
    return () => dialog.current?.close();
  }, []);
  return <dialog ref={dialog} aria-labelledby={heading} className={wide ? 'modal wide' : 'modal'} onCancel={event => {event.preventDefault(); onClose();}} onClick={event => {if (event.target === dialog.current) onClose();}}>
    <div className="modal-inner">
      <div className="modal-heading"><div><h2 id={heading}>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
        <Button icon="close" variant="icon" aria-label="Close dialog" onClick={onClose}/></div>
      {children}
    </div>
  </dialog>;
}

export async function api(path, body) {
  const options = body === undefined ? {} : {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)};
  const response = await fetch('/api/' + path, options);
  const data = await response.json();
  if (!response.ok) {
    const detail = data.detail;
    const message = Array.isArray(detail) ? detail.map(item => `${item.loc.filter(x => x !== 'body').join(' › ')}: ${item.msg}`).join('\n') : detail;
    throw new Error(message || 'The workspace could not complete the request.');
  }
  return data;
}

export const money = value => value == null ? 'Unknown' : new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 5,
}).format(value);

export function download(name, content) {
  const url = URL.createObjectURL(new Blob([content], {type: 'text/yaml;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
