export interface LeadRecord { id: string; name: string; phone: string; email: string; consent: true; room: string; choices: string[]; createdAt: string; updatedAt: string }
export function saveLead(sql: any, lead: LeadRecord): Promise<void>;
export function listLeads(sql: any): Promise<LeadRecord[]>;
