import { GoogleGenAI } from "@google/genai";
import * as XLSX from "xlsx";
import { AccountLine, AccountType, RegulatoryUpdate } from "../types";

// Helper to remove markdown code blocks
const cleanJsonString = (str: string): string => {
  return str.replace(/```json/g, '').replace(/```/g, '').trim();
};

export const extractRegulatoryRules = async (
  fileBase64: string,
  mimeType: string
): Promise<string> => {
  try {
    const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
    
    // We send the document to Gemini to extract the "Logic" of the Chart of Accounts
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: mimeType,
              data: fileBase64
            }
          },
          {
            text: `This document contains accounting regulations (CNV/BCRA) or a Chart of Accounts.
            Analyze it and EXTRACT the hierarchical structure of the Balance Sheet.
            
            Specifically, list:
            1. The allowed "Rubros" (Categories) for Assets (Activo), Liabilities (Pasivo), and Equity (Patrimonio Neto).
            2. The grouping rules (which sub-accounts go into which Rubro).
            3. The exact sorting order required by this document.
            
            Return a concise, structured text summary of these rules that I can pass to another AI agent to classify accounts later. Do not include preamble.`
          }
        ]
      }
    });

    return response.text || "";

  } catch (error) {
    console.error("Error extracting regulations:", error);
    throw new Error("No se pudo leer el archivo de normativa.");
  }
};

export const parseFinancialDocument = async (
  fileBase64: string,
  mimeType: string,
  filename: string
): Promise<Partial<AccountLine>[]> => {
  try {
    const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
    
    // Check if the file is a spreadsheet or text
    const lowerName = filename.toLowerCase();
    const isSpreadsheet = 
      mimeType.includes('sheet') || 
      mimeType.includes('excel') || 
      mimeType.includes('csv') || 
      mimeType.includes('text') ||
      lowerName.endsWith('.csv') ||
      lowerName.endsWith('.xlsx') ||
      lowerName.endsWith('.xls') ||
      lowerName.endsWith('.txt');

    let contentPart: any;

    if (isSpreadsheet) {
      const workbook = XLSX.read(fileBase64, { type: 'base64' });
      const sheetName = workbook.SheetNames[0]; 
      const worksheet = workbook.Sheets[sheetName];
      const csvText = XLSX.utils.sheet_to_csv(worksheet);

      contentPart = {
        text: `Here is the raw data extracted from an accounting spreadsheet (CSV format):
        
        ${csvText}
        
        Analyze this data. It represents a Sumas y Saldos (Trial Balance).`
      };
    } else {
      contentPart = {
        inlineData: {
          mimeType: mimeType,
          data: fileBase64
        }
      };
    }

    const prompt = `Act as an expert accounting auditor. 
    Extract the accounting lines from the provided data. 
    Return a JSON array where each object has:
    - 'code' (string, account code if present, otherwise empty string)
    - 'name' (string, account name)
    - 'debit' (number, positive value found in Debit/Debe column)
    - 'credit' (number, positive value found in Credit/Haber column)
    - 'balance' (number, calculate as Debit - Credit if not explicitly provided).
    
    Ignore headers, footers, titles, dates, and subtotals. Only extract account detail rows.
    Ensure numeric values are parsed correctly.`;

    const parts = isSpreadsheet ? [contentPart, { text: prompt }] : [contentPart, { text: prompt }];

    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: {
        parts: parts
      },
      config: {
        responseMimeType: "application/json"
      }
    });

    const text = response.text;
    if (!text) return [];
    
    const parsedData = JSON.parse(cleanJsonString(text));
    return Array.isArray(parsedData) ? parsedData : [];

  } catch (error) {
    console.error("Error parsing document:", error);
    throw new Error("No se pudo procesar el archivo. Si es un Excel complejo, intente guardarlo como CSV.");
  }
};

