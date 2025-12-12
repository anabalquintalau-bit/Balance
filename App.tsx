import React, { useState, useEffect } from 'react';
import { 
  LayoutDashboard, 
  Users, 
  FileText, 
  Scale, 
  AlertTriangle, 
  Settings, 
  Plus, 
  ArrowLeft,
  Briefcase,
  Search
} from 'lucide-react';
import { ClientData, ViewState, AccountLine } from './types';
import { classifyAccounts, parseFinancialDocument, fetchRegulatoryUpdates } from './services/geminiService';

// Components (Inline for single file structure requirement, effectively separated logic)
import ClientList from './components/ClientList';
import FinancialWorkspace from './components/FinancialWorkspace';
import RegulatoryFeed from './components/RegulatoryFeed';

const App: React.FC = () => {
  const [view, setView] = useState<ViewState>('DASHBOARD');
  const [clients, setClients] = useState<ClientData[]>([]);
  const [activeClient, setActiveClient] = useState<ClientData | null>(null);
  
  // Load mock data or local storage on mount
  useEffect(() => {
    const stored = localStorage.getItem('auditai_clients');
    if (stored) {
      setClients(JSON.parse(stored));
    } else {
      // Seed with a demo client
      const demoClient: ClientData = {
        id: '1',
        name: 'Empresa Demo S.A.',
        cuit: '30-12345678-9',
        industry: 'Retail',
        lastUpdated: new Date().toISOString(),
        accounts: [],
        files: [],
        notes: []
      };
      setClients([demoClient]);
      localStorage.setItem('auditai_clients', JSON.stringify([demoClient]));
    }
  }, []);

  const saveClientData = (updatedClient: ClientData) => {
    const updatedClients = clients.map(c => c.id === updatedClient.id ? updatedClient : c);
    setClients(updatedClients);
    localStorage.setItem('auditai_clients', JSON.stringify(updatedClients));
    setActiveClient(updatedClient);
  };

  const handleCreateClient = (name: string, cuit: string, industry: string) => {
    const newClient: ClientData = {
      id: crypto.randomUUID(),
      name,
      cuit,
      industry,
      lastUpdated: new Date().toISOString(),
      accounts: [],
      files: [],
      notes: []
    };
    const updated = [...clients, newClient];
    setClients(updated);
    localStorage.setItem('auditai_clients', JSON.stringify(updated));
    setActiveClient(newClient);
    setView('CLIENT_WORKBENCH');
  };

  return (
    <div className="min-h-screen flex bg-gray-50 font-sans text-slate-800">
      {/* Sidebar Navigation */}
      <aside className="w-64 bg-slate-900 text-white flex flex-col fixed h-full z-10">
        <div className="p-6 border-b border-slate-700">
          <div className="flex items-center gap-2 font-bold text-xl tracking-tight">
            <Scale className="text-sky-400" />
            <span>AuditAI <span className="text-sky-400">Pro</span></span>
          </div>
          <p className="text-xs text-slate-400 mt-1">Gestión Contable Inteligente</p>
        </div>

        <nav className="flex-1 p-4 space-y-2">
          <button 
            onClick={() => { setView('DASHBOARD'); setActiveClient(null); }}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-lg transition-colors ${view === 'DASHBOARD' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:bg-slate-800 hover:text-white'}`}
          >
            <LayoutDashboard size={20} />
            Dashboard
          </button>
          
          <button 
             onClick={() => setView('REGULATIONS')}
             className={`w-full flex items-center gap-3 px-4 py-3 rounded-lg transition-colors ${view === 'REGULATIONS' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:bg-slate-800 hover:text-white'}`}
          >
            <Search size={20} />
            Normativas (Live)
          </button>

          <div className="pt-6 pb-2 px-4 text-xs font-semibold text-slate-500 uppercase tracking-wider">
            Clientes Recientes
          </div>
          
          {clients.slice(0, 5).map(client => (
            <button
              key={client.id}
              onClick={() => { setActiveClient(client); setView('CLIENT_WORKBENCH'); }}
              className={`w-full flex items-center gap-3 px-4 py-2 text-sm rounded-lg transition-colors ${activeClient?.id === client.id ? 'bg-slate-800 text-sky-400' : 'text-slate-400 hover:text-white'}`}
            >
              <Briefcase size={16} />
              <span className="truncate">{client.name}</span>
            </button>
          ))}
        </nav>

        <div className="p-4 border-t border-slate-800 text-xs text-slate-500 text-center">
          v1.0.0 • Powered by Gemini 2.5
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 ml-64 p-8 overflow-y-auto h-screen">
        {view === 'DASHBOARD' && (
          <ClientList clients={clients} onCreateClient={handleCreateClient} onSelectClient={(c) => { setActiveClient(c); setView('CLIENT_WORKBENCH'); }} />
        )}

        {view === 'CLIENT_WORKBENCH' && activeClient && (
          <FinancialWorkspace 
            client={activeClient} 
            onSave={saveClientData} 
            onBack={() => { setView('DASHBOARD'); setActiveClient(null); }} 
          />
        )}

        {view === 'REGULATIONS' && (
          <RegulatoryFeed />
        )}
      </main>
    </div>
  );
};

export default App;
