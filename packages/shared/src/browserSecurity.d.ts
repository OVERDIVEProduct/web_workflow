export type BrowserSecurityOptions = {
  mode?: 'report-only' | 'enforce'; authority?: string; development?: boolean;
  publicOrigins?: string[]; connectOrigins?: string[]; hstsMaxAge?: number | null;
};
export const browserSecurityModes: string[];
export const browserDemoConnectOrigins: readonly string[];
export const browserPaymentOrigin: string;
export const managedBrowserHeaders: readonly string[];
export function browserAuthority(value: string): string;
export function browserOrigin(value: string): string;
export function validateBrowserSecuritySettings(input?: BrowserSecurityOptions): Required<Pick<BrowserSecurityOptions, 'mode' | 'publicOrigins' | 'connectOrigins' | 'hstsMaxAge'>>;
export function contentSecurityPolicy(options?: BrowserSecurityOptions): string;
export function browserSecurityHeaders(options?: BrowserSecurityOptions): Record<string, string>;
