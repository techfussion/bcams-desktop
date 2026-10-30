export function parseDeepLink(
  rawUrl: string | null | undefined
): { route: string; token: string; email?: string } | null;

