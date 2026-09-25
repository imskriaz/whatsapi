/* WhatsAPI Connect — app shell (React, bundled, no build-time WP dependencies). */

import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { settings } from './api.js';
import { Toasts } from './ui.jsx';
import { Dashboard, Messages, Contacts, Campaigns, Automations, Templates, Analytics, SettingsView } from './views.jsx';
import { Events } from './events.jsx';
import './styles.css';

const TABS = [
  ['dashboard', 'Dashboard', '◧'],
  ['messages', 'Messages', '✉'],
  ['contacts', 'Contacts', '☺'],
  ['campaigns', 'Campaigns', '📣'],
  ['automations', 'Automations', '⚡'],
  ['templates', 'Templates', '▤'],
  ['events', 'Events', '🔔'],
  ['analytics', 'Analytics', '◔'],
  ['settings', 'Settings', '⚙'],
];

function App() {
  const [tab, setTab] = useState(() => location.hash.replace('#', '') || 'dashboard');
  const [dark, setDark] = useState(() => localStorage.getItem('wa_theme') === 'dark');
  useEffect(() => {
    localStorage.setItem('wa_theme', dark ? 'dark' : 'light');
    document.documentElement.dataset.waTheme = dark ? 'dark' : 'light';
  }, [dark]);
  useEffect(() => {
    const onHash = () => setTab(location.hash.replace('#', '') || 'dashboard');
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const connected = settings.apiUrl && settings.apiKey;
  const current = TABS.find(([id]) => id === tab) || TABS[0];
  return (
    <div className={'wroot' + (connected ? '' : ' wdisconnected')}>
      <header className="whead">
        <span className="wlogo" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M12 3.1a8.7 8.7 0 0 0-7.4 13.3L3.4 21l4.8-1.1A8.7 8.7 0 1 0 12 3.1Zm-4 8.5c0-2.5 1.9-4.6 4.3-4.6 2.2 0 4 1.7 4 3.9 0 2.7-2.4 4.8-5.1 4.8H8v-4.1Z" /></svg>
        </span>
        <div className="wbrand">
          <strong>WhatsAPI</strong>
          <span className="wsite">{settings.siteName} · workspace</span>
        </div>
        <span className={'wconn ' + (connected ? 'on' : '')} title={connected ? 'API configured' : 'Not configured — open Settings'}>
          <i />{connected ? 'connected' : 'not connected'}
        </span>
        <button type="button" className="wicon-btn wtheme" onClick={() => setDark(!dark)} title="Toggle theme" aria-label="Toggle theme">{dark ? '☀' : '☾'}</button>
      </header>
      {!connected && tab !== 'settings' && (
        <div className="wbanner">
          ⚡ Connect the plugin first — open <a href="#settings" onClick={(e) => { e.preventDefault(); setTab('settings'); }}>Settings</a> and add your WhatsAPI URL + API key.
        </div>
      )}
      <nav className="wtabs" role="tablist">
        {TABS.map(([id, label, ico]) => (
          <a key={id} href={'#' + id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={(e) => { e.preventDefault(); setTab(id); }}>
            <span aria-hidden="true">{ico}</span> {label}
          </a>
        ))}
      </nav>
      <main className="wmain">
        <div className="wview-head"><h2>{current[1]}</h2></div>
        {tab === 'dashboard' && <Dashboard />}
        {tab === 'messages' && <Messages />}
        {tab === 'contacts' && <Contacts />}
        {tab === 'campaigns' && <Campaigns />}
        {tab === 'automations' && <Automations />}
        {tab === 'templates' && <Templates />}
        {tab === 'events' && <Events />}
        {tab === 'analytics' && <Analytics />}
        {tab === 'settings' && <SettingsView />}
      </main>
      <footer className="wfoot">WhatsAPI Connect v{settings.version} · everything via the WhatsAPI REST API</footer>
      <Toasts />
    </div>
  );
}

createRoot(document.getElementById('whatsapi-root')).render(<App />);
