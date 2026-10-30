export function registerSecureIpcHandler(
  ipcMain: any,
  channel: string,
  handler: (event: any, data: any) => any,
  logger?: any
): void;

