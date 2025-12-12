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
            Analyze it and EXTRACT the hierarchical structure for the Financial Statements.
            
            I need the exact hierarchy:
            1. CAPÍTULO (Chapter): e.g., "Activo Corriente", "Pasivo No Corriente".
            2. RUBRO (Category): e.g., "Caja y Bancos", "Deudas Comerciales".
            
            Extract the logic of which accounts belong to which Rubro, and which Rubro belongs to which Capítulo.
            Also, note the sorting order.
            
            Return a concise, structured text summary of these rules to guide an AI classifier.`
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
        text: `Here is the raw data extracted from an accounting file (CSV format):
        
        ${csvText.substring(0, 30000)} 
        
        Analyze this data. It might be a "Sumas y Saldos" (Trial Balance) OR a "Mayor" (Ledger/Movements).`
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
    
    If the data contains 'Movimientos' (individual transactions), aggregate them to find the final balance for each account.
    If the data is 'Sumas y Saldos', extract the final balances.
    
    Return a JSON array where each object has:
    - 'code' (string, account code if present)
    - 'name' (string, account name)
    - 'debit' (number, final debit balance if asset/expense)
    - 'credit' (number, final credit balance if liability/revenue)
    - 'balance' (number, strictly calculated as Debit - Credit).
    
    Ignore headers, footers, titles, dates, and subtotals. Only extract account detail rows.`;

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
    
    // Split into chunks if too large
    const accountList = accounts.slice(0, 400).map((a, i) => ({ id: i, name: a.name, code: a.code, balance: a.balance }));

    const standardInstructions = `
      Use standard International/CNV rules.
      Hierarchy Structure:
      1. TYPE: ACTIVO, PASIVO, PATRIMONIO_NETO, INGRESOS, EGRESOS.
      2. CHAPTER (Capítulo): 
         - Activo: "ACTIVO CORRIENTE", "ACTIVO NO CORRIENTE".
         - Pasivo: "PASIVO CORRIENTE", "PASIVO NO CORRIENTE".
         - PN: "PATRIMONIO NETO".
      3. CATEGORY (Rubro): 
         - "Caja y Bancos", "Inversiones", "Créditos", "Bienes de Cambio", "Bienes de Uso", "Deudas", "Previsiones", etc.
    `;

    const customInstructions = customRegulations ? `
      *** URGENT: FOLLOW THESE CUSTOM REGULATORY RULES STRICTLY ***
      ${customRegulations}
      
      Classify every account into the Chapter (Capítulo) and Category (Rubro) defined in the text above.
    ` : standardInstructions;

    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: `You are a Senior Accountant preparing a Financial Statement.
      
      Task: Classify each account provided into a 3-level hierarchy based on the rules below.
      
      ${customInstructions}

      Return a JSON array of objects. Each object must have:
      - 'id' (matching input id)
      - 'type' (Enum: ACTIVO, PASIVO, PATRIMONIO_NETO, INGRESOS, EGRESOS)
      - 'chapter' (String, The Broad Chapter, e.g., "ACTIVO CORRIENTE")
      - 'category' (String, The Specific Rubro, e.g., "CAJA Y BANCOS")
      - 'isGroup' (Boolean, true only if the line itself is a header, usually false for account lists).
      
      Input Accounts:
      ${JSON.stringify(accountList)}
      `,
      config: {
        responseMimeType: "application/json"
      }
    });

    const classificationMap: Record<number, { type: string, chapter: string, category: string, isGroup: boolean }> = {};
    const result = JSON.parse(cleanJsonString(response.text || "[]"));
    
    result.forEach((item: any) => {
      classificationMap[item.id] = { 
        type: item.type, 
        chapter: item.chapter ? item.chapter.toUpperCase() : 'SIN CAPÍTULO',
        category: item.category ? item.category.toUpperCase() : 'OTROS',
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
      chapter: classificationMap[index]?.chapter || '',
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
      chapter: 'ERROR',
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