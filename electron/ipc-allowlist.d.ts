import { IpcMain } from 'electron';

export declare function registerSecureIpcHandler(
  ipcMain: IpcMain,
  channel: string,
  handler: (event: any, data: any) => Promise<any> | any,
  logger?: any
): void;

export declare function setDeviceManager(manager: any): void;
