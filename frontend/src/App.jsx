import React, { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { Activity, Monitor, CircleHelp, Cloud, Cpu, HardDrive, LayoutDashboard, LogOut, Plus, Power, RefreshCw, Settings, ShieldCheck, SquareArrowOutUpRight, Trash2, X, FolderOpen, Upload, Download, FileText, File as FileIcon } from 'lucide-react';

const api = async (path, token, options={}) => {
  const response = await fetch(`/api${path}`, { ...options, headers: { 'Content-Type':'application/json', ...(token ? { Authorization:`Bearer ${token}` } : {}), ...(options.headers||{}) } });
  const data = await response.json().catch(()=>({}));
  if (!response.ok) throw new Error(data.error || 'Request failed');
  return data;
};

export default function App() {
  const [token,setToken] = useState(localStorage.getItem('gb_token') || '');
  const [user,setUser] = useState(null);
  const [browsers,setMonitors] = useState([]);
  const [email,setEmail] = useState('');
  const [password,setPassword] = useState('');
  const [register,setRegister] = useState(false);
  const [name,setName] = useState('My Chrome');
  const [showCreate,setShowCreate] = useState(false);
  const [active,setActive] = useState(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [fileBrowser,setFileBrowser] = useState(null);
  const [files,setFiles] = useState([]);
  const [fileBusy,setFileBusy] = useState(false);
  const [fileError,setFileError] = useState('');
  const [dragOver,setDragOver] = useState(false);

  const refresh = async () => {
    if (!token) return;
    try { const data = await api('/browsers',token); setMonitors(data.browsers); }
    catch(e) { setError(e.message); }
  };
  useEffect(() => {
    if (!token) return;
    api('/auth/me',token).then(d=>setUser(d.user)).catch(()=>{localStorage.removeItem('gb_token');setToken('');});
    refresh();
    const socket = io({ path:'/socket.io' });
    socket.on('browser:changed',refresh);
    return ()=>socket.disconnect();
  },[token]);

  const authenticate = async (e) => {
    e.preventDefault(); setError(''); setBusy(true);
    try {
      const d = await api(register?'/auth/register':'/auth/login','',{method:'POST',body:JSON.stringify({email,password})});
      localStorage.setItem('gb_token',d.token); setToken(d.token); setUser(d.user);
    } catch(e) { setError(e.message); } finally { setBusy(false); }
  };
  const createMonitor = async () => {
    setBusy(true); setError('');
    try { await api('/browsers',token,{method:'POST',body:JSON.stringify({name})}); setShowCreate(false); setName('My Chrome'); await refresh(); }
    catch(e) { setError(e.message); } finally { setBusy(false); }
  };
  const action = async (id,verb) => {
    setBusy(true); setError('');
    try { await api(`/browsers/${id}/${verb}`,token,{method:'POST'}); await refresh(); }
    catch(e) { setError(e.message); } finally { setBusy(false); }
  };
  const remove = async id => {
    if (!confirm('Delete this browser and its persistent profile?')) return;
    try { await api(`/browsers/${id}`,token,{method:'DELETE'}); if(active===id)setActive(null); await refresh(); }
    catch(e) { setError(e.message); }
  };
  const loadFiles = async id => {
    setFileBusy(true); setFileError('');
    try { const data = await api(`/browsers/${id}/files`,token); setFiles(data.files || []); }
    catch(e) { setFileError(e.message); }
    finally { setFileBusy(false); }
  };
  const openFileManager = browser => {
    setFileBrowser(browser); setFiles([]); setFileError(''); setDragOver(false); loadFiles(browser.id);
  };
  const uploadFiles = async selected => {
    const picked = Array.from(selected || []);
    if (!fileBrowser || !picked.length) return;
    setFileBusy(true); setFileError('');
    try {
      const form = new FormData();
      picked.forEach(file => form.append('files',file,file.name));
      const response = await fetch(`/api/browsers/${fileBrowser.id}/files`, { method:'POST', headers:{ Authorization:`Bearer ${token}` }, body:form });
      const data = await response.json().catch(()=>({}));
      if (!response.ok) throw new Error(data.error || 'Upload failed');
      setFiles(data.files || []);
    } catch(e) { setFileError(e.message); }
    finally { setFileBusy(false); }
  };
  const downloadFile = async name => {
    if (!fileBrowser) return;
    setFileError('');
    try {
      const response = await fetch(`/api/browsers/${fileBrowser.id}/files/${encodeURIComponent(name)}/download`, { headers:{ Authorization:`Bearer ${token}` } });
      if (!response.ok) { const data=await response.json().catch(()=>({})); throw new Error(data.error || 'Download failed'); }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a'); anchor.href=url; anchor.download=name; document.body.appendChild(anchor); anchor.click(); anchor.remove(); URL.revokeObjectURL(url);
    } catch(e) { setFileError(e.message); }
  };
  const deleteFile = async name => {
    if (!fileBrowser || !confirm(`Delete ${name} from this browser storage?`)) return;
    setFileBusy(true); setFileError('');
    try {
      const response = await fetch(`/api/browsers/${fileBrowser.id}/files/${encodeURIComponent(name)}`, { method:'DELETE', headers:{ Authorization:`Bearer ${token}` } });
      const data = await response.json().catch(()=>({}));
      if (!response.ok) throw new Error(data.error || 'Delete failed');
      setFiles(data.files || []);
    } catch(e) { setFileError(e.message); }
    finally { setFileBusy(false); }
  };
  const formatBytes = bytes => { const n=Number(bytes||0); if(n<1024)return `${n} B`; if(n<1048576)return `${(n/1024).toFixed(1)} KB`; if(n<1073741824)return `${(n/1048576).toFixed(1)} MB`; return `${(n/1073741824).toFixed(2)} GB`; };
  const logout = () => { localStorage.removeItem('gb_token'); setToken(''); setUser(null); setMonitors([]); setActive(null); setFileBrowser(null); };

  if (!token) return <main className="auth-wrap"><div className="auth-card"><div className="brand-mark"><Cloud size={25}/></div><p className="eyebrow">GHOST BROWSER CLOUD</p><h1>{register?'Create your workspace':'Your browser fleet, in one place.'}</h1><p className="muted">Launch isolated, real Chromium desktops in dedicated Docker containers.</p><form onSubmit={authenticate}><label>Email address</label><input type="email" value={email} onChange={e=>setEmail(e.target.value)} required placeholder="you@example.com"/><label>Password</label><input type="password" value={password} onChange={e=>setPassword(e.target.value)} required minLength="10" placeholder="At least 10 characters"/>{error&&<div className="error">{error}</div>}<button className="primary full" disabled={busy}>{busy?'Please waitâ€¦':register?'Create account':'Sign in'}</button></form><button className="link-button" onClick={()=>setRegister(!register)}>{register?'Already have an account? Sign in':'New here? Create an account'}</button><p className="tiny">Use a strong password. Monitor sessions should only be exposed over HTTPS.</p></div></main>;

  return <div className="app-shell">
    <aside className="sidebar"><div className="logo"><span><Cloud size={21}/></span><b>ghost<span>browser</span></b></div><div className="workspace"><div className="workspace-dot"></div><div><b>Personal workspace</b><small>Cloud environment</small></div></div><p className="nav-label">WORKSPACE</p><div className="nav-item selected"><LayoutDashboard size={17}/> Overview</div><div className="nav-item"><Monitor size={17}/> My browsers <span className="nav-count">{browsers.length}</span></div><div className="nav-item"><HardDrive size={17}/> Profiles</div><div className="nav-item"><Activity size={17}/> Resource monitor</div><p className="nav-label">PREFERENCES</p><div className="nav-item"><Settings size={17}/> Settings</div><div className="nav-item"><CircleHelp size={17}/> Help center</div><div className="sidebar-bottom"><div className="secure"><ShieldCheck size={16}/><span>Isolated sessions<small>Docker-backed browsers</small></span></div><button className="nav-item logout" onClick={logout}><LogOut size={17}/> Sign out</button></div></aside>
    <main className="main"><header className="topbar"><div><span className="crumb">Workspace</span><span className="slash">/</span><b>Overview</b></div><div className="user-chip"><div className="avatar">{(user?.email||'U')[0].toUpperCase()}</div><span>{user?.email}</span></div></header>
      <section className="content"><div className="page-heading"><div><p className="eyebrow">CONTROL CENTER</p><h1>Monitor overview</h1><p className="muted">Manage your isolated browser environments.</p></div><button className="primary" onClick={()=>setShowCreate(true)}><Plus size={17}/> Create browser</button></div>
      {error&&<div className="error global-error">{error}<button onClick={()=>setError('')}><X size={15}/></button></div>}
      <div className="stats-grid"><Stat icon={<Monitor/>} label="Total browsers" value={browsers.length}/><Stat icon={<Activity/>} label="Running" value={browsers.filter(b=>b.status==='running').length}/><Stat icon={<Power/>} label="Stopped / other" value={browsers.filter(b=>b.status!=='running').length}/><Stat icon={<Cpu/>} label="Isolation" value="Per container"/></div>
      <div className="section-head"><div><h2>Your browsers</h2><p className="muted">Each browser runs in its own container and profile volume.</p></div><button className="ghost" onClick={refresh}><RefreshCw size={15}/> Refresh</button></div>
      {browsers.length===0?<div className="empty"><div className="empty-icon"><Monitor size={28}/></div><h3>No browsers yet</h3><p className="muted">Create your first isolated Chromium environment.</p><button className="primary" onClick={()=>setShowCreate(true)}><Plus size={16}/> Create your first browser</button></div>:<div className="browser-grid">{browsers.map(b=><article className="browser-card" key={b.id}><div className="card-top"><div className="chrome-icon"><Monitor size={21}/></div><span className={`status ${b.status==='running'?'online':'offline'}`}><i/>{b.status}</span></div><h3>{b.name}</h3><p className="id-text">{b.container_name}</p><div className="card-meta"><span><HardDrive size={14}/> Dedicated profile</span><span><ShieldCheck size={14}/> Isolated</span></div><div className="card-actions">{b.status==='running'?<button className="primary small" onClick={()=>setActive(b.id)}>Open browser <SquareArrowOutUpRight size={14}/></button>:<button className="primary small" onClick={()=>action(b.id,'start')}>Start <Power size={14}/></button>}<button className="ghost files-btn" title="Manage files" onClick={()=>openFileManager(b)}><FolderOpen size={14}/> Files</button><button className="icon-btn" title="Restart" onClick={()=>action(b.id,'restart')}><RefreshCw size={15}/></button><button className="icon-btn danger" title="Delete" onClick={()=>remove(b.id)}><Trash2 size={15}/></button></div></article>)}</div>}
      <div className="notice"><ShieldCheck size={18}/><div><b>Private by design</b><p>Monitor containers are isolated from one another. Only your authenticated account can open its sessions.</p></div></div>
      </section>
    </main>
    {showCreate&&<div className="modal-backdrop" onClick={()=>setShowCreate(false)}><div className="modal" onClick={e=>e.stopPropagation()}><button className="modal-close" onClick={()=>setShowCreate(false)}><X size={18}/></button><div className="modal-icon"><Monitor/></div><h2>Create a browser</h2><p className="muted">A dedicated Chromium container and persistent profile will be created.</p><label>Monitor name</label><input value={name} onChange={e=>setName(e.target.value)} maxLength="100" placeholder="My Chrome"/><div className="config-summary"><span>Engine <b>Chromium</b></span><span>Memory <b>1.5 GB</b></span><span>CPU <b>1 core</b></span><span>Profile <b>Persistent</b></span></div><button className="primary full" disabled={busy||!name.trim()} onClick={createMonitor}>{busy?'Creating containerâ€¦':'Create browser instance'}</button><p className="tiny">Container startup may take a minute while the image is downloaded.</p></div></div>}
    {fileBrowser&&<div className="modal-backdrop file-manager-backdrop" onClick={()=>setFileBrowser(null)}><div className="file-manager" onClick={e=>e.stopPropagation()}>
      <div className="file-manager-head"><div><div className="modal-icon"><FolderOpen/></div><h2>{fileBrowser.name} — Files</h2><p className="muted">Private storage for this browser only · /config/Uploads</p></div><button className="icon-btn" onClick={()=>setFileBrowser(null)}><X size={18}/></button></div>
      <div className={`upload-dropzone ${dragOver?'drag-over':''}`} onDragOver={e=>{e.preventDefault();setDragOver(true);}} onDragLeave={()=>setDragOver(false)} onDrop={e=>{e.preventDefault();setDragOver(false);uploadFiles(e.dataTransfer.files);}}>
        <Upload size={27}/><b>Drag files here to upload</b><span>or choose files from your laptop · up to 100 MB per file · 5 files per upload</span>
        <label className="primary upload-pick"><Plus size={15}/> Choose files<input type="file" multiple onChange={e=>{uploadFiles(e.target.files);e.target.value='';}} disabled={fileBusy}/></label>
      </div>
      {fileError&&<div className="error">{fileError}</div>}
      <div className="file-list-head"><div><b>Uploaded files</b><span>{files.length} file{files.length===1?'':'s'}</span></div><button className="ghost" onClick={()=>loadFiles(fileBrowser.id)} disabled={fileBusy}><RefreshCw size={14}/> Refresh</button></div>
      <div className="file-list">{fileBusy&&files.length===0?<div className="file-empty">Loading files…</div>:files.length===0?<div className="file-empty"><FolderOpen size={28}/><b>No uploaded files</b><span>Files you upload here will be available inside this Chromium container.</span></div>:files.map(file=><div className="file-row" key={file.name}><div className="file-kind"><FileIcon size={18}/></div><div className="file-info"><b title={file.name}>{file.name}</b><span>{formatBytes(file.size)}{file.modifiedAt?` · ${new Date(file.modifiedAt).toLocaleString()}`:''}</span></div><button className="icon-btn" title="Download to laptop" onClick={()=>downloadFile(file.name)}><Download size={15}/></button><button className="icon-btn danger" title="Delete file" onClick={()=>deleteFile(file.name)} disabled={fileBusy}><Trash2 size={15}/></button></div>)}</div>
      <div className="file-manager-foot"><ShieldCheck size={15}/> Files are stored in this browser's persistent Docker volume and are not shared with other browsers.</div>
    </div></div>}
    {active&&<div className="browser-overlay"><div className="browser-toolbar"><div><b>Live browser</b><span className="muted"> Â· {browsers.find(b=>b.id===active)?.name}</span></div><div className="toolbar-actions"><button className="ghost" onClick={()=>action(active,'restart')}><RefreshCw size={15}/> Restart</button><button className="icon-btn" onClick={()=>setActive(null)}><X/></button></div></div><div className="browser-frame-wrap"><iframe title="Real Chromium desktop" src={`/browser/${active}/?token=${encodeURIComponent(token)}`} allow="clipboard-read; clipboard-write; fullscreen" /></div><div className="browser-foot">Live desktop is streamed from the isolated Chromium container. Allow a short time for startup.</div></div>}
  </div>;
}
function Stat({icon,label,value}) { return <div className="stat-card"><div className="stat-icon">{icon}</div><div><p>{label}</p><strong>{value}</strong></div></div>; }