export const classifyAccounts = async (
  accounts: Partial<AccountLine>[], 
  customRegulations?: string
): Promise<AccountLine[]> => {
  try {
    const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
    
    const accountList = accounts.slice(0, 300).map((a, i) => ({ id: i, name: a.name, code: a.code, balance: a.balance }));

    // Define context: Either Standard CNV or Custom Uploaded
    const standardInstructions = `
      Task 2: Assign a Standard CNV "Rubro" (Category) to each account. Use these specific names:
      - For ACTIVO: "Caja y Bancos", "Inversiones", "Créditos por Ventas", "Otros Créditos", "Bienes de Cambio", "Bienes de Uso", "Activos Intangibles".
      - For PASIVO: "Deudas Comerciales", "Deudas Bancarias", "Deudas Sociales y Fiscales", "Otras Deudas", "Previsiones".
      - For PATRIMONIO_NETO: "Capital Social", "Reservas", "Resultados Acumulados".
      - For RESULTADOS: "Ventas", "Costo de Ventas", "Gastos de Administración", "Gastos de Comercialización", "Resultados Financieros".
    `;

    const customInstructions = customRegulations ? `
      *** URGENT: USE THE FOLLOWING CUSTOM REGULATION RULES FOR CLASSIFICATION ***
      ${customRegulations}
      
      Task 2: Assign the "Rubro" (Category) strictly based on the rules above. 
      Only use Rubro names defined in the custom text above.
    ` : standardInstructions;

    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: `You are a Senior Accountant auditing a Balance Sheet.
      
      Task 1: Classify each account into these Chapters:
      - ACTIVO
      - PASIVO
      - PATRIMONIO_NETO
      - INGRESOS
      - EGRESOS

      ${customInstructions}

      Task 3: Identify Structure.
      - If the line is the Header/Total itself (e.g., "TOTAL CAJA Y BANCOS"), set 'isGroup' to TRUE.
      - If it is a sub-account, set 'isGroup' to FALSE.

      Return a JSON array of objects with property 'id' (matching input), 'type' (string), 'category' (string), and 'isGroup' (boolean).
      
      Input Data:
      ${JSON.stringify(accountList)}
      `,
      config: {
        responseMimeType: "application/json"
      }
    });

    const classificationMap: Record<number, { type: string, category: string, isGroup: boolean }> = {};
    const result = JSON.parse(cleanJsonString(response.text || "[]"));
    
    result.forEach((item: any) => {
      classificationMap[item.id] = { 
        type: item.type, 
        category: item.category || 'Otros', // Fallback
        isGroup: item.isGroup 
      };
    });

    return accounts.map((acc, index) => ({
      id: crypto.randomUUID(),
      code: acc.code || '',
      name: acc.name || 'Cuenta Desconocida',
      debit: acc.debit || 0,
      credit: acc.credit || 0,
      balance: acc.balance || (acc.debit || 0) - (acc.credit || 0),
      type: (classificationMap[index]?.type as AccountType) || AccountType.UNCLASSIFIED,
      category: classificationMap[index]?.category || 'Sin Clasificar',
      isGroup: classificationMap[index]?.isGroup || false,
      manualOverride: false
    }));

  } catch (error) {
    console.error("Error classifying accounts:", error);
    return accounts.map(acc => ({
      id: crypto.randomUUID(),
      code: acc.code || '',
      name: acc.name || 'Error Clasificación',
      debit: acc.debit || 0,
      credit: acc.credit || 0,
      balance: acc.balance || 0,
      type: AccountType.UNCLASSIFIED,
      category: 'Error',
      isGroup: false,
      manualOverride: false
    }));
  }
};

export const fetchRegulatoryUpdates = async (): Promise<RegulatoryUpdate[]> => {
  try {
    const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
    const today = new Date().toLocaleDateString('es-AR');

    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: `Find the latest regulations, circulars, or news from BCRA (Banco Central de la República Argentina) and CNV (Comisión Nacional de Valores) relevant for today, ${today}. 
      Focus on norms affecting financial reporting, balance sheets, and audit criteria.
      If no specific news today, get the most recent ones from this week.
      `,
      config: {
        tools: [{ googleSearch: {} }]
      }
    });

    const searchResultText = response.text;
    
    const formattingResponse = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: `Based on the following search results about BCRA and CNV regulations:
      ---
      ${searchResultText}
      ---
      Generate a JSON array of regulatory updates. 
      Schema:
      [
        {
          "source": "BCRA" | "CNV",
          "date": "YYYY-MM-DD",
          "title": "Short title",
          "summary": "Brief summary of impact",
          "impactLevel": "High" | "Medium" | "Low"
        }
      ]
      `,
      config: {
        responseMimeType: "application/json"
      }
    });

    const structuredUpdates = JSON.parse(cleanJsonString(formattingResponse.text || "[]"));
    return structuredUpdates;

  } catch (error) {
    console.error("Error fetching regulations:", error);
    return [];
  }
};