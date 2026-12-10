export function loadRows(sql: any): Promise<any>;
export function readDataset(sql: any): Promise<{ dataset: any; rev: number }>;
export function saveDataset(sql: any, dataset: any, rev?: number | null, options?: { allowBulkDelete?: boolean }): Promise<{ rev: number; inserted: number; updated: number; deleted: number }>;
