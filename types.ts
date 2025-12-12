export enum AccountType {
  ASSET = 'ACTIVO',
  LIABILITY = 'PASIVO',
  EQUITY = 'PATRIMONIO_NETO',
  REVENUE = 'INGRESOS',
  EXPENSE = 'EGRESOS',
  UNCLASSIFIED = 'SIN_CLASIFICAR'
}

export interface AccountLine {
  id: string;
  code: string;
  name: string; // Subcuenta
  debit: number;
  credit: number;
  balance: number;
  type: AccountType;
  chapter: string; // Capítulo (e.g., "Activo Corriente", "Pasivo No Corriente")
  category: string; // Rubro (e.g., "Caja y Bancos", "Bienes de Uso")
  isGroup: boolean; 
  manualOverride: boolean;
}

export interface ClientData {
  id: string;
  name: string;
  cuit: string;
  industry: string;
  lastUpdated: string;
  accounts: AccountLine[];
  files: { name: string; date: string; type: string }[];
  notes: string[];
  customRegulations?: string; // Text extracted from the uploaded PDF/Doc
}

export interface Inconsistency {
  id: string;
  severity: 'high' | 'medium' | 'low';
  message: string;
  relatedAccountIds: string[];
}

export interface RegulatoryUpdate {
  source: 'BCRA' | 'CNV';
  date: string;
  title: string;
  summary: string;
  impactLevel: 'High' | 'Medium' | 'Low';
  url?: string;
}

export type ViewState = 'DASHBOARD' | 'CLIENT_WORKBENCH' | 'REGULATIONS';
export type WorkbenchTab = 'UPLOAD' | 'CLASSIFICATION' | 'REPORTS' | 'EXPORT';