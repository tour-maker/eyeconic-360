export interface DesignRecord { clientId: string; roomKey: string; roomName: string; data: any; updatedAt: string }
export function saveDesign(sql: any, design: DesignRecord): Promise<'saved' | 'old' | 'no-lead' | 'deleted'>;
export function listDesigns(sql: any, clientId: string | string[]): Promise<DesignRecord[]>;
