import React, { useState, useMemo, useRef } from 'react';
import { ClientData, AccountLine, AccountType, WorkbenchTab, Inconsistency } from '../types';
import { parseFinancialDocument, classifyAccounts, extractRegulatoryRules } from '../services/geminiService';
import { ArrowLeft, UploadCloud, FileSpreadsheet, Loader2, AlertCircle, Save, FileText, Plus, Trash2, BookOpen, CheckCircle, Upload, FileType } from 'lucide-react';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

interface Props {
  client: ClientData;
  onSave: (client: ClientData) => void;
  onBack: () => void;
}

// Interface for the hierarchical structure
interface CategoryGroup {
  name: string; // Rubro
  accounts: AccountLine[];
  total: number;
}

interface ChapterGroup {
  name: string; // Capítulo
  categories: CategoryGroup[];
  total: number;
}

interface FinancialSection {
  type: AccountType;
  chapters: ChapterGroup[];
  total: number;
}

const FinancialWorkspace: React.FC<Props> = ({ client, onSave, onBack }) => {
  const [tab, setTab] = useState<WorkbenchTab>('UPLOAD');
  const [loading, setLoading] = useState(false);
  const [loadingMsg, setLoadingMsg] = useState('');
  const [accounts, setAccounts] = useState<AccountLine[]>(client.accounts);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const normInputRef = useRef<HTMLInputElement>(null);

  // --- Financial Hierarchy Builder ---
  const financialHierarchy = useMemo(() => {
    
    const buildHierarchy = (type: AccountType): FinancialSection => {
        const filtered = accounts.filter(a => a.type === type && !a.isGroup);
        
        // Group by Chapter
        const chapterMap: Record<string, AccountLine[]> = {};
        filtered.forEach(acc => {
            const chap = acc.chapter || 'SIN CAPÍTULO';
            if (!chapterMap[chap]) chapterMap[chap] = [];
            chapterMap[chap].push(acc);
        });

        const chapters: ChapterGroup[] = Object.keys(chapterMap).sort().map(chapName => {
            const chapAccounts = chapterMap[chapName];
            
            // Group by Category within Chapter
            const catMap: Record<string, AccountLine[]> = {};
            chapAccounts.forEach(acc => {
                const cat = acc.category || 'SIN RUBRO';
                if (!catMap[cat]) catMap[cat] = [];
                catMap[cat].push(acc);
            });

            const categories: CategoryGroup[] = Object.keys(catMap).sort().map(catName => ({
                name: catName,
                accounts: catMap[catName],
                total: catMap[catName].reduce((sum, a) => sum + a.balance, 0)
            }));

            return {
                name: chapName,
                categories,
                total: categories.reduce((sum, cat) => sum + cat.total, 0)
            };
        });

        return {
            type,
            chapters,
            total: chapters.reduce((sum, ch) => sum + ch.total, 0)
        };
    };

    const assets = buildHierarchy(AccountType.ASSET);
    const liabilities = buildHierarchy(AccountType.LIABILITY);
    const equity = buildHierarchy(AccountType.EQUITY);
    const revenue = buildHierarchy(AccountType.REVENUE);
    const expenses = buildHierarchy(AccountType.EXPENSE);

    const netResult = Math.abs(revenue.total) - Math.abs(expenses.total);

    return { assets, liabilities, equity, revenue, expenses, netResult };
  }, [accounts]);

  // --- Logic for Inconsistency Detection ---
  const inconsistencies = useMemo(() => {
    const issues: Inconsistency[] = [];
    const grandTotal = accounts.filter(a => !a.isGroup).reduce((s, a) => s + a.balance, 0);

    if (Math.abs(grandTotal) > 1) { 
       issues.push({
         id: 'diff-balance',
         severity: 'high',
         message: `El balance no da cero (Diferencia: ${grandTotal.toFixed(2)}). Revisar asientos.`,
         relatedAccountIds: []
       });
    }

    return issues;
  }, [accounts]);


  // --- File Handling: Financial Data ---
  const handleFinancialUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files?.length) return;
    const file = e.target.files[0];
    
    setLoading(true);
    setLoadingMsg(`Leyendo ${file.name}...`);

    const reader = new FileReader();
    
    reader.onload = async () => {
      try {
          const base64 = (reader.result as string).split(',')[1];
          
          setLoadingMsg('Analizando Sumas y Saldos / Movimientos...');
          const mimeType = file.type || 'application/octet-stream';
          const rawAccounts = await parseFinancialDocument(base64, mimeType, file.name);
          
          if (rawAccounts.length === 0) {
              throw new Error("No se encontraron cuentas en el archivo.");
          }

          setLoadingMsg(client.customRegulations 
            ? 'Aplicando Jerarquía de Normativa Personalizada...' 
            : 'Clasificando (Capítulo > Rubro)...');
            
          const classifiedAccounts = await classifyAccounts(rawAccounts, client.customRegulations);
          
          setAccounts(classifiedAccounts);
          
          const updatedClient = {
            ...client,
            accounts: classifiedAccounts,
            files: [...client.files, { name: file.name, date: new Date().toISOString(), type: file.type }],
            lastUpdated: new Date().toISOString()
          };
          onSave(updatedClient);
          setTab('CLASSIFICATION');
      } catch (innerError: any) {
           alert(`Error al procesar el archivo: ${innerError.message}`);
           console.error(innerError);
      } finally {
           setLoading(false);
           if (fileInputRef.current) fileInputRef.current.value = '';
      }
    };
    reader.readAsDataURL(file);
  };

  const handleRegulationUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files?.length) return;
    const file = e.target.files[0];
    
    setLoading(true);
    setLoadingMsg(`Interpretando Normativa: ${file.name}...`);

    const reader = new FileReader();
    
    reader.onload = async () => {
      try {
          const base64 = (reader.result as string).split(',')[1];
          const mimeType = file.type || 'application/pdf';
          
          const extractedRules = await extractRegulatoryRules(base64, mimeType);
          
          const updatedClient = {
              ...client,
              customRegulations: extractedRules
          };
          onSave(updatedClient);
          alert("Normativa procesada. El sistema ha aprendido la jerarquía (Capítulo -> Rubro).");
          
      } catch (err: any) {
          alert(`Error al procesar normativa: ${err.message}`);
      } finally {
          setLoading(false);
          if (normInputRef.current) normInputRef.current.value = '';
      }
    };
    reader.readAsDataURL(file);
  };

  // --- Manual Editing ---
  const handleAddAccount = () => {
    const newAccount: AccountLine = {
      id: crypto.randomUUID(),
      code: '',
      name: 'Nueva Cuenta',
      debit: 0,
      credit: 0,
      balance: 0,
      type: AccountType.UNCLASSIFIED,
      chapter: 'SIN CLASIFICAR',
      category: 'Otros',
      isGroup: false,
      manualOverride: true
    };
    setAccounts(prev => [newAccount, ...prev]);
  };

  const handleDeleteAccount = (id: string) => {
    if (window.confirm('¿Estás seguro de eliminar esta línea?')) {
      setAccounts(prev => prev.filter(a => a.id !== id));
    }
  };

  const handleManualEdit = (id: string, field: keyof AccountLine, value: any) => {
    setAccounts(prev => prev.map(acc => {
      if (acc.id === id) {
        const updated = { ...acc, [field]: value, manualOverride: true };
        if (field === 'debit' || field === 'credit') {
           const d = field === 'debit' ? (value as number) : (updated.debit || 0);
           const c = field === 'credit' ? (value as number) : (updated.credit || 0);
           updated.balance = d - c;
        }
        return updated;
      }
      return acc;
    }));
  };

  const handleSaveChanges = () => {
    const updatedClient = { ...client, accounts: accounts, lastUpdated: new Date().toISOString() };
    onSave(updatedClient);
    alert("Cambios guardados correctamente.");
  };

  // --- Exports: STRICT HIERARCHY ---
  const exportToExcel = () => {
    // We construct a specific "Excel Model" visual layout array
    const data: any[][] = [];

    // Header
    data.push([client.name.toUpperCase()]);
    data.push([`ESTADO DE SITUACIÓN PATRIMONIAL AL ${new Date().toLocaleDateString()}`]);
    data.push([""]); // Spacer

    const addSectionToData = (section: FinancialSection, sectionTitle: string) => {
        data.push([sectionTitle, ""]); // Main Title
        
        section.chapters.forEach(chap => {
            data.push(["  " + chap.name.toUpperCase(), ""]); // Chapter (Indent 1)
            
            chap.categories.forEach(cat => {
                data.push(["    " + cat.name, ""]); // Category (Indent 2)
                
                cat.accounts.forEach(acc => {
                     data.push(["      " + acc.name, Math.abs(acc.balance)]); // Account (Indent 3)
                });
                // Subtotal Category
                data.push(["    TOTAL " + cat.name.toUpperCase(), Math.abs(cat.total)]); 
            });
            // Total Chapter
            data.push(["  TOTAL " + chap.name.toUpperCase(), Math.abs(chap.total)]);
            data.push([""]); // Spacer
        });
        // Total Section
        data.push(["TOTAL " + sectionTitle, Math.abs(section.total)]);
        data.push([""]);
        data.push([""]);
    };

    addSectionToData(financialHierarchy.assets, "ACTIVO");
    addSectionToData(financialHierarchy.liabilities, "PASIVO");
    addSectionToData(financialHierarchy.equity, "PATRIMONIO NETO");

    // Result Injection
    data.push(["RESULTADO DEL EJERCICIO", financialHierarchy.netResult]);
    data.push(["TOTAL PASIVO + P.N.", Math.abs(financialHierarchy.liabilities.total + financialHierarchy.equity.total + financialHierarchy.netResult)]);

    const ws = XLSX.utils.aoa_to_sheet(data);
    
    // Simple Column width adj
    ws['!cols'] = [{ wch: 50 }, { wch: 15 }];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Balance_Modelo");
    XLSX.writeFile(wb, `AuditAI_Modelo_${client.name}.xlsx`);
  };

  const exportToPDF = () => {
    const doc = new jsPDF();
    doc.setFontSize(14);
    doc.text(client.name.toUpperCase(), 14, 15);
    doc.setFontSize(10);
    doc.text(`EJERCICIO FINALIZADO EL ${new Date().toLocaleDateString()}`, 14, 22);

    const body: any[] = [];

    const addSectionToPDF = (section: FinancialSection, title: string) => {
        // Main Header
        body.push([{content: title, colSpan: 2, styles: {fillColor: [40, 40, 40], textColor: 255, fontStyle: 'bold', halign: 'center'}}]);
        
        section.chapters.forEach(chap => {
            // Chapter Header
            body.push([{content: chap.name, colSpan: 2, styles: {fillColor: [220, 220, 220], fontStyle: 'bold'}}]);
            
            chap.categories.forEach(cat => {
                 // Rubro Header
                 body.push([{content: cat.name, colSpan: 2, styles: {fontStyle: 'bold', textColor: [0, 50, 100]}}]);
                 
                 // Accounts
                 cat.accounts.forEach(acc => {
                     body.push([
                         {content: acc.name, styles: {cellPadding: {left: 5}}}, 
                         Math.abs(acc.balance).toLocaleString('es-AR', {minimumFractionDigits: 2})
                     ]);
                 });

                 // Rubro Total
                 body.push([
                     {content: `Total ${cat.name}`, styles: {fontStyle: 'bold', halign: 'right'}},
                     {content: Math.abs(cat.total).toLocaleString('es-AR', {minimumFractionDigits: 2}), styles: {fontStyle: 'bold'}}
                 ]);
            });

            // Chapter Total
            body.push([
                {content: `TOTAL ${chap.name}`, styles: {fillColor: [240, 240, 240], fontStyle: 'bold', halign: 'right'}},
                {content: Math.abs(chap.total).toLocaleString('es-AR', {minimumFractionDigits: 2}), styles: {fillColor: [240, 240, 240], fontStyle: 'bold'}}
            ]);
        });
    };

    addSectionToPDF(financialHierarchy.assets, "ACTIVO");
    addSectionToPDF(financialHierarchy.liabilities, "PASIVO");
    addSectionToPDF(financialHierarchy.equity, "PATRIMONIO NETO");

    // Final result rows
    body.push([{content: "", colSpan: 2, styles: {minCellHeight: 5}}]);
    body.push([
        {content: "RESULTADO DEL EJERCICIO", styles: {fontStyle: 'bold'}}, 
        financialHierarchy.netResult.toLocaleString('es-AR', {minimumFractionDigits: 2})
    ]);
     body.push([
        {content: "TOTAL PASIVO + PATRIMONIO NETO", styles: {fontStyle: 'bold', fillColor: [0,0,0], textColor: 255}}, 
        (financialHierarchy.liabilities.total + financialHierarchy.equity.total + financialHierarchy.netResult).toLocaleString('es-AR', {minimumFractionDigits: 2})
    ]);

    autoTable(doc, {
      body: body,
      startY: 30,
      columns: [{header: 'Concepto'}, {header: 'Importe', halign: 'right'}]
    });
    
    doc.save(`Balance_Presentacion_${client.name}.pdf`);
  };

  // --- Render Helper for Reports Tab ---
  const renderFinancialSection = (section: FinancialSection, title: string) => (
    <div className="mb-8">
        <h3 className="text-xl font-bold bg-slate-800 text-white p-2 pl-4 uppercase tracking-widest mb-4 border-l-4 border-sky-500">
            {title}
        </h3>
        <div className="pl-2 pr-2 space-y-6">
            {section.chapters.map((chap) => (
                <div key={chap.name} className="mb-6">
                    <h4 className="font-bold text-slate-700 uppercase border-b-2 border-slate-200 mb-4 pb-1 flex justify-between">
                        <span>{chap.name}</span>
                        <span className="text-slate-400 text-xs mt-1">Capítulo</span>
                    </h4>
                    
                    <div className="pl-4 space-y-4">
                        {chap.categories.map(cat => (
                            <div key={cat.name}>
                                <h5 className="font-bold text-sky-700 text-sm uppercase mb-2">{cat.name}</h5>
                                <table className="w-full text-sm mb-2 border-l border-slate-200 ml-1 pl-2">
                                    <tbody>
                                        {cat.accounts.map(acc => (
                                            <tr key={acc.id} className="border-b border-dashed border-slate-100 hover:bg-slate-50">
                                                <td className="py-1 pl-3 text-slate-600">{acc.name}</td>
                                                <td className="py-1 text-right font-mono text-slate-600 w-32">
                                                    {Math.abs(acc.balance).toLocaleString('es-AR', {minimumFractionDigits: 2})}
                                                </td>
                                            </tr>
                                        ))}
                                        <tr className="font-bold text-slate-800 bg-slate-50/50">
                                            <td className="py-1 pl-3 text-right text-xs uppercase pt-2">Total {cat.name}</td>
                                            <td className="py-1 text-right font-mono pt-2 border-t border-slate-300">
                                                {Math.abs(cat.total).toLocaleString('es-AR', {minimumFractionDigits: 2})}
                                            </td>
                                        </tr>
                                    </tbody>
                                </table>
                            </div>
                        ))}
                    </div>

                    <div className="flex justify-between items-center bg-slate-100 p-2 rounded border border-slate-200 mt-2 font-bold text-sm text-slate-700">
                        <span>TOTAL {chap.name}</span>
                        <span>$ {Math.abs(chap.total).toLocaleString('es-AR', {minimumFractionDigits: 2})}</span>
                    </div>
                </div>
            ))}
        </div>
        <div className="mt-4 flex justify-between items-center bg-slate-800 text-white p-3 font-bold text-lg rounded shadow-sm">
            <span>TOTAL {title}</span>
            <span>$ {Math.abs(section.total).toLocaleString('es-AR', {minimumFractionDigits: 2})}</span>
        </div>
    </div>
  );

  return (
    <div className="flex flex-col h-full">
      {/* Inputs */}
      <input type="file" ref={fileInputRef} className="hidden" accept=".pdf,.csv,.xlsx,.xls,.txt" onChange={handleFinancialUpload} />
      <input type="file" ref={normInputRef} className="hidden" accept=".pdf,.txt,.docx" onChange={handleRegulationUpload} />

      {/* Header */}
      <div className="flex items-center justify-between mb-6 shrink-0 bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
        <div className="flex items-center gap-4">
          <button onClick={onBack} className="p-2 hover:bg-slate-200 rounded-full transition-colors text-slate-600">
            <ArrowLeft size={20} />
          </button>
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{client.name}</h1>
            <p className="text-slate-500 text-sm flex gap-2">
                <span>CUIT: {client.cuit}</span>
                <span>•</span>
                <span>{client.industry}</span>
            </p>
          </div>
        </div>
        
        <div className="flex items-center gap-3">
          <button 
             onClick={() => normInputRef.current?.click()}
             className={`flex items-center gap-2 px-4 py-2 rounded-lg font-bold text-sm transition-all shadow-md transform hover:scale-105
                ${client.customRegulations 
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700' 
                  : 'bg-indigo-600 text-white hover:bg-indigo-700'}
             `}
          >
             {client.customRegulations ? <CheckCircle size={18} /> : <Upload size={18} />}
             {client.customRegulations ? 'Normativa Activa' : 'SUBIR NORMATIVA'}
          </button>
          <div className="h-8 w-px bg-slate-200 mx-1"></div>
          <div className="flex gap-1 bg-slate-100 p-1 rounded-lg">
            {(['UPLOAD', 'CLASSIFICATION', 'REPORTS', 'EXPORT'] as WorkbenchTab[]).map(t => (
              <button
                  key={t}
                  onClick={() => setTab(t)}
                  className={`px-3 py-1.5 rounded-md text-sm font-medium transition-all ${tab === t ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-900'}`}
              >
                  {t === 'UPLOAD' && 'Importar'}
                  {t === 'CLASSIFICATION' && 'Edición'}
                  {t === 'REPORTS' && 'Reportes'}
                  {t === 'EXPORT' && 'Exportar'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Workspace */}
      <div className="flex-1 bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden flex flex-col relative mt-4">
        {loading && (
          <div className="absolute inset-0 bg-white/90 z-50 flex flex-col items-center justify-center backdrop-blur-sm">
            <Loader2 className="animate-spin text-corporate-600 mb-4" size={48} />
            <p className="text-corporate-800 font-medium text-lg">{loadingMsg}</p>
          </div>
        )}

        {/* UPLOAD TAB */}
        {tab === 'UPLOAD' && (
          <div className="flex-1 p-8 bg-slate-50 overflow-y-auto">
            <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-2 gap-8 h-full">
              <div className="bg-white border-2 border-dashed border-corporate-200 rounded-xl flex flex-col items-center justify-center p-12 text-center hover:bg-corporate-50/30 transition-colors shadow-sm h-full min-h-[400px]">
                  <div className="w-20 h-20 bg-corporate-100 rounded-full flex items-center justify-center mb-6 text-corporate-600">
                    <UploadCloud size={40} />
                  </div>
                  <h3 className="text-2xl font-bold text-slate-800 mb-2">1. Cargar Archivos</h3>
                  <p className="text-slate-500 max-w-sm mb-6">
                      Sube Sumas y Saldos, Mayores (Movimientos) o Balances en Excel, CSV, PDF o TXT.
                  </p>
                  <div className="flex gap-2 mb-8">
                     <span className="bg-gray-100 text-gray-600 px-2 py-1 rounded text-xs font-mono">.XLSX</span>
                     <span className="bg-gray-100 text-gray-600 px-2 py-1 rounded text-xs font-mono">.CSV</span>
                     <span className="bg-gray-100 text-gray-600 px-2 py-1 rounded text-xs font-mono">.PDF</span>
                     <span className="bg-gray-100 text-gray-600 px-2 py-1 rounded text-xs font-mono">.TXT</span>
                  </div>
                  <button onClick={() => fileInputRef.current?.click()} className="bg-corporate-600 text-white px-8 py-3 rounded-lg font-bold hover:bg-corporate-700 transition-colors shadow-lg w-full max-w-xs">
                      Seleccionar Archivo
                  </button>
              </div>

              <div className={`bg-white border rounded-xl p-8 flex flex-col shadow-sm h-full min-h-[400px] transition-all ${client.customRegulations ? 'border-emerald-200 bg-emerald-50/20' : 'border-indigo-100'}`}>
                  <div className="flex items-center gap-3 mb-6 text-indigo-700">
                      <div className="p-3 bg-indigo-100 rounded-lg"><BookOpen size={28} /></div>
                      <h3 className="text-xl font-bold text-slate-900">2. Normativa (Plan de Cuentas)</h3>
                  </div>
                  <div className="flex-1">
                      <p className="text-slate-600 mb-4">Carga el Plan de Cuentas o Normativa (PDF/Doc) para que la IA estructure el balance según la jerarquía requerida (Capítulos y Rubros).</p>
                      <div className="bg-white/50 p-4 rounded-lg border border-slate-200 text-sm mb-6">
                        <h4 className="font-semibold text-slate-800 mb-2">Estado:</h4>
                        {client.customRegulations ? (
                           <div className="flex items-start gap-2 text-emerald-700">
                               <CheckCircle size={16} className="mt-0.5" />
                               <div><p className="font-bold">Normativa Personalizada Activa</p></div>
                           </div>
                        ) : (
                           <div className="flex items-start gap-2 text-slate-500">
                               <AlertCircle size={16} className="mt-0.5" />
                               <p>Utilizando Normativa Estándar CNV.</p>
                           </div>
                        )}
                      </div>
                  </div>
                  <button onClick={() => normInputRef.current?.click()} className={`w-full py-3 rounded-lg font-bold border transition-colors flex items-center justify-center gap-2 ${client.customRegulations ? 'bg-white border-emerald-300 text-emerald-700' : 'bg-indigo-600 text-white border-indigo-600'}`}>
                      {client.customRegulations ? 'Actualizar Normativa' : 'CARGAR NORMATIVA'}
                  </button>
              </div>
            </div>
          </div>
        )}

        {/* CLASSIFICATION TAB */}
        {tab === 'CLASSIFICATION' && (
          <div className="flex flex-col h-full">
            <div className="p-4 border-b border-slate-200 flex justify-between items-center bg-slate-50 shrink-0">
              <div className="flex items-center gap-4">
                 <button onClick={handleAddAccount} className="flex items-center gap-2 bg-corporate-600 text-white px-3 py-1.5 rounded-lg text-sm shadow-sm"><Plus size={16} /> Agregar</button>
                 <div className="h-6 w-px bg-slate-200"></div>
                 <div className={`flex items-center gap-2 text-sm font-medium px-3 py-1 rounded-full border ${inconsistencies.length > 0 ? 'bg-amber-50 text-amber-600 border-amber-200' : 'bg-green-50 text-green-600 border-green-200'}`}>
                    <AlertCircle size={16} /> {inconsistencies.length > 0 ? `${inconsistencies.length} Alertas` : 'Balanceado'}
                 </div>
              </div>
              <button onClick={handleSaveChanges} className="flex items-center gap-2 text-corporate-700 bg-corporate-50 px-4 py-2 rounded-lg font-medium text-sm"><Save size={16} /> Guardar</button>
            </div>
            
            <div className="flex-1 overflow-auto">
              <table className="w-full text-sm text-left border-collapse">
                <thead className="bg-slate-50 sticky top-0 z-10 shadow-sm text-xs uppercase text-slate-500 font-semibold">
                  <tr>
                    <th className="p-3 border-b w-24">Código</th>
                    <th className="p-3 border-b min-w-[200px]">Subcuenta</th>
                    <th className="p-3 border-b w-48 bg-indigo-50/50">Rubro (Categoría)</th>
                    <th className="p-3 border-b w-48 bg-indigo-50/50">Capítulo (Jerarquía)</th>
                    <th className="p-3 border-b w-32 text-right">Saldo</th>
                    <th className="p-3 border-b w-32">Tipo</th>
                    <th className="p-3 border-b w-10"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {accounts.map(acc => (
                    <tr key={acc.id} className="hover:bg-slate-50 group">
                      <td className="p-1"><input value={acc.code} onChange={e => handleManualEdit(acc.id, 'code', e.target.value)} className="w-full px-2 py-1 bg-transparent outline-none font-mono text-xs" /></td>
                      <td className="p-1"><input value={acc.name} onChange={e => handleManualEdit(acc.id, 'name', e.target.value)} className="w-full px-2 py-1 bg-transparent outline-none font-medium" /></td>
                      <td className="p-1 bg-indigo-50/10"><input value={acc.category} onChange={e => handleManualEdit(acc.id, 'category', e.target.value)} className="w-full px-2 py-1 bg-transparent outline-none text-xs text-indigo-700" /></td>
                      <td className="p-1 bg-indigo-50/10"><input value={acc.chapter} onChange={e => handleManualEdit(acc.id, 'chapter', e.target.value)} className="w-full px-2 py-1 bg-transparent outline-none text-xs text-indigo-900 font-semibold" /></td>
                      <td className="p-1"><input type="number" value={acc.balance} onChange={e => handleManualEdit(acc.id, 'balance', parseFloat(e.target.value))} className={`w-full px-2 py-1 bg-transparent outline-none text-right font-mono font-bold ${acc.balance < 0 ? 'text-red-600' : 'text-slate-800'}`} /></td>
                      <td className="p-1">
                        <select value={acc.type} onChange={e => handleManualEdit(acc.id, 'type', e.target.value)} className="w-full text-xs px-1 py-1 bg-transparent outline-none">
                          {Object.values(AccountType).map(t => <option key={t} value={t}>{t}</option>)}
                        </select>
                      </td>
                      <td className="p-1 text-center"><button onClick={() => handleDeleteAccount(acc.id)} className="p-1 text-slate-400 hover:text-red-600"><Trash2 size={14} /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* REPORTS TAB */}
        {tab === 'REPORTS' && (
          <div className="flex-1 overflow-auto bg-gray-100 p-8 flex justify-center">
            <div className="w-full max-w-4xl bg-white shadow-xl min-h-[29.7cm] p-12 text-slate-900">
                <div className="text-center mb-10 border-b-4 border-slate-900 pb-6">
                    <h2 className="text-3xl font-bold uppercase tracking-widest mb-2">{client.name}</h2>
                    <p className="text-sm font-semibold uppercase text-slate-500 tracking-wide">
                        Estados Contables (Modelo Normativo)
                    </p>
                </div>
                <div className="space-y-4">
                    {renderFinancialSection(financialHierarchy.assets, "ACTIVO")}
                    {renderFinancialSection(financialHierarchy.liabilities, "PASIVO")}
                    {renderFinancialSection(financialHierarchy.equity, "PATRIMONIO NETO")}
                    
                    <div className="mt-8 flex justify-between items-center bg-slate-900 text-white p-4 font-bold text-xl uppercase tracking-widest">
                         <span>Resultado del Ejercicio</span>
                         <span>$ {financialHierarchy.netResult.toLocaleString('es-AR', {minimumFractionDigits: 2})}</span>
                    </div>
                </div>
            </div>
          </div>
        )}

        {/* EXPORT TAB */}
        {tab === 'EXPORT' && (
          <div className="flex-1 flex flex-col items-center justify-center p-12 gap-8 text-center">
             <div className="max-w-xl">
                <h3 className="text-2xl font-bold text-slate-800 mb-2">Exportar Modelo Final</h3>
                <p className="text-slate-500">
                  Genera los archivos respetando estrictamente la jerarquía detectada (Capítulo &gt; Rubro &gt; Subcuentas) y el formato modelo.
                </p>
             </div>
             <div className="grid grid-cols-1 md:grid-cols-2 gap-6 w-full max-w-2xl">
                <button onClick={exportToPDF} className="group flex flex-col items-center p-8 bg-white border border-slate-200 rounded-xl hover:border-red-200 hover:shadow-xl transition-all cursor-pointer">
                    <div className="w-16 h-16 bg-red-50 text-red-600 rounded-full flex items-center justify-center mb-4 group-hover:scale-110 transition-transform">
                      <FileText size={32} />
                    </div>
                    <h4 className="font-bold text-lg text-slate-800">Modelo PDF</h4>
                    <p className="text-xs text-slate-400 mt-2">Formato de Presentación Oficial</p>
                </button>
                <button onClick={exportToExcel} className="group flex flex-col items-center p-8 bg-white border border-slate-200 rounded-xl hover:border-green-200 hover:shadow-xl transition-all cursor-pointer">
                    <div className="w-16 h-16 bg-green-50 text-green-600 rounded-full flex items-center justify-center mb-4 group-hover:scale-110 transition-transform">
                      <FileSpreadsheet size={32} />
                    </div>
                    <h4 className="font-bold text-lg text-slate-800">Modelo Excel</h4>
                    <p className="text-xs text-slate-400 mt-2">Editable con Fórmulas y Jerarquía</p>
                </button>
             </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default FinancialWorkspace;